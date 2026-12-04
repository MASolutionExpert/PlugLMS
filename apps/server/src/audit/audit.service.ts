import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(params: {
    userId?: number;
    action: string;
    entity?: string;
    entityId?: number;
    ip?: string;
    userAgent?: string;
    meta?: Record<string, unknown>;
  }) {
    try {
      await this.prisma.auditLog.create({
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
}
