import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import type { AccountStatus, UserRole } from '@prisma/client';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/**
 * F10-01 / P50 账号权限管理入参。
 *
 * 角色口径：学生/企业账号由注册流程创建（含审核状态流转），
 * 本模块仅负责「管理角色账号」的新建与角色调整；状态（禁用/启用）对所有账号开放。
 */

/** 新建/改角色允许的管理角色（学生/企业账号走注册流程） */
export const MANAGEABLE_ROLES: UserRole[] = ['EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN'];

/** 账号列表允许筛选的角色 */
export const ACCOUNT_LIST_ROLES: UserRole[] = [
  'STUDENT',
  'ENTERPRISE',
  'EMPLOYMENT_ADMIN',
  'SYSTEM_ADMIN',
];

/** 禁用/启用允许的目标状态 */
export const ACCOUNT_TOGGLE_STATUSES: AccountStatus[] = ['ACTIVE', 'DISABLED'];

export class AccountListQueryDto {
  @ApiProperty({ description: '按角色筛选', enum: ACCOUNT_LIST_ROLES, required: false })
  @IsOptional()
  @IsIn(ACCOUNT_LIST_ROLES as unknown as string[], { message: '角色筛选取值不正确' })
  role?: UserRole;

  @ApiProperty({
    description: '按状态筛选（默认全部）',
    enum: ['ACTIVE', 'DISABLED', 'PENDING_REVIEW', 'REJECTED'],
    required: false,
  })
  @IsOptional()
  @IsIn(['ACTIVE', 'DISABLED', 'PENDING_REVIEW', 'REJECTED'], { message: '状态筛选取值不正确' })
  status?: AccountStatus;

  @ApiProperty({ description: '关键字（账号 / 姓名 / 邮箱模糊匹配）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  keyword?: string;

  @ApiProperty({ description: '页码（从 1 开始）', example: 1 })
  // query string 到达时是字符串，须显式转数字（implicit conversion 依赖 design:type，
  // 无类型注解的字段编译为 Object 会导致转换失效）
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiProperty({ description: '每页条数（1-100）', example: 10 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 10;
}

export class CreateAccountDto {
  @ApiProperty({ description: '登录账号（字母开头，6-32 位字母或数字）', example: 'sysadmin02' })
  @IsString()
  @Matches(/^[A-Za-z][A-Za-z0-9]{5,31}$/, {
    message: '账号须为字母开头的 6-32 位字母或数字',
  })
  username!: string;

  @ApiProperty({ description: '姓名', example: '李管理' })
  @IsString()
  @IsNotEmpty({ message: '请输入姓名' })
  @MaxLength(64)
  name!: string;

  @ApiProperty({ description: '角色（仅管理角色；学生/企业账号由注册流程创建）', enum: MANAGEABLE_ROLES })
  @IsIn(MANAGEABLE_ROLES as unknown as string[], { message: '角色取值不正确' })
  role!: (typeof MANAGEABLE_ROLES)[number];

  @ApiProperty({ description: '登录密码（至少 8 位，须同时包含字母和数字）' })
  @IsString()
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).{8,128}$/, {
    message: '密码须至少 8 位且同时包含字母和数字',
  })
  password!: string;

  @ApiProperty({ description: '邮箱（可选，不可与他人重复）', required: false })
  @IsOptional()
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(255)
  email?: string;

  @ApiProperty({ description: '联系电话（可选）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;
}

export class UpdateAccountStatusDto {
  @ApiProperty({ description: '目标状态（仅启用/禁用）', enum: ACCOUNT_TOGGLE_STATUSES })
  @IsIn(ACCOUNT_TOGGLE_STATUSES as unknown as string[], { message: '状态取值不正确，仅支持启用/禁用' })
  status!: (typeof ACCOUNT_TOGGLE_STATUSES)[number];

  @ApiProperty({ description: '操作原因（可选，写入审计日志）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class UpdateAccountRoleDto {
  @ApiProperty({ description: '目标角色（仅管理角色）', enum: MANAGEABLE_ROLES })
  @IsIn(MANAGEABLE_ROLES as unknown as string[], { message: '角色取值不正确' })
  role!: (typeof MANAGEABLE_ROLES)[number];

  @ApiProperty({ description: '操作原因（可选，写入审计日志）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
