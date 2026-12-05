import { PrismaClient } from '@prisma/client';

/**
 * Single PrismaClient instance for the Next.js server runtime.
 * A global is used so Next.js hot-reload in development does not open a
 * new pool on every module reload.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
