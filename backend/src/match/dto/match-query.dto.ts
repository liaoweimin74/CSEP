import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { EducationLevel, EmploymentType, JobSourceType } from '@prisma/client';

/**
 * 匹配结果查询（T14，P13/P14/P24）请求参数：
 * - 学生端推荐岗位（GET /match/me/jobs）：匹配度（默认）/ 发布时间 / 薪资排序，
 *   叠加方向/城市/薪资/学历/工作性质/来源筛选（与岗位搜索 T10 同口径的子集）；
 * - 企业端推荐学生（GET /match/jobs/:jobId/students）：匹配度（默认）/ 最近更新排序，
 *   叠加专业/学历/城市筛选（原型 P24 筛选栏）。
 */

/** 学生端推荐岗位排序（F6-5：匹配度降序为默认，可切换发布时间/薪资） */
export const MATCH_JOB_SORTS = ['MATCH', 'TIME', 'SALARY'] as const;
export type MatchJobSort = (typeof MATCH_JOB_SORTS)[number];

/** 企业端推荐学生排序（F3-3：匹配度降序为默认，可切换最近更新） */
export const MATCH_STUDENT_SORTS = ['MATCH', 'TIME'] as const;
export type MatchStudentSort = (typeof MATCH_STUDENT_SORTS)[number];

/** 分页上限（与岗位搜索一致） */
export const MATCH_PAGE_SIZE_MAX = 50;

export class StudentMatchJobsQueryDto {
  @ApiProperty({
    description: '排序：MATCH=匹配度（默认）/ TIME=发布时间 / SALARY=薪资上限',
    enum: MATCH_JOB_SORTS,
    required: false,
  })
  @IsOptional()
  @IsIn(MATCH_JOB_SORTS as unknown as string[], { message: '排序取值不正确' })
  sort?: MatchJobSort;

  @ApiProperty({ description: '页码（从 1 起）', required: false, example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '页码须为整数' })
  @Min(1, { message: '页码至少为 1' })
  page?: number;

  @ApiProperty({ description: '每页条数（1-50）', required: false, example: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '每页条数须为整数' })
  @Min(1, { message: '每页条数至少为 1' })
  @Max(MATCH_PAGE_SIZE_MAX, { message: `每页条数不能超过 ${MATCH_PAGE_SIZE_MAX}` })
  pageSize?: number;

  @ApiProperty({
    description: '岗位方向（命中岗位名称/技能标签/职责要求子串）',
    required: false,
    example: '后端开发',
  })
  @IsOptional()
  @IsString({ message: '岗位方向须为字符串' })
  @MaxLength(50, { message: '岗位方向不能超过 50 字' })
  direction?: string;

  @ApiProperty({ description: '岗位城市', required: false, example: '北京' })
  @IsOptional()
  @IsString({ message: '城市须为字符串' })
  @MaxLength(64, { message: '城市不能超过 64 字' })
  city?: string;

  @ApiProperty({
    description: '薪资下限（元/月，岗位薪资上限须不低于该值）',
    required: false,
    example: 10000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '薪资下限须为整数' })
  @Min(0, { message: '薪资下限不能小于 0' })
  salaryMin?: number;

  @ApiProperty({
    description: '薪资上限（元/月，岗位薪资下限须不高于该值）',
    required: false,
    example: 30000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '薪资上限须为整数' })
  @Min(0, { message: '薪资上限不能小于 0' })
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
    description: '岗位来源：MANUAL=手工发布 / CRAWLED=互联网抓取',
    required: false,
    enum: JobSourceType,
  })
  @IsOptional()
  @IsEnum(JobSourceType, { message: '岗位来源取值不正确' })
  sourceType?: JobSourceType;
}

export class EnterpriseMatchStudentsQueryDto {
  @ApiProperty({
    description: '排序：MATCH=匹配度（默认）/ TIME=学生资料最近更新',
    enum: MATCH_STUDENT_SORTS,
    required: false,
  })
  @IsOptional()
  @IsIn(MATCH_STUDENT_SORTS as unknown as string[], { message: '排序取值不正确' })
  sort?: MatchStudentSort;

  @ApiProperty({ description: '页码（从 1 起）', required: false, example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '页码须为整数' })
  @Min(1, { message: '页码至少为 1' })
  page?: number;

  @ApiProperty({ description: '每页条数（1-50）', required: false, example: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '每页条数须为整数' })
  @Min(1, { message: '每页条数至少为 1' })
  @Max(MATCH_PAGE_SIZE_MAX, { message: `每页条数不能超过 ${MATCH_PAGE_SIZE_MAX}` })
  pageSize?: number;

  @ApiProperty({ description: '专业（学生专业子串匹配）', required: false, example: '计算机' })
  @IsOptional()
  @IsString({ message: '专业须为字符串' })
  @MaxLength(120, { message: '专业不能超过 120 字' })
  major?: string;

  @ApiProperty({ description: '学历（不含「不限」）', required: false, enum: EducationLevel })
  @IsOptional()
  @IsEnum(EducationLevel, { message: '学历取值不正确' })
  degree?: EducationLevel;

  @ApiProperty({
    description: '期望城市（学生期望城市包含该城市）',
    required: false,
    example: '北京',
  })
  @IsOptional()
  @IsString({ message: '城市须为字符串' })
  @MaxLength(64, { message: '城市不能超过 64 字' })
  city?: string;
}

/** 路径参数：岗位 UUID 校验（错误信息本地化由全局异常过滤器兜底）。
 * D-02（TC-I-033）：API-9 企业端明细路径（jobId + studentId）不再走 DTO 校验——
 * 交叉类型 metatype 非 class 致 ValidationPipe 失效，且 API-9 错误码无 400；
 * 该路由改为逐值 @Param 提取 + service 入口 UUID 守卫（非法一律 404 不泄露存在性）。
 * 本 DTO 仍服务 API-7 / API-8（学生端明细、企业端列表），非法 UUID → 400（M1 既有口径）。 */
export class MatchJobIdParamDto {
  @ApiProperty({ description: '岗位 ID（UUID）' })
  @IsUUID('all', { message: '岗位 ID 格式不正确' })
  jobId!: string;
}
