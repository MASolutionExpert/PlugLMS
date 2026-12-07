/**
 * The attempt snapshot and the timeout rule are the two parts of the exam engine that can silently
 * corrupt a score, so they are pinned here:
 *
 * - a snapshot is resolved by stable question id, so archiving or adding a question can never
 *   change what an attempt is graded against (the legacy index format is still readable);
 * - a submission that arrives after the time limit is graded on the answers it carries and the
 *   timeout is stored as metadata, instead of the score being replaced by zero.
 */

jest.mock('./prisma', () => ({
  prisma: {
    exam: { findUnique: jest.fn(), findMany: jest.fn() },
    examAttempt: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    examAttemptAnswer: { findMany: jest.fn(), upsert: jest.fn() },
    $transaction: jest.fn(),
  },
}));

import { prisma } from './prisma';
import { parseAttemptSnapshot, resolveSnapshotQuestions, snapshotValue, submitAttempt } from './exams';

const mockPrisma = prisma as unknown as {
  examAttempt: { findUnique: jest.Mock };
  examAttemptAnswer: { upsert: jest.Mock };
  $transaction: jest.Mock;
};

/** One single-choice question worth 10 points; option 0 is the correct one. */
const question = {
  id: 11,
  position: 0,
  type: 'single',
  score: 10,
  reference: null,
  explanation: null,
  archivedAt: null,
  options: [
    { id: 1, label: 'درست', isCorrect: true, position: 0 },
    { id: 2, label: 'غلط', isCorrect: false, position: 1 },
  ],
};

function attemptRow(startedAt: Date) {
  return {
    id: 7,
    userId: 42,
    examId: 3,
    attemptNumber: 1,
    status: 'in_progress',
    startedAt,
    submittedAt: null,
    finishedAt: null,
    awarded: null,
    total: null,
    timedOut: false,
    snapshotOrder: snapshotValue([question.id]),
    exam: {
      id: 3,
      durationSeconds: 3600,
      maximumScore: 100,
      questions: [question],
    },
  };
}

describe('parseAttemptSnapshot', () => {
  it('reads the current id-based snapshot', () => {
    expect(parseAttemptSnapshot({ version: 2, questionIds: [4, 9] })).toEqual({
      version: 2,
      questionIds: [4, 9],
    });
  });

  it('reads the legacy index-based snapshot', () => {
    expect(parseAttemptSnapshot([0, 2])).toEqual({ version: 1, indexes: [0, 2] });
  });

  it('rejects an empty or unknown value', () => {
    expect(parseAttemptSnapshot([])).toBeNull();
    expect(parseAttemptSnapshot(null)).toBeNull();
    expect(parseAttemptSnapshot({ version: 99 })).toBeNull();
  });
});

describe('resolveSnapshotQuestions', () => {
  it('resolves by question id, so a changed question order does not matter', () => {
    const ordered = [
      { id: 21, position: 0 },
      { id: 11, position: 1 },
    ];
    expect(resolveSnapshotQuestions(snapshotValue([11]), ordered)).toEqual([{ id: 11, position: 1 }]);
  });

  it('resolves a legacy snapshot by position', () => {
    const ordered = [
      { id: 21, position: 0 },
      { id: 11, position: 1 },
    ];
    expect(resolveSnapshotQuestions([1], ordered)).toEqual([{ id: 11, position: 1 }]);
  });

  it('drops questions that no longer exist', () => {
    expect(resolveSnapshotQuestions(snapshotValue([99]), [{ id: 11 }])).toEqual([]);
    expect(resolveSnapshotQuestions([], [{ id: 11 }])).toEqual([]);
  });
});

describe('submitAttempt', () => {
  const txUpdate = jest.fn();
  const txFindMany = jest.fn();

  beforeEach(() => {
    txUpdate.mockReset();
    txFindMany.mockReset();
    mockPrisma.examAttempt.findUnique.mockReset();
    mockPrisma.examAttemptAnswer.upsert.mockReset();
    mockPrisma.$transaction.mockReset();
    mockPrisma.examAttemptAnswer.upsert.mockResolvedValue({});
    txFindMany.mockResolvedValue([{ questionId: question.id, answer: { selected: [0] } }]);
    mockPrisma.$transaction.mockImplementation(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return (arg as (tx: unknown) => unknown)({
          examAttemptAnswer: { findMany: txFindMany },
          examAttempt: { update: txUpdate },
        });
      }
      return Promise.all(arg as Promise<unknown>[]);
    });
  });

  it('grades a late submission on its real answers and records the timeout as metadata', async () => {
    // Started two hours ago for a one-hour exam: the deadline has passed.
    mockPrisma.examAttempt.findUnique.mockResolvedValue(attemptRow(new Date(Date.now() - 2 * 3_600_000)));

    const result = await submitAttempt({
      attemptId: 7,
      userId: 42,
      answers: [{ questionId: question.id, selected: [0] }],
    });

    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.timedOut).toBe(true);
    expect(result.status).toBe('graded');
    // The correct answer earns its points: the timeout does not turn the score into zero.
    expect(result.awarded).toBe(100);
    expect(result.percentage).toBe(100);

    // The submitted payload is persisted instead of being discarded.
    expect(mockPrisma.examAttemptAnswer.upsert).toHaveBeenCalledTimes(1);
    expect(txUpdate).toHaveBeenCalledTimes(1);
    const update = txUpdate.mock.calls[0][0].data as { timedOut: boolean; awarded: number; status: string };
    expect(update.timedOut).toBe(true);
    expect(update.awarded).toBe(100);
    expect(update.status).toBe('graded');
  });

  it('marks an on-time submission as not timed out', async () => {
    mockPrisma.examAttempt.findUnique.mockResolvedValue(attemptRow(new Date(Date.now() - 60_000)));

    const result = await submitAttempt({
      attemptId: 7,
      userId: 42,
      answers: [{ questionId: question.id, selected: [0] }],
    });

    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.timedOut).toBe(false);
    const update = txUpdate.mock.calls[0][0].data as { timedOut: boolean };
    expect(update.timedOut).toBe(false);
  });
});
