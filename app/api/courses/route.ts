import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { createCourseSchema, parseBody } from '@/lib/validation';
import { provisionCourseRoom } from '@/lib/course-room';

/** GET /api/courses — list courses (courses.view or courses.manage) */
export async function GET(request: NextRequest) {
  const guard = authorize(request, 'courses.view', 'courses.manage');
  if (!guard.ok) return guard.response;

  const courses = await prisma.course.findMany({
    orderBy: { createdAt: 'desc' },
    include: { _count: { select: { participants: true } } },
  });

  return NextResponse.json({
    items: courses.map((course) => ({
      id: course.id,
      title: course.title,
      description: course.description,
      status: course.status,
      roomId: course.roomId,
      roomReady: course.roomReady,
      maxParticipants: course.maxParticipants,
      startsAt: course.startsAt,
      endsAt: course.endsAt,
      participants: course._count.participants,
      createdAt: course.createdAt,
    })),
  });
}

/** POST /api/courses — create a course and provision its real webinar room (courses.manage) */
export async function POST(request: NextRequest) {
  const guard = authorize(request, 'courses.manage');
  if (!guard.ok) return guard.response;

  const parsed = parseBody(createCourseSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const course = await prisma.course.create({
    data: {
      title: parsed.data.title,
      description: parsed.data.description || null,
      maxParticipants: parsed.data.maxParticipants,
      startsAt: parsed.data.startsAt ? new Date(parsed.data.startsAt) : null,
      endsAt: parsed.data.endsAt ? new Date(parsed.data.endsAt) : null,
      createdBy: guard.auth.sub,
    },
  });

  const room = await provisionCourseRoom({
    courseId: course.id,
    title: course.title,
    maxParticipants: course.maxParticipants,
  });

  await logAudit({
    userId: guard.auth.sub,
    action: 'create_course',
    entity: 'course',
    entityId: course.id,
    meta: { roomReady: room.ok },
    ...requestMeta(request),
  });

  return NextResponse.json({ id: course.id, room }, { status: 201 });
}
