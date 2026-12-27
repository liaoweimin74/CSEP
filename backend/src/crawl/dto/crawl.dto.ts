import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ComplianceStatus,
  CrawlSourceType,
  CrawlStatus,
  EducationLevel,
  EmploymentType,
} from '@prisma/client';

/** 抓取源数量与名称约束（与 crawl_sources.name VarChar(120) 一致） */
export const CRAWL_SOURCE_NAME_MAX = 120;
/** 抓取源地址约束（与 crawl_sources.base_url VarChar(512) 一致） */
export const CRAWL_SOURCE_URL_MAX = 512;

/** 新增/编辑抓取源请求体（F5-02：名称、URL、类型、规则、频率；规则必填） */
export class CrawlSourceUpsertDto {
  @ApiProperty({ description: '抓取源名称（全局唯一）', maxLength: 120 })
  @IsString({ message: '名称须为字符串' })
  @IsNotEmpty({ message: '请填写抓取源名称' })
  @MaxLength(CRAWL_SOURCE_NAME_MAX, { message: `名称不能超过 ${CRAWL_SOURCE_NAME_MAX} 字` })
  name!: string;

  @ApiProperty({ description: '来源站地址（https://…）', example: 'https://example.gov.cn/jobs' })
  @IsString({ message: '地址须为字符串' })
  @IsNotEmpty({ message: '请填写来源站地址' })
  @MaxLength(CRAWL_SOURCE_URL_MAX, { message: `地址不能超过 ${CRAWL_SOURCE_URL_MAX} 字` })
  baseUrl!: string;

  @ApiProperty({
    description:
      '抓取源类型（GOVERNMENT=政府平台 / PUBLIC_SERVICE=公共服务平台 / COMPANY_CAREER=大厂公开校招页）',
    enum: CrawlSourceType,
  })
  @IsEnum(CrawlSourceType, { message: '抓取源类型取值不正确' })
  sourceType!: CrawlSourceType;

  @ApiProperty({
    description:
      '解析规则模板（必填）：{ type: "JSON", apiPath, listPath, externalIdPath, urlPrefix, fields } 或 { type: "REGEX", fields }',
    example: { type: 'JSON', listPath: 'data.list', fields: { title: 'positionName' } },
  })
  @IsObject({ message: '解析规则须为 JSON 对象' })
  rule!: Record<string, unknown>;

  @ApiProperty({ description: '抓取频率（5 字段 Cron，默认每日 02:00）', required: false })
  @IsOptional()
  @IsString()
  @MinLength(9, { message: 'Cron 表达式格式不正确（5 字段，如 0 2 * * *）' })
  @MaxLength(100, { message: 'Cron 表达式不能超过 100 字' })
  cronExpression?: string;

  @ApiProperty({ description: '请求间隔限速（毫秒，≥0）', required: false, example: 1000 })
  @IsOptional()
  @IsInt({ message: '限速须为整数毫秒' })
  @Min(0, { message: '限速不能为负' })
  @Max(60_000, { message: '限速不能超过 60000ms' })
  rateLimitMs?: number;
}

/** 抓取源列表查询（F5-01：源列表 + 状态 + 合规校验状态） */
export class CrawlSourceListQueryDto {
  @ApiProperty({ description: '按源类型筛选（不传=全部）', required: false, enum: CrawlSourceType })
  @IsOptional()
  @IsEnum(CrawlSourceType, { message: '源类型取值不正确' })
  sourceType?: CrawlSourceType;

  @ApiProperty({
    description: '按合规校验状态筛选（不传=全部）',
    required: false,
    enum: ComplianceStatus,
  })
  @IsOptional()
  @IsEnum(ComplianceStatus, { message: '合规状态取值不正确' })
  complianceStatus?: ComplianceStatus;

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

/** 抓取日志列表查询（F5-10） */
export class CrawlLogListQueryDto {
  @ApiProperty({ description: '按抓取状态筛选（不传=全部）', required: false, enum: CrawlStatus })
  @IsOptional()
  @IsEnum(CrawlStatus, { message: '抓取状态取值不正确' })
  status?: CrawlStatus;

  @ApiProperty({ description: '按抓取源筛选（不传=全部）', required: false })
  @IsOptional()
  @IsUUID('4', { message: '抓取源 ID 格式不正确' })
  sourceId?: string;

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

/** 低置信度人工核对列表查询（F5-07） */
export class CrawlReviewListQueryDto {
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

/** 人工核对时可修正的岗位字段（F5-07：核对通过/修正） */
export class CrawlCorrectionDto {
  @ApiProperty({ description: '岗位名称', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: '岗位名称不能为空' })
  @MaxLength(200, { message: '岗位名称不能超过 200 字' })
  title?: string;

  @ApiProperty({ description: '企业名称', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: '企业名称不能为空' })
  @MaxLength(200, { message: '企业名称不能超过 200 字' })
  companyName?: string;

  @ApiProperty({ description: '职责要求', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(10_000, { message: '职责要求不能超过 10000 字' })
  description?: string;

  @ApiProperty({ description: '薪资下限（元/月）', required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  salaryMin?: number;

  @ApiProperty({ description: '薪资上限（元/月）', required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  salaryMax?: number;

  @ApiProperty({ description: '工作地点', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: '工作地点不能为空' })
  @MaxLength(120, { message: '工作地点不能超过 120 字' })
  location?: string;

  @ApiProperty({ description: '所在城市', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '城市不能超过 64 字' })
  city?: string;

  @ApiProperty({ description: '学历要求', required: false, enum: EducationLevel })
  @IsOptional()
  @IsEnum(EducationLevel, { message: '学历要求取值不正确' })
  educationRequirement?: EducationLevel;

  @ApiProperty({ description: '专业要求', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '专业要求不能超过 200 字' })
  majorRequirement?: string;

  @ApiProperty({ description: '工作性质', required: false, enum: EmploymentType })
  @IsOptional()
  @IsEnum(EmploymentType, { message: '工作性质取值不正确' })
  employmentType?: EmploymentType;

  @ApiProperty({ description: '招聘人数', required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  headcount?: number;
}

/** 低置信度人工核对请求（F5-07：核对通过后入库 / 驳回） */
export class CrawlReviewDto {
  @ApiProperty({
    description: '核对结果：APPROVE=通过（修正后入库发布），REJECT=驳回',
    enum: ['APPROVE', 'REJECT'],
  })
  @IsIn(['APPROVE', 'REJECT'], { message: '核对结果只能是 APPROVE 或 REJECT' })
  action!: 'APPROVE' | 'REJECT';

  @ApiProperty({ description: '核对备注/驳回理由（驳回时必填）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '理由不能超过 500 字' })
  reason?: string;

  @ApiProperty({
    description: '修正字段（核对通过时可一并修正解析结果）',
    required: false,
    type: CrawlCorrectionDto,
  })
  @IsOptional()
  @Type(() => CrawlCorrectionDto)
  corrections?: CrawlCorrectionDto;
}
