import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { createUserSchema, parseBody } from '@/lib/validation';
import { displayPhone, isValidIranMobile, normalizePhone } from '@/lib/shared';

/**
 * GET /api/users — list users (users.manage only).
 *
 * `?scope=staff` lists only operators/admins (SUPER_ADMIN + ADMIN roles); it is reserved
 * for the super admin. `?scope=participants` (the default) lists plain participants only.
 * An operator therefore never receives staff rows from the API, even when calling it directly.
 */
export async function GET(request: NextRequest) {
  const guard = authorize(request, 'users.manage');
  if (!guard.ok) return guard.response;

  const scope = request.nextUrl.searchParams.get('scope') === 'staff' ? 'staff' : 'participants';
  const callerIsSuperAdmin = guard.auth.roles.includes('SUPER_ADMIN');
  if (scope === 'staff' && !callerIsSuperAdmin) {
    return errorResponse('دسترسی کافی ندارید', 403);
  }

  const staffRoleNames = ['SUPER_ADMIN', 'ADMIN'];
  const where = scope === 'staff'
    ? { roles: { some: { role: { name: { in: staffRoleNames } } } } }
    : {
        AND: [
          { roles: { some: { role: { name: 'PARTICIPANT' } } } },
          { roles: { none: { role: { name: { in: staffRoleNames } } } } },
        ],
      };

  const items = await prisma.user.findMany({
    where,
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

/**
 * POST /api/users — create a user with roles (users.manage only).
 *
 * An operator may only create plain participants; asking for the ADMIN role (or any role
 * other than PARTICIPANT) is rejected, so staff accounts stay a super-admin decision.
 */
export async function POST(request: NextRequest) {
  const guard = authorize(request, 'users.manage');
  if (!guard.ok) return guard.response;

  const parsed = parseBody(createUserSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const callerIsSuperAdmin = guard.auth.roles.includes('SUPER_ADMIN');
  if (!callerIsSuperAdmin && parsed.data.roleNames.some((role) => role !== 'PARTICIPANT')) {
    return errorResponse('ایجاد کارمند (اپراتور) فقط توسط سوپر ادمین مجاز است', 403);
  }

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
