/**
 * Course duplication — copy a course and its exam as a fresh template for a new run.
 *
 * What is copied: title, description, capacity, the exam with every active question and its
 * options. What is deliberately never copied: participants (and therefore join links),
 * attendance and exam attempts — a duplicate is a template the operator fills with a new
 * roster (charter section 3: nothing is faked or carried over silently).
 *
 * The copy starts as `draft` (course and exam) regardless of the source: the operator sets the
 * new dates, adds participants and activates it deliberately. The webinar room is provisioned
 * by the caller with the same path a fresh course uses, so the copy gets its own real room.
 */

import { prisma } from './prisma';

export interface DuplicateCourseInput {
  sourceCourseId: number;
  createdBy: number;
  title?: string;
  maxParticipants?: number;
  startsAt?: string;
  endsAt?: string;
}

export interface DuplicateCourseOutcome {
  courseId: number;
  title: string;
  /** Whether the source course had an exam and it was copied. */
  examCopied: boolean;
  /** How many active questions (with their options) landed in the new exam. */
  questionsCopied: number;
}

export async function duplicateCourse(input: DuplicateCourseInput): Promise<DuplicateCourseOutcome | null> {
  const source = await prisma.course.findUnique({
    where: { id: input.sourceCourseId },
    include: {
      exam: {
        include: {
          questions: {
            // Only active questions are part of the template; archived questions are history of
            // the source exam, not settings the operator wants back.
            where: { archivedAt: null },
            orderBy: [{ position: 'asc' }, { id: 'asc' }],
            include: { options: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
          },
        },
      },
    },
  });
  if (!source) return null;

  const title = input.title?.trim() || `${source.title} (کپی)`;
  const maxParticipants = input.maxParticipants ?? source.maxParticipants;
  const startsAt = input.startsAt ? new Date(input.startsAt) : null;
  const endsAt = input.endsAt ? new Date(input.endsAt) : null;

  const outcome = await prisma.$transaction(async (tx) => {
    const copy = await tx.course.create({
      data: {
        title,
        description: source.description,
        status: 'draft',
        maxParticipants,
        startsAt,
        endsAt,
        createdBy: input.createdBy,
      },
    });

    let questionsCopied = 0;
    if (source.exam) {
      const exam = source.exam;
      await tx.exam.create({
        data: {
          courseId: copy.id,
          title: exam.title,
          description: exam.description,
          // A copied exam is never open by accident: the operator activates it for the new run.
          status: 'draft',
          durationSeconds: exam.durationSeconds,
          maximumScore: exam.maximumScore,
          attemptLimit: exam.attemptLimit,
          shuffleQuestions: exam.shuffleQuestions,
          questions: {
            create: exam.questions.map((question, index) => ({
              // Positions are unique per exam: the copy is renumbered sequentially in the same
              // display order, so the template stays valid even after archives in the source.
              position: index,
              prompt: question.prompt,
              type: question.type,
              score: question.score,
              reference: question.reference,
              explanation: question.explanation,
              options: {
                create: question.options.map((option) => ({
                  label: option.label,
                  isCorrect: option.isCorrect,
                  position: option.position,
                })),
              },
            })),
          },
        },
      });
      questionsCopied = exam.questions.length;
    }

    return { courseId: copy.id, title, examCopied: !!source.exam, questionsCopied };
  });

  return outcome;
}
