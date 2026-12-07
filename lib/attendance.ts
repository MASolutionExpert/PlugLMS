/**
 * Attendance capture (server side).
 *
 * Attendance is recorded from a real `participant_joined` event: PlugNmeet tells us the
 * participant actually entered the room, and the webhook handler
 * (app/api/plugnmeet/webhook/route.ts) verifies that event's signature before calling
 * `recordAttendance`. There is no synthetic attendance and no fake "absent" record — a participant
 * who never joined simply has no row, and reporting treats absence as the absence of evidence.
 *
 * Exactly one row per participant per course is guaranteed by a unique constraint on
 * `(courseId, phone)` (see prisma/schema.prisma and the stage-3 migration). The row is inserted
 * directly: the old check-then-create had a window in which two concurrent deliveries of the same
 * event both saw "no row yet" and both inserted — which the constraint now turns into one winner.
 *
 * Permission checks live in the webhook handler (signature-based auth) and report routes via
 * authorize(...) (charter section 2).
 */

import { isUniqueConstraintError, prisma } from './prisma';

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
  } catch (error) {
    // A duplicate row means the participant is already recorded for this course: PlugNmeet
    // retries deliveries and a participant can re-join, so this is a normal outcome, not a fault.
    if (isUniqueConstraintError(error)) return;

    // Any other failure must never break the caller; the event can be re-delivered by
    // PlugNmeet, and re-recording is idempotent. Log at error level so it is visible in prod.
    console.error('[attendance] failed to record attendance', {
      courseId: input.courseId,
      userId: input.userId,
      phone: input.phone,
    });
  }
}
