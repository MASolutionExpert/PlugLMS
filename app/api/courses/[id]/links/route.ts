import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta, requestOrigin } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, rotateJoinLinkSchema } from '@/lib/validation';
import { makeAccessToken, makeJoinLink } from '@/lib/courses';
import { joinLinkExpiry, joinLinkState } from '@/lib/join-token';
import { displayPhone, isValidIranMobile, normalizePhone } from '@/lib/shared';

/**
 * GET /api/courses/[id]/links — per-phone join links of a course (participants.manage).
 * A missing token is generated idempotently, so every participant has exactly one valid link.
 * The response carries the state of each link (active / expired / used) so the operator UI can
 * show it and offer a fresh link.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'participants.manage', 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const course = await prisma.course.findUnique({
    where: { id: courseId },
    include: { participants: { include: { user: true }, orderBy: { addedAt: 'asc' } }, accessTokens: true },
  });
  if (!course) return errorResponse('دوره یافت نشد', 404);

  const origin = requestOrigin(request);
  const tokensByPhone = new Map(course.accessTokens.map((token) => [token.phone, token]));
  const now = new Date();
  const items = [];

  for (const participant of course.participants) {
    const phone = participant.user.phone;
    let token = tokensByPhone.get(phone);
    if (!token) {
      token = await prisma.courseAccessToken.create({
        data: { courseId, phone, token: makeAccessToken(), expiresAt: joinLinkExpiry(now) },
      });
    }
    items.push({
      phone: displayPhone(phone),
      fullName: participant.user.fullName,
      link: makeJoinLink(origin, token.token),
      usedAt: token.usedAt,
      expiresAt: token.expiresAt,
      status: joinLinkState(token, now),
    });
  }

  return NextResponse.json({ items });
}

/**
 * POST /api/courses/[id]/links — issue a fresh join link for one participant (participants.manage).
 *
 * A join link is one-time and time-limited, so the operator needs a way to replace a link that was
 * already used, that expired, or that was handed to the wrong person. The old link is replaced
 * (there is exactly one link per phone per course), never duplicated.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'participants.manage', 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const parsed = parseBody(rotateJoinLinkSchema, await request.json().catch(() => null));
  if (!parsed.ok) return errorResponse(parsed.message);

  const phone = normalizePhone(parsed.data.phone);
  if (!isValidIranMobile(phone)) return errorResponse('شماره موبایل نامعتبر است');

  const membership = await prisma.courseParticipant.findFirst({
    where: { courseId, user: { phone } },
    select: { userId: true },
  });
  if (!membership) return errorResponse('این شرکت‌کننده در این دوره ثبت نشده است', 404);

  const origin = requestOrigin(request);
  const issuedAt = new Date();
  const expiresAt = joinLinkExpiry(issuedAt);

  const token = await prisma.courseAccessToken.upsert({
    where: { courseId_phone: { courseId, phone } },
    create: { courseId, phone, token: makeAccessToken(), expiresAt },
    update: { token: makeAccessToken(), expiresAt, usedAt: null },
  });

  await logAudit({
    userId: guard.auth.sub,
    action: 'rotate_join_link',
    entity: 'course',
    entityId: courseId,
    meta: { phone: displayPhone(phone) },
    ...requestMeta(request),
  });

  return NextResponse.json({
    item: {
      phone: displayPhone(phone),
      link: makeJoinLink(origin, token.token),
      usedAt: token.usedAt,
      expiresAt: token.expiresAt,
      status: joinLinkState(token, issuedAt),
    },
  });
}
