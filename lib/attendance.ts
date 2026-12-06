/**
 * Phase 4 — attendance capture (server side).
 *
 * Attendance is recorded from a real `participant_joined` event: PlugNmeet tells us the
 * participant actually entered the room, and the webhook handler
 * (app/api/plugnmeet/webhook/route.ts) verifies that event's signature before calling
 * `recordAttendance`. There is no synthetic attendance and no fake "absent" record — a participant
 * who never joined simply has no row, and reporting treats absence as the absence of evidence.
 *
 * Permission checks live in the webhook handler (signature-based auth) and report routes via
 * authorize(...) (charter section 2).
 */

import { prisma } from './prisma';

/** Where the attendance signal came from; stored so reports can distinguish entry paths. */
export type AttendanceSource = 'webinar' | 'dashboard' | 'link';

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
    // A failed attendance write must never break the caller; the event can be re-delivered by
    // PlugNmeet, and re-recording is idempotent. Log at error level so it is visible in prod.
    console.error('[attendance] failed to record attendance', {
      courseId: input.courseId,
      userId: input.userId,
    });
  }
}
