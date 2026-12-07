import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { addParticipantsSchema, parseBody } from '@/lib/validation';
import { parsePhoneList } from '@/lib/phone-import';
import { makeAccessToken } from '@/lib/courses';
import { joinLinkExpiry, joinLinkState } from '@/lib/join-token';
import { displayPhone, isValidIranMobile, normalizePhone } from '@/lib/shared';

/** POST /api/courses/[id]/participants — import participants by phone (participants.manage) */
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

  const { valid, invalid, duplicates } = parsePhoneList(parsed.data.text);
  if (valid.length === 0) {
    return errorResponse('شماره موبایل معتبری در فهرست یافت نشد');
  }

  const participantRole = await prisma.role.findUnique({ where: { name: 'PARTICIPANT' }, select: { id: true } });

  // One interactive transaction writes the whole roster: user, role, course membership and the
  // access link. The old version created the users in one transaction and the memberships and
  // links in a second one, so a failure between them left users without a membership (and links
  // pointing at participants that were never enrolled). Either everything lands or nothing does.
  let outcome: { added: number; alreadyInCourse: number; usersCreated: number };
  try {
    outcome = await prisma.$transaction(async (tx) => {
      const known = await tx.user.findMany({ where: { phone: { in: valid } }, select: { id: true, phone: true } });
      const knownPhones = new Set(known.map((user) => user.phone));
      const missing = valid.filter((phone) => !knownPhones.has(phone));

      // createMany + skipDuplicates: two operators importing the same roster at the same time do
      // not abort the transaction with a unique violation.
      const created = missing.length
        ? await tx.user.createMany({
            data: missing.map((phone) => ({ fullName: displayPhone(phone), phone, isActive: true })),
            skipDuplicates: true,
          })
        : { count: 0 };

      const users = await tx.user.findMany({ where: { phone: { in: valid } }, select: { id: true, phone: true } });
      if (users.length !== valid.length) {
        throw new Error('participant import could not resolve every phone number');
      }

      // The PARTICIPANT role is idempotent: an existing user that never had it gets it back, so
      // every imported participant can sign in.
      if (participantRole) {
        await tx.userRole.createMany({
          data: users.map((user) => ({ userId: user.id, roleId: participantRole.id })),
          skipDuplicates: true,
        });
      }

      const memberships = await tx.courseParticipant.findMany({
        where: { courseId, userId: { in: users.map((user) => user.id) } },
        select: { userId: true },
      });
      const memberIds = new Set(memberships.map((membership) => membership.userId));
      const toAdd = users.filter((user) => !memberIds.has(user.id));
      if (toAdd.length > 0) {
        await tx.courseParticipant.createMany({
          data: toAdd.map((user) => ({ courseId, userId: user.id })),
          skipDuplicates: true,
        });
      }

      // Access links: a still-valid link is kept (the participant may already hold it), while a
      // missing or dead link (expired / already used) is replaced by a fresh one with a real
      // expiry — every imported participant ends up with a link that actually works.
      const tokens = await tx.courseAccessToken.findMany({ where: { courseId, phone: { in: valid } } });
      const tokenByPhone = new Map(tokens.map((token) => [token.phone, token]));
      const issuedAt = new Date();
      const expiresAt = joinLinkExpiry(issuedAt);
      for (const phone of valid) {
        const existing = tokenByPhone.get(phone);
        if (!existing) {
          await tx.courseAccessToken.create({ data: { courseId, phone, token: makeAccessToken(), expiresAt } });
        } else if (joinLinkState(existing, issuedAt) !== 'active') {
          await tx.courseAccessToken.update({
            where: { id: existing.id },
            data: { token: makeAccessToken(), expiresAt, usedAt: null },
          });
        }
      }

      return {
        added: toAdd.length,
        alreadyInCourse: valid.length - toAdd.length,
        usersCreated: created.count,
      };
    });
  } catch (error) {
    // The transaction rolled back, so nothing was written: report the failure instead of a
    // half-imported roster.
    console.error('[participants] import failed', { courseId, error });
    return errorResponse('ایمپورت شرکت‌کنندگان ناموفق بود؛ هیچ تغییری ذخیره نشد', 500);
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
      invalid: invalid.length,
      duplicates,
    },
    ...requestMeta(request),
  });

  return NextResponse.json({
    added: outcome.added,
    alreadyInCourse: outcome.alreadyInCourse,
    usersCreated: outcome.usersCreated,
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
