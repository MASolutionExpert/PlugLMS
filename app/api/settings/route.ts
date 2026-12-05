import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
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
  return NextResponse.json(await getMaskedSettings());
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
    await saveSmsSettings(parsed.data);
  }

  if (raw.plugnmeet !== undefined) {
    const parsed = parseBody(plugnmeetSettingsSchema, raw.plugnmeet);
    if (!parsed.ok) return errorResponse(parsed.message);
    await savePlugnmeetSettings(parsed.data);
  }

  await applyRuntimeSettings();
  await logAudit({
    userId: guard.auth.sub,
    action: 'update_settings',
    entity: 'settings',
    meta: { sections: [raw.sms !== undefined ? 'sms' : null, raw.plugnmeet !== undefined ? 'plugnmeet' : null].filter(Boolean) },
    ...requestMeta(request),
  });

  return NextResponse.json(await getMaskedSettings());
}
