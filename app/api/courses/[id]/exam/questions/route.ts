import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { parseBody, examQuestionSchema } from '@/lib/validation';
import { getExamView } from '@/lib/exams';

/** The exam of a course must exist before questions can be authored. */
async function examOfCourse(courseId: number) {
  return prisma.exam.findUnique({ where: { courseId } });
}

/**
 * Renumber the remaining questions of an exam into a gapless 0..n-1 order after a delete, so the
 * `@@unique([examId, position])` constraint can never be violated by the next added question
 * (the create path uses `count` as the next position). Updates run in ascending order so each
 * target position is already free.
 */
async function renumberQuestions(examId: number) {
  const remaining = await prisma.examQuestion.findMany({
    where: { examId },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    select: { id: true, position: true },
  });
  for (const [index, question] of remaining.entries()) {
    if (question.position !== index) {
      await prisma.examQuestion.update({ where: { id: question.id }, data: { position: index } });
    }
  }
}