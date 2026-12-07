import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/**
 * GET /api/health — readiness probe.
 *
 * The endpoint is database-aware: when the database cannot be reached the service is not able to
 * serve any request, so the answer is `503` with `status: 'error'`. Answering `200` while the
 * database is down would let a load balancer keep routing traffic to a broken instance.
 */
export async function GET() {
  let db: 'up' | 'down' = 'down';
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = 'up';
  } catch {
    db = 'down';
  }

  const healthy = db === 'up';
  return NextResponse.json(
    { status: healthy ? 'ok' : 'error', db, time: new Date().toISOString() },
    { status: healthy ? 200 : 503 },
  );
}
