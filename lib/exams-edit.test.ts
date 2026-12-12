/**
 * Editing an exam question is the one authoring path that can silently rewrite grades that were
 * already awarded, so its lock rule is pinned here:
 *
 * - the patch is merged onto the current question and the effective state is validated with the
 *   same schema used at creation (one single source of truth for the type-dependent rules);
 * - as soon as a submitted attempt carries an answer for the question, its structural fields
 *   (type, options, reference) are locked; prompt/score/explanation stay editable.
 */

jest.mock('./prisma', () => ({
  prisma: {
    exam: { findUnique: jest.fn() },
    examQuestion: { findUnique: jest.fn(), update: jest.fn() },
    examAttemptAnswer: { count: jest.fn() },
    $transaction: jest.fn(),
  },
}));

import { prisma } from './prisma';
import { updateExamQuestion } from './exams';

const mockExamFindUnique = prisma.exam.findUnique as unknown as jest.Mock;
const mockQuestionFindUnique = prisma.examQuestion.findUnique as unknown as jest.Mock;
const mockQuestionUpdate = prisma.examQuestion.update as unknown as jest.Mock;
const mockAnswerCount = prisma.examAttemptAnswer.count as unknown as jest.Mock;
const mockTransaction = prisma.$transaction as unknown as jest.Mock;

const exam = {
  id: 3,
  courseId: 5,
  title: 'Final exam',
  status: 'open',
  durationSeconds: 3600,
  maximumScore: 100,
  attemptLimit: 3,
  shuffleQuestions: false,
};

/** One single-choice question worth 10 points; option 0 is the correct one. */
const question = {
  id: 11,
  examId: 3,
  position: 0,
  prompt: 'Old prompt',
  type: 'single',
  score: 10,
  reference: null,
  explanation: null,
  archivedAt: null,
  options: [
    { id: 1, label: 'Option A', isCorrect: true, position: 0 },
    { id: 2, label: 'Option B', isCorrect: false, position: 1 },
  ],
};

type UpdateData = {
  prompt?: string;
  type?: string;
  score?: number;
  explanation?: string | null;
  reference?: string | null;
  options?: { deleteMany: Record<string, never>; create: Array<{ label: string; isCorrect: boolean }> };
};

/** Build the row the mocked update would return. */
function updatedRow(data: UpdateData) {
  return {
    ...question,
    prompt: data.prompt ?? question.prompt,
    type: data.type ?? question.type,
    score: data.score ?? question.score,
    explanation: data.explanation ?? question.explanation,
    reference: data.reference ?? question.reference,
    options: data.options
      ? data.options.create.map((option, index) => ({
          id: 100 + index,
          label: option.label,
          isCorrect: option.isCorrect,
          position: index,
        }))
      : question.options,
  };
}

/** The update data sent through the transaction, or undefined when nothing was written. */
function writtenData(): UpdateData | undefined {
  return mockQuestionUpdate.mock.calls[0]?.[0]?.data as UpdateData | undefined;
}

beforeEach(() => {
  mockExamFindUnique.mockReset().mockResolvedValue(exam);
  mockQuestionFindUnique.mockReset().mockResolvedValue(question);
  mockQuestionUpdate.mockReset();
  mockAnswerCount.mockReset().mockResolvedValue(0);
  mockTransaction.mockReset().mockImplementation(
    async (fn: (tx: { examQuestion: { update: jest.Mock } }) => unknown) =>
      fn({ examQuestion: { update: mockQuestionUpdate } }),
  );
  mockQuestionUpdate.mockImplementation(async (args: { data: UpdateData }) => updatedRow(args.data));
});

describe('updateExamQuestion', () => {
  it('edits prompt and score of a question that already carries answers', async () => {
    mockAnswerCount.mockResolvedValue(2);

    const result = await updateExamQuestion(5, 11, { prompt: 'New prompt', score: 5 });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.question.prompt).toBe('New prompt');
    expect(result.question.score).toBe(5);
    expect(result.question.hasAnswers).toBe(true);
    expect(writtenData()?.prompt).toBe('New prompt');
    expect(writtenData()?.options).toBeUndefined();
  });

  it('locks the type, the options and the key once an answer exists', async () => {
    mockAnswerCount.mockResolvedValue(1);

    const options = await updateExamQuestion(5, 11, {
      options: [
        { label: 'Option C', isCorrect: false },
        { label: 'Option D', isCorrect: true },
      ],
    });
    const reference = await updateExamQuestion(5, 11, { reference: 'typed key' });
    const type = await updateExamQuestion(5, 11, { type: 'multiple' });

    expect(options).toMatchObject({ ok: false, status: 409 });
    expect(reference).toMatchObject({ ok: false, status: 409 });
    expect(type).toMatchObject({ ok: false, status: 409 });
    if (options.ok || !options.message.includes('پاسخ ثبت‌شده')) {
      throw new Error(`unexpected message: ${!options.ok ? options.message : 'ok'}`);
    }
    expect(mockQuestionUpdate).not.toHaveBeenCalled();
  });

  it('replaces the options and the key while nothing is answered yet', async () => {
    const result = await updateExamQuestion(5, 11, {
      options: [
        { label: 'Option C', isCorrect: false },
        { label: 'Option D', isCorrect: true },
        { label: 'Option E', isCorrect: false },
        { label: 'Option F', isCorrect: false },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.question.options).toHaveLength(4);
    expect(result.question.options[1]?.isCorrect).toBe(true);
    expect(result.question.hasAnswers).toBe(false);
    expect(writtenData()?.options?.deleteMany).toEqual({});
    expect(writtenData()?.options?.create).toHaveLength(4);
    expect(writtenData()?.options?.create[1]).toMatchObject({ label: 'Option D', isCorrect: true });
  });

  it('validates the effective state, not only the patch', async () => {
    // A single-choice question cannot become short_text without a typed reference.
    const result = await updateExamQuestion(5, 11, { type: 'short_text' });

    expect(result).toMatchObject({
      ok: false,
      status: 422,
      message: 'برای سؤال پاسخ کوتاه، پاسخ مرجع لازم است',
    });
    expect(mockQuestionUpdate).not.toHaveBeenCalled();
  });

  it('rejects an invalid patch before touching the question', async () => {
    const result = await updateExamQuestion(5, 11, { score: -1 });

    expect(result).toMatchObject({ ok: false, status: 422, message: 'امتیاز سؤال نمی‌تواند منفی باشد' });
    expect(mockQuestionUpdate).not.toHaveBeenCalled();
  });

  it('clears the explanation when the patch sends an empty string', async () => {
    const result = await updateExamQuestion(5, 11, { explanation: '' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.question.explanation).toBeNull();
    expect(writtenData()?.explanation).toBeNull();
  });

  it('keeps the reference of a short_text question when only its wording is edited', async () => {
    const shortText = { ...question, type: 'short_text', reference: 'Old key', options: [] };
    mockQuestionFindUnique.mockResolvedValue(shortText);

    const result = await updateExamQuestion(5, 11, { prompt: 'New prompt' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.question.reference).toBe('Old key');
    expect(writtenData()?.reference).toBe('Old key');
  });

  it('changes the type together with a full valid option set', async () => {
    const result = await updateExamQuestion(5, 11, {
      type: 'true_false',
      options: [
        { label: 'درست است', isCorrect: true },
        { label: 'نادرست است', isCorrect: false },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.question.type).toBe('true_false');
    expect(writtenData()?.type).toBe('true_false');
  });

  it('answers 404 when the course has no exam', async () => {
    mockExamFindUnique.mockResolvedValue(null);

    const result = await updateExamQuestion(5, 11, { prompt: 'New prompt' });

    expect(result).toMatchObject({ ok: false, status: 404, message: 'برای این دوره آزمونی ساخته نشده است' });
    expect(mockQuestionUpdate).not.toHaveBeenCalled();
  });

  it('answers 404 for a question of another exam or an archived question', async () => {
    mockQuestionFindUnique.mockResolvedValue({ ...question, examId: 99 });
    const foreign = await updateExamQuestion(5, 11, { prompt: 'New prompt' });

    mockQuestionFindUnique.mockResolvedValue({ ...question, archivedAt: new Date() });
    const archived = await updateExamQuestion(5, 11, { prompt: 'New prompt' });

    mockQuestionFindUnique.mockResolvedValue(null);
    const missing = await updateExamQuestion(5, 11, { prompt: 'New prompt' });

    expect(foreign).toMatchObject({ ok: false, status: 404 });
    expect(archived).toMatchObject({ ok: false, status: 404 });
    expect(missing).toMatchObject({ ok: false, status: 404 });
    expect(mockQuestionUpdate).not.toHaveBeenCalled();
  });
});
