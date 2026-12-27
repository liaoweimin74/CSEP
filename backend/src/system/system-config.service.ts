/**
 * F10-02 系统配置（P50 账号权限管理页「系统配置区」）：
 * 邮件/短信/AI 网关等运行配置的读取与更新。
 *
 * 业务规则：
 * - 敏感配置（isSecret，如网关密钥）由应用层 AES-256-GCM 加密后落库，接口仅返回掩码；
 * - 更新敏感项时未提交新值（空串/掩码回传）则保持原值，避免掩码被误存为明文；
 * - 每次保存写审计日志（audit_logs，不可篡改），detail 不含明文/密文。
 */
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  decryptConfigValue,
  encryptConfigValue,
  maskConfigValue,
} from './system-config-crypto.util';
import { SYSTEM_CONFIG_KEY_PATTERN, type SystemConfigUpsertDto } from './dto/system.dto';

/** 配置项（读取视图：敏感值仅掩码） */
export interface SystemConfigItem {
  key: string;
  category: string;
  description: string | null;
  isSecret: boolean;
  /** 非敏感项为原始值；敏感项为掩码（如 ****abcd）或 null（未配置） */
  value: unknown;
  /** 敏感项是否已配置过（掩码展示时前端据此区分「已配置未变更」与「空」） */
  hasValue: boolean;
  updatedAt: Date | null;
  updatedByName: string | null;
}

/** 审计留痕的操作者（系统管理员） */
export interface ConfigUpdateActor {
  id: string;
  name: string;
}

/** 数据库行（findMany 带 updatedBy include；upsert 不带，updatedBy 可选） */
type SystemConfigRow = Prisma.SystemConfigGetPayload<Record<string, never>> & {
  updatedBy?: { name: string } | null;
};

@Injectable()
export class SystemConfigService {
  constructor(private readonly prisma: PrismaService) {}

  /** 配置列表（P50 系统配置区：按分类、键排序；敏感项掩码展示） */
  async list(query: { category?: string }): Promise<{ items: SystemConfigItem[] }> {
    const rows = await this.prisma.systemConfig.findMany({
      where: query.category ? { category: query.category } : {},
      orderBy: [{ category: 'asc' }, { key: 'asc' }],
      include: { updatedBy: { select: { name: true } } },
    });
    return { items: rows.map((row) => this.toItem(row)) };
  }

  /** 保存配置（新增或更新；键不存在时创建，敏感值加密存储） */
  async upsert(
    key: string,
    dto: SystemConfigUpsertDto,
    actor: ConfigUpdateActor,
  ): Promise<SystemConfigItem> {
    if (!SYSTEM_CONFIG_KEY_PATTERN.test(key)) {
      throw new BadRequestException(
        '配置键格式不正确（字母开头的点分标识，如 mail.smtp.password）',
      );
    }

    const existing = await this.prisma.systemConfig.findUnique({ where: { key } });
    const isSecret = existing?.isSecret ?? dto.isSecret ?? false;
    const category = dto.category ?? existing?.category ?? 'general';
    const description = dto.description ?? existing?.description ?? null;

    let storedValue: Prisma.InputJsonValue;
    let valueChanged = false;

    if (isSecret) {
      const plain = typeof dto.value === 'string' ? dto.value.trim() : '';
      if (!plain) {
        // 未提交新值：敏感项保持原值（掩码回传/清空输入框均视为不修改）
        if (!existing || typeof existing.value !== 'string' || !existing.value) {
          throw new BadRequestException('敏感配置首次保存必须提供配置值');
        }
        storedValue = existing.value as Prisma.InputJsonValue;
      } else {
        storedValue = encryptConfigValue(plain);
        valueChanged = true;
      }
    } else {
      if (dto.value === undefined || dto.value === null) {
        if (!existing) {
          throw new BadRequestException('非敏感配置首次保存必须提供配置值');
        }
        storedValue = existing.value as Prisma.InputJsonValue;
      } else if (
        typeof dto.value !== 'string' &&
        typeof dto.value !== 'number' &&
        typeof dto.value !== 'boolean' &&
        typeof dto.value !== 'object'
      ) {
        throw new BadRequestException('配置值类型不正确（字符串/数字/布尔/JSON 对象）');
      } else {
        storedValue = dto.value as Prisma.InputJsonValue;
        valueChanged = true;
      }
    }

    const row = await this.prisma.systemConfig.upsert({
      where: { key },
      update: {
        value: storedValue,
        category,
        description,
        updatedById: actor.id,
        ...(existing ? {} : { isSecret }),
      },
      create: {
        key,
        value: storedValue,
        category,
        description,
        isSecret,
        updatedById: actor.id,
      },
    });

    // 审计留痕（F10-03 可追溯）：仅记录键与变更标记，不落明文/密文
    await this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: 'SYSTEM_ADMIN',
        actorName: actor.name,
        action: 'system.config.update',
        targetType: 'config',
        targetId: key,
        result: 'SUCCESS',
        reason: description ?? undefined,
        detail: { category, isSecret, valueChanged },
      },
    });

    return this.toItem(row);
  }

  private toItem(row: SystemConfigRow): SystemConfigItem {
    const isSecret = row.isSecret;
    let value: unknown = null;
    let hasValue = false;

    if (row.value !== null && row.value !== undefined) {
      if (isSecret && typeof row.value === 'string') {
        // 密钥轮换/密钥缺失导致解密失败时，退化为直接掩码原始串，绝不返回明文
        const plain = decryptConfigValue(row.value) ?? row.value;
        value = maskConfigValue(plain);
        hasValue = true;
      } else {
        value = row.value;
        hasValue = true;
      }
    }

    return {
      key: row.key,
      category: row.category,
      description: row.description,
      isSecret,
      value,
      hasValue,
      updatedAt: row.updatedAt,
      updatedByName: row.updatedBy?.name ?? null,
    };
  }
}
