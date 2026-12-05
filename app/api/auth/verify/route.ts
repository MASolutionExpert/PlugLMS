import { NextRequest, NextResponse } from 'next/server';
import { normalizePhone, isValidIranMobile } from '@/lib/shared';
import { prisma } from '@/lib/prisma';
import { hashOtp } from '@/lib/crypto';
import { issueTokens } from '@/lib/auth';

/** POST /api/auth/verify — verify the SMS code and issue tokens */
export async function POST(request: NextRequest) {
  const body = await request.json();
  const phone = normalizePhone(body.phone);
  const code = body.code;

  if (!isValidIranMobile(phone)) {
    return NextResponse.json({ error: 'شماره موبایل نامعتبر است' }, { status: 400 });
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

  if (hashOtp(code) !== otp.codeHash) {
    await prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    return NextResponse.json({ error: 'کد وارد شده نادرست است' }, { status: 400 });
  }

  await prisma.otpCode.update({ where: { id: otp.id }, data: { isUsed: true } });

  const user = await prisma.user.findUnique({ where: { phone } });
  if (!user || !user.isActive) {
    return NextResponse.json({ error: 'حساب شما فعال نیست' }, { status: 401 });
  }

  return NextResponse.json(await issueTokens(user.id));
}
