import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { buildJoinUrl } from '@/lib/join';

/** POST /api/me/courses/[id]/join — join a course the caller is a participant of */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const membership = await prisma.courseParticipant.findUnique({
    where: { courseId_userId: { courseId, userId: guard.auth.sub } },
    include: { user: true },
  });
  if (!membership) return errorResponse('شما در این دوره ثبت نشده‌اید', 403);

  const result = await buildJoinUrl({
    courseId,
    phone: membership.user.phone,
    fullName: membership.user.fullName,
    source: 'dashboard',
    ...requestMeta(request),
  });
  if (!result.ok) return errorResponse(result.message, result.status);

  await logAudit({
    userId: guard.auth.sub,
    action: 'join_course',
    entity: 'course',
    entityId: courseId,
    ...requestMeta(request),
  });

  return NextResponse.json({ joinUrl: result.joinUrl });
}
