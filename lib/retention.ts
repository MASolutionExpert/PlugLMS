/**
 * Data-retention rules (housekeeping).
 *
 * The pruning windows only remove records that can no longer be presented to a caller: expired or
 * consumed OTP challenges, refresh tokens that can no longer refresh a session, and finished exam
 * attempts older than the retention window. Records that can still be used are always kept.
 * (This closes the "pruned only by application logic" limitation documented in the alpha.6 notes.)
 *
 * The predicates are exported as pure functions so their boundaries can be unit-tested without a
 * database; `pruneExpiredRecords` hands them to the Prisma client.
 */

import { Prisma } from '@prisma/client';
import { prisma as db } from './prisma';

/** Graded exam attempts are kept this many days after their completion timestamp. */
export const DEFAULT_EXAM_ATTEMPT_RETENTION_DAYS = 90;

/** Marker boundary: also drop graded attempts whose `finishedAt` was never written. */
export const UNKNOWN_ATTEMPT_CUTOFF = 'unknown' as const;

export type AttemptsRetentionBoundary = Date | typeof UNKNOWN_ATTEMPT_CUTOFF;

/** Row counts removed by one prune run, per table. */
export interface PruneSummary {
  otpCodes: number;
  refreshTokens: number;
  examAttempts: number;
}

/** Where-input types of the prune statements, taken from Prisma's generated namespace. */
type OtpCodePredicate = Prisma.OtpCodeWhereInput;
type RefreshTokenPredicate = Prisma.RefreshTokenWhereInput;
type ExamAttemptPredicate = Prisma.ExamAttemptWhereInput;

/**
 * OTP challenges that can no longer be presented: expired ones, plus ones already consumed.
 * A fresh unused code must survive — that is what lets a participant finish logging in.
 */
export function expiredOtpPredicate(now: Date): OtpCodePredicate {
  return { OR: [{ expiresAt: { lt: now } }, { isUsed: true }] };
}

/**
 * Refresh tokens that can no longer authenticate a request: expired ones, plus ones revoked at
 * logout or after a password change. Active tokens must survive.
 */
export function revokeableRefreshTokenPredicate(now: Date): RefreshTokenPredicate {
  return { OR: [{ expiresAt: { lt: now } }, { revokedAt: { not: null } }] };
}

/**
 * Attempts whose record can be discarded. Two guards apply:
 * - `in_progress` attempts are never deleted, whatever their age;
 * - while the boundary is a `Date`, only attempts with an actual `finishedAt` are eligible, so a
 *   submitted attempt whose completion timestamp was never written keeps its score row instead of
 *   vanishing. With `UNKNOWN_ATTEMPT_CUTOFF`, those un-stamped attempts may go too.
 */
export function finishedAttemptPredicate(before: AttemptsRetentionBoundary): ExamAttemptPredicate {
  const eligible: ExamAttemptPredicate[] = [
    { status: { not: 'in_progress' }, finishedAt: { not: null, lt: before } },
  ];
  if (before === UNKNOWN_ATTEMPT_CUTOFF) {
    eligible.push({ status: { not: 'in_progress' }, finishedAt: null });
  }
  return { OR: eligible };
}

/**
 * Delete the rows that expired or that were revoked (or finished) long enough ago. The three
 * statements are deliberately independent rather than wrapped in one transaction: each is idempotent,
 * so a prune interrupted halfway is resumed by the next run instead of rolling nothing back.
 */
export async function pruneExpiredRecords(
  options: { now?: Date; examAttemptsBefore?: AttemptsRetentionBoundary } = {},
): Promise<PruneSummary> {
  const now = options.now ?? new Date();
  const boundary = options.examAttemptsBefore ?? new Date(now.getTime() - 86_400_000 * DEFAULT_EXAM_ATTEMPT_RETENTION_DAYS);
  const otpCodes = await db.otpCode.deleteMany({ where: expiredOtpPredicate(now) });
  const refreshTokens = await db.refreshToken.deleteMany({ where: revokeableRefreshTokenPredicate(now) });
  const examAttempts = await db.examAttempt.deleteMany({ where: finishedAttemptPredicate(boundary) });
  return { otpCodes: otpCodes.count, refreshTokens: refreshTokens.count, examAttempts: examAttempts.count };
}
