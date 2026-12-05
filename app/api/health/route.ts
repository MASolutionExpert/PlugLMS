import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

/** GET /api/health — liveness probe */
export async function GET() {
  let db = 'down';
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = 'up';
  } catch {
    db = 'down';
  }
  return NextResponse.json({ status: 'ok', db, time: new Date().toISOString() });
}
