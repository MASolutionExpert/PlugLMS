import { prisma } from './prisma';
import { signAccessToken, signRefreshToken, sha256 } from './jwt';

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  user: {
    id: number;
    fullName: string;
    phone: string;
    roles: string[];
    permissions: string[];
  };
}

/**
 * Issue a fresh access + refresh token pair for a user and persist the
 * hashed refresh token so it can later be revoked.
 */
export async function issueTokens(userId: number): Promise<AuthResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      roles: { include: { role: { include: { rolePermissions: { include: { permission: true } } } } } },
    },
  });
  if (!user) throw new Error('User not found');

  const roles = user.roles.map((r) => r.role.name);
  const permissions = [
    ...new Set(user.roles.flatMap((r) => r.role.rolePermissions.map((p) => p.permission.name))),
  ];

  const accessToken = signAccessToken({ sub: user.id, phone: user.phone, roles, permissions });
  const refreshToken = signRefreshToken(user.id);

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
    },
  });

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

  return {
    accessToken,
    refreshToken,
    user: { id: user.id, fullName: user.fullName, phone: user.phone, roles, permissions },
  };
}
