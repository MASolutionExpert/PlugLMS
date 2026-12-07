import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { getFullCourseReport } from '@/lib/reports';
import { buildReportCsv, reportFileName } from '@/lib/report-csv';
import { buildReportXlsx, reportXlsxFileName } from '@/lib/report-xlsx';

/**
 * GET /api/courses/[id]/report/export — download the course report.
 * Requires the reports.export permission. The default format is CSV (RFC 4180, UTF-8 BOM); the
 * `format=xlsx` query parameter returns a native .xlsx workbook.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'reports.export');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const format = (request.nextUrl.searchParams.get('format') || 'csv').toLowerCase();
  if (format !== 'csv' && format !== 'xlsx') {
    return errorResponse('قالب خروجی فقط CSV یا XLSX است', 400);
  }

  // The export always contains every participant of the course, not only the first page.
  const report = await getFullCourseReport(courseId);
  if (!report) return errorResponse('دوره یافت نشد', 404);

  await logAudit({
    userId: guard.auth.sub,
    action: 'export_course_report',
    entity: 'course',
    entityId: courseId,
    meta: { rows: report.rows.length, format },
    ...requestMeta(request),
  });

  if (format === 'xlsx') {
    const buffer = buildReportXlsx(report);
    const body = new Uint8Array(buffer);
    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${reportXlsxFileName(courseId)}"`,
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'no-store',
      },
    });
  }

  const csv = buildReportCsv(report);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${reportFileName(courseId)}"`,
      'Cache-Control': 'no-store',
    },
  });
}
