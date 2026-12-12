import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse } from '@/lib/http';
import { getGradesRegister } from '@/lib/course-registers';

/**
 * GET /api/courses/[id]/grades — the grades register of one course (tab "نمرات").
 * Every person who took part in the exam, with the national ID and the score of their latest
 * attempt. Requires exams.view (or exams.manage, e.g. the examiner editing the exam).
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'exams.view', 'exams.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const register = await getGradesRegister(courseId);
  if (!register) return errorResponse('دوره یافت نشد', 404);

  return NextResponse.json({ item: register });
}
