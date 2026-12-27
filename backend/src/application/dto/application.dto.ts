import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

// ---------------------------------------------------------------------------
// 共享常量（与 Prisma ApplicationStatus 枚举、数据模型说明 §3.5 一致）
// ---------------------------------------------------------------------------

/** 投递状态（F2-5：已投递 / 已查看 / 面试邀约 / 已录用 / 已拒绝 / 已撤销） */
export const APPLICATION_STATUSES = [
  'SUBMITTED',
  'VIEWED',
  'INTERVIEW_INVITED',
  'OFFERED',
  'REJECTED',
  'WITHDRAWN',
] as const;

export type ApplicationStatusValue = (typeof APPLICATION_STATUSES)[number];

/** 企业可推进的目标状态（学生撤销为独立接口，不在此列） */
export const ENTERPRISE_TARGET_STATUSES = [
  'VIEWED',
  'INTERVIEW_INVITED',
  'OFFERED',
  'REJECTED',
] as const;

/** 投递附件允许的 MIME 类型（与简历附件一致：PDF/DOC/DOCX，≤5MB） */
export const APPLICATION_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;

/** 投递附件大小上限：5MB */
export const APPLICATION_MAX_SIZE = 5 * 1024 * 1024;

/**
 * 投递附件对象 Key 由 POST /applications/attachment/upload 生成：
 * applications/<uuid>.<ext>。独立于简历附件（resumes/）前缀，避免相互引用。
 */
export const APPLICATION_OBJECT_KEY_PATTERN =
  /^applications\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|docx?)$/i;

// ---------------------------------------------------------------------------
// 一键投递（F2-5：携带结构化简历快照 + 可选附件简历）
// ---------------------------------------------------------------------------

export class ApplicationAttachmentDto {
  @ApiProperty({ description: '附件在 MinIO 中的对象 Key（先调用上传接口获得）' })
  @IsString()
  @Matches(APPLICATION_OBJECT_KEY_PATTERN, { message: '附件对象 Key 不合法，请重新上传' })
  objectKey!: string;

  @ApiProperty({ description: '原始文件名' })
  @IsString()
  @IsNotEmpty({ message: '缺少文件名' })
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ description: '文件 MIME 类型', enum: APPLICATION_ALLOWED_MIME_TYPES })
  @IsIn(APPLICATION_ALLOWED_MIME_TYPES as unknown as string[], {
    message: '附件仅支持 PDF/Word 格式',
  })
  mimeType!: (typeof APPLICATION_ALLOWED_MIME_TYPES)[number];

  @ApiProperty({ description: '文件大小（字节）' })
  @IsInt()
  @Min(1)
  @Max(APPLICATION_MAX_SIZE, { message: '附件文件不能超过 5MB' })
  size!: number;
}

export class ApplyDto {
  @ApiProperty({ description: '岗位 ID', format: 'uuid' })
  @IsUUID('4', { message: '岗位 ID 不合法' })
  jobId!: string;

  @ApiPropertyOptional({
    description:
      '随投递提交的附件简历（先经 POST /applications/attachment/upload 上传）；不传则自动携带当前简历已绑定的附件',
    type: ApplicationAttachmentDto,
    required: false,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ApplicationAttachmentDto)
  attachment?: ApplicationAttachmentDto;
}

// ---------------------------------------------------------------------------
// 学生投递列表 / 企业候选人列表查询
// ---------------------------------------------------------------------------

export class StudentApplicationListQueryDto {
  @ApiPropertyOptional({ description: '按状态筛选（不传 = 全部）', enum: APPLICATION_STATUSES })
  @IsOptional()
  @IsIn(APPLICATION_STATUSES as unknown as string[], { message: '投递状态取值不正确' })
  status?: ApplicationStatusValue;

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

export class EnterpriseApplicationListQueryDto {
  @ApiPropertyOptional({ description: '按岗位筛选（本企业岗位 ID）', format: 'uuid' })
  @IsOptional()
  @IsUUID('4', { message: '岗位 ID 不合法' })
  jobId?: string;

  @ApiPropertyOptional({
    description: '按状态筛选，逗号分隔多个（如 SUBMITTED,VIEWED=待处理）',
    example: 'SUBMITTED,VIEWED',
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((s: string) => s.trim().toUpperCase())
          .filter(Boolean)
      : value,
  )
  @IsArray()
  @ArrayMaxSize(APPLICATION_STATUSES.length, { message: '状态筛选数量过多' })
  @IsIn(APPLICATION_STATUSES as unknown as string[], {
    each: true,
    message: '投递状态取值不正确',
  })
  status?: string[];

  @ApiPropertyOptional({ description: '关键字（学生姓名 / 学号）' })
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '关键字不能超过 64 字' })
  keyword?: string;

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
// 企业候选人管理：状态变更 / 备注
// ---------------------------------------------------------------------------

export class EnterpriseStatusChangeDto {
  @ApiProperty({ description: '目标状态', enum: ENTERPRISE_TARGET_STATUSES })
  @IsIn(ENTERPRISE_TARGET_STATUSES as unknown as string[], {
    message: '目标状态取值不正确（仅支持推进：已查看/面试邀约/已录用/已拒绝）',
  })
  status!: (typeof ENTERPRISE_TARGET_STATUSES)[number];

  @ApiPropertyOptional({
    description: '变更说明（面试邀约的时间地点 / 录用与拒绝理由，随通知发送给学生）',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '变更说明不能超过 500 字' })
  note?: string;
}

export class EnterpriseNoteDto {
  @ApiPropertyOptional({ description: '候选人备注（仅企业自己可见；空串清除备注）' })
  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: '备注不能超过 1000 字' })
  note?: string;
}
