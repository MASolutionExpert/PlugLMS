/**
 * Phase 3 — exam engine (server side).
 *
 * One executable exam per course. Questions are authored in display order; an attempt stores the
 * order questions were shown in (`snapshotOrder`) and the submitted answers, so grading never
 * depends on the live question table. Grading happens here and only here: the client submits
 * selections, never a score.
 *
 * Permission checks live in app/api/.../route.ts via authorize(...) (charter section 2).
 */

import { prisma } from './prisma';
import {
  type ExamQuestionType,
  type SubmittedAnswer,
  randomSeed,
  scoreExam,
  shuffleIndices,
} from './exam';

export interface ExamQuestionOptionView {
  id: number;
  label: string;
}

export interface ExamQuestionView {
  id: number;
  position: number;
  prompt: string;
  type: string;
  score: number;
  /** Grading fields are only exposed to the examiner, never to a participant taking the exam. */
  reference: string | null;
  explanation: string | null;
  options: ExamQuestionOptionView[];
}

export interface ExamView {
  id: number;
  courseId: number;
  title: string;
  description: string | null;
  status: string;
  durationSeconds: number;
  maximumScore: number;
  attemptLimit: number;
  timeLimitSeconds: number;
  shuffleQuestions: boolean;
  questions: ExamQuestionView[];
  attempts: { total: number; graded: number; latestAwarded: number | null };
}

export interface ExamAttemptView {
  attemptId: number;
  attemptNumber: number;
  status: string;
  startedAt: string;
  submittedAt: string | null;
  /** Total points of the questions shown in this attempt. */
  total: number;
  /** Set only after the attempt is submitted and graded. */
  awarded: number | null;
  percentage: number | null;
  questions: ExamQuestionView[];
  answers: Record<number, SubmittedAnswer>;
}

/** Rebuild the answer a participant submitted for one question (stored as JSON). */
function toSubmittedAnswer(raw: unknown): SubmittedAnswer {
  const value = (raw ?? {}) as { selected?: unknown; text?: unknown };
  const selected = Array.isArray(value.selected)
    ? value.selected.filter((item): item is number => typeof item === 'number')
    : [];
  const text = typeof value.text === 'string' ? value.text : undefined;
  return text ? { selected, text } : { selected };
}

/** Map a question row into the shape that is safe to expose. */
function questionView(
  question: {
    id: number;
    position: number;
    prompt: string;
    type: string;
    score: number;
    reference: string | null;
    explanation: string | null;
    options: Array<{ id: number; label: string; isCorrect: boolean }>;
  },
  includeAnswers: boolean,
): ExamQuestionView {
  return {
    id: question.id,
    position: question.position,
    prompt: question.prompt,
    type: question.type,
    score: question.score,
    reference: includeAnswers ? question.reference : null,
    explanation: includeAnswers ? question.explanation : null,
    options: question.options.map((option) => ({ id: option.id, label: option.label })),
  };
}

/** Load the exam for a course with everything the examiner UI needs. */
export async function getExamView(courseId: number): Promise<ExamView | null> {
  const exam = await prisma.exam.findUnique({
    where: { courseId },
    include: {
      questions: {
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        include: { options: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
      },
      // Most recently submitted first, so "latest awarded" is well-defined (charter: no arbitrary order).
      attempts: { orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }], select: { awarded: true, status: true } },
    },
  });
  if (!exam) return null;

  const graded = exam.attempts.filter((attempt) => attempt.status === 'graded');
  const latestAwarded = graded.length > 0 ? graded[0].awarded : null;

  return {
    id: exam.id,
    courseId: exam.courseId,
    title: exam.title,
    description: exam.description,
    status: exam.status,
    durationSeconds: exam.durationSeconds,
    maximumScore: exam.maximumScore,
    attemptLimit: exam.attemptLimit,
    timeLimitSeconds: exam.timeLimitSeconds,
    shuffleQuestions: exam.shuffleQuestions,
    questions: exam.questions.map((question) => questionView(question, true)),
    attempts: { total: exam.attempts.length, graded: graded.length, latestAwarded },
  };
}

export interface ParticipantExamSummary {
  examId: number;
  courseId: number;
  courseTitle: string;
  title: string;
  description: string | null;
  durationSeconds: number;
  maximumScore: number;
  attemptLimit: number;
  questionCount: number;
  /** Attempts the participant has already spent (submitted or graded; in-progress ones do not count). */
  usedAttempts: number;
  /** True while an attempt of this participant is still open, so the UI offers "resume" instead of "start". */
  inProgress: boolean;
  latestAwarded: number | null;
  latestPercentage: number | null;
}

/**
 * Open exams of the courses a participant is enrolled in — the participant read path.
 *
 * Questions are deliberately not returned here: a participant must not receive the answer key or
 * the explanations before submitting. Everything about answering lives behind
 * POST /api/exams/[examId]/attempts, which returns a shuffled snapshot without grading fields.
 */
export async function listOpenExamsForUser(userId: number): Promise<ParticipantExamSummary[]> {
  const exams = await prisma.exam.findMany({
    where: {
      status: 'open',
      course: { participants: { some: { userId } } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: {
      course: { select: { id: true, title: true } },
      _count: { select: { questions: true } },
      attempts: {
        where: { userId },
        orderBy: [{ attemptNumber: 'desc' }],
        select: { status: true, awarded: true, total: true },
      },
    },
  });

  return exams.map((exam) => {
    const graded = exam.attempts.filter((attempt) => attempt.status === 'graded');
    const usedAttempts = exam.attempts.filter((attempt) => attempt.status !== 'in_progress').length;
    // Newest graded attempt wins (same ordering rule the operator report uses).
    const latest = graded[0] ?? null;
    const percentage =
      latest && latest.total && latest.total > 0
        ? Math.round(((latest.awarded ?? 0) / latest.total) * 10000) / 100
        : null;
    return {
      examId: exam.id,
      courseId: exam.course.id,
      courseTitle: exam.course.title,
      title: exam.title,
      description: exam.description,
      durationSeconds: exam.durationSeconds,
      maximumScore: exam.maximumScore,
      attemptLimit: exam.attemptLimit,
      questionCount: exam._count.questions,
      usedAttempts,
      inProgress: exam.attempts.some((attempt) => attempt.status === 'in_progress'),
      latestAwarded: latest?.awarded ?? null,
      latestPercentage: percentage,
    };
  });
}

/** Display-ordered questions with their options as ExamQuestionLike rows. */
function gradedQuestionRows(
  questions: Array<{
    id: number;
    position: number;
    type: string;
    score: number;
    reference: string | null;
    options: Array<{ label: string; isCorrect: boolean }>;
  }>,
) {
  return questions.map((question) => ({
    id: question.id,
    type: question.type as ExamQuestionType,
    score: question.score,
    reference: question.reference,
    options: question.options.map((option) => ({ text: option.label, isCorrect: option.isCorrect })),
  }));
}

/**
 * Start (or resume) the participant's attempt. Each attempt stores a private snapshot of the
 * question order; when shuffle is enabled the order is shuffled with a fresh seed, otherwise the
 * authored order is kept. An in-progress attempt is resumed, never duplicated.
 */
export async function startAttempt(input: {
  examId: number;
  userId: number;
}): Promise<ExamAttemptView | { error: string; status: number }> {
  const exam = await prisma.exam.findUnique({
    where: { id: input.examId },
    include: {
      questions: {
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        include: { options: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
      },
    },
  });
  if (!exam) return { error: 'آزمون یافت نشد', status: 404 };
  if (exam.status !== 'open') return { error: 'این آزمون در حال حاضر باز نیست', status: 409 };
  if (exam.questions.length === 0) return { error: 'این آزمون هنوز سؤالی ندارد', status: 409 };

  const previous = await prisma.examAttempt.findMany({
    where: { examId: exam.id, userId: input.userId },
    orderBy: [{ attemptNumber: 'desc' }],
  });
  const usedAttempts = previous.filter((attempt) => attempt.status !== 'in_progress').length;
  if (usedAttempts >= exam.attemptLimit && !previous.some((attempt) => attempt.status === 'in_progress')) {
    return { error: 'تعداد مجاز تلاش‌های شما در این آزمون به پایان رسیده است', status: 403 };
  }

  const preferredOrder = exam.shuffleQuestions
    ? shuffleIndices(randomSeed(), exam.questions.length)
    : Array.from({ length: exam.questions.length }, (_, index) => index);

  const resume = previous.find((attempt) => attempt.status === 'in_progress');
  let attemptId: number;
  let startedAt: Date;
  let attemptNumber: number;
  let order: number[];
  if (resume) {
    // Resume keeps the order the participant already saw; shuffling again would move the questions
    // between page loads and could make a partially spoken attempt inconsistent.
    const resumed = (Array.isArray(resume.snapshotOrder) && resume.snapshotOrder.length > 0)
      ? (resume.snapshotOrder as number[])
      : preferredOrder;
    await prisma.examAttempt.update({
      where: { id: resume.id },
      data: { snapshotOrder: resumed, updatedAt: new Date() },
    });
    attemptId = resume.id;
    startedAt = resume.startedAt;
    attemptNumber = resume.attemptNumber;
    order = resumed;
  } else {
    const created = await prisma.examAttempt.create({
      data: {
        examId: exam.id,
        userId: input.userId,
        attemptNumber: usedAttempts + 1,
        snapshotOrder: preferredOrder,
      },
    });
    attemptId = created.id;
    startedAt = created.startedAt;
    attemptNumber = usedAttempts + 1;
    order = preferredOrder;
  }
  const stored = await prisma.examAttemptAnswer.findMany({ where: { attemptId } });
  const ordered = order.map((index) => exam.questions[index]).filter(Boolean);
  const answerMap = new Map<number, SubmittedAnswer>();
  for (const row of stored) answerMap.set(row.questionId, toSubmittedAnswer(row.answer));

  return {
    attemptId,
    attemptNumber,
    status: 'in_progress',
    startedAt: startedAt.toISOString(),
    submittedAt: null,
    total: ordered.reduce((sum, question) => sum + question.score, 0),
    awarded: null,
    percentage: null,
    questions: ordered.map((question) => questionView(question, false)),
    answers: Object.fromEntries(answerMap),
  };
}

/** Answers keyed by question id for the questions shown in this attempt. */
function answersById(
  rows: Array<{ questionId: number; answer: unknown }>,
  questions: ExamQuestionView[],
): Record<number, SubmittedAnswer> {
  const byId = new Map(rows.map((row) => [row.questionId, toSubmittedAnswer(row.answer)]));
  return Object.fromEntries(questions.map((question) => [question.id, byId.get(question.id) ?? { selected: [] }]));
}

/**
 * Submit the participant's answers and grade the attempt. The participant's own input is stored
 * first, then grading re-reads it from the DB and re-applies the stored correct answers, so the
 * score can never be supplied by the client.
 */
export async function submitAttempt(input: {
  attemptId: number;
  userId: number;
  answers: Array<{ questionId: number; selected: number[]; text?: string }>;
}): Promise<ExamAttemptView | { error: string; status: number }> {
  const attempt = await prisma.examAttempt.findUnique({
    where: { id: input.attemptId },
    include: {
      exam: {
        include: {
          questions: {
            orderBy: [{ position: 'asc' }, { id: 'asc' }],
            include: { options: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
          },
        },
      },
    },
  });
  if (!attempt) return { error: 'تلاش آزمون یافت نشد', status: 404 };
  if (attempt.userId !== input.userId) return { error: 'شما مجاز به تغییر این تلاش نیستید', status: 403 };
  if (attempt.status !== 'in_progress') return { error: 'این تلاش قبلاً ارسال شده است', status: 409 };

  // Enforce the total wall-clock limit server-side (startedAt + durationSeconds). A small grace
  // period (60s) absorbs client/network latency so an on-time submit that arrives a few seconds
  // late is not unfairly rejected.
  const deadline = attempt.startedAt.getTime() + attempt.exam.durationSeconds * 1000 + 60_000;
  if (Date.now() > deadline) {
    await prisma.examAttempt.update({
      where: { id: attempt.id },
      data: { status: 'graded', total: attempt.exam.maximumScore, awarded: 0, submittedAt: new Date(), finishedAt: new Date(), updatedAt: new Date() },
    });
    return { error: 'زمان آزمون به پایان رسیده است', status: 403 };
  }

  // Only questions in this attempt's snapshot are accepted.
  const order = ((attempt.snapshotOrder as number[]) ?? []);
  const snapshotQuestions = order.map((index) => attempt.exam.questions[index]).filter(Boolean);
  const visibleIds = new Set(snapshotQuestions.map((question) => question.id));
  // Persist every submitted answer in a single transaction (one round-trip per answer, but atomic
  // and without the per-call overhead of N separate Prisma invocations).
  const accepted = input.answers.filter((answer) => visibleIds.has(answer.questionId));
  if (accepted.length > 0) {
    const writes = accepted.map((answer) => {
      const payload: SubmittedAnswer = answer.text
        ? { selected: answer.selected, text: answer.text }
        : { selected: answer.selected };
      return prisma.examAttemptAnswer.upsert({
        where: { attemptId_questionId: { attemptId: attempt.id, questionId: answer.questionId } },
        update: { answer: payload as object, updatedAt: new Date() },
        create: { attemptId: attempt.id, questionId: answer.questionId, answer: payload as object },
      });
    });
    await prisma.$transaction(writes);
  }

  const { rows: stored, awarded, total, percentage } = await prisma.$transaction(async (tx) => {
    const rows = await tx.examAttemptAnswer.findMany({ where: { attemptId: attempt.id } });
    const graded = gradedQuestionRows(snapshotQuestions);
    const submitted = graded.map((question) => {
      const row = rows.find((item) => item.questionId === question.id);
      return row ? toSubmittedAnswer(row.answer) : { selected: [] as number[] };
    });
    const result = scoreExam(graded, submitted);
    // `maximumScore` is the advertised total for the exam (shown in the UI). Scale the raw points so
    // a perfect exam maps onto it while the percentage is preserved; questions summing to less than
    // maximumScore are the norm, so the raw sum alone would under-report the score.
    const total = attempt.exam.maximumScore;
    const awarded = total > 0 ? Math.round((result.percentage / 100) * total) : 0;

    await tx.examAttempt.update({
      where: { id: attempt.id },
      data: {
        total,
        awarded,
        status: 'graded',
        submittedAt: new Date(),
        finishedAt: new Date(),
        updatedAt: new Date(),
      },
    });
    return { rows, awarded, total, percentage: result.percentage };
  });

  const views = snapshotQuestions.map((question, index) => ({ ...question, position: index }));
  return {
    attemptId: attempt.id,
    attemptNumber: attempt.attemptNumber,
    status: 'graded',
    startedAt: attempt.startedAt.toISOString(),
    submittedAt: new Date().toISOString(),
    total,
    awarded,
    percentage,
    questions: views.map((question) => questionView(question, false)),
    answers: answersById(stored, views.map((question) => questionView(question, false))),
  };
}
