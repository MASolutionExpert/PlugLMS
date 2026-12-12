import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, updateUserSchema } from '@/lib/validation';
import { isValidIranMobile, normalizePhone } from '@/lib/shared';

/**
 * PATCH /api/users/[id] — update name, phone, status, roles or password (users.manage only).
 *
 * Staff targets (operators and super admins) are only editable by the super admin, and an
 * operator can never hand out staff roles to a participant, so privilege escalation through
 * this endpoint is impossible.
 */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'users.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) return errorResponse('شناسه کاربر نامعتبر است');

  const parsed = parseBody(updateUserSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const existing = await prisma.user.findUnique({
    where: { id: userId },
    include: { roles: { include: { role: true } } },
  });
  if (!existing) return errorResponse('کاربر یافت نشد', 404);

  const targetRoleNames = existing.roles.map((r) => r.role.name);
  const targetIsSuperAdmin = targetRoleNames.includes('SUPER_ADMIN');
  const targetIsStaff = targetIsSuperAdmin || targetRoleNames.includes('ADMIN');
  const callerIsSuperAdmin = guard.auth.roles.includes('SUPER_ADMIN');

  // Only the super admin may touch staff accounts in any way.
  if (targetIsStaff && !callerIsSuperAdmin) {
    return errorResponse('ویرایش کارمندان فقط توسط سوپر ادمین مجاز است', 403);
  }
  // An operator can never promote a participant into a staff role.
  if (!callerIsSuperAdmin && parsed.data.roleNames?.includes('ADMIN')) {
    return errorResponse('تغییر نقش فقط توسط سوپر ادمین مجاز است', 403);
  }

  const isSelf = guard.auth.sub === userId;
  if (isSelf && parsed.data.isActive === false) {
    return errorResponse('نمی‌توانید حساب خودتان را غیرفعال کنید');
  }

  if (parsed.data.username) {
    const taken = await prisma.user.findFirst({ where: { username: parsed.data.username, id: { not: userId } } });
    if (taken) return errorResponse('این نام کاربری قبلاً استفاده شده است', 409);
  }

  let phone: string | undefined;
  if (parsed.data.phone !== undefined) {
    phone = normalizePhone(parsed.data.phone);
    if (!isValidIranMobile(phone)) return errorResponse('شماره موبایل نامعتبر است');
    const phoneTaken = await prisma.user.findFirst({ where: { phone, id: { not: userId } } });
    if (phoneTaken) return errorResponse('این شماره قبلاً ثبت شده است', 409);
  }

  // The national ID is a unique identity across the system: a PATCH may set it (when the user has
  // none yet) but never overwrite one, and the field is cleared only by explicit intent.
  let nationalId: string | undefined;
  if (parsed.data.nationalId !== undefined) {
    if (existing.nationalId && existing.nationalId !== parsed.data.nationalId) {
      return errorResponse('کد ملی ثبت‌شده قابل تغییر نیست', 409);
    }
    nationalId = parsed.data.nationalId || undefined;
    if (nationalId) {
      const nidTaken = await prisma.user.findFirst({ where: { nationalId, id: { not: userId } } });
      if (nidTaken) return errorResponse('این کد ملی قبلاً ثبت شده است', 409);
    }
  }

  let roles = null;
  if (parsed.data.roleNames) {
    roles = await prisma.role.findMany({ where: { name: { in: parsed.data.roleNames } } });
    if (roles.length !== parsed.data.roleNames.length) return errorResponse('نقش انتخاب‌شده معتبر نیست');

    const currentIsSuperAdmin = targetIsSuperAdmin;
    if (isSelf && currentIsSuperAdmin) {
      return errorResponse('نمی‌توانید نقش‌های حساب خودتان را تغییر دهید');
    }
  }

  const passwordHash = parsed.data.password ? await bcrypt.hash(parsed.data.password, 10) : undefined;

  await prisma.user.update({
    where: { id: userId },
    data: {
      fullName: parsed.data.fullName,
      phone,
      nationalId,
      isActive: parsed.data.isActive,
      username: parsed.data.username === '' ? null : parsed.data.username,
      password: passwordHash,
      roles: roles
        ? {
            deleteMany: {},
            create: roles.map((role) => ({ role: { connect: { id: role.id } } })),
          }
        : undefined,
    },
  });

  // A password change or deactivation must invalidate the user's refresh tokens.
  if (passwordHash || parsed.data.isActive === false) {
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  await logAudit({
    userId: guard.auth.sub,
    action: 'update_user',
    entity: 'user',
    entityId: userId,
    meta: {
      changed: Object.keys(parsed.data).filter((key) => key !== 'password'),
      passwordChanged: !!passwordHash,
    },
    ...requestMeta(request),
  });

  return NextResponse.json({ ok: true });
}

/**
 * DELETE /api/users/[id] — remove a user (users.manage only).
 *
 * Self-deletion and the deletion of any super admin are refused outright, and an operator
 * may only delete plain participants. Every user-owned FK cascades (audit logs keep their
 * rows with a null user), so the hard delete stays consistent.
 */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'users.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) return errorResponse('شناسه کاربر نامعتبر است');

  const existing = await prisma.user.findUnique({
    where: { id: userId },
    include: { roles: { include: { role: true } } },
  });
  if (!existing) return errorResponse('کاربر یافت نشد', 404);

  if (guard.auth.sub === userId) {
    return errorResponse('نمی‌توانید حساب خودتان را حذف کنید', 403);
  }
  if (existing.roles.some((r) => r.role.name === 'SUPER_ADMIN')) {
    return errorResponse('حذف سوپر ادمین مجاز نیست', 403);
  }

  const callerIsSuperAdmin = guard.auth.roles.includes('SUPER_ADMIN');
  if (!callerIsSuperAdmin && existing.roles.some((r) => r.role.name === 'ADMIN')) {
    return errorResponse('حذف کارمند فقط توسط سوپر ادمین مجاز است', 403);
  }

  await prisma.user.delete({ where: { id: userId } });

  await logAudit({
    userId: guard.auth.sub,
    action: 'delete_user',
    entity: 'user',
    entityId: userId,
    meta: { fullName: existing.fullName },
    ...requestMeta(request),
  });

  return NextResponse.json({ ok: true });
}
