import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authorize } from '@/lib/auth-guard';
import { errorResponse, requestMeta } from '@/lib/http';
import { logAudit } from '@/lib/audit';
import { listOpenExamsForUser } from '@/lib/exams';

/**
 * GET /api/me/exams — the open exams that belong to the caller's own courses.
 *
 * The operator authoring endpoint (GET /api/courses/[id]/exam) is guarded by `exams.manage` and
 * returns each question with its correct answers and explanations — data a participant must never
 * see while taking the exam. This read endpoint is the participant counterpart: it exposes only
 * exams whose course the caller is enrolled in and whose status is `open`, and it carries no
 * grading fields.
 */
export async function GET(request: NextRequest) {
  const guard = authorize(request);
  if (!guard.ok) return guard.response;

  const items = await listOpenExamsForUser(guard.auth.sub);

  await logAudit({
    userId: guard.auth.sub,
    action: 'list_open_exams',
    entity: 'exam',
    meta: { count: items.length },
    ...requestMeta(request),
  });

  return NextResponse.json({ items });
}
