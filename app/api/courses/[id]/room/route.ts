import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { provisionCourseRoom } from '@/lib/course-room';

/** POST /api/courses/[id]/room — (re)provision the webinar room (courses.manage) */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const course = await prisma.course.findUnique({ where: { id: courseId } });
  if (!course) return errorResponse('دوره یافت نشد', 404);

  const room = await provisionCourseRoom({
    courseId: course.id,
    title: course.title,
    maxParticipants: course.maxParticipants,
    roomId: course.roomId,
  });

  await logAudit({
    userId: guard.auth.sub,
    action: 'provision_course_room',
    entity: 'course',
    entityId: courseId,
    meta: { roomReady: room.ok },
    ...requestMeta(request),
  });

  return NextResponse.json({ room });
}
