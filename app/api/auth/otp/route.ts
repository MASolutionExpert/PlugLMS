import { NextRequest, NextResponse } from 'next/server';
import { normalizePhone, isValidIranMobile } from '@/lib/shared';
import { prisma } from '@/lib/prisma';
import { hashOtp } from '@/lib/crypto';
import { sendOtp } from '@/lib/sms';
import { SmsProviderConfigError } from '@/lib/sms-config';
import { applyRuntimeSettings } from '@/lib/settings';
import { logAudit } from '@/lib/audit';
import { requestMeta } from '@/lib/http';
import { randomInt } from 'crypto';

const OTP_TTL_SEC = 120;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_TOTAL_SEC = 10;
const OTP_RATE_WINDOW_SEC = 600;
const OTP_RATE_MAX = 5;

/** POST /api/auth/otp — request an SMS verification code */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { phone?: unknown } | null;
  const phone = normalizePhone(typeof body?.phone === 'string' ? body.phone : '');

  if (!isValidIranMobile(phone)) {
    return NextResponse.json({ error: 'شماره موبایل نامعتبر است' }, { status: 400 });
  }

  const user = await prisma.user.findUnique({ where: { phone } });
  if (!user || !user.isActive) {
    return NextResponse.json({ error: 'این شماره در سامانه ثبت نشده است' }, { status: 400 });
  }

  const since = new Date(Date.now() - OTP_RATE_WINDOW_SEC * 1000);
  const recent = await prisma.otpCode.count({ where: { phone, createdAt: { gte: since } } });
  if (recent >= OTP_RATE_MAX) {
    return NextResponse.json({ error: 'تعداد درخواست بیش از حد مجاز؛ کمی بعد دوباره تلاش کنید' }, { status: 409 });
  }

  const last = await prisma.otpCode.findFirst({ where: { phone }, orderBy: { createdAt: 'desc' } });
  if (last && Date.now() - last.createdAt.getTime() < OTP_RESEND_TOTAL_SEC * 1000) {
    return NextResponse.json({ error: 'برای ارسال مجدد کمی صبر کنید' }, { status: 409 });
  }

  // A broken SMS configuration is reported to the participant instead of silently
  // pretending that a code was sent.
  try {
    await applyRuntimeSettings();
  } catch (err) {
    if (!(err instanceof SmsProviderConfigError)) throw err;
    console.error('[auth/otp] the SMS provider is not usable:', err.message);
    await logAudit({
      userId: user.id,
      action: 'otp_send_failed',
      entity: 'user',
      entityId: user.id,
      ...requestMeta(request),
    });
    return NextResponse.json(
      { error: 'ارسال پیامک به دلیل پیکربندی نادرست سرویس پیامک ممکن نیست؛ با مدیر سامانه تماس بگیرید' },
      { status: 503 },
    );
  }

  const code = String(randomInt(100000, 999999));
  await prisma.otpCode.create({
    data: {
      phone,
      codeHash: hashOtp(code),
      maxAttempts: OTP_MAX_ATTEMPTS,
      expiresAt: new Date(Date.now() + OTP_TTL_SEC * 1000),
    },
  });

  let result;
  try {
    result = await sendOtp(phone, code);
  } catch (err) {
    if (!(err instanceof SmsProviderConfigError)) throw err;
    console.error('[auth/otp] the SMS provider is not usable:', err.message);
    await logAudit({
      userId: user.id,
      action: 'otp_send_failed',
      entity: 'user',
      entityId: user.id,
      ...requestMeta(request),
    });
    return NextResponse.json(
      { error: 'ارسال پیامک به دلیل پیکربندی نادرست سرویس پیامک ممکن نیست؛ با مدیر سامانه تماس بگیرید' },
      { status: 503 },
    );
  }
  await logAudit({
    userId: user.id,
    action: result.success ? 'otp_requested' : 'otp_send_failed',
    entity: 'user',
    entityId: user.id,
    ...requestMeta(request),
  });

  if (!result.success) {
    return NextResponse.json({ error: 'ارسال پیامک ناموفق بود؛ دوباره تلاش کنید' }, { status: 502 });
  }

  return NextResponse.json({ sent: true, expiresIn: OTP_TTL_SEC });
}
