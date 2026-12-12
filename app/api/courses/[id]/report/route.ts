import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse } from '@/lib/http';
import { getCourseReport, REPORT_PAGE_DEFAULT, REPORT_PAGE_MAX } from '@/lib/reports';

/**
 * GET /api/courses/[id]/report — attendance + exam-score report for one course.
 * Visible to anyone who can view attendance or export reports (attendance.view / reports.export).
 *
 * `overview=1` serves only the aggregate summary (course, exam, totals) with no participant
 * rows — the course-page report tab uses it. Otherwise the rows are paged: `cursor` is the
 * participant id of the last row of the previous page and `limit` is capped at
 * {@link REPORT_PAGE_MAX}. The summary always describes the whole course.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'attendance.view', 'reports.export');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const overview = request.nextUrl.searchParams.get('overview') === '1';

  const rawCursor = request.nextUrl.searchParams.get('cursor') ?? '';
  const cursor = rawCursor ? Number(rawCursor) : null;
  if (cursor !== null && (!Number.isInteger(cursor) || cursor <= 0)) {
    return errorResponse('پارامتر صفحه نامعتبر است');
  }
  const rawLimit = Number(request.nextUrl.searchParams.get('limit') ?? REPORT_PAGE_DEFAULT);
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.trunc(rawLimit), REPORT_PAGE_MAX)
      : REPORT_PAGE_DEFAULT;

  const report = await getCourseReport(courseId, { cursor, limit, overview });
  if (!report) return errorResponse('دوره یافت نشد', 404);

  return NextResponse.json({ item: report });
}
