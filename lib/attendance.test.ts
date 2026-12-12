/**
 * Attendance is written from webhook deliveries that PlugNmeet can repeat, so the write path must
 * survive duplicates: the unique constraint turns the second join into a P2002, which reopens the
 * presence segment instead of failing, and a repeated leave closes the segment only once.
 */

jest.mock('./prisma', () => ({
  // The real error-code helpers are kept: the duplicate detection under test depends on them.
  ...jest.requireActual('./prisma'),
  prisma: {
    courseAttendance: {
      create: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
    },
  },
}));

import { prisma } from './prisma';
import { recordAttendance, recordParticipantLeave } from './attendance';

const mockCreate = prisma.courseAttendance.create as unknown as jest.Mock;
const mockUpdateMany = prisma.courseAttendance.updateMany as unknown as jest.Mock;
const mockFindUnique = prisma.courseAttendance.findUnique as unknown as jest.Mock;

const input = {
  courseId: 3,
  userId: 42,
  phone: '9123456789',
  source: 'webinar' as const,
};

describe('recordAttendance', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    mockUpdateMany.mockReset();
    mockUpdateMany.mockResolvedValue({ count: 1 });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('inserts the attendance row with its first presence segment', async () => {
    mockCreate.mockResolvedValue({ id: 1 });

    await recordAttendance(input);

    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0].data).toMatchObject({
      courseId: 3,
      userId: 42,
      phone: '9123456789',
      source: 'webinar',
    });
    expect(mockCreate.mock.calls[0][0].data.lastJoinedAt).toBeInstanceOf(Date);
  });

  it('treats a duplicate (P2002) as a re-join: reopens the segment and stays silent', async () => {
    mockCreate.mockRejectedValue({ code: 'P2002' });

    await expect(recordAttendance(input)).resolves.toBeUndefined();
    expect(mockUpdateMany).toHaveBeenCalledWith({
      where: { courseId: 3, phone: '9123456789' },
      data: { lastJoinedAt: expect.any(Date), leftAt: null },
    });
    expect(console.error).not.toHaveBeenCalled();
  });

  it('logs any other failure without breaking the caller', async () => {
    mockCreate.mockRejectedValue(new Error('connection lost'));

    await expect(recordAttendance(input)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
    expect(mockUpdateMany).not.toHaveBeenCalled();
  });
});

describe('recordParticipantLeave', () => {
  const base = { id: 7, lastJoinedAt: new Date('2026-12-12T10:00:00Z'), leftAt: null };

  beforeEach(() => {
    mockFindUnique.mockReset();
    mockUpdateMany.mockReset();
    mockUpdateMany.mockResolvedValue({ count: 1 });
  });

  it('ignores a phone without an attendance row', async () => {
    mockFindUnique.mockResolvedValue(null);

    await recordParticipantLeave({ courseId: 3, phone: '9123456789' });

    expect(mockUpdateMany).not.toHaveBeenCalled();
  });

  it('ignores a duplicate leave (the segment is already closed)', async () => {
    mockFindUnique.mockResolvedValue({ ...base, leftAt: new Date('2026-12-12T11:00:00Z') });

    await recordParticipantLeave({ courseId: 3, phone: '9123456789' });

    expect(mockUpdateMany).not.toHaveBeenCalled();
  });

  it('adds the closed segment to the stored duration', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-12T10:23:05Z'));
    mockFindUnique.mockResolvedValue({ ...base, durationSeconds: 120 });

    await recordParticipantLeave({ courseId: 3, phone: '9123456789' });

    // 10:00:00 → 10:23:05 = 1385 s, plus the 120 s already stored.
    expect(mockUpdateMany).toHaveBeenCalledWith({
      where: { id: 7, leftAt: null },
      data: { leftAt: expect.any(Date), durationSeconds: { increment: 1385 } },
    });
    jest.useRealTimers();
  });

  it('starts the segment at the first join when no lastJoinedAt exists (legacy rows)', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-12T10:00:45Z'));
    mockFindUnique.mockResolvedValue({
      id: 7,
      joinedAt: new Date('2026-12-12T10:00:00Z'),
      lastJoinedAt: null,
      leftAt: null,
    });

    await recordParticipantLeave({ courseId: 3, phone: '9123456789' });

    expect(mockUpdateMany).toHaveBeenCalledWith({
      where: { id: 7, leftAt: null },
      data: { leftAt: expect.any(Date), durationSeconds: { increment: 45 } },
    });
    jest.useRealTimers();
  });

  it('never stores a negative segment when the clock drifted back', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-12T09:59:00Z'));
    mockFindUnique.mockResolvedValue(base);

    await recordParticipantLeave({ courseId: 3, phone: '9123456789' });

    expect(mockUpdateMany).toHaveBeenCalledWith({
      where: { id: 7, leftAt: null },
      data: { leftAt: expect.any(Date), durationSeconds: { increment: 0 } },
    });
    jest.useRealTimers();
  });
});
