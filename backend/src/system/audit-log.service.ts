/**
 * F10-03 操作日志审计（P51 日志审计页）：平台全量操作留痕的查询。
 *
 * 日志由各业务模块写入（audit_logs，数据库触发器禁止 UPDATE/DELETE，不可篡改）；
 * 本服务只读：时间范围/操作类型/操作人/对象/结果/关键字筛选 + 分页。
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AuditLogListQueryDto } from './dto/system.dto';

/** 审计日志条目（P51 表格：时间、操作人、角色、操作、对象、IP、结果、说明） */
export interface AuditLogItem {
  id: string;
  createdAt: Date;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  result: string;
  reason: string | null;
  ipAddress: string | null;
  userAgent: string | null;
}

@Injectable()
export class AuditLogService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    query: AuditLogListQueryDto,
  ): Promise<{ total: number; page: number; pageSize: number; items: AuditLogItem[] }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const where = this.buildWhere(query);

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return { total, page, pageSize, items: rows.map((row) => this.toItem(row)) };
  }

  private buildWhere(query: AuditLogListQueryDto): Prisma.AuditLogWhereInput {
    const where: Prisma.AuditLogWhereInput = {};

    // 操作类型：前缀匹配（user.review 命中 user.review.approve / reject）
    if (query.action) {
      where.action = { startsWith: query.action };
    }
    if (query.actorName) {
      where.actorName = { contains: query.actorName };
    }
    if (query.targetType) {
      where.targetType = query.targetType;
    }
    if (query.result) {
      where.result = query.result;
    }
    if (query.start || query.end) {
      where.createdAt = {
        ...(query.start ? { gte: new Date(query.start) } : {}),
        ...(query.end ? { lte: new Date(query.end) } : {}),
      };
    }
    // 关键字：模糊匹配操作类型 / 对象 ID / 操作人 / 操作说明
    if (query.keyword) {
      where.OR = [
        { action: { contains: query.keyword } },
        { targetId: { contains: query.keyword } },
        { actorName: { contains: query.keyword } },
        { reason: { contains: query.keyword } },
      ];
    }
    return where;
  }

  private toItem(row: Prisma.AuditLogGetPayload<Record<string, never>>): AuditLogItem {
    return {
      id: row.id,
      createdAt: row.createdAt,
      actorId: row.actorId,
      actorName: row.actorName,
      actorRole: row.actorRole,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      result: row.result,
      reason: row.reason,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
    };
  }
}
