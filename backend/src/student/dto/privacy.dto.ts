import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn } from 'class-validator';

// ---------------------------------------------------------------------------
// 学生隐私设置（T07 / F2-2 / 原型 P12）
// 三档隐私档位与 Prisma PrivacyLevel 枚举一致：
//  - VISIBLE_TO_ENTERPRISE 对企业可见：参与匹配并展示给企业（明示授权后）；
//  - ADMIN_ONLY 仅就业办可见：不参与匹配、不对企业展示，就业办可查看；
//  - PRIVATE 完全隐私：不向任何企业展示、不参与匹配。
// ---------------------------------------------------------------------------

/** 学生可选隐私档位（与 Prisma PrivacyLevel 枚举一致） */
export const PRIVACY_LEVELS = ['VISIBLE_TO_ENTERPRISE', 'ADMIN_ONLY', 'PRIVATE'] as const;

export class UpdatePrivacyLevelDto {
  @ApiProperty({
    description:
      '隐私档位：VISIBLE_TO_ENTERPRISE 对企业可见 / ADMIN_ONLY 仅就业办可见 / PRIVATE 完全隐私',
    enum: PRIVACY_LEVELS,
    example: 'VISIBLE_TO_ENTERPRISE',
  })
  @IsIn(PRIVACY_LEVELS as unknown as string[], { message: '隐私档位取值不正确' })
  privacyLevel!: (typeof PRIVACY_LEVELS)[number];
}

export class UpdateMarketingConsentDto {
  @ApiProperty({
    description: '是否同意营销类通知（需单独明示授权；false = 撤回授权）',
    example: false,
  })
  @IsBoolean({ message: 'marketingOptIn 必须为布尔值' })
  marketingOptIn!: boolean;
}
