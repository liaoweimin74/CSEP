import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * F11 访问/操作留痕（审计）：画像访问、导入、覆盖更新、报告发布等写 AuditLog。
 * 审计写失败不阻断主流程（与 T15 通知事件同一兜底口径）。
 */
@Injectable()
export class AnalyticsAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: {
    actorId?: string;
    actorRole?: UserRole;
    actorName?: string;
    action: string;
    targetType: string;
    targetId: string;
    result?: 'SUCCESS' | 'FAILURE' | 'DENIED';
    reason?: string;
    detail?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: input.actorId ?? null,
          actorRole: input.actorRole ?? null,
          actorName: input.actorName ?? null,
          action: input.action,
          targetType: input.targetType,
          targetId: input.targetId,
          result: input.result ?? 'SUCCESS',
          reason: input.reason ?? null,
          ...(input.detail ? { detail: input.detail as Prisma.InputJsonValue } : {}),
        },
      });
    } catch (err) {
      console.warn(`[analytics] 写审计失败（${input.action}）：`, (err as Error).message);
    }
  }
}
