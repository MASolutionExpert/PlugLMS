import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse } from '@/lib/http';
import { displayPhone, normalizeNationalId } from '@/lib/shared';

/** The largest number of search results the endpoint answers with. */
const SEARCH_RESULT_MAX = 20;

/**
 * GET /api/courses/[id]/participants/search?q=... — find existing users to enroll (fast add).
 *
 * Same permission as the enrollment write path (participants.manage / courses.manage): an
 * operator who may add participants may look them up. The search matches the name, the phone
 * and the national ID — Persian/Arabic digits are normalized, a national ID typed without its
 * leading zeros still matches, and phone variants (0/98/0098 prefixes) resolve to the stored
 * shape. Users already enrolled in this course are excluded.
 *
 * An empty query returns the most recent users, so the picker is usable before typing.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const guard = authorize(request, 'participants.manage', 'courses.manage');
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const courseId = Number(id);
  if (!Number.isInteger(courseId) || courseId <= 0) return errorResponse('شناسه دوره نامعتبر است');

  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
  if (!course) return errorResponse('دوره یافت نشد', 404);

  const rawQuery = (request.nextUrl.searchParams.get('q') ?? '').trim();
  const filters: Prisma.UserWhereInput[] = [
    // The enrollable population is the plain participants — the same scope the users panel
    // lists by default; staff accounts never appear in the picker.
    { roles: { some: { role: { name: 'PARTICIPANT' } } } },
    { roles: { none: { role: { name: { in: ['SUPER_ADMIN', 'ADMIN'] } } } } },
    // Already-enrolled users would only report "alreadyInCourse" after being added.
    { courseParticipants: { none: { courseId } } },
  ];

  if (rawQuery) {
    const latin = normalizeNationalId(rawQuery);
    const or: Prisma.UserWhereInput[] = [{ fullName: { contains: rawQuery, mode: 'insensitive' } }];
    if (/\d/.test(latin)) {
      const digits = latin.replace(/[^0-9]/g, '');
      const variants = new Set<string>();
      variants.add(digits);
      if (digits.startsWith('0')) variants.add(digits.slice(1));
      if (digits.startsWith('9') && digits.length === 10) variants.add(`0${digits}`);
      if (digits.startsWith('98') && digits.length === 12) variants.add(`0${digits.slice(2)}`);
      variants.delete('');
      for (const candidate of variants) or.push({ phone: { contains: candidate } });
      or.push({ nationalId: { contains: digits.replace(/^0+/, '') } });
    }
    filters.push({ OR: or });
  }

  const users = await prisma.user.findMany({
    where: { AND: filters },
    select: { id: true, fullName: true, phone: true, nationalId: true, isActive: true },
    orderBy: { createdAt: 'desc' },
    take: SEARCH_RESULT_MAX,
  });

  return NextResponse.json({
    items: users.map((user) => ({
      id: user.id,
      fullName: user.fullName,
      phone: displayPhone(user.phone),
      nationalId: user.nationalId,
      isActive: user.isActive,
    })),
  });
}
