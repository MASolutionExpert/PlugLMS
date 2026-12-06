import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { issueTokens } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { requestMeta } from '@/lib/http';

// Phase 5 hardening: an online brute-force guard on the password login. The OTP flow already has
// its own send-rate limit; the operator login had none, so an attacker could guess passwords
// without bound. We count recent `login_failed` audit rows keyed by username OR source IP over a
// sliding window; once the threshold is crossed, further attempts are refused for the remainder
// of that window. The counter lives in the audit log, which is already written on every failure.
const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_SEC = 900; // 15-minute sliding window

/** POST /api/auth/login — username/password login (operator + super admin) */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { username?: unknown; password?: unknown } | null;
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!username || !password) {
    return NextResponse.json({ error: 'نام کاربری و رمز عبور را وارد کنید' }, { status: 400 });
  }

  const meta = requestMeta(request);
  const windowStart = new Date(Date.now() - LOGIN_WINDOW_SEC * 1000);
  const recentFailures = await prisma.auditLog.count({
    where: {
      action: 'login_failed',
      createdAt: { gte: windowStart },
      OR: [{ meta: { path: ['username'], equals: username } }, ...(meta.ip ? [{ ip: meta.ip }] : [])],
    },
  });
  if (recentFailures >= LOGIN_MAX_FAILURES) {
    // Locked: do not reveal whether the credentials were correct.
    return NextResponse.json(
      { error: 'به دلیل تلاش‌های ناموفق زیاد، ورود موقتاً قفل شده است؛ کمی بعد دوباره تلاش کنید' },
      { status: 429 },
    );
  }

  const user = await prisma.user.findFirst({ where: { username, isActive: true } });
  const ok = !!user?.password && (await bcrypt.compare(password, user.password));
  if (!user || !ok) {
    await logAudit({
      userId: user?.id,
      action: 'login_failed',
      entity: 'user',
      entityId: user?.id,
      meta: { method: 'password', username },
      ...meta,
    });
    return NextResponse.json({ error: 'نام کاربری یا رمز عبور نادرست است' }, { status: 401 });
  }

  const result = await issueTokens(user.id);
  await logAudit({
    userId: user.id,
    action: 'login',
    entity: 'user',
    entityId: user.id,
    meta: { method: 'password' },
    ...requestMeta(request),
  });

  return NextResponse.json(result);
}
