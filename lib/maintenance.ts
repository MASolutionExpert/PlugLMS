/**
 * Maintenance harness. The retention boundaries live in lib/retention.ts and are tested there;
 * this module pins the logging and error-handling contract — one line per run, never throws, and a
 * failed prune returns null so the caller can decide what to do. The prune step is injected so the
 * harness does not need a database.
 */

export type PruneStep = () => Promise<{
  otpCodes: number;
  refreshTokens: number;
  examAttempts: number;
  dryRun?: boolean;
  examAttemptsDisabled?: boolean;
}>;

export interface MaintenanceRun {
  mode: 'scheduled' | 'manual';
  /** ISO timestamp of the prune that was applied. */
  wasAt: string;
  pruned: {
    otpCodes: number;
    refreshTokens: number;
    examAttempts: number;
    total: number;
    /** True when the run only counted the rows and deleted nothing. */
    dryRun: boolean;
    /** True when attempt pruning was switched off (no retention window configured). */
    examAttemptsDisabled: boolean;
  };
}

export async function runMaintenance(
  mode: 'scheduled' | 'manual' = 'scheduled',
  prune: PruneStep = realPrune,
): Promise<MaintenanceRun | null> {
  try {
    const pruned = await prune();
    const total = pruned.otpCodes + pruned.refreshTokens + pruned.examAttempts;
    const dryRun = pruned.dryRun === true;
    const examAttemptsDisabled = pruned.examAttemptsDisabled === true;
    const attemptsNote = examAttemptsDisabled
      ? ' (exam attempt pruning is disabled: set EXAM_ATTEMPT_RETENTION_DAYS to enable it)'
      : '';
    if (total > 0) {
      console.log(
        `[maintenance] ${mode} prune ${dryRun ? 'would remove' : 'removed'} ` +
          `${pruned.otpCodes} expired OTP code(s), ` +
          `${pruned.refreshTokens} expired/revoked refresh token(s) and ` +
          `${pruned.examAttempts} finished exam attempt(s)` +
          `${dryRun ? ' (dry run: nothing was deleted)' : ''}` +
          `${attemptsNote}`,
      );
    } else {
      console.log(
        `[maintenance] ${mode} prune: nothing to reclaim; retention windows unchanged` +
          `${dryRun ? ' (dry run)' : ''}` +
          `${attemptsNote}`,
      );
    }
    return {
      mode,
      wasAt: new Date().toISOString(),
      pruned: { ...pruned, total, dryRun, examAttemptsDisabled },
    };
  } catch (error) {
    console.error('[maintenance] prune failed; will retry on the next scheduled run:', error);
    return null;
  }
}

/** The production prune; wired in only at call time so tests can pass a fake. */
async function realPrune() {
  const { pruneExpiredRecords } = await import('./retention');
  return pruneExpiredRecords();
}
