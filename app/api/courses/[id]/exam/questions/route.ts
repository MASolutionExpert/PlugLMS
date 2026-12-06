import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, examQuestionSchema } from '@/lib/validation';
import { getExamView } from '@/lib/exams';

/** The exam of a course must exist before questions can be authored. */
async function examOfCourse(courseId: number) {
  return prisma.exam.findUnique({ where: { courseId } });
}

/**
 * Renumber the remaining questions of an exam into a gapless 0..n-1 order after a delete, so the
 * `@@unique([examId, position])` constraint can never be violated by the next added question
 * (the create path uses `count` as the next position). Updates run in ascending order so each
 * target position is already free. The writes are batched into one transaction so renumbering an
 * n-question exam costs one round-trip instead of n.
 */
async function renumberQuestions(examId: number) {
  const remaining = await prisma.examQuestion.findMany({
    where: { examId },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { id: true, position: true },
  });
  const moves = remaining
    .map((question, index) => ({ id: question.id, position: index }))
    .filter((move, index) => remaining[index].position !== index);
  if (moves.length === 0) return;
  await prisma.$transaction(
    moves.map((move) => prisma.examQuestion.update({ where: { id: move.id }, data: { position: move.position } })),
  );
}

/** POST /api/courses/[id]/exam/questions — add a question to the course exam (exams.manage) */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'exams.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const exam = await examOfCourse(courseId);
  if (!exam) return errorResponse('برای این دوره آزمونی ساخته نشده است', 404);

  const parsed = parseBody(examQuestionSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const count = await prisma.examQuestion.count({ where: { examId: exam.id } });
  const created = await prisma.examQuestion.create({
    data: {
      examId: exam.id,
      position: count,
      prompt: parsed.data.prompt,
      type: parsed.data.type,
      score: parsed.data.score,
      reference: parsed.data.type === 'short_text' ? parsed.data.reference ?? null : null,
      explanation: parsed.data.explanation || null,
      options: {
        create: (parsed.data.options ?? []).map((option, index) => ({
          label: option.label,
          isCorrect: option.isCorrect,
          position: index,
        })),
      },
    },
  });

  await logAudit({
    userId: guard.auth.sub,
    action: 'create_exam_question',
    entity: 'exam',
    entityId: exam.id,
    meta: { courseId, questionId: created.id, type: created.type },
    ...requestMeta(request),
  });

  const view = await getExamView(courseId);
  return NextResponse.json({ item: view }, { status: 201 });
}

/** GET /api/courses/[id]/exam/questions — list questions of the course exam (exams.manage) */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'exams.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const exam = await getExamView(courseId);
  if (!exam) return errorResponse('برای این دوره آزمونی ساخته نشده است', 404);
  return NextResponse.json({ items: exam.questions });
}

/** DELETE /api/courses/[id]/exam/questions?questionId=... — remove a question (exams.manage) */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'exams.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const exam = await examOfCourse(courseId);
  if (!exam) return errorResponse('برای این دوره آزمونی ساخته نشده است', 404);

  const raw = request.nextUrl.searchParams.get('questionId') ?? '';
  const questionId = Number(raw);
  if (!Number.isInteger(questionId) || questionId <= 0) return errorResponse('شناسه سؤال نامعتبر است');

  const question = await prisma.examQuestion.findUnique({ where: { id: questionId } });
  if (!question || question.examId !== exam.id) return errorResponse('سؤال یافت نشد', 404);

  await prisma.examQuestion.delete({ where: { id: questionId } });
  await renumberQuestions(exam.id);

  await logAudit({
    userId: guard.auth.sub,
    action: 'delete_exam_question',
    entity: 'exam',
    entityId: exam.id,
    meta: { courseId, questionId },
    ...requestMeta(request),
  });

  const view = await getExamView(courseId);
  return NextResponse.json({ item: view });
}
