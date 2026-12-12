/**
 * The two course registers (attendance and grades) are pure data aggregations; the Prisma client
 * is mocked so the row-building rules can be tested without a database.
 */

jest.mock('./prisma', () => ({
  prisma: {
    course: { findUnique: jest.fn() },
    courseParticipant: { findMany: jest.fn() },
    courseAttendance: { findMany: jest.fn() },
    exam: { findUnique: jest.fn() },
    examAttempt: { findMany: jest.fn() },
  },
}));

import { prisma } from './prisma';
import { getAttendanceRegister, getGradesRegister } from './course-registers';

const mockCourse = prisma.course.findUnique as unknown as jest.Mock;
const mockParticipants = prisma.courseParticipant.findMany as unknown as jest.Mock;
const mockAttendance = prisma.courseAttendance.findMany as unknown as jest.Mock;
const mockExam = prisma.exam.findUnique as unknown as jest.Mock;
const mockAttempts = prisma.examAttempt.findMany as unknown as jest.Mock;

const NOW = new Date('2026-12-12T10:10:00Z');

describe('getAttendanceRegister', () => {
  beforeEach(() => {
    [mockCourse, mockParticipants, mockAttendance].forEach((mock) => mock.mockReset());
    mockCourse.mockResolvedValue({ id: 3, title: 'دوره نمونه' });
    mockParticipants.mockResolvedValue([
      { userId: 1, user: { fullName: 'علی رضایی', nationalId: '0012345678' } },
      { userId: 2, user: { fullName: 'مریم کریمی', nationalId: null } },
    ]);
  });

  it('returns null for an unknown course', async () => {
    mockCourse.mockResolvedValue(null);
    await expect(getAttendanceRegister(99, NOW)).resolves.toBeNull();
  });

  it('lists every participant; only a real join makes them present', async () => {
    mockAttendance.mockResolvedValue([
      { userId: 1, lastJoinedAt: new Date('2026-12-12T09:00:00Z'), leftAt: new Date('2026-12-12T10:00:00Z'), durationSeconds: 3600 },
    ]);

    const register = await getAttendanceRegister(3, NOW);

    expect(register?.rows).toHaveLength(2);
    expect(register?.rows[0]).toMatchObject({
      userId: 1,
      fullName: 'علی رضایی',
      nationalId: '0012345678',
      attended: true,
      inRoom: false,
      durationSeconds: 3600,
    });
    expect(register?.rows[1]).toMatchObject({ userId: 2, attended: false, inRoom: false, durationSeconds: 0 });
    expect(register?.summary).toEqual({ participants: 2, present: 1, absent: 1, inRoom: 0 });
  });

  it('adds the open segment for a participant still in the room', async () => {
    mockAttendance.mockResolvedValue([
      { userId: 1, lastJoinedAt: new Date('2026-12-12T10:00:00Z'), leftAt: null, durationSeconds: 60 },
    ]);

    const register = await getAttendanceRegister(3, NOW);

    // 60 s stored + 10:00:00 → 10:10:00 open segment = 660 s, still in the room.
    expect(register?.rows[0]).toMatchObject({ attended: true, inRoom: true, durationSeconds: 660 });
    expect(register?.summary.inRoom).toBe(1);
  });

  it('starts the open segment at the first join for legacy rows without lastJoinedAt', async () => {
    mockAttendance.mockResolvedValue([
      { userId: 1, joinedAt: new Date('2026-12-12T10:05:00Z'), lastJoinedAt: null, leftAt: null, durationSeconds: 0 },
    ]);

    const register = await getAttendanceRegister(3, NOW);

    expect(register?.rows[0]?.durationSeconds).toBe(300);
  });
});

describe('getGradesRegister', () => {
  beforeEach(() => {
    [mockCourse, mockExam, mockAttempts].forEach((mock) => mock.mockReset());
    mockCourse.mockResolvedValue({ id: 3, title: 'دوره نمونه' });
  });

  it('reports an exam-less course with an empty register', async () => {
    mockExam.mockResolvedValue(null);

    const register = await getGradesRegister(3);

    expect(register?.exam).toMatchObject({ exists: false });
    expect(register?.rows).toEqual([]);
  });

  it('shows only the participants who actually attempted the exam', async () => {
    mockExam.mockResolvedValue({ id: 5, title: 'آزمون پایان دوره', maximumScore: 100 });
    mockAttempts.mockResolvedValue([
      {
        id: 1,
        userId: 1,
        status: 'graded',
        awarded: 80,
        total: 100,
        user: { fullName: 'علی رضایی', nationalId: '0012345678' },
      },
    ]);

    const register = await getGradesRegister(3);

    expect(register?.rows).toHaveLength(1);
    expect(register?.rows[0]).toMatchObject({
      userId: 1,
      awarded: 80,
      total: 100,
      percentage: 80,
      inProgress: false,
    });
    expect(register?.summary).toEqual({ gradedCount: 1, averagePercentage: 80 });
  });

  it('keeps the newest attempt per user when several exist', async () => {
    mockExam.mockResolvedValue({ id: 5, title: 'آزمون پایان دوره', maximumScore: 100 });
    mockAttempts.mockResolvedValue([
      { id: 1, userId: 1, status: 'graded', awarded: 40, total: 100, user: { fullName: 'علی رضایی', nationalId: null } },
      { id: 2, userId: 1, status: 'graded', awarded: 90, total: 100, user: { fullName: 'علی رضایی', nationalId: null } },
    ]);

    const register = await getGradesRegister(3);

    expect(register?.rows).toHaveLength(1);
    expect(register?.rows[0]).toMatchObject({ awarded: 90, percentage: 90 });
  });

  it('marks an ungraded latest attempt as in progress, never as zero', async () => {
    mockExam.mockResolvedValue({ id: 5, title: 'آزمون پایان دوره', maximumScore: 100 });
    mockAttempts.mockResolvedValue([
      { id: 1, userId: 1, status: 'graded', awarded: 70, total: 100, user: { fullName: 'علی رضایی', nationalId: null } },
      { id: 2, userId: 2, status: 'in_progress', awarded: null, total: null, user: { fullName: 'مریم کریمی', nationalId: null } },
    ]);

    const register = await getGradesRegister(3);

    expect(register?.rows[0]).toMatchObject({ awarded: 70, inProgress: false });
    expect(register?.rows[1]).toMatchObject({ userId: 2, awarded: null, inProgress: true });
    expect(register?.summary).toEqual({ gradedCount: 1, averagePercentage: 70 });
  });

  it('uses the attempt’s own recorded total as the denominator', async () => {
    mockExam.mockResolvedValue({ id: 5, title: 'آزمون پایان دوره', maximumScore: 20 });
    mockAttempts.mockResolvedValue([
      { id: 1, userId: 1, status: 'graded', awarded: 18, total: 20, user: { fullName: 'علی رضایی', nationalId: null } },
    ]);

    const register = await getGradesRegister(3);

    expect(register?.rows[0]).toMatchObject({ awarded: 18, total: 20, percentage: 90 });
  });
});
