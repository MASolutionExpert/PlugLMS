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

import { Prisma } from '@prisma/client';
import { prisma, isRecordNotFoundError } from './prisma';
import {
  type ExamQuestionType,
  type SubmittedAnswer,
  attemptDenominator,
  examPercentage,
  examScore,
  randomSeed,
  scoreExam,
  shuffleIndices,
} from './exam';
import { examQuestionSchema, examQuestionUpdateSchema } from './validation';

/**
 * Version of the attempt snapshot stored in `ExamAttempt.snapshotOrder`.
 * Version 2 stores stable question ids; version 1 (the legacy format) stored positional indexes.
 */
export const SNAPSHOT_VERSION = 2;

export interface ExamQuestionOptionView {
  id: number;
  label: string;
  /** Grading flag of the option — exposed to the examiner only, never to a participant. */
  isCorrect?: boolean;
}

export interface ExamQuestionView {
  id: number;
  position: number;
  prompt: string;
  type: string;
  score: number;
  /** Set when the question was archived (soft-deleted); archived questions leave new attempts. */
  archivedAt: string | null;
  /** Grading fields are only exposed to the examiner, never to a participant taking the exam. */
  reference: string | null;
  explanation: string | null;
  /**
   * True when at least one submitted attempt already carries an answer for this question. The
   * examiner UI uses it to lock the structural fields (type/options/key) of the question.
   * Computed for examiner views only; participant views leave it undefined.
   */
  hasAnswers?: boolean;
  options: ExamQuestionOptionView[];
}

/** The page metadata of a paged list: how many rows exist and where the next page starts. */
export interface ExamPageInfo {
  /** The number of rows in the whole list, not only in this page. */
  total: number;
  /** The cursor of the next page, or null when this is the last page. */
  nextCursor: number | null;
}

/** One attempt of the exam, as the examiner sees it. */
export interface ExamAttemptSummary {
  attemptId: number;
  userId: number;
  fullName: string;
  attemptNumber: number;
  status: string;
  awarded: number | null;
  /** The denominator the attempt was graded against. */
  total: number | null;
  percentage: number | null;
  startedAt: string;
  submittedAt: string | null;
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
  shuffleQuestions: boolean;
  /** The questions that take part in new attempts (one page). */
  questions: ExamQuestionView[];
  /** The questions that were archived (soft-deleted); kept for the attempts that already saw them. */
  archivedQuestions: ExamQuestionView[];
  questionsPage: ExamPageInfo;
  archivedQuestionsPage: ExamPageInfo;
  /** The attempt counters of the whole exam. */
  attempts: { total: number; graded: number; latestAwarded: number | null };
  /** The attempts of the exam (one page). */
  attemptRows: ExamAttemptSummary[];
  attemptsPage: ExamPageInfo;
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
  /** True when the answers arrived after the time limit; the score is still the real one. */
  timedOut: boolean;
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
    archivedAt?: Date | null;
    options: Array<{ id: number; label: string; isCorrect: boolean }>;
  },
  includeAnswers: boolean,
  hasAnswers = false,
): ExamQuestionView {
  return {
    id: question.id,
    position: question.position,
    prompt: question.prompt,
    type: question.type,
    score: question.score,
    archivedAt: question.archivedAt ? question.archivedAt.toISOString() : null,
    reference: includeAnswers ? question.reference : null,
    explanation: includeAnswers ? question.explanation : null,
    hasAnswers: includeAnswers ? hasAnswers : undefined,
    options: question.options.map((option) =>
      includeAnswers
        ? { id: option.id, label: option.label, isCorrect: option.isCorrect }
        : { id: option.id, label: option.label },
    ),
  };
}

/**
 * Snapshot of the questions an attempt saw, stored in `ExamAttempt.snapshotOrder`.
 *
 * Version 2 (current): `{ "version": 2, "questionIds": [12, 9, 15] }` — stable question ids, so
 * adding or archiving a question can never shift the order an attempt was shown.
 * Version 1 (legacy, attempts created before this format): `[0, 1, 2]` — positional indexes into
 * the question list. Questions are never hard-deleted, so those positions still resolve to the
 * same questions; a resumed legacy attempt is migrated to version 2.
 */
export type AttemptSnapshot =
  | { version: typeof SNAPSHOT_VERSION; questionIds: number[] }
  | { version: 1; indexes: number[] };

/** Parse a stored snapshot; returns null when the value is empty or unknown. */
export function parseAttemptSnapshot(raw: unknown): AttemptSnapshot | null {
  if (Array.isArray(raw)) {
    const indexes = raw.filter((value): value is number => typeof value === 'number');
    return indexes.length > 0 ? { version: 1, indexes } : null;
  }
  if (raw && typeof raw === 'object') {
    const value = raw as { version?: unknown; questionIds?: unknown };
    if (value.version === SNAPSHOT_VERSION && Array.isArray(value.questionIds)) {
      const questionIds = value.questionIds.filter((item): item is number => typeof item === 'number');
      return questionIds.length > 0 ? { version: SNAPSHOT_VERSION, questionIds } : null;
    }
  }
  return null;
}

/** The JSON value written to `snapshotOrder` for a new snapshot. */
export function snapshotValue(questionIds: number[]): Prisma.InputJsonValue {
  return { version: SNAPSHOT_VERSION, questionIds };
}

/**
 * Resolve a stored snapshot against the exam's questions.
 *
 * `ordered` must contain every question of the exam (active and archived) in display order, so a
 * legacy index-based snapshot keeps pointing at the same questions after archiving.
 */
export function resolveSnapshotQuestions<T extends { id: number }>(raw: unknown, ordered: T[]): T[] {
  const snapshot = parseAttemptSnapshot(raw);
  if (!snapshot) return [];
  if (snapshot.version === SNAPSHOT_VERSION) {
    const byId = new Map(ordered.map((question) => [question.id, question]));
    return snapshot.questionIds
      .map((id) => byId.get(id))
      .filter((question): question is T => Boolean(question));
  }
  return snapshot.indexes.map((index) => ordered[index]).filter((question): question is T => Boolean(question));
}

/** The largest page the exam view serves. */
export const EXAM_PAGE_MAX = 100;

/** The default number of rows per exam-view page. */
export const EXAM_PAGE_DEFAULT = 50;

function clampPageSize(limit: number | undefined): number {
  const value = Math.trunc(limit ?? EXAM_PAGE_DEFAULT);
  if (!Number.isFinite(value) || value <= 0) return EXAM_PAGE_DEFAULT;
  return Math.min(value, EXAM_PAGE_MAX);
}

/** The page options of the exam view: one cursor/limit pair per paged list. */
export interface ExamViewOptions {
  questionsCursor: number | null;
  questionsLimit: number;
  archivedCursor: number | null;
  archivedLimit: number;
  attemptsCursor: number | null;
  attemptsLimit: number;
}

/**
 * Read the page options of the exam view from the query string.
 *
 * The parameters are `questionsCursor`/`questionsLimit`, `archivedCursor`/`archivedLimit` and
 * `attemptsCursor`/`attemptsLimit`. A cursor must be a positive integer; the limit falls back to
 * the default when it is unusable and is capped at {@link EXAM_PAGE_MAX}.
 */
export function parseExamViewOptions(
  params: URLSearchParams,
): { ok: true; options: ExamViewOptions } | { ok: false; message: string } {
  const read = (prefix: string) => {
    const rawCursor = params.get(`${prefix}Cursor`) ?? '';
    const cursor = rawCursor ? Number(rawCursor) : null;
    if (cursor !== null && (!Number.isInteger(cursor) || cursor <= 0)) {
      return { ok: false as const, message: 'پارامتر صفحه نامعتبر است' };
    }
    const rawLimit = Number(params.get(`${prefix}Limit`) ?? EXAM_PAGE_DEFAULT);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.trunc(rawLimit), EXAM_PAGE_MAX)
        : EXAM_PAGE_DEFAULT;
    return { ok: true as const, cursor, limit };
  };

  const questions = read('questions');
  if (!questions.ok) return { ok: false, message: questions.message };
  const archived = read('archived');
  if (!archived.ok) return { ok: false, message: archived.message };
  const attempts = read('attempts');
  if (!attempts.ok) return { ok: false, message: attempts.message };

  return {
    ok: true,
    options: {
      questionsCursor: questions.cursor,
      questionsLimit: questions.limit,
      archivedCursor: archived.cursor,
      archivedLimit: archived.limit,
      attemptsCursor: attempts.cursor,
      attemptsLimit: attempts.limit,
    },
  };
}

/**
 * Load the exam for a course with everything the examiner UI needs.
 *
 * The questions and the attempts are paged: the view never loads every question and every attempt
 * of the exam into the process. The counters (`attempts`) and the question totals always describe
 * the whole exam, not the current page.
 */
export async function getExamView(
  courseId: number,
  {
    questionsCursor = null,
    questionsLimit = EXAM_PAGE_DEFAULT,
    archivedCursor = null,
    archivedLimit = EXAM_PAGE_DEFAULT,
    attemptsCursor = null,
    attemptsLimit = EXAM_PAGE_DEFAULT,
  }: {
    questionsCursor?: number | null;
    questionsLimit?: number;
    archivedCursor?: number | null;
    archivedLimit?: number;
    attemptsCursor?: number | null;
    attemptsLimit?: number;
  } = {},
): Promise<ExamView | null> {
  const exam = await prisma.exam.findUnique({ where: { courseId } });
  if (!exam) return null;

  const questionPageSize = clampPageSize(questionsLimit);
  const archivedPageSize = clampPageSize(archivedLimit);
  const attemptPageSize = clampPageSize(attemptsLimit);

  // The questions of this exam, in display order. The position is unique per exam, so the cursor is
  // a plain keyset cursor.
  const questionRows = await prisma.examQuestion.findMany({
    where: {
      examId: exam.id,
      archivedAt: null,
      ...(questionsCursor ? { position: { gt: questionsCursor } } : {}),
    },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    take: questionPageSize + 1,
    include: { options: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
  });

  const archivedRows = await prisma.examQuestion.findMany({
    where: {
      examId: exam.id,
      archivedAt: { not: null },
      ...(archivedCursor ? { position: { gt: archivedCursor } } : {}),
    },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    take: archivedPageSize + 1,
    include: { options: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
  });

  // The counters of the whole exam, computed by the database.
  const [questionTotal, archivedTotal, attemptTotal, gradedTotal, latestGraded] = await Promise.all([
    prisma.examQuestion.count({ where: { examId: exam.id, archivedAt: null } }),
    prisma.examQuestion.count({ where: { examId: exam.id, archivedAt: { not: null } } }),
    prisma.examAttempt.count({ where: { examId: exam.id } }),
    prisma.examAttempt.count({ where: { examId: exam.id, status: 'graded' } }),
    // Most recently submitted first, so "latest awarded" is well-defined (charter: no arbitrary order).
    prisma.examAttempt.findFirst({
      where: { examId: exam.id, status: 'graded' },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      select: { awarded: true },
    }),
  ]);

  // The page of attempts.
  const attemptSelect = {
    id: true,
    userId: true,
    attemptNumber: true,
    status: true,
    awarded: true,
    total: true,
    startedAt: true,
    submittedAt: true,
    user: { select: { fullName: true } },
  } as const;

  let attemptRows: Prisma.ExamAttemptGetPayload<{ select: typeof attemptSelect }>[];
  try {
    attemptRows = await prisma.examAttempt.findMany({
      where: { examId: exam.id },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      take: attemptPageSize + 1,
      ...(attemptsCursor ? { cursor: { id: attemptsCursor }, skip: 1 } : {}),
      select: attemptSelect,
    });
  } catch (error) {
    // The cursor row was removed in the meantime: answer with an empty page instead of an error.
    if (isRecordNotFoundError(error)) attemptRows = [];
    else throw error;
  }

  const hasMoreQuestions = questionRows.length > questionPageSize;
  const questions = hasMoreQuestions ? questionRows.slice(0, questionPageSize) : questionRows;
  const hasMoreArchived = archivedRows.length > archivedPageSize;
  const archived = hasMoreArchived ? archivedRows.slice(0, archivedPageSize) : archivedRows;
  const hasMoreAttempts = attemptRows.length > attemptPageSize;
  const attempts = hasMoreAttempts ? attemptRows.slice(0, attemptPageSize) : attemptRows;

  // Which of the questions on this page already carry a submitted answer. The examiner UI locks the
  // key of such a question: editing it would silently rewrite scores that were already awarded.
  const pageQuestionIds = [...questions, ...archived].map((question) => question.id);
  const answeredRows = pageQuestionIds.length
    ? await prisma.examAttemptAnswer.groupBy({
        by: ['questionId'],
        where: { questionId: { in: pageQuestionIds } },
      })
    : [];
  const answeredIds = new Set(answeredRows.map((row) => row.questionId));

  return {
    id: exam.id,
    courseId: exam.courseId,
    title: exam.title,
    description: exam.description,
    status: exam.status,
    durationSeconds: exam.durationSeconds,
    maximumScore: exam.maximumScore,
    attemptLimit: exam.attemptLimit,
    shuffleQuestions: exam.shuffleQuestions,
    questions: questions.map((question) => questionView(question, true, answeredIds.has(question.id))),
    archivedQuestions: archived.map((question) => questionView(question, true, answeredIds.has(question.id))),
    questionsPage: {
      total: questionTotal,
      nextCursor:
        hasMoreQuestions && questions.length > 0 ? questions[questions.length - 1].position : null,
    },
    archivedQuestionsPage: {
      total: archivedTotal,
      nextCursor: hasMoreArchived && archived.length > 0 ? archived[archived.length - 1].position : null,
    },
    attempts: { total: attemptTotal, graded: gradedTotal, latestAwarded: latestGraded?.awarded ?? null },
    attemptRows: attempts.map((attempt) => {
      const denominator = attemptDenominator(attempt.total, exam.maximumScore);
      return {
        attemptId: attempt.id,
        userId: attempt.userId,
        fullName: attempt.user.fullName,
        attemptNumber: attempt.attemptNumber,
        status: attempt.status,
        awarded: attempt.awarded,
        total: denominator,
        percentage: attempt.awarded === null ? null : examPercentage(attempt.awarded, denominator),
        startedAt: attempt.startedAt.toISOString(),
        submittedAt: attempt.submittedAt?.toISOString() ?? null,
      };
    }),
    attemptsPage: {
      total: attemptTotal,
      nextCursor: hasMoreAttempts && attempts.length > 0 ? attempts[attempts.length - 1].id : null,
    },
  };
}

/** Result of a question edit: either the updated examiner view, or an HTTP status with a Persian message. */
export type UpdateExamQuestionResult =
  | { ok: true; examId: number; question: ExamQuestionView }
  | { ok: false; status: number; message: string };

/**
 * The fields that define what a question grades and against which key. Once a submitted attempt
 * carries an answer for the question, these are locked: changing them would silently rewrite the
 * grade of attempts that were already scored.
 */
function isStructuralPatch(patch: { type?: unknown; options?: unknown; reference?: unknown }): boolean {
  return patch.type !== undefined || patch.options !== undefined || patch.reference !== undefined;
}

/**
 * Edit one exam question (exams.manage). The patch is merged onto the current question and the
 * effective state is validated with the same schema used at creation, so the type-dependent rules
 * (option count, correct-answer count, reference) have one single source of truth.
 *
 * The key rule: prompt/score/explanation stay editable at any time, but as soon as a submitted
 * attempt carries an answer for the question, its structural fields (type, options, reference) are
 * locked — the operator replaces such a question by archiving it and authoring a new one. Scores
 * that were already awarded are never recomputed by an edit.
 */
export async function updateExamQuestion(
  courseId: number,
  questionId: number,
  patch: unknown,
): Promise<UpdateExamQuestionResult> {
  const parsedPatch = examQuestionUpdateSchema.safeParse(patch);
  if (!parsedPatch.success) {
    return {
      ok: false,
      status: 422,
      message: parsedPatch.error.issues[0]?.message ?? 'درخواست نامعتبر است',
    };
  }

  const exam = await prisma.exam.findUnique({ where: { courseId } });
  if (!exam) return { ok: false, status: 404, message: 'برای این دوره آزمونی ساخته نشده است' };

  const question = await prisma.examQuestion.findUnique({
    where: { id: questionId },
    include: { options: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
  });
  if (!question || question.examId !== exam.id || question.archivedAt) {
    return { ok: false, status: 404, message: 'سؤال یافت نشد یا بایگانی شده است' };
  }

  const answeredCount = await prisma.examAttemptAnswer.count({ where: { questionId: question.id } });
  if (answeredCount > 0 && isStructuralPatch(parsedPatch.data)) {
    return {
      ok: false,
      status: 409,
      message:
        'این سؤال پاسخ ثبت‌شده دارد؛ نوع سؤال، گزینه‌ها و کلید قابل تغییر نیستند. سؤال را بایگانی و سؤال جدید بسازید.',
    };
  }

  // Effective state = current question + patch. The create schema is the single validator, so an
  // edit can never produce a question that POST would have rejected.
  const effective = {
    prompt: parsedPatch.data.prompt ?? question.prompt,
    type: parsedPatch.data.type ?? (question.type as ExamQuestionType),
    score: parsedPatch.data.score ?? question.score,
    // Stored nulls become undefined: the create schema models "no value" as undefined, not null.
    explanation:
      parsedPatch.data.explanation !== undefined ? parsedPatch.data.explanation : question.explanation ?? undefined,
    reference:
      parsedPatch.data.reference !== undefined ? parsedPatch.data.reference : question.reference ?? undefined,
    options:
      parsedPatch.data.options ??
      question.options.map((option) => ({ label: option.label, isCorrect: option.isCorrect })),
  };
  const validated = examQuestionSchema.safeParse(effective);
  if (!validated.success) {
    return {
      ok: false,
      status: 422,
      message: validated.error.issues[0]?.message ?? 'داده‌های سؤال نامعتبر است',
    };
  }

  const updated = await prisma.$transaction(async (tx) =>
    tx.examQuestion.update({
      where: { id: question.id },
      data: {
        prompt: validated.data.prompt,
        type: validated.data.type,
        score: validated.data.score,
        explanation: validated.data.explanation || null,
        reference: validated.data.type === 'short_text' ? validated.data.reference || null : null,
        ...(parsedPatch.data.options !== undefined
          ? {
              // Options are replaced as a whole: their array positions are the stable meaning of a
              // stored answer (selected indices), so partial edits are never allowed.
              options: {
                deleteMany: {},
                create: validated.data.options.map((option, index) => ({
                  label: option.label,
                  isCorrect: option.isCorrect,
                  position: index,
                })),
              },
            }
          : {}),
      },
      include: { options: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
    }),
  );

  return { ok: true, examId: exam.id, question: questionView(updated, true, answeredCount > 0) };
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
      _count: { select: { questions: { where: { archivedAt: null } } } },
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
    // The percentage always uses the shared denominator: the scale the attempt was graded on,
    // falling back to the current maximum score of the exam.
    const denominator = attemptDenominator(latest?.total, exam.maximumScore);
    const percentage = latest ? examPercentage(latest.awarded ?? 0, denominator) : null;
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
  // Archived questions never take part in a new attempt; only the active ones are shown.
  const activeQuestions = exam.questions.filter((question) => !question.archivedAt);
  if (activeQuestions.length === 0) return { error: 'این آزمون هنوز سؤالی ندارد', status: 409 };

  const previous = await prisma.examAttempt.findMany({
    where: { examId: exam.id, userId: input.userId },
    orderBy: [{ attemptNumber: 'desc' }],
  });
  const usedAttempts = previous.filter((attempt) => attempt.status !== 'in_progress').length;
  if (usedAttempts >= exam.attemptLimit && !previous.some((attempt) => attempt.status === 'in_progress')) {
    return { error: 'تعداد مجاز تلاش‌های شما در این آزمون به پایان رسیده است', status: 403 };
  }

  const preferredOrder = exam.shuffleQuestions
    ? shuffleIndices(randomSeed(), activeQuestions.length)
    : Array.from({ length: activeQuestions.length }, (_, index) => index);

  const resume = previous.find((attempt) => attempt.status === 'in_progress');
  let attemptId: number;
  let startedAt: Date;
  let attemptNumber: number;
  let ordered: typeof exam.questions;
  if (resume) {
    // Resume keeps the questions the participant already saw; shuffling again would move the
    // questions between page loads and could make a partially answered attempt inconsistent.
    const resumed = resolveSnapshotQuestions(resume.snapshotOrder, exam.questions);
    const questions = resumed.length > 0 ? resumed : preferredOrder.map((index) => activeQuestions[index]);
    await prisma.examAttempt.update({
      where: { id: resume.id },
      // A legacy index-based snapshot is migrated to the stable id format on resume.
      data: { snapshotOrder: snapshotValue(questions.map((question) => question.id)), updatedAt: new Date() },
    });
    attemptId = resume.id;
    startedAt = resume.startedAt;
    attemptNumber = resume.attemptNumber;
    ordered = questions;
  } else {
    const questions = preferredOrder.map((index) => activeQuestions[index]);
    const created = await prisma.examAttempt.create({
      data: {
        examId: exam.id,
        userId: input.userId,
        attemptNumber: usedAttempts + 1,
        snapshotOrder: snapshotValue(questions.map((question) => question.id)),
      },
    });
    attemptId = created.id;
    startedAt = created.startedAt;
    attemptNumber = usedAttempts + 1;
    ordered = questions;
  }
  const stored = await prisma.examAttemptAnswer.findMany({ where: { attemptId } });
  const answerMap = new Map<number, SubmittedAnswer>();
  for (const row of stored) answerMap.set(row.questionId, toSubmittedAnswer(row.answer));

  return {
    attemptId,
    attemptNumber,
    status: 'in_progress',
    startedAt: startedAt.toISOString(),
    submittedAt: null,
    // The denominator of the attempt is the advertised maximum score of the exam — the same scale
    // the attempt is graded on when it is submitted.
    total: exam.maximumScore,
    awarded: null,
    percentage: null,
    timedOut: false,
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
  // A submission that arrives after the deadline is graded on the answers it carries; the timeout
  // is recorded as metadata instead of replacing the score with zero.
  const timedOut = Date.now() > deadline;

  // Only questions in this attempt's snapshot are accepted. The snapshot is resolved by stable
  // question id, so archiving a question can never change what an attempt is graded against.
  const snapshotQuestions = resolveSnapshotQuestions(attempt.snapshotOrder, attempt.exam.questions);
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
    const raw = scoreExam(graded, submitted);
    // `maximumScore` is the advertised total for the exam (shown in the UI). The raw points are
    // mapped onto it by the shared helper, so the stored score, the reported percentage and every
    // other view of this attempt use one denominator.
    const { total, awarded, percentage } = examScore({
      maximumScore: attempt.exam.maximumScore,
      rawAwarded: raw.awarded,
      rawTotal: raw.total,
    });

    await tx.examAttempt.update({
      where: { id: attempt.id },
      data: {
        total,
        awarded,
        status: 'graded',
        timedOut,
        submittedAt: new Date(),
        finishedAt: new Date(),
        updatedAt: new Date(),
      },
    });
    return { rows, awarded, total, percentage };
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
    timedOut,
    questions: views.map((question) => questionView(question, false)),
    answers: answersById(stored, views.map((question) => questionView(question, false))),
  };
}
