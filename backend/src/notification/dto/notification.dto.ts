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

// ---------------------------------------------------------------------------
// 通知偏好设置（F9-04 / 原型 P60 通知偏好设置区：站内/邮件/短信开关 + 营销订阅）
// ---------------------------------------------------------------------------

/**
 * 通知偏好更新（全量字段可选，只更新传入的字段）。
 *
 * 渠道开关（notifyInApp / notifyEmail / notifySms）保存后即时生效：
 * F9-02/03 的 NotificationDispatchService 分发时按 users 表的同一批字段判断，
 * 无需额外同步。营销类通知（marketingOptIn）需单独明示授权，可随时撤回。
 */
export class UpdateNotificationPreferenceDto {
  @ApiPropertyOptional({ description: '站内消息接收开关', example: true })
  @IsOptional()
  @IsBoolean({ message: 'notifyInApp 必须为布尔值' })
  notifyInApp?: boolean;

  @ApiPropertyOptional({ description: '邮件提醒开关（需已绑定邮箱）', example: true })
  @IsOptional()
  @IsBoolean({ message: 'notifyEmail 必须为布尔值' })
  notifyEmail?: boolean;

  @ApiPropertyOptional({ description: '短信提醒开关（需已绑定手机号）', example: false })
  @IsOptional()
  @IsBoolean({ message: 'notifySms 必须为布尔值' })
  notifySms?: boolean;

  @ApiPropertyOptional({
    description: '营销类消息订阅（需单独明示授权；false = 撤回订阅）',
    example: false,
  })
  @IsOptional()
  @IsBoolean({ message: 'marketingOptIn 必须为布尔值' })
  marketingOptIn?: boolean;
}
