import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth-guard';
import { errorResponse } from '@/lib/http';
import { getAttendanceRegister } from '@/lib/course-registers';

/**
 * GET /api/courses/[id]/attendance — the attendance register of one course (tab "حضور غیاب").
 * Every enrolled participant, with the national ID, the present/absent state (from real webinar
 * events) and the presence duration. Requires attendance.view (or reports.export).
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'attendance.view', 'reports.export');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const register = await getAttendanceRegister(courseId);
  if (!register) return errorResponse('دوره یافت نشد', 404);

  return NextResponse.json({ item: register });
}
