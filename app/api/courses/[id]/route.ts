import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize, hasPermission } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, updateCourseSchema } from '@/lib/validation';
import { provisionCourseRoom } from '@/lib/course-room';

/** GET /api/courses/[id] — course detail; participant links only for those who can manage them */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'courses.view', 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const course = await prisma.course.findUnique({
    where: { id: courseId },
    include: {
      participants: { include: { user: true }, orderBy: { addedAt: 'asc' } },
      accessTokens: true,
    },
  });
  if (!course) return errorResponse('دوره یافت نشد', 404);

  const canManageParticipants = hasPermission(guard.auth, 'participants.manage');
  const tokensByPhone = new Map(course.accessTokens.map((token) => [token.phone, token]));

  return NextResponse.json({
    item: {
      id: course.id,
      title: course.title,
      description: course.description,
      status: course.status,
      roomId: course.roomId,
      roomReady: course.roomReady,
      maxParticipants: course.maxParticipants,
      startsAt: course.startsAt,
      endsAt: course.endsAt,
      participants: course.participants.map((participant) => ({
        userId: participant.userId,
        fullName: participant.user.fullName,
        phone: participant.user.phone,
        addedAt: participant.addedAt,
        linkToken: canManageParticipants ? tokensByPhone.get(participant.user.phone)?.token ?? null : undefined,
      })),
    },
  });
}

/** PATCH /api/courses/[id] — update details/status, provisioning the room when needed (courses.manage) */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const parsed = parseBody(updateCourseSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const existing = await prisma.course.findUnique({ where: { id: courseId } });
  if (!existing) return errorResponse('دوره یافت نشد', 404);

  const course = await prisma.course.update({
    where: { id: courseId },
    data: {
      title: parsed.data.title,
      description: parsed.data.description,
      status: parsed.data.status,
      maxParticipants: parsed.data.maxParticipants,
      startsAt: parsed.data.startsAt ? new Date(parsed.data.startsAt) : undefined,
      endsAt: parsed.data.endsAt ? new Date(parsed.data.endsAt) : undefined,
    },
  });

  let room = null;
  const shouldProvision = parsed.data.status === 'active' || !course.roomReady;
  if (shouldProvision) {
    room = await provisionCourseRoom({
      courseId: course.id,
      title: course.title,
      maxParticipants: course.maxParticipants,
      roomId: course.roomId,
    });
  }

  await logAudit({
    userId: guard.auth.sub,
    action: 'update_course',
    entity: 'course',
    entityId: course.id,
    meta: { changed: Object.keys(parsed.data), roomReady: room ? room.ok : course.roomReady },
    ...requestMeta(request),
  });

  return NextResponse.json({ ok: true, room });
}
