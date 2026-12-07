import { NextRequest, NextResponse } from 'next/server';
import { normalizePhone, isValidIranMobile } from '@/lib/shared';
import { prisma } from '@/lib/prisma';
import { verifyOtpHash } from '@/lib/crypto';
import { issueTokens } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { requestMeta } from '@/lib/http';

/** POST /api/auth/verify — verify the SMS code and issue tokens */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { phone?: unknown; code?: unknown } | null;
  const phone = normalizePhone(typeof body?.phone === 'string' ? body.phone : '');
  const code = typeof body?.code === 'string' ? body.code.trim() : '';

  if (!isValidIranMobile(phone)) {
    return NextResponse.json({ error: 'شماره موبایل نامعتبر است' }, { status: 400 });
  }
  if (!/^\d{6}$/.test(code)) {
    return NextResponse.json({ error: 'کد ۶ رقمی را وارد کنید' }, { status: 400 });
  }

  const otp = await prisma.otpCode.findFirst({
    where: { phone, isUsed: false },
    orderBy: { createdAt: 'desc' },
  });
  if (!otp) return NextResponse.json({ error: 'کدی برای این شماره یافت نشد' }, { status: 400 });
  if (otp.expiresAt.getTime() < Date.now()) {
    return NextResponse.json({ error: 'کد منقضی شده است؛ دوباره درخواست دهید' }, { status: 400 });
  }
  if (otp.attempts >= otp.maxAttempts) {
    return NextResponse.json({ error: 'تعداد تلاش بیش از حد؛ کد جدید درخواست دهید' }, { status: 400 });
  }

  if (!verifyOtpHash(code, otp.codeHash)) {
    await prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    await logAudit({
      action: 'otp_failed',
      entity: 'user',
      meta: { phone },
      ...requestMeta(request),
    });
    return NextResponse.json({ error: 'کد وارد شده نادرست است' }, { status: 400 });
  }

  await prisma.otpCode.update({ where: { id: otp.id }, data: { isUsed: true } });

  const user = await prisma.user.findUnique({ where: { phone } });
  if (!user || !user.isActive) {
    return NextResponse.json({ error: 'حساب شما فعال نیست' }, { status: 401 });
  }

  const result = await issueTokens(user.id);
  await logAudit({
    userId: user.id,
    action: 'login',
    entity: 'user',
    entityId: user.id,
    meta: { method: 'otp' },
    ...requestMeta(request),
  });

  return NextResponse.json(result);
}
