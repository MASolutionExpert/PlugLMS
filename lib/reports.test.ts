/**
 * The course report is paged server-side: the summary always describes the whole course, while
 * the rows are one page of participants. The cursor and the page size are pinned here, because a
 * wrong cursor silently drops or repeats participants.
 */

jest.mock('./prisma', () => ({
  // The real error-code helpers are kept: the pagination behaviour under test depends on them.
  ...jest.requireActual('./prisma'),
  prisma: {
    course: { findUnique: jest.fn() },
    exam: { findUnique: jest.fn() },
    courseParticipant: { findMany: jest.fn(), count: jest.fn() },
    courseAttendance: { findMany: jest.fn(), groupBy: jest.fn() },
    examAttempt: { findMany: jest.fn(), groupBy: jest.fn() },
  },
}));

import { prisma } from './prisma';
import { getCourseReport, getFullCourseReport, REPORT_PAGE_MAX } from './reports';

const mockCourseFindUnique = prisma.course.findUnique as unknown as jest.Mock;
const mockExamFindUnique = prisma.exam.findUnique as unknown as jest.Mock;
const mockParticipantFindMany = prisma.courseParticipant.findMany as unknown as jest.Mock;
const mockParticipantCount = prisma.courseParticipant.count as unknown as jest.Mock;
const mockAttendanceFindMany = prisma.courseAttendance.findMany as unknown as jest.Mock;
const mockAttendanceGroupBy = prisma.courseAttendance.groupBy as unknown as jest.Mock;
const mockAttemptFindMany = prisma.examAttempt.findMany as unknown as jest.Mock;
const mockAttemptGroupBy = prisma.examAttempt.groupBy as unknown as jest.Mock;

/** 150 participants, so the full report has to walk more than one page. */
const participants = Array.from({ length: 150 }, (_, index) => ({
  userId: index + 1,
  addedAt: new Date('2026-01-01T00:00:00.000Z'),
  user: { fullName: `Participant ${index + 1}`, phone: `0912000${String(index + 1).padStart(4, '0')}` },
}));

beforeEach(() => {
  mockCourseFindUnique.mockReset();
  mockExamFindUnique.mockReset();
  mockParticipantFindMany.mockReset();
  mockParticipantCount.mockReset();
  mockAttendanceFindMany.mockReset();
  mockAttendanceGroupBy.mockReset();
  mockAttemptFindMany.mockReset();
  mockAttemptGroupBy.mockReset();

  mockCourseFindUnique.mockResolvedValue({
    id: 5,
    title: 'Internal audit course',
    status: 'open',
    startsAt: null,
    endsAt: null,
  });
  mockExamFindUnique.mockResolvedValue({
    id: 9,
    title: 'Final exam',
    status: 'open',
    maximumScore: 100,
  });

  // A keyset query: the rows after the cursor, one more than the page needs.
  mockParticipantFindMany.mockImplementation(
    (args: { take?: number; cursor?: { courseId_userId?: { userId?: number } } }) => {
      const cursorId = args.cursor?.courseId_userId?.userId ?? 0;
      const take = args.take ?? participants.length;
      return Promise.resolve(participants.filter((row) => row.userId > cursorId).slice(0, take));
    },
  );
  mockParticipantCount.mockResolvedValue(participants.length);

  mockAttendanceGroupBy.mockResolvedValue([{ userId: 1 }]);
  mockAttendanceFindMany.mockResolvedValue([
    { userId: 1, joinedAt: new Date('2026-01-05T10:00:00.000Z'), source: 'webinar' },
  ]);

  mockAttemptGroupBy.mockResolvedValue([{ userId: 2, _max: { submittedAt: new Date('2026-02-01T12:00:00.000Z') } }]);
  mockAttemptFindMany.mockResolvedValue([
    {
      id: 3,
      userId: 2,
      awarded: 80,
      total: 100,
      submittedAt: new Date('2026-02-01T12:00:00.000Z'),
    },
  ]);
});

describe('getCourseReport', () => {
  it('returns one page of participants and the cursor of the next page', async () => {
    const report = await getCourseReport(5, { limit: 2 });

    expect(report).not.toBeNull();
    expect(report?.rows.map((row) => row.userId)).toEqual([1, 2]);
    expect(report?.nextCursor).toBe(2);
  });

  it('describes the whole course in the summary, not only the page', async () => {
    const report = await getCourseReport(5, { limit: 2 });

    expect(report?.summary.participants).toBe(participants.length);
    expect(report?.summary.attended).toBe(1);
    expect(report?.summary.absent).toBe(participants.length - 1);
    expect(report?.summary.attendanceRate).toBe(0.67);
    expect(report?.summary.gradedCount).toBe(1);
    expect(report?.summary.averageScore).toBe(80);
    expect(report?.summary.averagePercentage).toBe(80);
  });

  it('reports attendance and the exam score of every participant of the page', async () => {
    const report = await getCourseReport(5, { limit: 2 });
    const [first, second] = report?.rows ?? [];

    expect(first?.attended).toBe(true);
    expect(first?.joinedAt).toBe('2026-01-05T10:00:00.000Z');
    expect(first?.joinCount).toBe(1);
    expect(first?.examTaken).toBe(false);
    expect(first?.awarded).toBeNull();
    expect(first?.percentage).toBeNull();

    expect(second?.examTaken).toBe(true);
    expect(second?.awarded).toBe(80);
    expect(second?.total).toBe(100);
    expect(second?.percentage).toBe(80);
  });

  it('asks the database for one row more than the page and forwards the cursor', async () => {
    await getCourseReport(5, { cursor: 2, limit: 2 });

    expect(mockParticipantFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 3,
        cursor: { courseId_userId: { courseId: 5, userId: 2 } },
        skip: 1,
      }),
    );
  });

  it('caps the page size', async () => {
    await getCourseReport(5, { limit: 500 });

    expect(mockParticipantFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: REPORT_PAGE_MAX + 1 }),
    );
  });

  it('has no next cursor on the last page', async () => {
    const report = await getCourseReport(5, { cursor: participants.length - 1, limit: 2 });

    expect(report?.rows).toHaveLength(1);
    expect(report?.nextCursor).toBeNull();
  });

  it('answers null for an unknown course', async () => {
    mockCourseFindUnique.mockResolvedValue(null);

    expect(await getCourseReport(404, { limit: 2 })).toBeNull();
  });
});

describe('getFullCourseReport', () => {
  it('collects every page of participants', async () => {
    const report = await getFullCourseReport(5);

    expect(report?.rows).toHaveLength(participants.length);
    expect(report?.nextCursor).toBeNull();
    expect(mockParticipantFindMany).toHaveBeenCalledTimes(2);
  });
});
