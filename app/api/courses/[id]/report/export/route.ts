import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { getCourseReport } from '@/lib/reports';
import { buildReportCsv, reportFileName } from '@/lib/report-csv';

/**
 * GET /api/courses/[id]/report/export — download the course report as a CSV file.
 * Requires the reports.export permission. The CSV is a real delimited file (RFC 4180, UTF-8 BOM)
 * that Excel opens directly; a native .xlsx writer is deferred to the cleanup phase.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'reports.export');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const report = await getCourseReport(courseId);
  if (!report) return errorResponse('دوره یافت نشد', 404);

  const csv = buildReportCsv(report);
  await logAudit({
    userId: guard.auth.sub,
    action: 'export_course_report',
    entity: 'course',
    entityId: courseId,
    meta: { rows: report.rows.length, format: 'csv' },
    ...requestMeta(request),
  });

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${reportFileName(courseId)}"`,
      'Cache-Control': 'no-store',
    },
  });
}
