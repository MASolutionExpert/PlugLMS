import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse } from '@/lib/http';
import { getCourseReport } from '@/lib/reports';

/**
 * GET /api/courses/[id]/report — attendance + exam-score report for one course.
 * Visible to anyone who can view attendance or export reports (attendance.view / reports.export).
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'attendance.view', 'reports.export');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const report = await getCourseReport(courseId);
  if (!report) return errorResponse('دوره یافت نشد', 404);

  return NextResponse.json({ item: report });
}
