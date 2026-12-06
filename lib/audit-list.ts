/**
 * Shared helpers for reading audit entries (server side).
 *
 * `listAudit` performs a single paginated query that joins the user's display name. Audit rows
 * are append-only; reading never mutates them. `redactMeta` strips known-sensitive keys before a
 * meta blob leaves the server so a stray value can never reach the admin UI.
 */

import { prisma } from './prisma';

export type AuditEntry = {
  id: number;
  action: string;
  entity: string | null;
  entityId: number | null;
  userFullName: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  meta: Record<string, unknown> | null;
};

/** Exact key names (case-insensitive) that must never reach the UI. */
const SENSITIVE_KEYS = ['apikey', 'apisecret', 'codehash'];

/** Substrings that mark a key as credential-bearing regardless of its suffix (tokenHash, secretNote…). */
const SENSITIVE_KEY_PARTS = ['password', 'secret', 'token'];

/**
 * Strip known-sensitive keys from a JSON meta blob before it is returned to the client.
 * Matching is case-insensitive on the top-level keys only.
 */
export function redactMeta(meta: unknown): Record<string, unknown> | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta as Record<string, unknown>)) {
    const lower = key.toLowerCase();
    if (SENSITIVE_KEYS.includes(lower) || SENSITIVE_KEY_PARTS.some((part) => lower.includes(part))) continue;
    out[key] = value;
  }
  return out;
}

export type AuditPage = { items: AuditEntry[]; nextCursor: number | null };

/**
 * Page through audit entries, newest first. `cursor` is the id of the last row of the previous
 * page (returned as `nextCursor`); Prisma's cursor pagination walks ids downwards because ids are
 * monotonically increasing. `limit` is clamped to 100 so a caller cannot request an unbounded dump.
 */
export async function listAudit({
  cursor = null,
  limit = 50,
  action = null,
}: {
  cursor?: number | null;
  limit?: number;
  action?: string | null;
} = {}): Promise<AuditPage> {
  const pageSize = Math.min(Math.max(1, Math.trunc(limit) || 50), 100);
  const rows = await prisma.auditLog.findMany({
    where: action ? { action } : undefined,
    take: pageSize + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    orderBy: { createdAt: 'desc' },
    include: { user: { select: { fullName: true } } },
  });

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  const items: AuditEntry[] = page.map((row) => ({
    id: row.id,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    userFullName: row.user?.fullName ?? null,
    ip: row.ip,
    userAgent: row.userAgent,
    createdAt: row.createdAt.toISOString(),
    meta: redactMeta(row.meta),
  }));
  return { items, nextCursor: hasMore ? (page[page.length - 1]?.id ?? null) : null };
}
