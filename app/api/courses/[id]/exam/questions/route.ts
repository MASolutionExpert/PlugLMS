import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, examQuestionSchema } from '@/lib/validation';
import { getExamView } from '@/lib/exams';

async function examOfCourse(courseId: number) {
  return prisma.exam.findUnique({ where: { courseId } });
}

/** Renumber remaining questions into gapless 0..n-1 order after a delete. */
async function renumberQuestions(examId: number) {
  const remaining = await prisma.examQuestion.findMany({
    where: { examId },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { id: true, position: true },
  });
  for (const [index, q] of remaining.entries()) {
    if (q.position !== index) {
      await prisma.examQuestion.update({ where: { id: q.id }, data: { position: index } });
    }
  }
}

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
