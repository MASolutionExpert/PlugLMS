import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { inspectRefreshToken, sha256 } from '@/lib/jwt';
import { AUTH_ERROR_CODES } from '@/lib/auth-codes';
import { issueTokens } from '@/lib/auth';

/** POST /api/auth/refresh — rotate the refresh token and issue a new pair */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const refreshToken = typeof body?.refreshToken === 'string' ? body.refreshToken : '';

  const inspection = inspectRefreshToken(refreshToken);
  if (!inspection.ok) {
    if (inspection.reason === 'expired') {
      return NextResponse.json(
        { error: 'توکن تازه‌سازی منقضی شده است', code: AUTH_ERROR_CODES.TOKEN_EXPIRED },
        { status: 401 },
      );
    }
    return NextResponse.json(
      { error: 'توکن تازه‌سازی نامعتبر است', code: AUTH_ERROR_CODES.UNAUTHORIZED },
      { status: 401 },
    );
  }
  const payload = inspection.payload;

  const tokenHash = sha256(refreshToken);
  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash } });
  if (!stored || stored.revokedAt) {
    return NextResponse.json(
      { error: 'توکن تازه‌سازی لغو شده است', code: AUTH_ERROR_CODES.UNAUTHORIZED },
      { status: 401 },
    );
  }
  if (stored.expiresAt.getTime() < Date.now()) {
    return NextResponse.json(
      { error: 'توکن تازه‌سازی منقضی شده است', code: AUTH_ERROR_CODES.TOKEN_EXPIRED },
      { status: 401 },
    );
  }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.isActive) {
    return NextResponse.json(
      { error: 'حساب فعال نیست', code: AUTH_ERROR_CODES.ACCOUNT_INACTIVE },
      { status: 401 },
    );
  }

  // Rotation: revoke the old token before issuing a new one.
  await prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
  return NextResponse.json(await issueTokens(user.id));
}
