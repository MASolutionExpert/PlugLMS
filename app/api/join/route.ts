import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, joinSchema } from '@/lib/validation';
import { buildJoinUrl } from '@/lib/join';
import { joinLinkState } from '@/lib/join-token';
import { displayPhone, isValidIranMobile, normalizePhone } from '@/lib/shared';

/**
 * POST /api/join — participant entry through a per-phone access link.
 * The link is only valid for the phone number it was issued for (charter phase 2), it expires, and
 * it can be used only once: the consumption is a single conditional update, so two concurrent
 * requests on the same link cannot both enter.
 */
export async function POST(request: NextRequest) {
  const parsed = parseBody(joinSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const phone = normalizePhone(parsed.data.phone);
  if (!isValidIranMobile(phone)) return errorResponse('شماره موبایل نامعتبر است');

  const access = await prisma.courseAccessToken.findUnique({
    where: { token: parsed.data.token },
    include: { course: true },
  });
  if (!access) return errorResponse('لینک ورود نامعتبر است', 404);
  if (access.phone !== phone) {
    return errorResponse('این لینک برای شماره شما صادر نشده است', 403);
  }

  const state = joinLinkState(access);
  if (state === 'expired') {
    return errorResponse('اعتبار این لینک به پایان رسیده است', 410);
  }
  if (state === 'used') {
    return errorResponse('این لینک قبلاً استفاده شده است', 410);
  }
  if (access.course.status !== 'active') {
    return errorResponse('این دوره در حال حاضر فعال نیست', 409);
  }

  // Consume the link atomically: the update only matches an unused, unexpired row, so exactly one
  // request can win. The loser gets 410 instead of a second entry.
  const consumedAt = new Date();
  const consumed = await prisma.courseAccessToken.updateMany({
    where: {
      id: access.id,
      usedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: consumedAt } }],
    },
    data: { usedAt: consumedAt },
  });
  if (consumed.count !== 1) {
    return errorResponse('این لینک قبلاً استفاده شده است', 410);
  }

  const user = await prisma.user.findUnique({ where: { phone } });
  const fullName = user?.fullName || displayPhone(phone);

  const result = await buildJoinUrl({
    courseId: access.course.id,
    phone,
    fullName,
  });
  if (!result.ok) {
    // The webinar could not be provisioned: release the link again, so the participant can retry
    // with the same link instead of losing it to a transient failure.
    await prisma.courseAccessToken.updateMany({
      where: { id: access.id, usedAt: consumedAt },
      data: { usedAt: null },
    });
    return errorResponse(result.message, result.status);
  }

  await logAudit({
    userId: user?.id,
    action: 'join_course_by_link',
    entity: 'course',
    entityId: access.course.id,
    meta: { phone: displayPhone(phone) },
    ...requestMeta(request),
  });

  return NextResponse.json({ joinUrl: result.joinUrl });
}
