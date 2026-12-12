/**
 * The exam view is paged server-side: the questions and the archived questions are two
 * independent lists, each with its own cursor. The attempt statistics are aggregate-only
 * (counters and averages, no per-participant rows), and the counters always describe the whole
 * exam, so the aggregate shape is pinned here.
 */

jest.mock('./prisma', () => ({
  // The real error-code helpers are kept: the pagination behaviour under test depends on them.
  ...jest.requireActual('./prisma'),
  prisma: {
    exam: { findUnique: jest.fn() },
    examQuestion: { findMany: jest.fn(), count: jest.fn() },
    examAttempt: { count: jest.fn(), findFirst: jest.fn(), groupBy: jest.fn() },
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
const mockAttemptGroupBy = prisma.examAttempt.groupBy as unknown as jest.Mock;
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

const latestGradedSubmittedAt = new Date('2026-03-02T10:00:00.000Z');

beforeEach(() => {
  mockExamFindUnique.mockReset();
  mockQuestionFindMany.mockReset();
  mockQuestionCount.mockReset();
  mockAttemptCount.mockReset();
  mockAttemptFindFirst.mockReset();
  mockAttemptGroupBy.mockReset();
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

  // Three attempts: two graded (80/100 and 60/100), one still in progress.
  mockAttemptCount.mockImplementation((args: { where: { status?: string } }) => {
    if (args.where.status === 'graded') return Promise.resolve(2);
    if (args.where.status === 'in_progress') return Promise.resolve(1);
    return Promise.resolve(3);
  });
  mockAttemptFindFirst.mockResolvedValue({ submittedAt: latestGradedSubmittedAt });
  mockAttemptGroupBy.mockImplementation((args: { by: string[] }) => {
    if (args.by.length === 1 && args.by[0] === 'userId') {
      // Three distinct participants hold the three attempts.
      return Promise.resolve([{ userId: 2 }, { userId: 3 }, { userId: 4 }]);
    }
    // by: ['awarded', 'total'] — the score pairs of the graded attempts with their counts.
    return Promise.resolve([
      { awarded: 80, total: 100, _count: { _all: 1 } },
      { awarded: 60, total: 100, _count: { _all: 1 } },
    ]);
  });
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
      },
    });
  });

  it('reads the cursor and the limit of every list', () => {
    const params = new URLSearchParams({
      questionsCursor: '5',
      questionsLimit: '20',
      archivedCursor: '7',
      archivedLimit: '10',
    });

    const result = parseExamViewOptions(params);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.options.questionsCursor).toBe(5);
    expect(result.options.questionsLimit).toBe(20);
    expect(result.options.archivedCursor).toBe(7);
    expect(result.options.archivedLimit).toBe(10);
  });

  it('caps the limit at the maximum page size', () => {
    const result = parseExamViewOptions(new URLSearchParams({ questionsLimit: '5000' }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.options.questionsLimit).toBe(EXAM_PAGE_MAX);
  });

  it('rejects a cursor that is not a positive integer', () => {
    const result = parseExamViewOptions(new URLSearchParams({ archivedCursor: '-3' }));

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
    await getExamView(5, { questionsLimit: 2 });

    expect(mockQuestionFindMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3 }));
  });

  it('pages the archived questions with their own cursor', async () => {
    const view = await getExamView(5, { archivedLimit: 1 });

    expect(view?.archivedQuestions).toHaveLength(1);
    expect(view?.archivedQuestionsPage.total).toBe(archivedQuestions.length);
    expect(view?.archivedQuestionsPage.nextCursor).toBe(0);
  });

  it('reports the attempt statistics as aggregates only', async () => {
    const view = await getExamView(5);

    expect(view?.attempts).toEqual({
      total: 3,
      graded: 2,
      inProgress: 1,
      participants: 3,
      averageAwarded: 70,
      averagePercentage: 70,
      latestSubmittedAt: latestGradedSubmittedAt.toISOString(),
    });
    // No per-participant rows: the names and individual scores live in the grades register.
    expect(view).not.toHaveProperty('attemptRows');
    expect(view).not.toHaveProperty('attemptsPage');
  });

  it('weights the averages by the count of each score pair', async () => {
    mockAttemptGroupBy.mockImplementation((args: { by: string[] }) => {
      if (args.by.length === 1) return Promise.resolve([{ userId: 2 }, { userId: 3 }]);
      // Two attempts at 40/100 and one at 100/100: the mean is (40+40+100)/3 = 60, not 70.
      return Promise.resolve([
        { awarded: 40, total: 100, _count: { _all: 2 } },
        { awarded: 100, total: 100, _count: { _all: 1 } },
      ]);
    });

    const view = await getExamView(5);

    expect(view?.attempts.averageAwarded).toBe(60);
    expect(view?.attempts.averagePercentage).toBe(60);
    expect(view?.attempts.participants).toBe(2);
  });

  it('answers zero averages when nothing is graded yet', async () => {
    mockAttemptCount.mockResolvedValue(0);
    mockAttemptGroupBy.mockResolvedValue([]);
    mockAttemptFindFirst.mockResolvedValue(null);

    const view = await getExamView(5);

    expect(view?.attempts).toMatchObject({
      total: 0,
      graded: 0,
      averageAwarded: 0,
      averagePercentage: 0,
      latestSubmittedAt: null,
    });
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
