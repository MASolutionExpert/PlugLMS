import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, duplicateCourseSchema } from '@/lib/validation';
import { duplicateCourse } from '@/lib/course-duplicate';
import { provisionCourseRoom } from '@/lib/course-room';

/**
 * POST /api/courses/[id]/duplicate — copy a course and its exam as a template (courses.manage).
 *
 * The copy is created in one transaction (course + exam + active questions with their options)
 * and its webinar room is provisioned through the same path a fresh course uses, with the same
 * answer shape as POST /api/courses: the room outcome rides along so the UI can warn when the
 * webinar settings are incomplete. Participants, join links, attendance and attempts are never
 * copied — the duplicate starts with an empty roster and a draft exam.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const parsed = parseBody(duplicateCourseSchema, await request.json().catch(() => ({})));
  if (!parsed.ok) return errorResponse(parsed.message);

  const outcome = await duplicateCourse({
    sourceCourseId: courseId,
    createdBy: guard.auth.sub,
    title: parsed.data.title,
    maxParticipants: parsed.data.maxParticipants,
    startsAt: parsed.data.startsAt,
    endsAt: parsed.data.endsAt,
  });
  if (!outcome) return errorResponse('دوره یافت نشد', 404);

  const room = await provisionCourseRoom({
    courseId: outcome.courseId,
    title: outcome.title,
    maxParticipants: parsed.data.maxParticipants ?? 0,
  });

  await logAudit({
    userId: guard.auth.sub,
    action: 'duplicate_course',
    entity: 'course',
    entityId: outcome.courseId,
    meta: {
      sourceCourseId: courseId,
      examCopied: outcome.examCopied,
      questionsCopied: outcome.questionsCopied,
    },
    ...requestMeta(request),
  });

  return NextResponse.json(
    {
      id: outcome.courseId,
      title: outcome.title,
      examCopied: outcome.examCopied,
      questionsCopied: outcome.questionsCopied,
      room: { ok: room.ok, message: room.message },
    },
    { status: 201 },
  );
}
