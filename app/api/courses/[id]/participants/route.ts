import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { addParticipantsSchema, parseBody } from '@/lib/validation';
import { parsePhoneList } from '@/lib/phone-import';
import { makeAccessToken } from '@/lib/courses';
import { displayPhone, isValidIranMobile, normalizePhone } from '@/lib/shared';

/** POST /api/courses/[id]/participants — import participants by phone (participants.manage) */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'participants.manage', 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const course = await prisma.course.findUnique({ where: { id: courseId } });
  if (!course) return errorResponse('دوره یافت نشد', 404);

  const parsed = parseBody(addParticipantsSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const { valid, invalid, duplicates } = parsePhoneList(parsed.data.text);
  if (valid.length === 0) {
    return errorResponse('شماره موبایل معتبری در فهرست یافت نشد');
  }

  const participantRole = await prisma.role.findUnique({ where: { name: 'PARTICIPANT' } });
  let added = 0;
  let alreadyInCourse = 0;
  let usersCreated = 0;

  for (const phone of valid) {
    let user = await prisma.user.findUnique({ where: { phone } });
    if (!user) {
      user = await prisma.user.create({
        data: {
          fullName: displayPhone(phone),
          phone,
          isActive: true,
          roles: participantRole ? { create: [{ role: { connect: { id: participantRole.id } } }] } : undefined,
        },
      });
      usersCreated += 1;
    }

    const membership = await prisma.courseParticipant.findUnique({
      where: { courseId_userId: { courseId, userId: user.id } },
    });
    if (membership) {
      alreadyInCourse += 1;
    } else {
      await prisma.courseParticipant.create({ data: { courseId, userId: user.id } });
      added += 1;
    }

    // One access link per phone per course; re-importing keeps the existing link valid.
    await prisma.courseAccessToken.upsert({
      where: { courseId_phone: { courseId, phone } },
      update: {},
      create: { courseId, phone, token: makeAccessToken() },
    });
  }

  await logAudit({
    userId: guard.auth.sub,
    action: 'import_participants',
    entity: 'course',
    entityId: courseId,
    meta: { added, alreadyInCourse, usersCreated, invalid: invalid.length, duplicates },
    ...requestMeta(request),
  });

  return NextResponse.json({
    added,
    alreadyInCourse,
    usersCreated,
    duplicates,
    invalid,
    total: valid.length,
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
