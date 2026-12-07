import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

/**
 * Single PrismaClient instance for the Next.js server runtime.
 * A global is used so Next.js hot-reload in development does not open a
 * new pool on every module reload.
 *
 * Prisma 7 requires a driver adapter; the connection string is read from
 * DATABASE_URL and never hardcoded.
 *
 * The client is created lazily: `next build` imports every route module to
 * collect configuration, and the build environment has no DATABASE_URL. The
 * client (and the connection) is therefore only created on first actual use
 * at request time, when DATABASE_URL is present.
 */
function createPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set; cannot initialize PrismaClient.');
  }
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  });
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/* eslint-disable @typescript-eslint/no-explicit-any */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    if (!globalForPrisma.prisma) {
      globalForPrisma.prisma = createPrismaClient();
    }
    const value = Reflect.get(globalForPrisma.prisma as any, prop, receiver);
    return typeof value === 'function' ? value.bind(globalForPrisma.prisma) : value;
  },
});
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * True when the error is a Prisma unique-constraint violation (P2002).
 *
 * Used where a duplicate row is an expected outcome of a race (attendance, role assignment): the
 * caller can continue instead of aborting a transaction that PostgreSQL has already marked failed.
 */
export function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * True when the error is Prisma's "record not found" (P2025).
 *
 * Cursor pagination raises it when the cursor row no longer exists; the audit list treats that as
 * an empty page instead of a crash.
 */
export function isRecordNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2025'
  );
}
