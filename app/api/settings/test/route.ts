import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { applyRuntimeSettings } from '@/lib/settings';
import { plugnmeet } from '@/lib/plugnmeet';
import { sendSms } from '@/lib/sms';
import { displayPhone, isValidIranMobile, normalizePhone } from '@/lib/shared';
import { connectionTestSchema, parseBody } from '@/lib/validation';

/** POST /api/settings/test — real connection test with the stored settings (settings.manage only) */
export async function POST(request: NextRequest) {
  const guard = authorize(request, 'settings.manage');
  if (!guard.ok) return guard.response;

  const parsed = parseBody(connectionTestSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  await applyRuntimeSettings();

  if (parsed.data.target === 'plugnmeet') {
    const result = await plugnmeet.testConnection();
    await logAudit({
      userId: guard.auth.sub,
      action: 'test_plugnmeet',
      entity: 'settings',
      meta: { ok: result.ok },
      ...requestMeta(request),
    });
    return NextResponse.json(result);
  }

  const phone = normalizePhone(parsed.data.phone ?? '');
  if (!isValidIranMobile(phone)) {
    return errorResponse('برای آزمون پیامک، یک شماره موبایل معتبر وارد کنید');
  }

  const result = await sendSms(phone, 'پیام آزمایشی سامانه آموزش سازمانی PlugLMS');
  await logAudit({
    userId: guard.auth.sub,
    action: 'test_sms',
    entity: 'settings',
    meta: { ok: result.success, to: displayPhone(phone) },
    ...requestMeta(request),
  });

  return NextResponse.json({
    ok: result.success,
    message: result.success
      ? `پیام آزمایشی به ${displayPhone(phone)} ارسال شد`
      : result.error || 'ارسال پیام آزمایشی ناموفق بود',
  });
}
