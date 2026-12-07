/**
 * Lifetime rules for participant join links (audit stage 3).
 *
 * A participant access link is a one-time invitation: it must stop working when it expires and it
 * must not be replayable. Both rules live here as pure functions so the import, the operator UI and
 * the join endpoint agree on one definition — and so they can be pinned by unit tests.
 *
 * The lifetime is configured with `JOIN_LINK_TTL_HOURS` (default: 72 hours). A malformed value is a
 * hard error on purpose: silently falling back would keep issuing links that never expire, which is
 * exactly the defect this stage removes.
 */

/** Default lifetime of a participant join link, in hours. */
export const DEFAULT_JOIN_LINK_TTL_HOURS = 72;

/** Smallest accepted lifetime, in hours. */
export const MIN_JOIN_LINK_TTL_HOURS = 1;

/** Largest accepted lifetime, in hours (30 days). */
export const MAX_JOIN_LINK_TTL_HOURS = 720;

/** Raised when JOIN_LINK_TTL_HOURS is present but unusable. */
export class JoinLinkConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JoinLinkConfigError';
  }
}

/**
 * Configured lifetime of a participant join link, in hours.
 *
 * An unset (or empty) value means the documented default. A value that is present but not a whole
 * number inside the accepted range is rejected instead of being repaired.
 */
export function joinLinkTtlHours(env: Record<string, string | undefined> = process.env): number {
  const raw = (env.JOIN_LINK_TTL_HOURS ?? '').trim();
  if (!raw) return DEFAULT_JOIN_LINK_TTL_HOURS;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < MIN_JOIN_LINK_TTL_HOURS || value > MAX_JOIN_LINK_TTL_HOURS) {
    throw new JoinLinkConfigError(
      `JOIN_LINK_TTL_HOURS must be an integer between ${MIN_JOIN_LINK_TTL_HOURS} and ` +
        `${MAX_JOIN_LINK_TTL_HOURS} hours (got "${raw}").`,
    );
  }
  return value;
}

/**
 * Verifies that the configured lifetime is usable.
 *
 * Called once at server startup: a container with an unusable `JOIN_LINK_TTL_HOURS` must not boot
 * and serve traffic, because the first participant import would fail with an error that looks like
 * an application fault.
 */
export function assertJoinLinkTtlConfigured(env: Record<string, string | undefined> = process.env): void {
  joinLinkTtlHours(env);
}

/** Absolute expiry of a link issued at `issuedAt`. */
export function joinLinkExpiry(issuedAt: Date = new Date(), env: Record<string, string | undefined> = process.env): Date {
  return new Date(issuedAt.getTime() + joinLinkTtlHours(env) * 3_600_000);
}

/** State of a participant join link. */
export type JoinLinkState = 'active' | 'expired' | 'used';

/**
 * State of a link at `now`: a used link is reported as used (even when it also expired), an unused
 * link past its expiry is expired, everything else is active.
 */
export function joinLinkState(
  token: { expiresAt: Date | null; usedAt: Date | null },
  now: Date = new Date(),
): JoinLinkState {
  if (token.usedAt) return 'used';
  if (token.expiresAt && token.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'active';
}
