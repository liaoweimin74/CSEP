import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

// ---------------------------------------------------------------------------
// 共享常量（与 Prisma NotificationType 枚举、数据模型说明 §7 一致）
// ---------------------------------------------------------------------------

/** 通知类型（F9-01：系统 / 审核 / 匹配 / 投递） */
export const NOTIFICATION_TYPES = ['SYSTEM', 'AUDIT', 'MATCH', 'APPLICATION'] as const;

export type NotificationTypeValue = (typeof NOTIFICATION_TYPES)[number];

// ---------------------------------------------------------------------------
// 通知列表查询（P60 通知中心：类型筛选 + 已读状态筛选 + 分页）
// ---------------------------------------------------------------------------

export class NotificationListQueryDto {
  @ApiPropertyOptional({ description: '按类型筛选（不传 = 全部）', enum: NOTIFICATION_TYPES })
  @IsOptional()
  @IsIn(NOTIFICATION_TYPES as unknown as string[], { message: '通知类型取值不正确' })
  type?: NotificationTypeValue;

  @ApiPropertyOptional({
    description: '按已读状态筛选（不传 = 全部；true=已读，false=未读）',
    example: false,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean({ message: '已读状态筛选取值不正确（true/false）' })
  read?: boolean;

  @ApiPropertyOptional({ description: '页码（从 1 起）', example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: '每页条数（1-50）', example: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number = 10;
}
