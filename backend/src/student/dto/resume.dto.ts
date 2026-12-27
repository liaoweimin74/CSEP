import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { EmploymentType, Gender } from '@prisma/client';
import { TRAINING_STAGE_VALUES, type TrainingStageValue } from './student.dto';

// ---------------------------------------------------------------------------
// 共享常量（与 Prisma 枚举、数据模型说明.md §3.3 JSONB 结构一致）
// ---------------------------------------------------------------------------

/** 学生可选学历（不含 ANY——ANY 仅用于岗位要求，与 T04 注册口径一致） */
export const RESUME_EDUCATION_LEVELS = ['ASSOCIATE', 'BACHELOR', 'MASTER', 'DOCTORATE'] as const;

/** 性别（与 Gender 枚举一致） */
export const RESUME_GENDERS = ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'] as const;

/** 工作性质（与 EmploymentType 枚举一致） */
export const RESUME_EMPLOYMENT_TYPES = ['FULL_TIME', 'INTERNSHIP', 'PART_TIME'] as const;

/** 技能熟练度（原型 P11：了解/掌握/熟练/精通） */
export const SKILL_LEVELS = ['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT'] as const;

/** 起止时间格式：YYYY-MM 或 YYYY-MM-DD（前端 RangePicker 输出 YYYY-MM） */
export const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/;

/** 附件简历允许的 MIME 类型（F2-07：PDF/DOC/DOCX，≤5MB） */
export const RESUME_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;

/** 附件简历大小上限：5MB */
export const RESUME_MAX_SIZE = 5 * 1024 * 1024;

/** 附件对象 Key 由 /students/me/resume/attachment 接口生成：resumes/<uuid>.<ext> */
export const RESUME_OBJECT_KEY_PATTERN =
  /^resumes\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|docx?|docx)$/i;

// ---------------------------------------------------------------------------
// 基本信息（F2-01：姓名、性别、手机号；学号/校内邮箱不可改，学历/年份走注册接口）
// ---------------------------------------------------------------------------

export class UpdateBasicInfoDto {
  @ApiProperty({ description: '性别', enum: RESUME_GENDERS, required: false })
  @IsOptional()
  @IsIn(RESUME_GENDERS as unknown as string[], { message: '性别取值不正确' })
  gender?: (typeof RESUME_GENDERS)[number];

  @ApiPropertyOptional({ description: '手机号', example: '13800006688' })
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9\-() ]{6,20}$/, { message: '手机号格式不正确' })
  phone?: string;

  @ApiPropertyOptional({ description: '个人简介 / 自我评价' })
  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: '个人简介不能超过 1000 字' })
  summary?: string;

  @ApiPropertyOptional({
    description: '培养阶段/年级（可选，省略=不修改；学号/邮箱不在本 DTO 白名单内，提交即 400）',
    enum: TRAINING_STAGE_VALUES,
    example: 'BACHELOR_4',
  })
  @IsOptional()
  @IsIn(TRAINING_STAGE_VALUES as unknown as string[], { message: '培养阶段取值不正确' })
  gradeStage?: TrainingStageValue;
}

// ---------------------------------------------------------------------------
// 教育经历（F2-02：学校、专业、学历、起止时间、GPA（可选），列表增删改）
// ---------------------------------------------------------------------------

export class EducationExperienceDto {
  @ApiProperty({ description: '学校', example: '本校' })
  @IsString()
  @IsNotEmpty({ message: '请输入学校名称' })
  @MaxLength(120)
  school!: string;

  @ApiProperty({ description: '专业', example: '计算机科学与技术' })
  @IsString()
  @IsNotEmpty({ message: '请输入专业' })
  @MaxLength(120)
  major!: string;

  @ApiProperty({ description: '学历', enum: RESUME_EDUCATION_LEVELS, example: 'BACHELOR' })
  @IsIn(RESUME_EDUCATION_LEVELS as unknown as string[], { message: '学历取值不正确' })
  degree!: (typeof RESUME_EDUCATION_LEVELS)[number];

  @ApiProperty({ description: '开始时间（YYYY-MM）', example: '2022-09' })
  @IsString()
  @Matches(PERIOD_PATTERN, { message: '开始时间格式应为 YYYY-MM' })
  startDate!: string;

  @ApiProperty({ description: '结束时间（YYYY-MM，须晚于开始时间）', example: '2026-06' })
  @IsString()
  @Matches(PERIOD_PATTERN, { message: '结束时间格式应为 YYYY-MM' })
  endDate!: string;

  @ApiPropertyOptional({ description: 'GPA（0-5，可选）', example: 3.6 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'GPA 最多保留 2 位小数' })
  @Min(0, { message: 'GPA 不能为负数' })
  @Max(5, { message: 'GPA 不能超过 5' })
  gpa?: number;
}

export class ReplaceEducationDto {
  @ApiProperty({ description: '教育经历列表（全量替换）', type: [EducationExperienceDto] })
  @IsArray()
  @ArrayMaxSize(10, { message: '教育经历最多 10 段' })
  @ValidateNested({ each: true })
  @Type(() => EducationExperienceDto)
  items!: EducationExperienceDto[];
}

// ---------------------------------------------------------------------------
// 技能（F2-03：技能名称、熟练度（可选），列表增删改）
// ---------------------------------------------------------------------------

export class SkillDto {
  @ApiProperty({ description: '技能名称', example: 'Java' })
  @IsString()
  @IsNotEmpty({ message: '请输入技能名称' })
  @MaxLength(40, { message: '技能名称不能超过 40 字' })
  name!: string;

  @ApiPropertyOptional({
    description: '熟练度（可选）',
    enum: SKILL_LEVELS,
    example: 'ADVANCED',
  })
  @IsOptional()
  @IsIn(SKILL_LEVELS as unknown as string[], { message: '熟练度取值不正确' })
  level?: (typeof SKILL_LEVELS)[number];
}

export class ReplaceSkillsDto {
  @ApiProperty({ description: '技能列表（全量替换）', type: [SkillDto] })
  @IsArray()
  @ArrayMaxSize(30, { message: '技能最多 30 项' })
  @ValidateNested({ each: true })
  @Type(() => SkillDto)
  items!: SkillDto[];
}

// ---------------------------------------------------------------------------
// 项目/实习（F2-04：名称、角色、起止时间、描述、链接（可选））
// ---------------------------------------------------------------------------

export class ProjectDto {
  @ApiProperty({ description: '项目/实习名称', example: '校园二手交易平台' })
  @IsString()
  @IsNotEmpty({ message: '请输入项目名称' })
  @MaxLength(80, { message: '项目名称不能超过 80 字' })
  name!: string;

  @ApiProperty({ description: '担任角色', example: '后端开发' })
  @IsString()
  @IsNotEmpty({ message: '请输入担任角色' })
  @MaxLength(40, { message: '角色不能超过 40 字' })
  role!: string;

  @ApiPropertyOptional({
    description: '类型：项目 / 实习（展示用）',
    enum: ['PROJECT', 'INTERNSHIP'],
  })
  @IsOptional()
  @IsIn(['PROJECT', 'INTERNSHIP'], { message: '类型取值不正确' })
  type?: 'PROJECT' | 'INTERNSHIP';

  @ApiProperty({ description: '开始时间（YYYY-MM）', example: '2025-03' })
  @IsString()
  @Matches(PERIOD_PATTERN, { message: '开始时间格式应为 YYYY-MM' })
  startDate!: string;

  @ApiProperty({ description: '结束时间（YYYY-MM，须晚于开始时间）', example: '2025-06' })
  @IsString()
  @Matches(PERIOD_PATTERN, { message: '结束时间格式应为 YYYY-MM' })
  endDate!: string;

  @ApiProperty({ description: '项目/实习描述' })
  @IsString()
  @IsNotEmpty({ message: '请输入项目描述' })
  @MaxLength(2000, { message: '项目描述不能超过 2000 字' })
  description!: string;

  @ApiPropertyOptional({ description: '项目链接（可选）', example: 'https://github.com/xxx/yyy' })
  @IsOptional()
  @IsUrl({ require_tld: false }, { message: '链接格式不正确' })
  @MaxLength(512)
  link?: string;
}

export class ReplaceProjectsDto {
  @ApiProperty({ description: '项目/实习列表（全量替换）', type: [ProjectDto] })
  @IsArray()
  @ArrayMaxSize(15, { message: '项目/实习最多 15 段' })
  @ValidateNested({ each: true })
  @Type(() => ProjectDto)
  items!: ProjectDto[];
}

// ---------------------------------------------------------------------------
// 求职意向（F2-05：期望岗位方向、期望城市、期望薪资、工作性质——匹配关键字段）
// ---------------------------------------------------------------------------

export class UpdateIntentionDto {
  @ApiProperty({ description: '期望岗位方向', example: '后端开发' })
  @IsString()
  @IsNotEmpty({ message: '请输入期望岗位方向' })
  @MaxLength(120)
  expectedJobDirection!: string;

  @ApiProperty({ description: '期望城市（1-5 个）', type: [String], example: ['北京'] })
  @IsArray()
  @ArrayMaxSize(5, { message: '期望城市最多 5 个' })
  @IsString({ each: true })
  @IsNotEmpty({ each: true, message: '期望城市不能为空' })
  @MaxLength(64, { each: true, message: '城市名不能超过 64 字' })
  expectedCities!: string[];

  @ApiProperty({ description: '期望薪资下限（元/月）', example: 15000 })
  @IsInt()
  @Min(0, { message: '薪资下限不正确' })
  @Max(500000, { message: '薪资下限不正确' })
  expectedSalaryMin!: number;

  @ApiProperty({ description: '期望薪资上限（元/月，须不小于下限）', example: 25000 })
  @IsInt()
  @Min(0, { message: '薪资上限不正确' })
  @Max(500000, { message: '薪资上限不正确' })
  expectedSalaryMax!: number;

  @ApiProperty({ description: '工作性质', enum: RESUME_EMPLOYMENT_TYPES, example: 'FULL_TIME' })
  @IsIn(RESUME_EMPLOYMENT_TYPES as unknown as string[], { message: '工作性质取值不正确' })
  employmentType!: (typeof RESUME_EMPLOYMENT_TYPES)[number];
}

// ---------------------------------------------------------------------------
// 作品链接（F2-06：名称、URL，列表增删改；URL 格式校验）
// ---------------------------------------------------------------------------

export class PortfolioLinkDto {
  @ApiProperty({ description: '作品名称', example: '个人博客' })
  @IsString()
  @IsNotEmpty({ message: '请输入作品名称' })
  @MaxLength(80, { message: '作品名称不能超过 80 字' })
  name!: string;

  @ApiProperty({ description: '作品 URL', example: 'https://blog.example.com' })
  @IsString()
  @IsUrl({ require_tld: false }, { message: 'URL 格式不正确' })
  @MaxLength(512)
  url!: string;
}

export class ReplacePortfolioDto {
  @ApiProperty({ description: '作品链接列表（全量替换）', type: [PortfolioLinkDto] })
  @IsArray()
  @ArrayMaxSize(10, { message: '作品链接最多 10 条' })
  @ValidateNested({ each: true })
  @Type(() => PortfolioLinkDto)
  items!: PortfolioLinkDto[];
}

// ---------------------------------------------------------------------------
// 附件简历（F2-07：PDF/Word ≤5MB；先上传拿 objectKey，再绑定/清除）
// ---------------------------------------------------------------------------

export class ResumeAttachmentMetaDto {
  @ApiProperty({ description: '附件在 MinIO 中的对象 Key（先调用上传接口获得）' })
  @IsString()
  @Matches(
    /^resumes\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|docx?)$/i,
    {
      message: '附件对象 Key 不合法，请重新上传',
    },
  )
  objectKey!: string;

  @ApiProperty({ description: '原始文件名' })
  @IsString()
  @IsNotEmpty({ message: '缺少文件名' })
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ description: '文件 MIME 类型', enum: RESUME_ALLOWED_MIME_TYPES })
  @IsIn(RESUME_ALLOWED_MIME_TYPES as unknown as string[], { message: '附件仅支持 PDF/Word 格式' })
  mimeType!: (typeof RESUME_ALLOWED_MIME_TYPES)[number];

  @ApiProperty({ description: '文件大小（字节）' })
  @IsInt()
  @Min(1)
  @Max(RESUME_MAX_SIZE, { message: '附件文件不能超过 5MB' })
  size!: number;
}

// ---------------------------------------------------------------------------
// 类型别名：请求体中 gender/employmentType 以字符串到达，与服务层 Gender/EmploymentType 兼容
// ---------------------------------------------------------------------------

export type GenderValue = Gender;
export type EmploymentTypeValue = EmploymentType;
