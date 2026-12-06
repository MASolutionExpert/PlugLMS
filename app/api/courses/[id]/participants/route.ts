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

  // Load everything the loop needs in two queries, then write in a single transaction. The old
  // version issued one SELECT + up to three writes per phone, which multiplied latency by the size
  // of a pasted Excel column.
  const phones = valid;
  const existingUsers = await prisma.user.findMany({ where: { phone: { in: phones } } });
  const userByPhone = new Map(existingUsers.map((user) => [user.phone, user]));

  const missingPhones = phones.filter((phone) => !userByPhone.has(phone));
  const createdUsers = missingPhones.length > 0
    ? await prisma.$transaction(
        missingPhones.map((phone) => prisma.user.create({
          data: {
            fullName: displayPhone(phone),
            phone,
            isActive: true,
            roles: participantRole ? { create: [{ role: { connect: { id: participantRole.id } } }] } : undefined,
          },
        })),
      )
    : [];
  for (const user of createdUsers) userByPhone.set(user.phone, user);
  usersCreated = createdUsers.length;

  const memberships = await prisma.courseParticipant.findMany({
    where: { courseId, userId: { in: [...userByPhone.values()].map((user) => user.id) } },
  });
  const memberUserIds = new Set(memberships.map((membership) => membership.userId));

  const accessWrites: Array<{ phone: string; token: string }> = [];
  for (const phone of phones) {
    const user = userByPhone.get(phone);
    if (!user) continue;
    if (memberUserIds.has(user.id)) {
      alreadyInCourse += 1;
    } else {
      memberUserIds.add(user.id);
      added += 1;
    }
    // One access link per phone per course; re-importing keeps the existing link valid.
    accessWrites.push({ phone, token: makeAccessToken() });
  }

  await prisma.$transaction([
    ...[...userByPhone.values()]
      .filter((user) => !memberships.some((membership) => membership.userId === user.id))
      .map((user) => prisma.courseParticipant.create({ data: { courseId, userId: user.id } })),
    ...accessWrites.map((write) => prisma.courseAccessToken.upsert({
      where: { courseId_phone: { courseId, phone: write.phone } },
      update: {},
      create: { courseId, phone: write.phone, token: write.token },
    })),
  ]);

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
