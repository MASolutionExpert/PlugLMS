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
