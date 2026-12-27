import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ArrayNotEmpty,
  IsArray,
} from 'class-validator';
import type { UserRole } from '@prisma/client';

/** 就业办 + 系统管理员（F11 全模块权限口径） */
export const F11_ADMIN_ROLES: [UserRole, UserRole] = ['EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN'];

// ---------------------------------------------------------------------------
// F11-03 手工补录 / F11-04 编辑
// ---------------------------------------------------------------------------

export class UpsertEmploymentRecordDto {
  @IsInt()
  @Min(2000)
  graduationYear!: number;

  @IsString()
  @MinLength(2)
  @MaxLength(32)
  studentNo!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  major!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  college?: string | null;

  @IsIn(['ASSOCIATE', 'BACHELOR', 'MASTER', 'DOCTORATE'])
  degree!: 'ASSOCIATE' | 'BACHELOR' | 'MASTER' | 'DOCTORATE';

  @IsOptional()
  @IsIn([
    'BACHELOR_1',
    'BACHELOR_2',
    'BACHELOR_3',
    'BACHELOR_4',
    'MASTER_1',
    'MASTER_2',
    'MASTER_3',
    'DOCTORATE',
  ])
  trainingStage?: string | null;

  @IsIn(['EMPLOYED', 'FURTHER_STUDY', 'ABROAD', 'FREELANCE', 'UNEMPLOYED'])
  destinationType!: 'EMPLOYED' | 'FURTHER_STUDY' | 'ABROAD' | 'FREELANCE' | 'UNEMPLOYED';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  employer?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  jobTitle?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  city?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  industry?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  orgNature?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  salaryMin?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  salaryMax?: number | null;
}

// ---------------------------------------------------------------------------
// F11-02 批量导入确认
// ---------------------------------------------------------------------------

export class ConfirmImportDto {
  @IsString()
  @MinLength(4)
  batchNo!: string;

  @IsArray()
  @ArrayNotEmpty()
  rows!: UpsertEmploymentRecordDto[];
}

// ---------------------------------------------------------------------------
// F11-10 画像跟进
// ---------------------------------------------------------------------------

export class CreateStudentGuidanceNoteDto {
  @IsIn(['面谈', '电话', '站内', '邮件'])
  method!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  content!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  nextStep?: string | null;
}

export class SetAttentionFlagDto {
  @IsBoolean()
  flagged!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

export class CreateEnterpriseNoteDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  contact?: string | null;

  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  content!: string;
}

// ---------------------------------------------------------------------------
// F11-08/09 趋势报告
// ---------------------------------------------------------------------------

export class GenerateTrendReportDto {
  @IsInt()
  @Min(2000)
  graduationYear!: number;

  @IsOptional()
  @IsArray()
  colleges?: string[];

  @IsOptional()
  @IsArray()
  majors?: string[];
}

export class UpdateTrendReportDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  aiSummary?: string;
}

export class OfflineTrendReportDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}
