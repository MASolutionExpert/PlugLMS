import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { issueTokens } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { requestMeta } from '@/lib/http';

/** POST /api/auth/login — username/password login (operator + super admin) */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { username?: unknown; password?: unknown } | null;
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!username || !password) {
    return NextResponse.json({ error: 'نام کاربری و رمز عبور را وارد کنید' }, { status: 400 });
  }

  const user = await prisma.user.findFirst({ where: { username, isActive: true } });
  const ok = !!user?.password && (await bcrypt.compare(password, user.password));
  if (!user || !ok) {
    await logAudit({
      userId: user?.id,
      action: 'login_failed',
      entity: 'user',
      entityId: user?.id,
      meta: { method: 'password' },
      ...requestMeta(request),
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
