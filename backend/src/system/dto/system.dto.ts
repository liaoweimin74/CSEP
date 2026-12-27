import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AuditResult } from '@prisma/client';

/** 系统配置键约束（与 system_configs.key VarChar(100) 一致） */
export const SYSTEM_CONFIG_KEY_MAX = 100;
/** 配置项分类约束（与 system_configs.category VarChar(50) 一致） */
export const SYSTEM_CONFIG_CATEGORY_MAX = 50;

/**
 * 系统配置键格式：字母开头的点分标识（如 mail.gateway.password）。
 * 统一约束便于按分类前缀聚合展示与检索。
 */
export const SYSTEM_CONFIG_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9._-]{0,99}$/;

/** 保存系统配置（F10-02：敏感值加密存储；值未变化时敏感项保持原值） */
export class SystemConfigUpsertDto {
  @ApiProperty({
    description:
      '配置值（敏感项为明文提交、服务端加密落库；传 undefined/空串时敏感项保持原值，非敏感项更新为 null）',
    required: false,
    example: 'smtp-password-123',
  })
  @IsOptional()
  value?: unknown;

  @ApiProperty({ description: '配置分类（mail/sms/ai/general 等，不传=general）', required: false })
  @IsOptional()
  @IsString({ message: '分类须为字符串' })
  @MaxLength(SYSTEM_CONFIG_CATEGORY_MAX, {
    message: `分类不能超过 ${SYSTEM_CONFIG_CATEGORY_MAX} 字`,
  })
  category?: string;

  @ApiProperty({ description: '配置说明（展示用途）', required: false })
  @IsOptional()
  @IsString({ message: '说明须为字符串' })
  @MaxLength(255, { message: '说明不能超过 255 字' })
  description?: string;

  @ApiProperty({
    description: '是否敏感配置（敏感值加密存储、读取时仅返回掩码）',
    required: false,
  })
  @IsOptional()
  @IsIn([true, false], { message: '敏感标记取值不正确' })
  isSecret?: boolean;
}

/** 系统配置列表查询（P50 系统配置区：可按分类过滤） */
export class SystemConfigListQueryDto {
  @ApiProperty({ description: '按分类筛选（不传=全部）', required: false, example: 'mail' })
  @IsOptional()
  @IsString({ message: '分类须为字符串' })
  @MaxLength(SYSTEM_CONFIG_CATEGORY_MAX, {
    message: `分类不能超过 ${SYSTEM_CONFIG_CATEGORY_MAX} 字`,
  })
  category?: string;
}

/** 审计日志列表查询（F10-03：时间范围/操作类型/操作人/关键字筛选 + 分页） */
export class AuditLogListQueryDto {
  @ApiProperty({ description: '页码（从 1 起，默认 1）', required: false, example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '页码须为整数' })
  @Min(1, { message: '页码最小为 1' })
  page?: number;

  @ApiProperty({ description: '每页条数（默认 10，最大 100）', required: false, example: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '每页条数须为整数' })
  @Min(1, { message: '每页条数最小为 1' })
  @Max(100, { message: '每页条数最大为 100' })
  pageSize?: number;

  @ApiProperty({
    description: '操作类型（支持前缀匹配，如 user.review 命中 user.review.approve）',
    required: false,
    example: 'auth.login',
  })
  @IsOptional()
  @IsString({ message: '操作类型须为字符串' })
  @MaxLength(100, { message: '操作类型不能超过 100 字' })
  action?: string;

  @ApiProperty({ description: '操作人姓名（模糊匹配）', required: false })
  @IsOptional()
  @IsString({ message: '操作人须为字符串' })
  @MaxLength(64, { message: '操作人不能超过 64 字' })
  actorName?: string;

  @ApiProperty({
    description: '操作对象类型（user/job/application/config 等）',
    required: false,
    example: 'config',
  })
  @IsOptional()
  @IsString({ message: '对象类型须为字符串' })
  @MaxLength(64, { message: '对象类型不能超过 64 字' })
  targetType?: string;

  @ApiProperty({ description: '操作结果（SUCCESS/FAILURE/REJECTED/DENIED）', required: false })
  @IsOptional()
  @IsEnum(AuditResult, { message: '操作结果取值不正确' })
  result?: AuditResult;

  @ApiProperty({ description: '起始时间（ISO 8601，含）', required: false })
  @IsOptional()
  @IsISO8601({}, { message: '起始时间格式不正确' })
  start?: string;

  @ApiProperty({ description: '截止时间（ISO 8601，含）', required: false })
  @IsOptional()
  @IsISO8601({}, { message: '截止时间格式不正确' })
  end?: string;

  @ApiProperty({
    description: '关键字（模糊匹配操作类型/对象 ID/操作人/说明）',
    required: false,
  })
  @IsOptional()
  @IsString({ message: '关键字须为字符串' })
  @MinLength(1, { message: '关键字不能为空' })
  @MaxLength(64, { message: '关键字不能超过 64 字' })
  keyword?: string;
}
