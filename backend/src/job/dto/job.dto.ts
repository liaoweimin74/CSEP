import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { EducationLevel, EmploymentType, JobSourceType, JobStatus } from '@prisma/client';

/** 岗位职责要求最大长度 */
export const JOB_DESCRIPTION_MAX = 10000;
/** 技能标签数量上限 */
export const JOB_SKILL_TAG_MAX_COUNT = 20;
/** 单个技能标签长度上限 */
export const JOB_SKILL_TAG_MAX_LENGTH = 50;
/** 岗位提交动作：保存草稿 / 提交审核（与原型 P22 两个按钮对应） */
export const JOB_ACTIONS = ['DRAFT', 'SUBMIT'] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];

/**
 * 岗位发布/编辑请求体（F3-2 字段口径：岗位名称、职责要求、薪资范围、工作地点、
 * 学历要求、专业要求、技能标签、截止时间；企业信息取自当前登录企业的认证资料）。
 *
 * 必填校验分两档：
 * - action=DRAFT（保存草稿）：仅做字段格式/长度校验，允许不完整；
 * - action=SUBMIT（提交审核）：服务层再校验必填齐全 + 截止时间晚于当前时间。
 */
export class JobUpsertDto {
  @ApiProperty({ description: '岗位名称', required: false, maxLength: 200 })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: '岗位名称不能为空' })
  @MaxLength(200, { message: '岗位名称不能超过 200 字' })
  title?: string;

  @ApiProperty({ description: '职责要求（岗位职责与任职要求）', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: '职责要求不能为空' })
  @MaxLength(JOB_DESCRIPTION_MAX, { message: `职责要求不能超过 ${JOB_DESCRIPTION_MAX} 字` })
  description?: string;

  @ApiProperty({ description: '薪资下限（元/月）', required: false, example: 15000 })
  @IsOptional()
  @IsInt({ message: '薪资下限须为整数（元/月）' })
  @Min(1, { message: '薪资下限须大于 0' })
  @Max(1000000, { message: '薪资下限不能超过 100 万' })
  salaryMin?: number;

  @ApiProperty({ description: '薪资上限（元/月）', required: false, example: 25000 })
  @IsOptional()
  @IsInt({ message: '薪资上限须为整数（元/月）' })
  @Min(1, { message: '薪资上限须大于 0' })
  @Max(1000000, { message: '薪资上限不能超过 100 万' })
  salaryMax?: number;

  @ApiProperty({ description: '工作地点展示文本', required: false, example: '北京市海淀区' })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: '工作地点不能为空' })
  @MaxLength(120, { message: '工作地点不能超过 120 字' })
  location?: string;

  @ApiProperty({ description: '所在城市（用于筛选与地点匹配）', required: false, example: '北京' })
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '城市不能超过 64 字' })
  city?: string;

  @ApiProperty({ description: '学历要求（ANY=不限）', required: false, enum: EducationLevel })
  @IsOptional()
  @IsEnum(EducationLevel, { message: '学历要求取值不正确' })
  educationRequirement?: EducationLevel;

  @ApiProperty({ description: '专业要求', required: false, example: '计算机相关' })
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '专业要求不能超过 200 字' })
  majorRequirement?: string;

  @ApiProperty({
    description: '技能标签（最多 20 个，每个 ≤50 字）',
    required: false,
    example: ['Java', 'Spring Boot'],
  })
  @IsOptional()
  @IsArray({ message: '技能标签须为数组' })
  @ArrayMaxSize(JOB_SKILL_TAG_MAX_COUNT, { message: `技能标签最多 ${JOB_SKILL_TAG_MAX_COUNT} 个` })
  @IsString({ each: true, message: '技能标签须为字符串' })
  @MaxLength(JOB_SKILL_TAG_MAX_LENGTH, { each: true, message: '单个技能标签不能超过 50 字' })
  skillTags?: string[];

  @ApiProperty({ description: '工作性质', required: false, enum: EmploymentType })
  @IsOptional()
  @IsEnum(EmploymentType, { message: '工作性质取值不正确' })
  employmentType?: EmploymentType;

  @ApiProperty({ description: '招聘人数', required: false })
  @IsOptional()
  @IsInt({ message: '招聘人数须为整数' })
  @Min(1, { message: '招聘人数至少 1 人' })
  @Max(10000, { message: '招聘人数不能超过 10000' })
  headcount?: number;

  @ApiProperty({
    description: '投递截止时间（ISO 8601）；提交审核时必须晚于当前时间',
    required: false,
  })
  @IsOptional()
  @IsDateString({}, { message: '截止时间格式不正确' })
  deadline?: string;

  @ApiProperty({ description: '动作：DRAFT=保存草稿，SUBMIT=提交审核', enum: JOB_ACTIONS })
  @IsIn(JOB_ACTIONS as unknown as string[], { message: '动作只能是 DRAFT 或 SUBMIT' })
  action!: JobAction;
}

/** 企业端岗位列表查询（P23 岗位管理） */
export class JobOwnListQueryDto {
  @ApiProperty({ description: '按状态筛选（不传=全部）', required: false, enum: JobStatus })
  @IsOptional()
  @IsEnum(JobStatus, { message: '状态取值不正确' })
  status?: JobStatus;

  @ApiProperty({ description: '关键字（岗位名称模糊匹配）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  keyword?: string;

  @ApiProperty({ description: '页码，从 1 开始', required: false, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiProperty({ description: '每页条数（≤50）', required: false, default: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number = 10;
}

/** 就业办岗位审核列表查询（P43） */
export class JobAdminListQueryDto {
  @ApiProperty({ description: '按状态筛选（不传=全部）', required: false, enum: JobStatus })
  @IsOptional()
  @IsEnum(JobStatus, { message: '状态取值不正确' })
  status?: JobStatus;

  @ApiProperty({ description: '按来源筛选（不传=全部）', required: false, enum: JobSourceType })
  @IsOptional()
  @IsEnum(JobSourceType, { message: '来源取值不正确' })
  sourceType?: JobSourceType;

  @ApiProperty({ description: '关键字（岗位名称/企业名称模糊匹配）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '关键字不能超过 100 字' })
  keyword?: string;

  @ApiProperty({ description: '页码，从 1 开始', required: false, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiProperty({ description: '每页条数（≤50）', required: false, default: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number = 10;
}

/** 岗位库统一列表查询（P30；F4-02 多条件组合筛选） */
export class JobLibraryQueryDto {
  @ApiProperty({ description: '关键字（岗位名称/企业名称模糊匹配）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '关键字不能超过 100 字' })
  keyword?: string;

  @ApiProperty({ description: '城市', required: false, example: '北京' })
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '城市不能超过 64 字' })
  city?: string;

  @ApiProperty({
    description: '来源类型（MANUAL=手工发布，CRAWLED=互联网抓取）',
    required: false,
    enum: JobSourceType,
  })
  @IsOptional()
  @IsEnum(JobSourceType, { message: '来源取值不正确' })
  sourceType?: JobSourceType;

  @ApiProperty({ description: '工作性质', required: false, enum: EmploymentType })
  @IsOptional()
  @IsEnum(EmploymentType, { message: '工作性质取值不正确' })
  employmentType?: EmploymentType;

  @ApiProperty({ description: '学历要求', required: false, enum: EducationLevel })
  @IsOptional()
  @IsEnum(EducationLevel, { message: '学历要求取值不正确' })
  educationRequirement?: EducationLevel;

  @ApiProperty({ description: '期望薪资下限（元/月），筛薪资区间与其重叠的岗位', required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  salaryMin?: number;

  @ApiProperty({ description: '期望薪资上限（元/月）', required: false })
  @IsOptional()
  @IsInt()
  @Min(0)
  salaryMax?: number;

  @ApiProperty({
    description: '排序：TIME=发布时间（默认），SALARY=薪资上限从高到低',
    required: false,
    enum: ['TIME', 'SALARY'],
  })
  @IsOptional()
  @IsIn(['TIME', 'SALARY'], { message: '排序取值只能是 TIME 或 SALARY' })
  sort?: 'TIME' | 'SALARY';

  @ApiProperty({ description: '页码，从 1 开始', required: false, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiProperty({ description: '每页条数（≤50）', required: false, default: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number = 10;
}

/** 就业办岗位审核请求（F8-04：通过/驳回 + 理由） */
export class JobReviewDto {
  @ApiProperty({ description: '审核结果', enum: ['APPROVE', 'REJECT'] })
  @IsIn(['APPROVE', 'REJECT'], { message: '审核结果只能是 APPROVE 或 REJECT' })
  result!: 'APPROVE' | 'REJECT';

  @ApiProperty({ description: '审核备注；驳回时必填', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '理由不能超过 500 字' })
  reason?: string;
}

/**
 * 岗位搜索查询（T10，原型 P13/P14；F4-02 搜索筛选口径）：
 * - 关键字/岗位方向：PostgreSQL tsvector 全文检索（GIN 索引）+ ILIKE 子串兜底；
 * - 筛选：城市、薪资区间（与岗位区间重叠）、学历、专业（要求不限或含该专业）、
 *   来源、工作性质、发布时间区间；
 * - 排序：MATCH=匹配度（登录学生按 match_results，匿名按全文相关度回退）、
 *   TIME=发布时间（默认）、SALARY=薪资上限；
 * - 仅返回「已发布且未过期」岗位，分页返回。
 */
export class JobSearchQueryDto {
  @ApiProperty({
    description: '关键字（岗位名称/企业名称/技能标签/职责要求全文检索）',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '关键字不能超过 100 字' })
  keyword?: string;

  @ApiProperty({
    description: '岗位方向（如 后端开发/前端开发；作用于岗位名称、技能标签、职责要求检索）',
    required: false,
    example: '后端开发',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60, { message: '岗位方向不能超过 60 字' })
  direction?: string;

  @ApiProperty({ description: '城市', required: false, example: '北京' })
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '城市不能超过 64 字' })
  city?: string;

  @ApiProperty({
    description: '专业（筛「专业要求不限」或要求中包含该专业的岗位）',
    required: false,
    example: '计算机',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '专业不能超过 100 字' })
  major?: string;

  @ApiProperty({ description: '期望薪资下限（元/月），筛薪资区间与其重叠的岗位', required: false })
  @IsOptional()
  @IsInt({ message: '薪资下限须为整数（元/月）' })
  @Min(0, { message: '薪资下限不能为负数' })
  @Max(1000000, { message: '薪资下限不能超过 100 万' })
  salaryMin?: number;

  @ApiProperty({ description: '期望薪资上限（元/月）', required: false })
  @IsOptional()
  @IsInt({ message: '薪资上限须为整数（元/月）' })
  @Min(0, { message: '薪资上限不能为负数' })
  @Max(1000000, { message: '薪资上限不能超过 100 万' })
  salaryMax?: number;

  @ApiProperty({ description: '学历要求', required: false, enum: EducationLevel })
  @IsOptional()
  @IsEnum(EducationLevel, { message: '学历要求取值不正确' })
  educationRequirement?: EducationLevel;

  @ApiProperty({ description: '工作性质', required: false, enum: EmploymentType })
  @IsOptional()
  @IsEnum(EmploymentType, { message: '工作性质取值不正确' })
  employmentType?: EmploymentType;

  @ApiProperty({
    description: '来源类型（MANUAL=手工发布，CRAWLED=互联网抓取）',
    required: false,
    enum: JobSourceType,
  })
  @IsOptional()
  @IsEnum(JobSourceType, { message: '来源取值不正确' })
  sourceType?: JobSourceType;

  @ApiProperty({
    description: '发布时间起（ISO 日期/日期时间，含）',
    required: false,
    example: '2026-12-01',
  })
  @IsOptional()
  @IsDateString({}, { message: '发布时间起格式不正确' })
  publishedFrom?: string;

  @ApiProperty({
    description: '发布时间止（ISO 日期/日期时间；纯日期含当天）',
    required: false,
    example: '2026-12-31',
  })
  @IsOptional()
  @IsDateString({}, { message: '发布时间止格式不正确' })
  publishedTo?: string;

  @ApiProperty({
    description:
      '排序：MATCH=匹配度（学生）或全文相关度（匿名），TIME=发布时间（默认），SALARY=薪资上限从高到低',
    required: false,
    enum: ['MATCH', 'TIME', 'SALARY'],
  })
  @IsOptional()
  @IsIn(['MATCH', 'TIME', 'SALARY'], { message: '排序取值只能是 MATCH、TIME 或 SALARY' })
  sort?: 'MATCH' | 'TIME' | 'SALARY';

  @ApiProperty({ description: '页码，从 1 开始', required: false, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiProperty({ description: '每页条数（≤50）', required: false, default: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number = 10;
}
