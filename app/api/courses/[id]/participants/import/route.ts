import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { ROSTER_MAX_ROWS, parseRosterWorkbook } from '@/lib/excel-roster';
import { importCourseRoster } from '@/lib/course-participants';

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB — an operator roster never needs more

/**
 * POST /api/courses/[id]/participants/import — bulk participant import from an Excel file
 * (participants.manage / courses.manage). Columns, left to right: phone, national ID, full name.
 * The file must be .xlsx; everything is validated before the single write transaction, and
 * per-row failures are reported back so the operator can fix the sheet.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'participants.manage', 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
  if (!course) return errorResponse('دوره یافت نشد', 404);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorResponse('فایل ارسال‌شده معتبر نیست');
  }
  const file = form.get('file');
  if (!(file instanceof File)) return errorResponse('فایل اکسل لازم است');
  if (file.size === 0) return errorResponse('فایل اکسل خالی است');
  if (file.size > MAX_FILE_BYTES) return errorResponse('حجم فایل باید حداکثر ۵ مگابایت باشد');
  const name = file.name.toLowerCase();
  if (!name.endsWith('.xlsx')) {
    return errorResponse('فقط فایل اکسل با پسوند xlsx. پذیرفته می‌شود');
  }

  let parsed;
  try {
    parsed = await parseRosterWorkbook(Buffer.from(await file.arrayBuffer()));
  } catch (error) {
    console.error('[participants:import] unreadable workbook', { courseId, error });
    return errorResponse('فایل اکسل قابل خواندن نیست');
  }

  if (parsed.entries.length === 0) {
    return errorResponse('هیچ ردیف معتبری در فایل یافت نشد؛ ستون‌ها: شماره، کد ملی، نام نام خانوادگی');
  }

  let outcome;
  try {
    outcome = await importCourseRoster(courseId, parsed.entries);
  } catch (error) {
    console.error('[participants:import] failed', { courseId, error });
    return errorResponse('ثبت گروهی شرکت‌کنندگان ناموفق بود؛ هیچ تغییری ذخیره نشد', 500);
  }

  const rowErrors = [
    ...parsed.malformed.map((row) => ({ row, reason: 'ردیف قابل خواندن نیست؛ سه ستون لازم است: شماره، کد ملی، نام' })),
    ...outcome.errors,
  ];

  await logAudit({
    userId: guard.auth.sub,
    action: 'import_participants_excel',
    entity: 'course',
    entityId: courseId,
    meta: {
      added: outcome.added,
      alreadyInCourse: outcome.alreadyInCourse,
      usersCreated: outcome.usersCreated,
      usersEnriched: outcome.usersEnriched,
      invalid: rowErrors.length,
      duplicates: outcome.duplicates,
      fileName: file.name,
    },
    ...requestMeta(request),
  });

  return NextResponse.json({
    added: outcome.added,
    alreadyInCourse: outcome.alreadyInCourse,
    usersCreated: outcome.usersCreated,
    usersEnriched: outcome.usersEnriched,
    duplicates: outcome.duplicates,
    rowErrors,
    total: outcome.valid,
  });
}
