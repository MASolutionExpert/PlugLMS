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
 * `overview: true` serves only the course/exam aggregates with no participant rows — the
 * course-page report tab uses it, because the per-participant detail lives in the attendance tab.
 *
 * The rows are paged server-side (cursor pagination). The summary is computed with database-side
 * aggregations, so opening the report no longer reads every participant, every join event and
 * every attempt of the course into the Node process.
 *
 * Permission checks live in app/api/.../route.ts via authorize(...) (charter section 2).
 */

import { Prisma } from '@prisma/client';
import { prisma, isRecordNotFoundError } from './prisma';
import { attemptDenominator, examPercentage } from './exam';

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
    maxParticipants: number;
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
  /** The participants of this page. */
  rows: CourseReportRow[];
  /** The cursor of the next page, or null when this is the last page. */
  nextCursor: number | null;
}

/** The largest page the report endpoint will serve. */
export const REPORT_PAGE_MAX = 100;

/** The default number of participants per report page. */
export const REPORT_PAGE_DEFAULT = 50;

function clampPageSize(limit: number | undefined): number {
  const value = Math.trunc(limit ?? REPORT_PAGE_DEFAULT);
  if (!Number.isFinite(value) || value <= 0) return REPORT_PAGE_DEFAULT;
  return Math.min(value, REPORT_PAGE_MAX);
}

/** The latest graded attempt of a participant. */
type LatestGrade = { awarded: number; total: number; percentage: number | null };

/**
 * The latest graded attempt per participant.
 *
 * The newest attempt wins (`submittedAt desc, id desc`), the same rule the exam view uses. The
 * lookup is done in two database steps: a grouped maximum of the submission time per participant,
 * then the matching attempt rows. That keeps the number of transferred rows proportional to the
 * number of participants instead of the number of attempts.
 */
async function latestGradedAttempts(
  examId: number,
  maximumScore: number,
  userIds?: number[],
): Promise<Map<number, LatestGrade>> {
  const where = {
    examId,
    status: 'graded',
    ...(userIds && userIds.length > 0 ? { userId: { in: userIds } } : {}),
  };

  const grouped = await prisma.examAttempt.groupBy({
    by: ['userId'],
    where,
    _max: { submittedAt: true },
  });

  const latestDates = grouped
    .map((row) => row._max.submittedAt)
    .filter((value): value is Date => value instanceof Date);
  if (latestDates.length === 0) return new Map();

  const attempts = await prisma.examAttempt.findMany({
    where: { ...where, submittedAt: { in: latestDates } },
    select: { id: true, userId: true, awarded: true, total: true, submittedAt: true },
  });

  const newest = new Map<number, (typeof attempts)[number]>();
  for (const attempt of attempts) {
    const current = newest.get(attempt.userId);
    if (!current) {
      newest.set(attempt.userId, attempt);
      continue;
    }
    const currentAt = current.submittedAt?.getTime() ?? 0;
    const attemptAt = attempt.submittedAt?.getTime() ?? 0;
    if (attemptAt > currentAt || (attemptAt === currentAt && attempt.id > current.id)) {
      newest.set(attempt.userId, attempt);
    }
  }

  const grades = new Map<number, LatestGrade>();
  for (const [userId, attempt] of newest) {
    const awarded = attempt.awarded ?? 0;
    const total = attemptDenominator(attempt.total, maximumScore);
    grades.set(userId, { awarded, total, percentage: examPercentage(awarded, total) });
  }
  return grades;
}

/**
 * Build one page of the attendance + exam-score report for a course.
 *
 * `cursor` is the participant id of the last row of the previous page; `limit` is clamped to
 * {@link REPORT_PAGE_MAX}. The summary always describes the whole course, not the page.
 */
export async function getCourseReport(
  courseId: number,
  {
    cursor = null,
    limit = REPORT_PAGE_DEFAULT,
    overview = false,
  }: { cursor?: number | null; limit?: number; overview?: boolean } = {},
): Promise<CourseReport | null> {
  const pageSize = clampPageSize(limit);

  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: {
      id: true,
      title: true,
      status: true,
      startsAt: true,
      endsAt: true,
      maxParticipants: true,
    },
  });
  if (!course) return null;

  const exam = await prisma.exam.findUnique({
    where: { courseId },
    select: { id: true, title: true, status: true, maximumScore: true },
  });
  const maximumScore = exam?.maximumScore ?? 0;

  // Overview mode: the course-page report tab shows only the aggregate view (the per-participant
  // detail lives in the attendance tab), so the page queries are skipped entirely.
  if (overview) {
    const [participantCount, attendanceByUser] = await Promise.all([
      prisma.courseParticipant.count({ where: { courseId } }),
      prisma.courseAttendance.groupBy({ by: ['userId'], where: { courseId } }),
    ]);
    const summary = await buildSummary(courseId, exam, maximumScore, participantCount, attendanceByUser.length);
    return {
      course: {
        id: course.id,
        title: course.title,
        status: course.status,
        startsAt: course.startsAt?.toISOString() ?? null,
        endsAt: course.endsAt?.toISOString() ?? null,
        participantCount,
        maxParticipants: course.maxParticipants,
      },
      exam: {
        exists: !!exam,
        title: exam?.title ?? null,
        status: exam?.status ?? null,
        maximumScore: exam?.maximumScore ?? null,
      },
      summary,
      rows: [],
      nextCursor: null,
    };
  }

  // The page of participants.
  let participants: Prisma.CourseParticipantGetPayload<{ include: { user: true } }>[];
  try {
    participants = await prisma.courseParticipant.findMany({
      where: { courseId },
      orderBy: [{ addedAt: 'asc' }, { userId: 'asc' }],
      take: pageSize + 1,
      ...(cursor ? { cursor: { courseId_userId: { courseId, userId: cursor } }, skip: 1 } : {}),
      include: { user: true },
    });
  } catch (error) {
    // The cursor row was removed in the meantime: answer with an empty page instead of an error.
    if (isRecordNotFoundError(error)) participants = [];
    else throw error;
  }

  const hasMore = participants.length > pageSize;
  const page = hasMore ? participants.slice(0, pageSize) : participants;
  const pageUserIds = page.map((participant) => participant.userId);

  // The summary of the whole course, computed by the database.
  const [participantCount, attendanceByUser] = await Promise.all([
    prisma.courseParticipant.count({ where: { courseId } }),
    prisma.courseAttendance.groupBy({ by: ['userId'], where: { courseId } }),
  ]);

  // The page's attendance rows and grades.
  const [attendance, grades] = await Promise.all([
    pageUserIds.length > 0
      ? prisma.courseAttendance.findMany({
          where: { courseId, userId: { in: pageUserIds } },
          orderBy: { joinedAt: 'asc' },
        })
      : Promise.resolve([]),
    exam
      ? latestGradedAttempts(exam.id, maximumScore, pageUserIds)
      : Promise.resolve(new Map<number, LatestGrade>()),
  ]);

  // Group join events per participant; the earliest is the "joined at" shown in the report.
  const joinsByUser = new Map<number, Array<{ joinedAt: Date; source: string }>>();
  for (const row of attendance) {
    const list = joinsByUser.get(row.userId) ?? [];
    list.push({ joinedAt: row.joinedAt, source: row.source });
    joinsByUser.set(row.userId, list);
  }

  const rows: CourseReportRow[] = page.map((participant) => {
    const joins = joinsByUser.get(participant.userId) ?? [];
    const grade = grades.get(participant.userId);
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
      percentage: grade ? grade.percentage : null,
    };
  });

  // The graded averages cover the whole course, not the page.
  const allGrades = exam ? await latestGradedAttempts(exam.id, maximumScore) : new Map<number, LatestGrade>();
  const attendedCount = attendanceByUser.length;

  const summary = await buildSummary(courseId, exam, maximumScore, participantCount, attendedCount);

  return {
    course: {
      id: course.id,
      title: course.title,
      status: course.status,
      startsAt: course.startsAt?.toISOString() ?? null,
      endsAt: course.endsAt?.toISOString() ?? null,
      participantCount,
      maxParticipants: course.maxParticipants,
    },
    exam: {
      exists: !!exam,
      title: exam?.title ?? null,
      status: exam?.status ?? null,
      maximumScore: exam?.maximumScore ?? null,
    },
    summary,
    rows,
    nextCursor: hasMore && page.length > 0 ? page[page.length - 1].userId : null,
  };
}

/**
 * The course-level aggregates of the report, shared by the paged and the overview mode. The exam
 * averages are computed over the latest graded attempt of every participant — the same "newest
 * attempt wins" rule the rows and the grades register use.
 */
async function buildSummary(
  courseId: number,
  exam: { id: number; maximumScore: number } | null,
  maximumScore: number,
  participantCount: number,
  attendedCount: number,
): Promise<CourseReport['summary']> {
  const allGrades = exam ? await latestGradedAttempts(exam.id, maximumScore) : new Map<number, LatestGrade>();
  const gradedValues = [...allGrades.values()];

  return {
    participants: participantCount,
    attended: attendedCount,
    absent: participantCount - attendedCount,
    attendanceRate: participantCount > 0 ? Math.round((attendedCount / participantCount) * 10000) / 100 : 0,
    gradedCount: gradedValues.length,
    averageScore:
      gradedValues.length > 0
        ? Math.round((gradedValues.reduce((sum, grade) => sum + grade.awarded, 0) / gradedValues.length) * 100) / 100
        : 0,
    averagePercentage:
      gradedValues.length > 0
        ? Math.round(
            (gradedValues.reduce((sum, grade) => sum + (grade.percentage ?? 0), 0) / gradedValues.length) * 100,
          ) / 100
        : 0,
  };
}

/**
 * The report of a course with every participant row.
 *
 * The export needs all rows, so they are collected page by page — the same paged query the
 * dashboard uses, walked until the last page.
 */
export async function getFullCourseReport(courseId: number): Promise<CourseReport | null> {
  const first = await getCourseReport(courseId, { limit: REPORT_PAGE_MAX });
  if (!first) return null;
  if (first.nextCursor === null) return first;

  const rows = [...first.rows];
  let cursor: number | null = first.nextCursor;
  while (cursor !== null) {
    const page = await getCourseReport(courseId, { cursor, limit: REPORT_PAGE_MAX });
    if (!page) break;
    rows.push(...page.rows);
    cursor = page.nextCursor;
  }

  return { ...first, rows, nextCursor: null };
}
