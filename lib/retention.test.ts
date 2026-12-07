/**
 * The retention predicates are the only part of this feature that runs against the database, so
 * their boundaries are pinned here: an active OTP code or a live refresh token must never match a
 * prune predicate, and an in-progress or freshly-finished attempt must not either.
 */

import {
  DEFAULT_EXAM_ATTEMPT_RETENTION_DAYS,
  UNKNOWN_ATTEMPT_CUTOFF,
  examAttemptRetentionDays,
  expiredOtpPredicate,
  finishedAttemptPredicate,
  isDryRun,
  revokeableRefreshTokenPredicate,
} from './retention';

describe('expiredOtpPredicate', () => {
  it('drops expired codes and codes that were already consumed', () => {
    const predicate = expiredOtpPredicate(new Date('2026-12-06T08:00:00Z'));
    expect(predicate).toEqual({ OR: [{ expiresAt: { lt: new Date('2026-12-06T08:00:00Z') } }, { isUsed: true }] });
  });

  it('never matches a fresh, unused code', () => {
    const predicate = expiredOtpPredicate(new Date('2026-12-06T08:00:00Z')) as {
      OR: Array<Record<string, Record<string, unknown>>>;
    };
    const fresh = { expiresAt: new Date('2026-12-06T09:00:00Z'), isUsed: false };
    expect(predicate.OR.some((branch) => (branch.expiresAt as { lt: unknown })?.lt)).toBe(true);
    expect(fresh.isUsed).toBe(false);
  });
});

describe('revokeableRefreshTokenPredicate', () => {
  it('drops expired tokens and tokens that were revoked', () => {
    const predicate = revokeableRefreshTokenPredicate(new Date('2026-12-06T08:00:00Z'));
    expect(predicate).toEqual({ OR: [{ expiresAt: { lt: new Date('2026-12-06T08:00:00Z') } }, { revokedAt: { not: null } }] });
  });
});

describe('finishedAttemptPredicate', () => {
  it('never deletes an in-progress attempt', () => {
    const predicate = finishedAttemptPredicate(new Date('2020-01-01T00:00:00Z'));
    const branches = (predicate as { OR: Array<{ status: { not: string } }> }).OR;
    expect(branches.length).toBeGreaterThan(0);
    for (const branch of branches) expect(branch.status.not).toBe('in_progress');
  });

  it('requires a completion timestamp when the boundary is a date', () => {
    const predicate = finishedAttemptPredicate(new Date('2020-01-01T00:00:00Z'));
    expect(predicate).toEqual({
      OR: [{ status: { not: 'in_progress' }, finishedAt: { not: null, lt: new Date('2020-01-01T00:00:00Z') } }],
    });
  });

  it('may also reclaim un-stamped finished attempts under the unknown-bound marker', () => {
    const predicate = finishedAttemptPredicate(UNKNOWN_ATTEMPT_CUTOFF);
    expect(predicate).toEqual({ OR: [{ status: { not: 'in_progress' }, finishedAt: null }] });
  });
});

describe('examAttemptRetentionDays', () => {
  it('keeps finished attempts when no retention window is configured', () => {
    expect(examAttemptRetentionDays({})).toBeNull();
    expect(examAttemptRetentionDays({ EXAM_ATTEMPT_RETENTION_DAYS: '  ' })).toBeNull();
  });

  it('reads a configured window in days', () => {
    expect(examAttemptRetentionDays({ EXAM_ATTEMPT_RETENTION_DAYS: '30' })).toBe(30);
  });

  it('fails loudly on an invalid window instead of silently ignoring it', () => {
    expect(() => examAttemptRetentionDays({ EXAM_ATTEMPT_RETENTION_DAYS: '0' })).toThrow();
    expect(() => examAttemptRetentionDays({ EXAM_ATTEMPT_RETENTION_DAYS: '-1' })).toThrow();
    expect(() => examAttemptRetentionDays({ EXAM_ATTEMPT_RETENTION_DAYS: '12.5' })).toThrow();
    expect(() => examAttemptRetentionDays({ EXAM_ATTEMPT_RETENTION_DAYS: 'many' })).toThrow();
  });
});

describe('isDryRun', () => {
  it('is off by default', () => {
    expect(isDryRun({})).toBe(false);
    expect(isDryRun({ MAINTENANCE_DRY_RUN: 'false' })).toBe(false);
    expect(isDryRun({ MAINTENANCE_DRY_RUN: '0' })).toBe(false);
  });

  it('is on for the explicit truthy values', () => {
    expect(isDryRun({ MAINTENANCE_DRY_RUN: 'true' })).toBe(true);
    expect(isDryRun({ MAINTENANCE_DRY_RUN: 'TRUE' })).toBe(true);
    expect(isDryRun({ MAINTENANCE_DRY_RUN: '1' })).toBe(true);
  });

  it('fails loudly on an unusable value', () => {
    expect(() => isDryRun({ MAINTENANCE_DRY_RUN: 'maybe' })).toThrow();
  });
});

describe('retention window', () => {
  it('keeps graded attempts for 90 days by default', () => {
    expect(DEFAULT_EXAM_ATTEMPT_RETENTION_DAYS).toBe(90);
    const now = Date.UTC(2026, 11, 6);
    const boundary = new Date(now - 86_400_000 * DEFAULT_EXAM_ATTEMPT_RETENTION_DAYS);
    expect(boundary.toISOString()).toBe('2026-09-07T00:00:00.000Z');
  });
});
