import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { createUserSchema, parseBody } from '@/lib/validation';
import { displayPhone, isValidIranMobile, normalizePhone } from '@/lib/shared';

/** GET /api/users — list users (users.manage only) */
export async function GET(request: NextRequest) {
  const guard = authorize(request, 'users.manage');
  if (!guard.ok) return guard.response;

  const items = await prisma.user.findMany({
    include: { roles: { include: { role: true } } },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });

  return NextResponse.json({
    items: items.map((user) => ({
      id: user.id,
      fullName: user.fullName,
      phone: displayPhone(user.phone),
      username: user.username,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt,
      roles: user.roles.map((r) => ({ name: r.role.name, nameFa: r.role.nameFa })),
    })),
    total: items.length,
  });
}

/** POST /api/users — create a user with roles (users.manage only) */
export async function POST(request: NextRequest) {
  const guard = authorize(request, 'users.manage');
  if (!guard.ok) return guard.response;

  const parsed = parseBody(createUserSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const phone = normalizePhone(parsed.data.phone);
  if (!isValidIranMobile(phone)) return errorResponse('شماره موبایل نامعتبر است');

  const exists = await prisma.user.findUnique({ where: { phone } });
  if (exists) return errorResponse('این شماره قبلاً ثبت شده است', 409);

  if (parsed.data.username) {
    const usernameTaken = await prisma.user.findUnique({ where: { username: parsed.data.username } });
    if (usernameTaken) return errorResponse('این نام کاربری قبلاً استفاده شده است', 409);
  }

  const roles = await prisma.role.findMany({ where: { name: { in: parsed.data.roleNames } } });
  if (roles.length !== parsed.data.roleNames.length) return errorResponse('نقش انتخاب‌شده معتبر نیست');

  const passwordHash = parsed.data.password ? await bcrypt.hash(parsed.data.password, 10) : null;

  const user = await prisma.user.create({
    data: {
      fullName: parsed.data.fullName,
      phone,
      username: parsed.data.username || null,
      password: passwordHash,
      isActive: true,
      roles: { create: roles.map((role) => ({ role: { connect: { id: role.id } } })) },
    },
  });

  await logAudit({
    userId: guard.auth.sub,
    action: 'create_user',
    entity: 'user',
    entityId: user.id,
    meta: { roles: parsed.data.roleNames },
    ...requestMeta(request),
  });

  return NextResponse.json({ id: user.id }, { status: 201 });
}
