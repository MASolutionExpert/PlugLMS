import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, createExamSchema, updateExamSchema } from '@/lib/validation';
import { getExamView, parseExamViewOptions } from '@/lib/exams';

/** PATCH /api/courses/[id]/exam — update the exam settings (exams.manage) */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'exams.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const parsed = parseBody(updateExamSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const exam = await prisma.exam.findUnique({ where: { courseId } });
  if (!exam) return errorResponse('برای این دوره آزمونی ساخته نشده است', 404);

  await prisma.exam.update({
    where: { id: exam.id },
    data: {
      title: parsed.data.title ?? undefined,
      description: parsed.data.description === '' ? null : parsed.data.description ?? undefined,
      status: parsed.data.status ?? undefined,
      durationSeconds: parsed.data.durationSeconds ?? undefined,
      maximumScore: parsed.data.maximumScore ?? undefined,
      attemptLimit: parsed.data.attemptLimit ?? undefined,
      timeLimitSeconds: parsed.data.timeLimitSeconds ?? undefined,
      shuffleQuestions: parsed.data.shuffleQuestions ?? undefined,
    },
  });

  await logAudit({
    userId: guard.auth.sub,
    action: 'update_exam',
    entity: 'exam',
    entityId: exam.id,
    meta: { courseId, changed: Object.keys(parsed.data) },
    ...requestMeta(request),
  });

  const page = parseExamViewOptions(request.nextUrl.searchParams);
  if (!page.ok) return errorResponse(page.message);
  const view = await getExamView(courseId, page.options);
  return NextResponse.json({ item: view });
}

/** GET /api/courses/[id]/exam — the exam of a course, with questions and results (exams.manage) */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'exams.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  // The questions and the attempts of the exam are paged: the client asks for one page of each
  // list and receives the cursor of the next page.
  const page = parseExamViewOptions(request.nextUrl.searchParams);
  if (!page.ok) return errorResponse(page.message);

  const exam = await getExamView(courseId, page.options);
  if (!exam) return errorResponse('برای این دوره آزمونی ساخته نشده است', 404);
  return NextResponse.json({ item: exam });
}

/** POST /api/courses/[id]/exam — create the exam for a course (exams.manage) */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'exams.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const parsed = parseBody(createExamSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const course = await prisma.course.findUnique({ where: { id: courseId } });
  if (!course) return errorResponse('دوره یافت نشد', 404);

  const existing = await prisma.exam.findUnique({ where: { courseId } });
  if (existing) return errorResponse('این دوره از قبل آزمون دارد', 409);

  const exam = await prisma.exam.create({
    data: {
      courseId,
      title: parsed.data.title,
      description: parsed.data.description || null,
      status: parsed.data.status ?? 'draft',
      durationSeconds: parsed.data.durationSeconds,
      maximumScore: parsed.data.maximumScore,
      attemptLimit: parsed.data.attemptLimit,
      timeLimitSeconds: parsed.data.timeLimitSeconds,
      shuffleQuestions: parsed.data.shuffleQuestions,
    },
  });
  // The relation lives on Exam.courseId; no back-reference column on courses.

  await logAudit({
    userId: guard.auth.sub,
    action: 'create_exam',
    entity: 'exam',
    entityId: exam.id,
    meta: { courseId, status: exam.status },
    ...requestMeta(request),
  });

  const page = parseExamViewOptions(request.nextUrl.searchParams);
  if (!page.ok) return errorResponse(page.message);
  const view = await getExamView(courseId, page.options);
  return NextResponse.json({ item: view }, { status: 201 });
}
