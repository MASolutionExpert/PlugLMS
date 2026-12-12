/**
 * Attendance capture (server side).
 *
 * Attendance is recorded from real PlugNmeet events: `participant_joined` proves the participant
 * entered the room, `participant_left` closes the presence segment. The webhook handler
 * (app/api/plugnmeet/webhook/route.ts) verifies each event's signature before calling into this
 * module. There is no synthetic attendance and no fake "absent" record — a participant who never
 * joined simply has no row, and reporting treats absence as the absence of evidence.
 *
 * Exactly one row per participant per course is guaranteed by a unique constraint on
 * `(courseId, phone)` (see prisma/schema.prisma and the stage-3 migration).
 *
 * Presence duration: the row accumulates only completed join→leave segments. `lastJoinedAt` is the
 * most recent join, `leftAt` the most recent leave (NULL = still in the room or the leave event has
 * not arrived), and `durationSeconds` is the closed-segment total. A participant still in the room
 * is reported with the open segment added on top, so the number always reflects reality.
 *
 * Permission checks live in the webhook handler (signature-based auth) and report routes via
 * authorize(...) (charter section 2).
 */

import { isUniqueConstraintError, prisma } from './prisma';

/** Where the attendance signal came from; stored so reports can distinguish entry paths. */
export type AttendanceSource = 'webinar' | 'dashboard' | 'link';

/**
 * Record a join of a participant in a course.
 *
 * The first join inserts the row. A re-join (duplicate delivery, or the participant leaving and
 * coming back) reuses the row: it reopens the presence segment by stamping `lastJoinedAt` and
 * clearing `leftAt`, so the next leave closes the new segment on top of the stored total.
 */
export async function recordAttendance(input: {
  courseId: number;
  userId: number;
  phone: string;
  source: AttendanceSource;
  ip?: string;
  userAgent?: string;
}): Promise<void> {
  const now = new Date();
  try {
    await prisma.courseAttendance.create({
      data: {
        courseId: input.courseId,
        userId: input.userId,
        phone: input.phone,
        source: input.source,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
        lastJoinedAt: now,
      },
    });
  } catch (error) {
    // A duplicate row means the participant is already recorded for this course: PlugNmeet
    // retries deliveries and a participant can re-join, so this is a normal outcome, not a fault.
    if (isUniqueConstraintError(error)) {
      await prisma.courseAttendance.updateMany({
        where: { courseId: input.courseId, phone: input.phone },
        data: { lastJoinedAt: now, leftAt: null },
      });
      return;
    }

    // Any other failure must never break the caller; the event can be re-delivered by
    // PlugNmeet, and re-recording is idempotent. Log at error level so it is visible in prod.
    console.error('[attendance] failed to record attendance', {
      courseId: input.courseId,
      userId: input.userId,
      phone: input.phone,
    });
  }
}

/**
 * Record a leave of a participant from a course room (real `participant_left` webhook event).
 *
 * The segment being closed started at the most recent join (`lastJoinedAt`, or the original
 * `joinedAt` for rows written before duration tracking existed). The write is guarded by
 * `leftAt: null` so two concurrent deliveries of the same leave event can only close the segment
 * once — a redelivered event never inflates the total.
 *
 * An unknown phone (no attendance row) is ignored: only a real join opens a segment. Unlike
 * {@link recordAttendance}, errors propagate so the webhook answers 500 and PlugNmeet re-delivers
 * the event instead of the duration being silently lost.
 */
export async function recordParticipantLeave(input: { courseId: number; phone: string }): Promise<void> {
  const row = await prisma.courseAttendance.findUnique({
    where: { courseId_phone: { courseId: input.courseId, phone: input.phone } },
    select: { id: true, joinedAt: true, lastJoinedAt: true, leftAt: true },
  });
  if (!row) return;
  if (row.leftAt !== null) return; // duplicate leave: the segment is already closed

  const now = new Date();
  const segmentStart = row.lastJoinedAt ?? row.joinedAt;
  const segmentSeconds = Math.max(0, Math.floor((now.getTime() - segmentStart.getTime()) / 1000));

  await prisma.courseAttendance.updateMany({
    where: { id: row.id, leftAt: null },
    data: { leftAt: now, durationSeconds: { increment: segmentSeconds } },
  });
}
