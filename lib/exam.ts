// Phase 3 - exam scoring rules (pure domain logic, no Prisma or HTTP).
// API routes validate request shapes; this module owns answer math and randomization.
import { randomBytes } from 'crypto';

export const EXAM_QUESTION_TYPES = ['single', 'multiple', 'true_false', 'short_text'] as const;

export type ExamQuestionType = (typeof EXAM_QUESTION_TYPES)[number];

export function isExamQuestionType(value: unknown): value is ExamQuestionType {
  return typeof value === 'string' && (EXAM_QUESTION_TYPES as readonly string[]).includes(value);
}

export interface SubmittedAnswer {
  // option indices: one for single/true_false, several for multiple
  selected: number[];
  // typed answer for short_text
  text?: string;
}

export interface ExamOptionLike {
  text: string;
  isCorrect: boolean;
}

/** Question as needed for grading. `reference` is only set for short_text questions. */
export interface ExamQuestionLike {
  id: number;
  type: ExamQuestionType;
  score: number;
  options: ExamOptionLike[];
  reference?: string | null;
}

/**
 * Score one question.
 * - single / true_false: full marks when the chosen option is the marked correct one.
 * - multiple: full marks only when no incorrect option is selected and every correct option is
 *   selected; partial marks are intentionally not awarded.
 * - short_text: full marks when the typed answer equals the stored reference sentence after
 *   trimming and case folding. short_text questions carry no selectable options.
 */
export function scoreQuestion(
  questionType: ExamQuestionType,
  options: readonly ExamOptionLike[],
  score: number,
  candidate: SubmittedAnswer,
  reference?: string | null,
): number {
  const clamped = Math.max(0, Math.trunc(score) || 0);
  if (questionType === 'short_text') {
    const typed = (candidate.text ?? '').trim().toLowerCase();
    const expected = (reference ?? '').trim().toLowerCase();
    return expected && typed && typed === expected ? clamped : 0;
  }
  if (!options.length) return 0;
  const selected = new Set(candidate.selected ?? []);
  if (selected.size === 0) return 0;
  if (questionType === 'single' || questionType === 'true_false') {
    const chosen = options[candidate.selected[0]];
    return chosen?.isCorrect ? clamped : 0;
  }
  // multiple: an incorrect selection disqualifies the question
  const wrongSelected = options.some((option, index) => !option.isCorrect && selected.has(index));
  if (wrongSelected) return 0;
  const correctCount = options.filter((option) => option.isCorrect).length;
  if (correctCount === 0 || selected.size !== correctCount) return 0;
  return clamped;
}

/**
 * The score scale of an exam.
 *
 * Every score in the system — the exam view, the participant summary and the course report — uses
 * the same denominator: the exam's advertised `maximumScore`. The sum of the question points is
 * only the internal grading scale; reporting it as the denominator would under-report every exam
 * whose questions sum to less than the advertised maximum.
 */
export interface ExamScore {
  /** The denominator every score is measured against. */
  total: number;
  /** The awarded points, on the `total` scale. */
  awarded: number;
  /** The awarded points as a percentage (0..100) of `total`. */
  percentage: number;
}

/** The denominator of an exam: its advertised maximum score. Zero when it cannot be used. */
export function examDenominator(maximumScore: number): number {
  const value = Math.trunc(maximumScore);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The denominator of a stored attempt.
 *
 * The total recorded with the attempt wins, so an attempt graded before the exam's maximum score
 * changed keeps the scale it was graded on; the exam's current maximum score is the fallback.
 */
export function attemptDenominator(recordedTotal: number | null | undefined, maximumScore: number): number {
  const recorded = Math.trunc(recordedTotal ?? 0);
  if (Number.isFinite(recorded) && recorded > 0) return recorded;
  return examDenominator(maximumScore);
}

/**
 * The percentage of an awarded score against a denominator.
 * Returns null when there is no score or no usable denominator, so a missing value is never
 * reported as zero.
 */
export function examPercentage(awarded: number | null | undefined, denominator: number): number | null {
  if (awarded === null || awarded === undefined) return null;
  const value = Number(awarded);
  if (!Number.isFinite(value) || !Number.isFinite(denominator) || denominator <= 0) return null;
  return Math.round((value / denominator) * 10000) / 100;
}

/**
 * Scale a raw grading result onto the exam's denominator — the single place where an exam score
 * is computed. The raw points are capped at the raw total first, then mapped onto `maximumScore`,
 * and the reported percentage is derived from the awarded points so the two can never disagree.
 */
export function examScore(input: {
  maximumScore: number;
  rawAwarded: number;
  rawTotal: number;
}): ExamScore {
  const total = examDenominator(input.maximumScore);
  const rawTotal = Math.max(0, Math.trunc(input.rawTotal) || 0);
  const rawAwarded = Math.max(0, Math.trunc(input.rawAwarded) || 0);
  const capped = rawTotal > 0 ? Math.min(rawAwarded, rawTotal) : 0;
  const rawPercentage = rawTotal > 0 ? (capped / rawTotal) * 100 : 0;
  const awarded = total > 0 ? Math.round((rawPercentage / 100) * total) : 0;
  const percentage = examPercentage(awarded, total) ?? 0;
  return { total, awarded, percentage };
}

/**
 * Sum of points earned over the whole exam, capped at the exam total.
 * This is the raw grading scale; `examScore` maps it onto the exam's denominator.
 */
export function scoreExam(
  questions: readonly ExamQuestionLike[],
  answers: ReadonlyArray<SubmittedAnswer>,
): { awarded: number; total: number; percentage: number } {
  let awarded = 0;
  let total = 0;
  for (const [index, question] of questions.entries()) {
    total += Math.max(0, Math.trunc(question.score) || 0);
    awarded += scoreQuestion(
      question.type,
      question.options,
      question.score,
      answers[index] ?? { selected: [] },
      question.reference,
    );
  }
  const capped = total > 0 ? Math.min(awarded, total) : 0;
  return { awarded: capped, total, percentage: total > 0 ? (capped / total) * 100 : 0 };
}

/** Fisher-Yates permutation of 0..n-1 driven by a seeded PRNG (deterministic tests). */
export function shuffleIndices(seed: number, n: number): number[] {
  const list = Array.from({ length: n }, (_, i) => i);
  let state = seed >>> 0 || 1;
  for (let i = n - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  }
  return list;
}

/** Source of randomness for shuffling; a fresh seed per attempt. */
export function randomSeed(): number {
  return randomBytes(4).readUInt32BE(0) >>> 0;
}
