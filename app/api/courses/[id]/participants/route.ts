import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { addParticipantsSchema, parseBody } from '@/lib/validation';
import { parsePhoneList } from '@/lib/phone-import';
import { displayPhone, isValidIranMobile, normalizePhone } from '@/lib/shared';
import { importCourseRoster, RosterEntryInput } from '@/lib/course-participants';

/**
 * POST /api/courses/[id]/participants — import participants (participants.manage).
 *
 * Two body shapes share one write path (lib/course-participants.ts):
 * - { text }: legacy pasted phone list — placeholders names, no national ID.
 * - { entries: [{ phone, fullName, nationalId }] }: the single-participant popup and the Excel
 *   bulk import. Names and national IDs are validated and stored, existing users are enriched.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'participants.manage', 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
  if (!course) return errorResponse('دوره یافت نشد', 404);

  const parsed = parseBody(addParticipantsSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  let entries: RosterEntryInput[];
  let legacyInvalid: string[] = [];
  let legacyDuplicates = 0;
  if ('text' in parsed.data) {
    const list = parsePhoneList(parsed.data.text);
    legacyInvalid = list.invalid;
    legacyDuplicates = list.duplicates;
    entries = list.valid.map((phone) => ({ phone, fullName: displayPhone(phone) }));
  } else {
    entries = parsed.data.entries.map((entry) => ({
      phone: entry.phone,
      fullName: entry.fullName || undefined,
      nationalId: entry.nationalId || undefined,
    }));
  }

  let outcome;
  try {
    // One transaction writes the whole roster: user, role, course membership and the access
    // link — either everything lands or nothing does.
    outcome = await importCourseRoster(courseId, entries);
  } catch (error) {
    console.error('[participants] import failed', { courseId, error });
    return errorResponse('ایمپورت شرکت‌کنندگان ناموفق بود؛ هیچ تغییری ذخیره نشد', 500);
  }

  const invalidCount = legacyInvalid.length + outcome.errors.length;
  if (outcome.valid === 0 && invalidCount > 0 && outcome.added === 0) {
    return errorResponse(
      outcome.errors[0]?.reason ?? 'شماره موبایل معتبری در فهرست یافت نشد',
    );
  }

  await logAudit({
    userId: guard.auth.sub,
    action: 'import_participants',
    entity: 'course',
    entityId: courseId,
    meta: {
      added: outcome.added,
      alreadyInCourse: outcome.alreadyInCourse,
      usersCreated: outcome.usersCreated,
      usersEnriched: outcome.usersEnriched,
      invalid: invalidCount,
      duplicates: legacyDuplicates + outcome.duplicates,
    },
    ...requestMeta(request),
  });

  return NextResponse.json({
    added: outcome.added,
    alreadyInCourse: outcome.alreadyInCourse,
    usersCreated: outcome.usersCreated,
    usersEnriched: outcome.usersEnriched,
    duplicates: legacyDuplicates + outcome.duplicates,
    invalid: legacyInvalid,
    rowErrors: outcome.errors,
    total: outcome.valid,
  });
}

/** DELETE /api/courses/[id]/participants?phone=... — remove a participant and their link */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'participants.manage', 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const rawPhone = request.nextUrl.searchParams.get('phone') ?? '';
  const phone = normalizePhone(rawPhone);
  if (!isValidIranMobile(phone)) return errorResponse('شماره موبایل نامعتبر است');

  const user = await prisma.user.findUnique({ where: { phone } });
  if (!user) return errorResponse('کاربر یافت نشد', 404);

  const removed = await prisma.courseParticipant.deleteMany({ where: { courseId, userId: user.id } });
  if (removed.count === 0) return errorResponse('این کاربر در این دوره ثبت نشده است', 404);

  await prisma.courseAccessToken.deleteMany({ where: { courseId, phone } });

  await logAudit({
    userId: guard.auth.sub,
    action: 'remove_participant',
    entity: 'course',
    entityId: courseId,
    meta: { userId: user.id },
    ...requestMeta(request),
  });

  return NextResponse.json({ ok: true });
}
