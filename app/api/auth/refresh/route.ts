import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyRefreshToken, sha256 } from '@/lib/jwt';
import { issueTokens } from '@/lib/auth';

/** POST /api/auth/refresh — rotate the refresh token and issue a new pair */
export async function POST(request: NextRequest) {
  const { refreshToken } = await request.json();

  const payload = verifyRefreshToken(refreshToken);
  if (!payload) return NextResponse.json({ error: 'توکن تازه‌سازی نامعتبر است' }, { status: 401 });

  const tokenHash = sha256(refreshToken);
  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash } });
  if (!stored || stored.revokedAt || stored.expiresAt.getTime() < Date.now()) {
    return NextResponse.json({ error: 'توکن تازه‌سازی منقضی یا لغو شده است' }, { status: 401 });
  }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.isActive) {
    return NextResponse.json({ error: 'حساب فعال نیست' }, { status: 401 });
  }

  // Rotation: revoke the old token before issuing a new one.
  await prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
  return NextResponse.json(await issueTokens(user.id));
}
