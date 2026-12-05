import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestOrigin } from '@/lib/http';
import { makeAccessToken, makeJoinLink } from '@/lib/courses';
import { displayPhone } from '@/lib/shared';

/**
 * GET /api/courses/[id]/links — per-phone join links of a course (participants.manage).
 * A missing token is generated idempotently, so every participant has exactly one valid link.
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
  const items = [];

  for (const participant of course.participants) {
    const phone = participant.user.phone;
    let token = tokensByPhone.get(phone);
    if (!token) {
      token = await prisma.courseAccessToken.create({
        data: { courseId, phone, token: makeAccessToken() },
      });
    }
    items.push({
      phone: displayPhone(phone),
      fullName: participant.user.fullName,
      link: makeJoinLink(origin, token.token),
      usedAt: token.usedAt,
      expiresAt: token.expiresAt,
    });
  }

  return NextResponse.json({ items });
}
