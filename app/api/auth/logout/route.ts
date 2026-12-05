import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sha256, verifyAccessToken } from '@/lib/jwt';

/** POST /api/auth/logout — revoke the refresh token */
export async function POST(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  const token = authHeader?.replace('Bearer ', '');
  if (!token) return NextResponse.json({ error: 'احراز هویت لازم است' }, { status: 401 });

  const payload = verifyAccessToken(token);
  if (!payload) return NextResponse.json({ error: 'احراز هویت لازم است' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  if (body?.refreshToken) {
    const tokenHash = sha256(body.refreshToken);
    await prisma.refreshToken.updateMany({
      where: { userId: payload.sub, tokenHash },
      data: { revokedAt: new Date() },
    });
  }
  return NextResponse.json({ ok: true });
}
