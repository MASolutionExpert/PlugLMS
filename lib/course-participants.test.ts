jest.mock('./prisma', () => ({
  prisma: {
    user: { findMany: jest.fn(), createMany: jest.fn(), update: jest.fn() },
    role: { findUnique: jest.fn() },
    courseParticipant: { findMany: jest.fn(), createMany: jest.fn() },
    userRole: { createMany: jest.fn() },
    courseAccessToken: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    $transaction: jest.fn(),
  },
}));

import { prisma } from './prisma';
import { importCourseRoster, normalizeRosterEntries } from './course-participants';

const userFindMany = prisma.user.findMany as unknown as jest.Mock;
const transaction = prisma.$transaction as unknown as jest.Mock;

describe('normalizeRosterEntries', () => {
  it('normalizes phone (Persian digits, leading zero) and keeps the national ID padded', () => {
    const { rows, errors, duplicates } = normalizeRosterEntries([
      { phone: '۰۹۱۲۳۴۵۶۷۸۹', nationalId: '6101234568', fullName: ' علی رضایی ' },
    ]);
    expect(errors).toEqual([]);
    expect(duplicates).toBe(0);
    expect(rows).toEqual([{ phone: '9123456789', fullName: 'علی رضایی', nationalId: '6101234568' }]);
  });

  it('pads a 9-digit national ID that lost its leading zero', () => {
    const { rows } = normalizeRosterEntries([{ phone: '09123456789', nationalId: '123456789', fullName: 'علی رضایی' }]);
    expect(rows[0].nationalId).toBe('0123456789');
  });

  it('reports invalid phones, missing names and empty national IDs per row', () => {
    const { rows, errors } = normalizeRosterEntries([
      { phone: '12345', fullName: 'علی رضایی' },
      { phone: '09123456789', fullName: '' },
      { phone: '09123456789', nationalId: '', fullName: 'علی رضایی' },
    ]);
    expect(rows).toHaveLength(1);
    expect(errors).toEqual([
      { row: 1, reason: 'شماره موبایل نامعتبر است' },
      { row: 2, reason: 'نام کامل لازم است' },
    ]);
  });

  it('deduplicates rows by phone and by national ID', () => {
    const { rows, duplicates } = normalizeRosterEntries([
      { phone: '09123456789', nationalId: '6101234568', fullName: 'علی رضایی' },
      { phone: '9123456789', fullName: 'علی رضایی' },
      { phone: '09351112233', nationalId: '6101234568', fullName: 'مریم کریمی' },
    ]);
    expect(rows).toHaveLength(1);
    expect(duplicates).toBe(2);
  });
});

describe('importCourseRoster', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  function mockTransaction(tx: Record<string, unknown>) {
    transaction.mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(tx));
  }

  it('creates new users, enrolls them and reports the counts', async () => {
    userFindMany.mockImplementation((args: { where?: { nationalId?: unknown; phone?: unknown } }) => {
      if (args.where?.nationalId) return Promise.resolve([]); // no national-ID owners
      return Promise.resolve([]); // no existing users
    });
    const tx = {
      user: {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 11, phone: '9123456789' },
            { id: 12, phone: '9351112233' },
          ]),
        update: jest.fn(),
      },
      role: { findUnique: jest.fn().mockResolvedValue({ id: 3 }) },
      courseParticipant: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn().mockResolvedValue({ count: 2 }) },
      userRole: { createMany: jest.fn().mockResolvedValue({ count: 2 }) },
      courseAccessToken: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn() },
    };
    mockTransaction(tx);

    const outcome = await importCourseRoster(5, [
      { phone: '09123456789', nationalId: '6101234568', fullName: 'علی رضایی' },
      { phone: '09351112233', fullName: 'مریم کریمی' },
    ]);

    expect(tx.user.createMany).toHaveBeenCalledWith({
      data: [
        { fullName: 'علی رضایی', phone: '9123456789', nationalId: '6101234568', isActive: true },
        { fullName: 'مریم کریمی', phone: '9351112233', nationalId: null, isActive: true },
      ],
      skipDuplicates: true,
    });
    expect(tx.courseParticipant.createMany).toHaveBeenCalledWith({
      data: [
        { courseId: 5, userId: 11 },
        { courseId: 5, userId: 12 },
      ],
      skipDuplicates: true,
    });
    expect(outcome.added).toBe(2);
    expect(outcome.usersCreated).toBe(2);
    expect(outcome.valid).toBe(2);
    expect(outcome.errors).toEqual([]);
  });

  it('drops a row whose national ID already belongs to another user and writes nothing', async () => {
    userFindMany.mockImplementation(() =>
      Promise.resolve([{ id: 9, nationalId: '6101234568', phone: '99000000000' }]),
    );

    const outcome = await importCourseRoster(5, [
      { phone: '09123456789', nationalId: '6101234568', fullName: 'علی رضایی' },
    ]);

    expect(transaction).not.toHaveBeenCalled();
    expect(outcome.valid).toBe(0);
    expect(outcome.errors).toEqual([
      { row: 1, reason: 'این کد ملی قبلاً برای کاربر دیگری ثبت شده است' },
    ]);
  });

  it('enriches an existing placeholder user with the real name and national ID', async () => {
    userFindMany.mockImplementation((args: { where?: { nationalId?: unknown; phone?: unknown } }) => {
      if (args.where?.nationalId) return Promise.resolve([]); // national ID not registered yet
      return Promise.resolve([
        { id: 7, phone: '9123456789', fullName: '09123456789', nationalId: null }, // placeholder name
      ]);
    });
    const tx = {
      user: {
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([{ id: 7, phone: '9123456789' }]),
        update: jest.fn().mockResolvedValue({}),
      },
      role: { findUnique: jest.fn().mockResolvedValue({ id: 3 }) },
      courseParticipant: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      userRole: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      courseAccessToken: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn() },
    };
    mockTransaction(tx);

    const outcome = await importCourseRoster(5, [
      { phone: '09123456789', nationalId: '6101234568', fullName: 'علی رضایی' },
    ]);

    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { fullName: 'علی رضایی', nationalId: '6101234568' },
    });
    expect(outcome.usersEnriched).toBe(1);
    expect(outcome.usersCreated).toBe(0);
    expect(outcome.added).toBe(1);
  });
});
