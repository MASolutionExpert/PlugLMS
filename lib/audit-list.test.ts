jest.mock('./prisma', () => ({
  // The real error-code helpers are kept: the pagination behaviour under test depends on them.
  ...jest.requireActual('./prisma'),
  prisma: {
    auditLog: { findMany: jest.fn() },
  },
}));

import { prisma } from './prisma';
import { listAudit, redactMeta } from '@/lib/audit-list';

const mockFindMany = prisma.auditLog.findMany as unknown as jest.Mock;

/** One audit row as Prisma returns it. */
function row(id: number, createdAt: string) {
  return {
    id,
    action: 'login',
    entity: 'user',
    entityId: id,
    user: { fullName: 'Sara' },
    ip: null,
    userAgent: null,
    createdAt: new Date(createdAt),
    meta: null,
  };
}

describe('audit meta redaction', () => {
  it('strips known credential keys case-insensitively', () => {
    const redacted = redactMeta({
      phone: '09123456789',
      password: 'hunter2',
      apiKey: 'k-123',
      apiSecret: 's-456',
      codeHash: 'cafebabe',
    });
    expect(redacted).toEqual({ phone: '09123456789' });
  });

  it('strips suffixed credential keys (tokenHash, secretNote)', () => {
    const redacted = redactMeta({ tokenHash: 'deadbeef', secretNote: 'internal-only', threshold: 3 });
    expect(redacted).toEqual({ threshold: 3 });
  });

  it('keeps unrelated operational values', () => {
    const redacted = redactMeta({ userId: 7, forum: null, count: 3 });
    expect(redacted).toEqual({ userId: 7, forum: null, count: 3 });
  });

  it('returns null for non-object payloads', () => {
    expect(redactMeta(null)).toBeNull();
    expect(redactMeta('token')).toBeNull();
    expect(redactMeta([1, 2])).toBeNull();
  });

  it('returns an empty object for an empty meta blob', () => {
    expect(redactMeta({})).toEqual({});
  });
});

describe('listAudit pagination', () => {
  beforeEach(() => {
    mockFindMany.mockReset();
  });

  it('orders by createdAt desc with the id as tiebreaker', async () => {
    mockFindMany.mockResolvedValue([row(9, '2026-12-07T10:00:00.000Z')]);

    await listAudit({ limit: 10 });

    expect(mockFindMany.mock.calls[0][0].orderBy).toEqual([
      { createdAt: 'desc' },
      { id: 'desc' },
    ]);
  });

  it('reads one row beyond the page size and reports the last id as the next cursor', async () => {
    mockFindMany.mockResolvedValue([
      row(12, '2026-12-07T10:00:00.000Z'),
      row(11, '2026-12-07T09:00:00.000Z'),
      row(10, '2026-12-07T08:00:00.000Z'),
    ]);

    const page = await listAudit({ limit: 2 });

    expect(mockFindMany.mock.calls[0][0].take).toBe(3);
    expect(page.items.map((item) => item.id)).toEqual([12, 11]);
    expect(page.nextCursor).toBe(11);
  });

  it('has no next cursor on the last page', async () => {
    mockFindMany.mockResolvedValue([row(12, '2026-12-07T10:00:00.000Z')]);

    const page = await listAudit({ limit: 2 });

    expect(page.nextCursor).toBeNull();
  });

  it('returns an empty page when the cursor row no longer exists', async () => {
    mockFindMany.mockRejectedValue({ code: 'P2025' });

    const page = await listAudit({ cursor: 999 });

    expect(page).toEqual({ items: [], nextCursor: null });
  });

  it('clamps the page size', async () => {
    mockFindMany.mockResolvedValue([]);

    await listAudit({ limit: 5000 });

    expect(mockFindMany.mock.calls[0][0].take).toBe(101);
  });
});
