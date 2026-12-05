import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { startAttempt } from '@/lib/exams';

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
