/**
 * Phase 4 — attendance capture (server side).
 *
 * Attendance is derived from the *real* webinar-join flow: a row is written only when
 * `buildJoinUrl` actually issues a PlugNmeet join token for an enrolled phone. There is no
 * synthetic attendance and no fake "absent" record — a participant who never joined simply has
 * no row, and reporting treats absence as the absence of evidence.
 *
 * Permission checks live in app/api/.../route.ts via authorize(...) (charter section 2).
 */

import { prisma } from './prisma';

/** Where the join came from; stored so reports can distinguish link entry from dashboard entry. */
export type AttendanceSource = 'dashboard' | 'link';

/**
 * Record the first join of a participant in a course. Re-joining the same webinar does not add
 * rows, so the attendance report stays one row per participant; the earliest join time is kept.
 */
export async function recordAttendance(input: {
  courseId: number;
  userId: number;
  phone: string;
  source: AttendanceSource;
  ip?: string;
  userAgent?: string;
}): Promise<void> {
  const existing = await prisma.courseAttendance.findFirst({
    where: { courseId: input.courseId, userId: input.userId },
    select: { id: true },
  });
  if (existing) return;

  try {
    await prisma.courseAttendance.create({
      data: {
        courseId: input.courseId,
        userId: input.userId,
        phone: input.phone,
        source: input.source,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
      },
    });
  } catch {
    // A failed attendance write must never block the participant from entering the webinar.
  }
}
