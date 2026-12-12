/**
 * Course registers — the data behind the two course-page tabs "حضور غیاب" (attendance) and
 * "نمرات" (grades).
 *
 * Attendance register: every participant enrolled in the course, present or absent. A participant
 * is "حاضر" only when a real webinar-join event was captured (lib/attendance.ts); the duration is
 * the stored closed-segment total plus, for someone still in the room, the open segment up to now.
 *
 * Grades register: every person who actually took part in the exam — a row exists only for a real
 * attempt. The latest attempt per user wins (highest id, the same "newest attempt" rule the exam
 * view uses); an attempt that has not been graded yet is shown as "در حال آزمون", never as zero.
 *
 * Both registers are built from real rows only — nothing is fabricated (charter section 3).
 * Permission checks live in the API routes via authorize(...) (charter section 2).
 */

import { prisma } from './prisma';
import { attemptDenominator, examPercentage } from './exam';

// ── Attendance register ──────────────────────────────────────

export interface AttendanceRegisterRow {
  userId: number;
  fullName: string;
  /** Stored 10-digit national ID, or null for accounts that have none yet. */
  nationalId: string | null;
  /** True when a real webinar-join event exists for this participant. */
  attended: boolean;
  /** True when the participant joined and no leave event has arrived (still in the room). */
  inRoom: boolean;
  /** Closed segments plus the open segment when still in the room, in seconds. */
  durationSeconds: number;
}

export interface AttendanceRegister {
  course: { id: number; title: string; participantCount: number };
  summary: { participants: number; present: number; absent: number; inRoom: number };
  rows: AttendanceRegisterRow[];
}

export async function getAttendanceRegister(
  courseId: number,
  now: Date = new Date(),
): Promise<AttendanceRegister | null> {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true, title: true },
  });
  if (!course) return null;

  const [participants, attendance] = await Promise.all([
    prisma.courseParticipant.findMany({
      where: { courseId },
      orderBy: [{ addedAt: 'asc' }, { userId: 'asc' }],
      select: { userId: true, user: { select: { fullName: true, nationalId: true } } },
    }),
    prisma.courseAttendance.findMany({
      where: { courseId },
      select: { userId: true, joinedAt: true, lastJoinedAt: true, leftAt: true, durationSeconds: true },
    }),
  ]);

  const attendanceByUser = new Map(attendance.map((row) => [row.userId, row]));
  let inRoomCount = 0;

  const rows: AttendanceRegisterRow[] = participants.map((participant) => {
    const row = attendanceByUser.get(participant.userId);
    let durationSeconds = 0;
    if (row) {
      durationSeconds = row.durationSeconds;
      if (row.leftAt === null) {
        inRoomCount += 1;
        const segmentStart = row.lastJoinedAt ?? row.joinedAt;
        durationSeconds += Math.max(0, Math.floor((now.getTime() - segmentStart.getTime()) / 1000));
      }
    }
    return {
      userId: participant.userId,
      fullName: participant.user.fullName,
      nationalId: participant.user.nationalId,
      attended: !!row,
      inRoom: !!row && row.leftAt === null,
      durationSeconds,
    };
  });

  const present = rows.filter((row) => row.attended).length;
  return {
    course: { id: course.id, title: course.title, participantCount: participants.length },
    summary: {
      participants: participants.length,
      present,
      absent: participants.length - present,
      inRoom: inRoomCount,
    },
    rows,
  };
}

// ── Grades register ──────────────────────────────────────

export interface GradesRegisterRow {
  userId: number;
  fullName: string;
  nationalId: string | null;
  /** The grade of the latest attempt; null while it has not been graded yet. */
  awarded: number | null;
  total: number | null;
  percentage: number | null;
  /** True when the latest attempt exists but has not been graded (در حال آزمون). */
  inProgress: boolean;
}

export interface GradesRegister {
  course: { id: number; title: string };
  exam: { exists: boolean; title: string | null; maximumScore: number | null };
  summary: { gradedCount: number; averagePercentage: number | null };
  rows: GradesRegisterRow[];
}

export async function getGradesRegister(courseId: number): Promise<GradesRegister | null> {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: { id: true, title: true },
  });
  if (!course) return null;

  const exam = await prisma.exam.findUnique({
    where: { courseId },
    select: { id: true, title: true, maximumScore: true },
  });
  if (!exam) {
    return {
      course: { id: course.id, title: course.title },
      exam: { exists: false, title: null, maximumScore: null },
      summary: { gradedCount: 0, averagePercentage: null },
      rows: [],
    };
  }

  // Every real attempt of the exam; the latest per user wins (walking ascending ids, the last one
  // per user is the newest).
  const attempts = await prisma.examAttempt.findMany({
    where: { examId: exam.id },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      userId: true,
      status: true,
      awarded: true,
      total: true,
      user: { select: { fullName: true, nationalId: true } },
    },
  });

  const latestByUser = new Map<number, (typeof attempts)[number]>();
  for (const attempt of attempts) {
    latestByUser.set(attempt.userId, attempt);
  }

  const gradedPercentages: number[] = [];
  const rows: GradesRegisterRow[] = [...latestByUser.values()].map((attempt) => {
    const graded = attempt.status === 'graded' || attempt.status === 'submitted';
    const awarded = graded ? attempt.awarded ?? 0 : null;
    const total = graded ? attemptDenominator(attempt.total, exam.maximumScore) : null;
    const percentage = graded ? examPercentage(awarded, total ?? 0) : null;
    if (percentage !== null) gradedPercentages.push(percentage);
    return {
      userId: attempt.userId,
      fullName: attempt.user.fullName,
      nationalId: attempt.user.nationalId,
      awarded,
      total,
      percentage,
      inProgress: !graded,
    };
  });

  const averagePercentage =
    gradedPercentages.length > 0
      ? Math.round(
          (gradedPercentages.reduce((sum, value) => sum + value, 0) / gradedPercentages.length) * 100,
        ) / 100
      : null;

  return {
    course: { id: course.id, title: course.title },
    exam: { exists: true, title: exam.title, maximumScore: exam.maximumScore },
    summary: { gradedCount: gradedPercentages.length, averagePercentage },
    rows,
  };
}
