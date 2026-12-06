/**
 * Phase 4 — course report aggregation (server side).
 *
 * One report per course combines the three domains this phase owns:
 *   attendance  — webinar-join events captured by the real join flow (lib/attendance.ts)
 *   exam scores — the participant's best graded attempt on the course exam
 *   roster      — every participant enrolled in the course
 *
 * The report is built from real rows only; a participant who never joined or never took the
 * exam is reported as absent/not graded rather than fabricated (charter section 3).
 *
 * Permission checks live in app/api/.../route.ts via authorize(...) (charter section 2).
 */

import { prisma } from './prisma';

export interface CourseReportRow {
  userId: number;
  fullName: string;
  /** Display phone (09…); phone data stays user-facing here. */
  phone: string;
  /** Did the participant join the webinar at least once? */
  attended: boolean;
  joinedAt: string | null;
  joinSource: string | null;
  joinCount: number;
  /** Did the participant take the exam at all? */
  examTaken: boolean;
  awarded: number | null;
  total: number | null;
  percentage: number | null;
}

export interface CourseReport {
  course: {
    id: number;
    title: string;
    status: string;
    startsAt: string | null;
    endsAt: string | null;
    participantCount: number;
  };
  exam: {
    exists: boolean;
    title: string | null;
    status: string | null;
    maximumScore: number | null;
  };
  summary: {
    participants: number;
    attended: number;
    absent: number;
    attendanceRate: number; // percentage 0..100
    gradedCount: number;
    averageScore: number; // mean awarded of graded attempts, 0 when none
    averagePercentage: number;
  };
  rows: CourseReportRow[];
}

/** Build the full attendance + exam-score report for one course. */
export async function getCourseReport(courseId: number): Promise<CourseReport | null> {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    include: {
      participants: { include: { user: true }, orderBy: { addedAt: 'asc' } },
    },
  });
  if (!course) return null;

  const exam = await prisma.exam.findUnique({
    where: { courseId },
    // Most recently submitted first, so the reported grade is the participant's latest attempt
    // (matches the "latestAwarded" ordering in lib/exams.ts).
    include: { attempts: { orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }] } },
  });

  // Latest graded attempt per participant: iterate newest-first and keep the first (newest) one.
  const latestGrade = new Map<number, { awarded: number; total: number }>();
  if (exam) {
    for (const attempt of exam.attempts) {
      if (attempt.status !== 'graded') continue;
      if (latestGrade.has(attempt.userId)) continue;
      latestGrade.set(attempt.userId, {
        awarded: attempt.awarded ?? 0,
        total: attempt.total ?? exam.maximumScore,
      });
    }
  }

  const attendance = await prisma.courseAttendance.findMany({
    where: { courseId },
    orderBy: { joinedAt: 'asc' },
  });
  // Group join events per participant; the earliest is the "joined at" shown in the report.
  const joinsByUser = new Map<number, Array<{ joinedAt: Date; source: string }>>();
  for (const row of attendance) {
    const list = joinsByUser.get(row.userId) ?? [];
    list.push({ joinedAt: row.joinedAt, source: row.source });
    joinsByUser.set(row.userId, list);
  }

  const rows: CourseReportRow[] = course.participants.map((participant) => {
    const joins = joinsByUser.get(participant.userId) ?? [];
    const grade = latestGrade.get(participant.userId);
    return {
      userId: participant.userId,
      fullName: participant.user.fullName,
      phone: participant.user.phone,
      attended: joins.length > 0,
      joinedAt: joins.length > 0 ? joins[0].joinedAt.toISOString() : null,
      joinSource: joins.length > 0 ? joins[0].source : null,
      joinCount: joins.length,
      examTaken: !!grade,
      awarded: grade ? grade.awarded : null,
      total: grade ? grade.total : null,
      percentage:
        grade && grade.total > 0 ? Math.round((grade.awarded / grade.total) * 10000) / 100 : null,
    };
  });

  const attendedCount = rows.filter((row) => row.attended).length;
  const graded = rows.filter((row) => row.examTaken);
  const participantCount = rows.length;
  const averageScore =
    graded.length > 0
      ? Math.round((graded.reduce((sum, row) => sum + (row.awarded ?? 0), 0) / graded.length) * 100) / 100
      : 0;
  const averagePercentage =
    graded.length > 0
      ? Math.round((graded.reduce((sum, row) => sum + (row.percentage ?? 0), 0) / graded.length) * 100) / 100
      : 0;

  return {
    course: {
      id: course.id,
      title: course.title,
      status: course.status,
      startsAt: course.startsAt?.toISOString() ?? null,
      endsAt: course.endsAt?.toISOString() ?? null,
      participantCount,
    },
    exam: {
      exists: !!exam,
      title: exam?.title ?? null,
      status: exam?.status ?? null,
      maximumScore: exam?.maximumScore ?? null,
    },
    summary: {
      participants: participantCount,
      attended: attendedCount,
      absent: participantCount - attendedCount,
      attendanceRate: participantCount > 0 ? Math.round((attendedCount / participantCount) * 10000) / 100 : 0,
      gradedCount: graded.length,
      averageScore,
      averagePercentage,
    },
    rows,
  };
}
