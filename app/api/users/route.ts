import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getAuth, isOperator } from '@/lib/auth-guard';
import { normalizePhone, displayPhone } from '@/lib/shared';

/** GET /api/users — list users (admin/operator only) */
export async function GET(request: NextRequest) {
  const auth = getAuth(request);
  if (!auth) return NextResponse.json({ error: 'احراز هویت لازم است' }, { status: 401 });
  if (!isOperator(auth)) {
    return NextResponse.json({ error: 'دسترسی کافی ندارید' }, { status: 403 });
  }

  const items = await prisma.user.findMany({
    include: { roles: { include: { role: true } } },
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  return NextResponse.json({
    items: items.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      phone: displayPhone(u.phone),
      isActive: u.isActive,
      lastLoginAt: u.lastLoginAt,
      roles: u.roles.map((r) => ({ name: r.role.name, nameFa: r.role.nameFa })),
    })),
    total: items.length,
  });
}

/** POST /api/users — create a user (admin/operator only) */
export async function POST(request: NextRequest) {
  const auth = getAuth(request);
  if (!auth) return NextResponse.json({ error: 'احراز هویت لازم است' }, { status: 401 });
  if (!isOperator(auth)) {
    return NextResponse.json({ error: 'دسترسی کافی ندارید' }, { status: 403 });
  }

  const body = await request.json();
  const phone = normalizePhone(body.phone);
  const exists = await prisma.user.findUnique({ where: { phone } });
  if (exists) return NextResponse.json({ error: 'این شماره قبلاً ثبت شده است' }, { status: 409 });

  const user = await prisma.user.create({
    data: {
      fullName: body.fullName,
      phone,
      username: body.username,
      isActive: true,
    },
  });

  return NextResponse.json({ id: user.id });
}
