/**
 * Data-retention rules (housekeeping).
 *
 * The pruning windows only remove records that can no longer be presented to a caller: expired or
 * consumed OTP challenges, refresh tokens that can no longer refresh a session, and finished exam
 * attempts older than an explicitly configured retention window. Records that can still be used
 * are always kept.
 *
 * Two policies are enforced here so that no prune can silently destroy data:
 * - `EXAM_ATTEMPT_RETENTION_DAYS` is the opt-in switch for attempt pruning. When it is unset (or
 *   empty) finished attempts are NEVER deleted; the retention window of an exam is a decision of
 *   the owner, not a default of the application.
 * - `MAINTENANCE_DRY_RUN=true` turns every delete into a count, so the operator can see exactly
 *   what a prune would reclaim before it is allowed to remove anything.
 *
 * The predicates are exported as pure functions so their boundaries can be unit-tested without a
 * database; `pruneExpiredRecords` hands them to the Prisma client.
 */

import { Prisma } from '@prisma/client';
import { prisma as db } from './prisma';

/**
 * Recommended window (in days) for finished exam attempts. It is only applied when the operator
 * sets `EXAM_ATTEMPT_RETENTION_DAYS`; the value documents the sensible default for a new install.
 */
export const DEFAULT_EXAM_ATTEMPT_RETENTION_DAYS = 90;

/** Marker boundary: also drop graded attempts whose `finishedAt` was never written. */
export const UNKNOWN_ATTEMPT_CUTOFF = 'unknown' as const;

export type AttemptsRetentionBoundary = Date | typeof UNKNOWN_ATTEMPT_CUTOFF;

/** Row counts removed (or, in dry-run mode, counted) by one prune run, per table. */
export interface PruneSummary {
  otpCodes: number;
  refreshTokens: number;
  examAttempts: number;
  /** True when the run only counted the rows and deleted nothing. */
  dryRun: boolean;
  /** True when attempt pruning is switched off because no retention window is configured. */
  examAttemptsDisabled: boolean;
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
  if (before === UNKNOWN_ATTEMPT_CUTOFF) {
    // Rows whose completion timestamp was never written: eligible only when the operator asked
    // for the unknown boundary explicitly.
    return { OR: [{ status: { not: 'in_progress' }, finishedAt: null }] };
  }
  return { OR: [{ status: { not: 'in_progress' }, finishedAt: { not: null, lt: before } }] };
}

/**
 * The attempt-retention window in days, or `null` when attempt pruning is switched off.
 *
 * An unset or empty `EXAM_ATTEMPT_RETENTION_DAYS` disables the prune of attempts entirely. A
 * value that is present but not a positive whole number of days is a configuration error: it is
 * reported instead of being silently ignored, because silently ignoring it would keep data the
 * operator believes is being reclaimed (or delete data they believe is being kept).
 */
export function examAttemptRetentionDays(env: Record<string, string | undefined> = process.env): number | null {
  const raw = (env.EXAM_ATTEMPT_RETENTION_DAYS ?? '').trim();
  if (!raw) return null;
  const days = Number(raw);
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error(
      `EXAM_ATTEMPT_RETENTION_DAYS must be a positive whole number of days (got "${raw}"); leave it empty to keep finished exam attempts forever.`,
    );
  }
  return days;
}

/** True when the prune must only count the rows instead of deleting them. */
export function isDryRun(env: Record<string, string | undefined> = process.env): boolean {
  const raw = (env.MAINTENANCE_DRY_RUN ?? '').trim().toLowerCase();
  if (!raw || raw === 'false' || raw === '0') return false;
  if (raw === 'true' || raw === '1') return true;
  throw new Error(`MAINTENANCE_DRY_RUN must be "true" or "false" (got "${raw}").`);
}

/**
 * Delete (or, in dry-run mode, only count) the rows that expired or that were revoked (or
 * finished) long enough ago. The three statements are deliberately independent rather than
 * wrapped in one transaction: each is idempotent, so a prune interrupted halfway is resumed by
 * the next run instead of rolling nothing back.
 *
 * Attempt pruning only runs when a retention window is configured; otherwise the exam attempts
 * are left untouched and the summary says so.
 */
export async function pruneExpiredRecords(
  options: {
    now?: Date;
    examAttemptsBefore?: AttemptsRetentionBoundary;
    dryRun?: boolean;
    retentionDays?: number | null;
  } = {},
): Promise<PruneSummary> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? isDryRun();
  const retentionDays =
    options.retentionDays === undefined ? examAttemptRetentionDays() : options.retentionDays;
  const attemptsDisabled = retentionDays === null;
  const boundary =
    options.examAttemptsBefore ??
    (attemptsDisabled
      ? null
      : new Date(now.getTime() - 86_400_000 * (retentionDays as number)));

  if (dryRun) {
    const otpCodes = await db.otpCode.count({ where: expiredOtpPredicate(now) });
    const refreshTokens = await db.refreshToken.count({ where: revokeableRefreshTokenPredicate(now) });
    const examAttempts = attemptsDisabled
      ? 0
      : await db.examAttempt.count({ where: finishedAttemptPredicate(boundary as AttemptsRetentionBoundary) });
    return { otpCodes, refreshTokens, examAttempts, dryRun: true, examAttemptsDisabled: attemptsDisabled };
  }

  const otpCodes = await db.otpCode.deleteMany({ where: expiredOtpPredicate(now) });
  const refreshTokens = await db.refreshToken.deleteMany({ where: revokeableRefreshTokenPredicate(now) });
  const examAttempts = attemptsDisabled
    ? 0
    : (await db.examAttempt.deleteMany({ where: finishedAttemptPredicate(boundary as AttemptsRetentionBoundary) })).count;
  return {
    otpCodes: otpCodes.count,
    refreshTokens: refreshTokens.count,
    examAttempts,
    dryRun: false,
    examAttemptsDisabled: attemptsDisabled,
  };
}
