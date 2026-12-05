import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';

/** GET /api/me/courses — the caller's own courses (scoped by the token id, never a client id) */
export async function GET(request: NextRequest) {
  const guard = authorize(request);
  if (!guard.ok) return guard.response;

  const courses = await prisma.course.findMany({
    where: { participants: { some: { userId: guard.auth.sub } } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      title: true,
      description: true,
      status: true,
      startsAt: true,
      endsAt: true,
    },
  });

  return NextResponse.json({
    items: courses.map((course) => ({
      id: course.id,
      title: course.title,
      description: course.description,
      status: course.status,
      startsAt: course.startsAt,
      endsAt: course.endsAt,
      canJoin: course.status === 'active',
    })),
  });
}
