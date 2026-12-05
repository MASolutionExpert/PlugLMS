import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, submitExamAttemptSchema } from '@/lib/validation';
import { submitAttempt } from '@/lib/exams';

/**
 * PUT /api/exams/[examId]/attempts — submit the caller's answers and grade the attempt.
 * The score is computed server-side from the stored correct answers; the client never sends a score.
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
    meta: { attemptId: attempt.id, awarded: result.awarded, total: result.total },
    ...requestMeta(request),
  });

  return NextResponse.json({ item: result });
}
