import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, examQuestionSchema } from '@/lib/validation';
import { getExamView, parseExamViewOptions, updateExamQuestion } from '@/lib/exams';

/** The exam of a course must exist before questions can be authored. */
async function examOfCourse(courseId: number) {
  return prisma.exam.findUnique({ where: { courseId } });
}

/**
 * Questions are never hard-deleted: a deleted question is archived (`archivedAt`) so the attempts
 * that already saw it keep their answers and their snapshot stays valid. The positions of the
 * remaining questions are left untouched, so an attempt is never scored against a different order.
 */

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

  // The next position continues after the highest existing one (archived questions included), so a
  // new question can never collide with the unique (examId, position) constraint.
  const highest = await prisma.examQuestion.aggregate({
    where: { examId: exam.id },
    _max: { position: true },
  });
  const created = await prisma.examQuestion.create({
    data: {
      examId: exam.id,
      position: (highest._max.position ?? -1) + 1,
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

  const page = parseExamViewOptions(request.nextUrl.searchParams);
  if (!page.ok) return errorResponse(page.message);
  const view = await getExamView(courseId, page.options);
  return NextResponse.json({ item: view }, { status: 201 });
}

/** GET /api/courses/[id]/exam/questions — list questions of the course exam (exams.manage) */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'exams.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  // The active and the archived questions are paged separately; the response carries the cursor of
  // the next page of each list.
  const page = parseExamViewOptions(request.nextUrl.searchParams);
  if (!page.ok) return errorResponse(page.message);

  const exam = await getExamView(courseId, page.options);
  if (!exam) return errorResponse('برای این دوره آزمونی ساخته نشده است', 404);
  return NextResponse.json({
    items: exam.questions,
    archived: exam.archivedQuestions,
    questionsPage: exam.questionsPage,
    archivedQuestionsPage: exam.archivedQuestionsPage,
  });
}

/** PATCH /api/courses/[id]/exam/questions?questionId=... — edit a question or its key (exams.manage) */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'exams.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const raw = request.nextUrl.searchParams.get('questionId') ?? '';
  const questionId = Number(raw);
  if (!Number.isInteger(questionId) || questionId <= 0) return errorResponse('شناسه سؤال نامعتبر است');

  const result = await updateExamQuestion(courseId, questionId, await request.json().catch(() => null));
  if (!result.ok) return errorResponse(result.message, result.status);

  await logAudit({
    userId: guard.auth.sub,
    action: 'update_exam_question',
    entity: 'exam',
    entityId: result.examId,
    meta: { courseId, questionId, type: result.question.type },
    ...requestMeta(request),
  });

  return NextResponse.json({ item: result.question });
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
  if (question.archivedAt) return errorResponse('این سؤال قبلاً بایگانی شده است', 409);

  // Archive instead of delete: attempts that already saw the question keep their answers and their
  // snapshot order, and the question no longer appears in new attempts.
  await prisma.examQuestion.update({
    where: { id: questionId },
    data: { archivedAt: new Date(), updatedAt: new Date() },
  });

  await logAudit({
    userId: guard.auth.sub,
    action: 'archive_exam_question',
    entity: 'exam',
    entityId: exam.id,
    meta: { courseId, questionId, archived: true },
    ...requestMeta(request),
  });

  const page = parseExamViewOptions(request.nextUrl.searchParams);
  if (!page.ok) return errorResponse(page.message);
  const view = await getExamView(courseId, page.options);
  return NextResponse.json({ item: view });
}
