import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { getGradesRegister } from '@/lib/course-registers';
import { buildGradesCsv, buildGradesXlsx, gradesFileName, gradesXlsxFileName } from '@/lib/grades-export';

/**
 * GET /api/courses/[id]/grades/export — download the grades register.
 * Requires the reports.export permission. The default format is CSV (RFC 4180, UTF-8 BOM); the
 * `format=xlsx` query parameter returns a native .xlsx workbook. The export always contains every
 * participant who took the exam.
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

  const register = await getGradesRegister(courseId);
  if (!register) return errorResponse('دوره یافت نشد', 404);

  await logAudit({
    userId: guard.auth.sub,
    action: 'export_course_grades',
    entity: 'course',
    entityId: courseId,
    meta: { rows: register.rows.length, format },
    ...requestMeta(request),
  });

  if (format === 'xlsx') {
    const buffer = buildGradesXlsx(register.rows);
    const body = new Uint8Array(buffer);
    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${gradesXlsxFileName(courseId)}"`,
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'no-store',
      },
    });
  }

  const csv = buildGradesCsv(register.rows);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${gradesFileName(courseId)}"`,
      'Cache-Control': 'no-store',
    },
  });
}
