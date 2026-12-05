import { prisma } from './prisma';

/**
 * Audit log helper. Logging must never interrupt the main flow,
 * so any failure is swallowed by design.
 */
export async function logAudit(params: {
  userId?: number;
  action: string;
  entity?: string;
  entityId?: number;
  ip?: string;
  userAgent?: string;
  meta?: Record<string, unknown>;
}): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: params.userId,
        action: params.action,
        entity: params.entity,
        entityId: params.entityId,
        ip: params.ip,
        userAgent: params.userAgent,
        meta: (params.meta ?? {}) as object,
      },
    });
  } catch {
    // Logging must never interrupt the main flow
  }
}
