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

/** Awarded points for one question (helper used by the attempt summary). */
export function awardedPoints(question: ExamQuestionLike, answer: SubmittedAnswer): number {
  return scoreQuestion(question.type, question.options, question.score, answer, question.reference);
}

/** Sum of points earned over the whole exam, capped at the exam total. */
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
