import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { consoleSmsAllowed, SmsProviderConfigError } from '@/lib/sms-config';
import {
  applyRuntimeSettings,
  getMaskedSettings,
  savePlugnmeetSettings,
  saveSmsSettings,
} from '@/lib/settings';
import { parseBody, plugnmeetSettingsSchema, smsSettingsSchema } from '@/lib/validation';

/** GET /api/settings — current settings with secrets masked (settings.manage only) */
export async function GET(request: NextRequest) {
  const guard = authorize(request, 'settings.manage');
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json(await getMaskedSettings());
  } catch (err) {
    if (!(err instanceof SmsProviderConfigError)) throw err;
    console.error('[settings] the stored SMS configuration is not usable:', err.message);
    return errorResponse('پیکربندی ذخیره‌شده سرویس پیامک نامعتبر است؛ نام ارائه‌دهنده را اصلاح کنید', 500);
  }
}

/** PUT /api/settings — save the SMS and/or PlugNmeet section (settings.manage only) */
export async function PUT(request: NextRequest) {
  const guard = authorize(request, 'settings.manage');
  if (!guard.ok) return guard.response;

  const raw = (await request.json().catch(() => null)) as { sms?: unknown; plugnmeet?: unknown } | null;
  if (!raw || (raw.sms === undefined && raw.plugnmeet === undefined)) {
    return errorResponse('داده‌ای برای ذخیره ارسال نشد');
  }

  if (raw.sms !== undefined) {
    const parsed = parseBody(smsSettingsSchema, raw.sms);
    if (!parsed.ok) return errorResponse(parsed.message);
    // The console driver writes the one-time codes to the server log; it is refused on a
    // production server unless the operator opted in explicitly.
    try {
      if (parsed.data.provider === 'console' && !consoleSmsAllowed()) {
        return errorResponse(
          'در سرور عملیاتی، ارائه‌دهنده کنسول مجاز نیست؛ ارائه‌دهنده کاوه‌نگار را انتخاب کنید',
        );
      }
    } catch (err) {
      if (!(err instanceof SmsProviderConfigError)) throw err;
      return errorResponse('تنظیم ALLOW_CONSOLE_SMS نامعتبر است؛ مقدار آن باید true یا false باشد');
    }
    await saveSmsSettings(parsed.data);
  }

  if (raw.plugnmeet !== undefined) {
    const parsed = parseBody(plugnmeetSettingsSchema, raw.plugnmeet);
    if (!parsed.ok) return errorResponse(parsed.message);
    await savePlugnmeetSettings(parsed.data);
  }

  try {
    await applyRuntimeSettings();
  } catch (err) {
    if (!(err instanceof SmsProviderConfigError)) throw err;
    console.error('[settings] the SMS provider is not usable:', err.message);
    return errorResponse('پیکربندی سرویس پیامک نامعتبر است؛ تنظیمات ذخیره شد اما سرویس پیامک قابل استفاده نیست', 503);
  }
  await logAudit({
    userId: guard.auth.sub,
    action: 'update_settings',
    entity: 'settings',
    meta: { sections: [raw.sms !== undefined ? 'sms' : null, raw.plugnmeet !== undefined ? 'plugnmeet' : null].filter(Boolean) },
    ...requestMeta(request),
  });

  return NextResponse.json(await getMaskedSettings());
}
