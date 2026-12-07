/**
 * The join-link rules are what makes a participant invitation safe to send: a link must expire and
 * it must be usable only once. Both rules are pinned here so a change in the configuration or in the
 * state calculation cannot silently turn a one-time link into a permanent one.
 */

import {
  DEFAULT_JOIN_LINK_TTL_HOURS,
  JoinLinkConfigError,
  MAX_JOIN_LINK_TTL_HOURS,
  MIN_JOIN_LINK_TTL_HOURS,
  assertJoinLinkTtlConfigured,
  joinLinkExpiry,
  joinLinkState,
  joinLinkTtlHours,
} from './join-token';

describe('joinLinkTtlHours', () => {
  it('falls back to the documented default when the value is missing or empty', () => {
    expect(joinLinkTtlHours({})).toBe(DEFAULT_JOIN_LINK_TTL_HOURS);
    expect(joinLinkTtlHours({ JOIN_LINK_TTL_HOURS: '   ' })).toBe(DEFAULT_JOIN_LINK_TTL_HOURS);
  });

  it('accepts a whole number of hours inside the accepted range', () => {
    expect(joinLinkTtlHours({ JOIN_LINK_TTL_HOURS: '24' })).toBe(24);
    expect(joinLinkTtlHours({ JOIN_LINK_TTL_HOURS: String(MIN_JOIN_LINK_TTL_HOURS) })).toBe(MIN_JOIN_LINK_TTL_HOURS);
    expect(joinLinkTtlHours({ JOIN_LINK_TTL_HOURS: String(MAX_JOIN_LINK_TTL_HOURS) })).toBe(MAX_JOIN_LINK_TTL_HOURS);
  });

  it('rejects a malformed value instead of silently repairing it', () => {
    expect(() => joinLinkTtlHours({ JOIN_LINK_TTL_HOURS: 'soon' })).toThrow(JoinLinkConfigError);
    expect(() => joinLinkTtlHours({ JOIN_LINK_TTL_HOURS: '0' })).toThrow(JoinLinkConfigError);
    expect(() => joinLinkTtlHours({ JOIN_LINK_TTL_HOURS: '-5' })).toThrow(JoinLinkConfigError);
    expect(() => joinLinkTtlHours({ JOIN_LINK_TTL_HOURS: '12.5' })).toThrow(JoinLinkConfigError);
    expect(() => joinLinkTtlHours({ JOIN_LINK_TTL_HOURS: '10000' })).toThrow(JoinLinkConfigError);
  });
});

describe('assertJoinLinkTtlConfigured', () => {
  it('accepts a usable value and the documented default', () => {
    expect(() => assertJoinLinkTtlConfigured({})).not.toThrow();
    expect(() => assertJoinLinkTtlConfigured({ JOIN_LINK_TTL_HOURS: '24' })).not.toThrow();
  });

  it('refuses to start with an unusable value', () => {
    expect(() => assertJoinLinkTtlConfigured({ JOIN_LINK_TTL_HOURS: 'soon' })).toThrow(JoinLinkConfigError);
    expect(() => assertJoinLinkTtlConfigured({ JOIN_LINK_TTL_HOURS: '0' })).toThrow(JoinLinkConfigError);
  });
});

describe('joinLinkExpiry', () => {
  it('adds the configured lifetime to the issue time', () => {
    const issuedAt = new Date('2026-12-07T10:00:00.000Z');
    expect(joinLinkExpiry(issuedAt, { JOIN_LINK_TTL_HOURS: '48' }).toISOString()).toBe('2026-12-09T10:00:00.000Z');
  });

  it('uses the default lifetime when nothing is configured', () => {
    const issuedAt = new Date('2026-12-07T10:00:00.000Z');
    expect(joinLinkExpiry(issuedAt, {}).toISOString()).toBe('2026-12-10T10:00:00.000Z');
  });
});

describe('joinLinkState', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');

  it('reports an unused, unexpired link as active', () => {
    expect(joinLinkState({ expiresAt: new Date('2026-12-08T12:00:00.000Z'), usedAt: null }, now)).toBe('active');
  });

  it('reports a link past its expiry as expired', () => {
    expect(joinLinkState({ expiresAt: new Date('2026-12-07T11:59:59.000Z'), usedAt: null }, now)).toBe('expired');
  });

  it('reports a used link as used, even when it also expired', () => {
    expect(
      joinLinkState({ expiresAt: new Date('2026-12-06T12:00:00.000Z'), usedAt: new Date('2026-12-07T09:00:00.000Z') }, now),
    ).toBe('used');
  });

  it('treats the exact expiry moment as expired', () => {
    expect(joinLinkState({ expiresAt: now, usedAt: null }, now)).toBe('expired');
  });
});
