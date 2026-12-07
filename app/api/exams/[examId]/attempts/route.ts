import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, submitExamAttemptSchema } from '@/lib/validation';
import { startAttempt, submitAttempt } from '@/lib/exams';

/**
 * POST /api/exams/[examId]/attempts — start or resume the caller's attempt (any authenticated user
 * who is a participant of the course the exam belongs to).
 */
export async function POST(request: NextRequest, context: { params: Promise<{ examId: string }> }) {
  const guard = authorize(request);
  if (!guard.ok) return guard.response;

  const { examId: raw } = await context.params;
  const examId = Number(raw);
  if (!Number.isInteger(examId) || examId <= 0) return errorResponse('شناسه آزمون نامعتبر است');

  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: { course: { include: { participants: { select: { userId: true } } } } },
  });
  if (!exam) return errorResponse('آزمون یافت نشد', 404);

  const isEnrolled = exam.course.participants.some((participant) => participant.userId === guard.auth.sub);
  const isPrivileged = guard.auth.roles.includes('SUPER_ADMIN') || guard.auth.permissions.includes('exams.manage');
  if (!isEnrolled && !isPrivileged) {
    return errorResponse('شما در این دوره ثبت‌نام نشده‌اید', 403);
  }

  const result = await startAttempt({ examId, userId: guard.auth.sub });
  if ('error' in result) return errorResponse(result.error, result.status);

  await logAudit({
    userId: guard.auth.sub,
    action: 'start_exam_attempt',
    entity: 'exam',
    entityId: examId,
    meta: { attemptId: result.attemptId, attemptNumber: result.attemptNumber },
    ...requestMeta(request),
  });

  return NextResponse.json({ item: result });
}

/**
 * PUT /api/exams/[examId]/attempts — submit the caller's answers and grade the attempt.
 *
 * The score is computed server-side from the stored correct answers; the client never sends a
 * score. This handler lives on the same route as POST (start) on purpose: Next.js collapses
 * `/attempts` and `/attempts/submit` into the same path segment, so a nested `submit/` folder is
 * shadowed by the parent route and never reached. Moving the submit handler here is what makes
 * participant submission actually work.
 */
export async function PUT(request: NextRequest, context: { params: Promise<{ examId: string }> }) {
  const guard = authorize(request);
  if (!guard.ok) return guard.response;

  const { examId: raw } = await context.params;
  const examId = Number(raw);
  if (!Number.isInteger(examId) || examId <= 0) return errorResponse('شناسه آزمون نامعتبر است');

  const parsed = parseBody(submitExamAttemptSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const attempt = await prisma.examAttempt.findUnique({ where: { id: parsed.data.attemptId } });
  if (!attempt) return errorResponse('تلاش آزمون یافت نشد', 404);
  if (attempt.userId !== guard.auth.sub) {
    return errorResponse('شما مجاز به ارسال این تلاش نیستید', 403);
  }
  if (attempt.examId !== examId) {
    return errorResponse('شناسه آزمون با تلاش ارسالی همخوان نیست', 400);
  }

  const answers = parsed.data.answers.map((answer) => ({
    questionId: answer.questionId,
    selected: answer.selected ?? [],
    ...(answer.text ? { text: answer.text } : {}),
  }));

  const result = await submitAttempt({
    attemptId: attempt.id,
    userId: guard.auth.sub,
    answers,
  });
  if ('error' in result) return errorResponse(result.error, result.status);

  await logAudit({
    userId: guard.auth.sub,
    action: 'submit_exam_attempt',
    entity: 'exam',
    entityId: examId,
    meta: { attemptId: attempt.id, awarded: result.awarded, total: result.total, timedOut: result.timedOut },
    ...requestMeta(request),
  });

  return NextResponse.json({ item: result });
}