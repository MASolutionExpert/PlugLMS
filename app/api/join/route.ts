import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, joinSchema } from '@/lib/validation';
import { buildJoinUrl } from '@/lib/join';
import { displayPhone, isValidIranMobile, normalizePhone } from '@/lib/shared';

/**
 * POST /api/join — participant entry through a per-phone access link.
 * The link is only valid for the phone number it was issued for (charter phase 2).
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
  if (access.expiresAt && access.expiresAt.getTime() < Date.now()) {
    return errorResponse('اعتبار این لینک به پایان رسیده است', 410);
  }
  if (access.course.status !== 'active') {
    return errorResponse('این دوره در حال حاضر فعال نیست', 409);
  }

  if (!access.usedAt) {
    await prisma.courseAccessToken.update({ where: { id: access.id }, data: { usedAt: new Date() } });
  }

  const user = await prisma.user.findUnique({ where: { phone } });
  const fullName = user?.fullName || displayPhone(phone);

  const result = await buildJoinUrl({
    courseId: access.course.id,
    phone,
    fullName,
    source: 'link',
    ...requestMeta(request),
  });
  if (!result.ok) return errorResponse(result.message, result.status);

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
