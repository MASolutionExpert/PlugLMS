/**
 * Attendance is written from a webhook delivery that PlugNmeet can repeat, so the write path must
 * survive a duplicate: the unique constraint turns the second delivery into a P2002, which is a
 * normal outcome and not an error. Any other failure is logged but still must not break the
 * delivery that triggered it.
 */

jest.mock('./prisma', () => ({
  // The real error-code helpers are kept: the duplicate detection under test depends on them.
  ...jest.requireActual('./prisma'),
  prisma: {
    courseAttendance: { create: jest.fn() },
  },
}));

import { prisma } from './prisma';
import { recordAttendance } from './attendance';

const mockCreate = prisma.courseAttendance.create as unknown as jest.Mock;

const input = {
  courseId: 3,
  userId: 42,
  phone: '9123456789',
  source: 'webinar' as const,
};

describe('recordAttendance', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('inserts the attendance row', async () => {
    mockCreate.mockResolvedValue({ id: 1 });

    await recordAttendance(input);

    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0].data).toMatchObject({
      courseId: 3,
      userId: 42,
      phone: '9123456789',
      source: 'webinar',
    });
  });

  it('treats a duplicate (P2002) as a normal outcome and stays silent', async () => {
    mockCreate.mockRejectedValue({ code: 'P2002' });

    await expect(recordAttendance(input)).resolves.toBeUndefined();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('logs any other failure without breaking the caller', async () => {
    mockCreate.mockRejectedValue(new Error('connection lost'));

    await expect(recordAttendance(input)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});
