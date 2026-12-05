import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, updateUserSchema } from '@/lib/validation';

/** PATCH /api/users/[id] — update name, status, roles or password (users.manage only) */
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

  const isSelf = guard.auth.sub === userId;
  if (isSelf && parsed.data.isActive === false) {
    return errorResponse('نمی‌توانید حساب خودتان را غیرفعال کنید');
  }

  if (parsed.data.username) {
    const taken = await prisma.user.findFirst({ where: { username: parsed.data.username, id: { not: userId } } });
    if (taken) return errorResponse('این نام کاربری قبلاً استفاده شده است', 409);
  }

  let roles = null;
  if (parsed.data.roleNames) {
    roles = await prisma.role.findMany({ where: { name: { in: parsed.data.roleNames } } });
    if (roles.length !== parsed.data.roleNames.length) return errorResponse('نقش انتخاب‌شده معتبر نیست');

    const currentIsSuperAdmin = existing.roles.some((r) => r.role.name === 'SUPER_ADMIN');
    if (isSelf && currentIsSuperAdmin) {
      return errorResponse('نمی‌توانید نقش‌های حساب خودتان را تغییر دهید');
    }
  }

  const passwordHash = parsed.data.password ? await bcrypt.hash(parsed.data.password, 10) : undefined;

  await prisma.user.update({
    where: { id: userId },
    data: {
      fullName: parsed.data.fullName,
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
