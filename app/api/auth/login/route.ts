import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { issueTokens } from '@/lib/auth';

/** POST /api/auth/login — username/password login (operator + super admin) */
export async function POST(request: NextRequest) {
  const { username, password } = await request.json();

  const user = await prisma.user.findFirst({
    where: { username, isActive: true },
    include: { roles: { include: { role: { include: { rolePermissions: { include: { permission: true } } } } } } },
  });
  if (!user || !user.password) {
    return NextResponse.json({ error: 'نام کاربری یا رمز عبور نادرست است' }, { status: 401 });
  }

  const ok = await bcrypt.compare(password, user.password);
  if (!ok) return NextResponse.json({ error: 'نام کاربری یا رمز عبور نادرست است' }, { status: 401 });

  return NextResponse.json(await issueTokens(user.id));
}
