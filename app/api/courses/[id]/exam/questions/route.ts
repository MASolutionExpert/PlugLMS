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
