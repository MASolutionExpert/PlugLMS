/**
 * The exam view is paged server-side: the questions, the archived questions and the attempts are
 * three independent lists, each with its own cursor. The counters always describe the whole exam,
 * so the page metadata is pinned here.
 */

jest.mock('./prisma', () => ({
  // The real error-code helpers are kept: the pagination behaviour under test depends on them.
  ...jest.requireActual('./prisma'),
  prisma: {
    exam: { findUnique: jest.fn() },
    examQuestion: { findMany: jest.fn(), count: jest.fn() },
    examAttempt: { count: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    examAttemptAnswer: { groupBy: jest.fn() },
  },
}));

import { prisma } from './prisma';
import {
  EXAM_PAGE_DEFAULT,
  EXAM_PAGE_MAX,
  getExamView,
  parseExamViewOptions,
} from './exams';

const mockExamFindUnique = prisma.exam.findUnique as unknown as jest.Mock;
const mockQuestionFindMany = prisma.examQuestion.findMany as unknown as jest.Mock;
const mockQuestionCount = prisma.examQuestion.count as unknown as jest.Mock;
const mockAttemptCount = prisma.examAttempt.count as unknown as jest.Mock;
const mockAttemptFindFirst = prisma.examAttempt.findFirst as unknown as jest.Mock;
const mockAttemptFindMany = prisma.examAttempt.findMany as unknown as jest.Mock;
const mockAnswerGroupBy = prisma.examAttemptAnswer.groupBy as unknown as jest.Mock;

function question(id: number, position: number, archivedAt: string | null) {
  return {
    id,
    position,
    prompt: `Question ${id}`,
    type: 'single',
    score: 10,
    reference: 'A',
    explanation: 'Because',
    archivedAt: archivedAt ? new Date(archivedAt) : null,
    options: [{ id: id * 10, label: 'Yes', isCorrect: true, position: 0 }],
  };
}

const activeQuestions = [question(1, 0, null), question(2, 1, null), question(3, 2, null)];
const archivedQuestions = [question(11, 0, '2026-01-01T00:00:00.000Z'), question(12, 1, '2026-01-02T00:00:00.000Z')];

const attempts = [
  {
    id: 30,
    userId: 2,
    attemptNumber: 1,
    status: 'graded',
    awarded: 80,
    total: 100,
    startedAt: new Date('2026-03-02T09:00:00.000Z'),
    submittedAt: new Date('2026-03-02T10:00:00.000Z'),
    user: { fullName: 'Ali' },
  },
  {
    id: 20,
    userId: 3,
    attemptNumber: 2,
    status: 'graded',
    awarded: 60,
    total: 100,
    startedAt: new Date('2026-03-01T09:00:00.000Z'),
    submittedAt: new Date('2026-03-01T10:00:00.000Z'),
    user: { fullName: 'Sara' },
  },
  {
    id: 10,
    userId: 4,
    attemptNumber: 1,
    status: 'in_progress',
    awarded: null,
    total: null,
    startedAt: new Date('2026-03-03T09:00:00.000Z'),
    submittedAt: null,
    user: { fullName: 'Reza' },
  },
];

beforeEach(() => {
  mockExamFindUnique.mockReset();
  mockQuestionFindMany.mockReset();
  mockQuestionCount.mockReset();
  mockAttemptCount.mockReset();
  mockAttemptFindFirst.mockReset();
  mockAttemptFindMany.mockReset();
  mockAnswerGroupBy.mockReset();

  // No question carries a stored answer unless a test says otherwise.
  mockAnswerGroupBy.mockResolvedValue([]);

  mockExamFindUnique.mockResolvedValue({
    id: 9,
    courseId: 5,
    title: 'Final exam',
    description: null,
    status: 'open',
    durationSeconds: 3600,
    maximumScore: 100,
    attemptLimit: 3,
    shuffleQuestions: false,
  });

  mockQuestionFindMany.mockImplementation(
    (args: {
      where: { archivedAt: { not: null } | null; position?: { gt: number } };
      take?: number;
    }) => {
      const rows = args.where.archivedAt === null ? activeQuestions : archivedQuestions;
      const after = args.where.position?.gt ?? -1;
      const take = args.take ?? rows.length;
      return Promise.resolve(rows.filter((row) => row.position > after).slice(0, take));
    },
  );
  mockQuestionCount.mockImplementation((args: { where: { archivedAt: { not: null } | null } }) =>
    Promise.resolve(args.where.archivedAt === null ? activeQuestions.length : archivedQuestions.length),
  );

  mockAttemptCount.mockImplementation((args: { where: { status?: string } }) =>
    Promise.resolve(args.where.status === 'graded' ? 2 : attempts.length),
  );
  mockAttemptFindFirst.mockResolvedValue({ awarded: 80 });
  mockAttemptFindMany.mockImplementation(
    (args: { take?: number; cursor?: { id?: number } }) => {
      const cursorId = args.cursor?.id ?? Number.MAX_SAFE_INTEGER;
      const take = args.take ?? attempts.length;
      return Promise.resolve(attempts.filter((row) => row.id < cursorId).slice(0, take));
    },
  );
});

describe('parseExamViewOptions', () => {
  it('uses the default page size and no cursor', () => {
    const result = parseExamViewOptions(new URLSearchParams());

    expect(result).toEqual({
      ok: true,
      options: {
        questionsCursor: null,
        questionsLimit: EXAM_PAGE_DEFAULT,
        archivedCursor: null,
        archivedLimit: EXAM_PAGE_DEFAULT,
        attemptsCursor: null,
        attemptsLimit: EXAM_PAGE_DEFAULT,
      },
    });
  });

  it('reads the cursor and the limit of every list', () => {
    const params = new URLSearchParams({
      questionsCursor: '5',
      questionsLimit: '20',
      archivedCursor: '7',
      attemptsLimit: '10',
    });

    const result = parseExamViewOptions(params);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.options.questionsCursor).toBe(5);
    expect(result.options.questionsLimit).toBe(20);
    expect(result.options.archivedCursor).toBe(7);
    expect(result.options.attemptsCursor).toBeNull();
    expect(result.options.attemptsLimit).toBe(10);
  });

  it('caps the limit at the maximum page size', () => {
    const result = parseExamViewOptions(new URLSearchParams({ questionsLimit: '5000' }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.options.questionsLimit).toBe(EXAM_PAGE_MAX);
  });

  it('rejects a cursor that is not a positive integer', () => {
    const result = parseExamViewOptions(new URLSearchParams({ attemptsCursor: '-3' }));

    expect(result).toEqual({ ok: false, message: 'پارامتر صفحه نامعتبر است' });
  });
});

describe('getExamView', () => {
  it('answers null when the course has no exam', async () => {
    mockExamFindUnique.mockResolvedValue(null);

    expect(await getExamView(5)).toBeNull();
  });

  it('returns one page of questions and the cursor of the next page', async () => {
    const view = await getExamView(5, { questionsLimit: 2 });

    expect(view?.questions.map((row) => row.id)).toEqual([1, 2]);
    expect(view?.questionsPage.total).toBe(activeQuestions.length);
    expect(view?.questionsPage.nextCursor).toBe(1);
  });

  it('asks the database for one row more than the page', async () => {
    await getExamView(5, { questionsLimit: 2, attemptsLimit: 2 });

    expect(mockQuestionFindMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3 }));
    expect(mockAttemptFindMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3 }));
  });

  it('pages the archived questions with their own cursor', async () => {
    const view = await getExamView(5, { archivedLimit: 1 });

    expect(view?.archivedQuestions).toHaveLength(1);
    expect(view?.archivedQuestionsPage.total).toBe(archivedQuestions.length);
    expect(view?.archivedQuestionsPage.nextCursor).toBe(0);
  });

  it('reports the attempts of the page with their own denominator', async () => {
    const view = await getExamView(5, { attemptsLimit: 3 });

    expect(view?.attempts.total).toBe(attempts.length);
    expect(view?.attempts.graded).toBe(2);
    expect(view?.attempts.latestAwarded).toBe(80);
    expect(view?.attemptsPage.total).toBe(attempts.length);
    expect(view?.attemptsPage.nextCursor).toBeNull();

    const [graded, , inProgress] = view?.attemptRows ?? [];
    expect(graded?.fullName).toBe('Ali');
    expect(graded?.awarded).toBe(80);
    expect(graded?.total).toBe(100);
    expect(graded?.percentage).toBe(80);
    expect(inProgress?.awarded).toBeNull();
    expect(inProgress?.percentage).toBeNull();
  });

  it('continues the attempt list after the cursor', async () => {
    const view = await getExamView(5, { attemptsCursor: 30, attemptsLimit: 1 });

    expect(mockAttemptFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { id: 30 }, skip: 1 }),
    );
    expect(view?.attemptRows.map((row) => row.attemptId)).toEqual([20]);
    expect(view?.attemptsPage.nextCursor).toBe(20);
  });

  it('exposes the answer key and marks the questions that already carry a submitted answer', async () => {
    mockAnswerGroupBy.mockResolvedValue([{ questionId: 2 }]);

    const view = await getExamView(5, { questionsLimit: 2, archivedLimit: 1 });

    expect(mockAnswerGroupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { questionId: { in: [1, 2, 11] } } }),
    );
    expect(view?.questions.map((row) => row.hasAnswers)).toEqual([false, true]);
    const [first] = view?.questions ?? [];
    expect(first?.options[0]?.isCorrect).toBe(true);
    expect(first?.reference).toBe('A');
    expect(view?.archivedQuestions[0]?.hasAnswers).toBe(false);
  });

  it('asks the database for the answered question ids of the whole page at once', async () => {
    await getExamView(5, { questionsLimit: 2 });

    expect(mockAnswerGroupBy).toHaveBeenCalledTimes(1);
  });
});
