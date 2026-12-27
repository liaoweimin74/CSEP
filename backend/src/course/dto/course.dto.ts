import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/** F13 后台权限口径：P49 课程管理仅就业办管理员 */
export const COURSE_ADMIN_ROLES = ['EMPLOYMENT_ADMIN'] as const;

// ---------------------------------------------------------------------------
// F13-01 课程新增 / 编辑
// ---------------------------------------------------------------------------

export class CreateCourseDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @IsString()
  categoryId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  coverUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  instructor?: string | null;

  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  summary!: string;

  @IsIn(['ONLINE_RESOURCE', 'OFFLINE', 'LIVE'])
  form!: 'ONLINE_RESOURCE' | 'OFFLINE' | 'LIVE';

  @IsIn(['EXTERNAL_LINK', 'ATTACHMENT'])
  resourceType!: 'EXTERNAL_LINK' | 'ATTACHMENT';

  @IsString()
  resourceLink!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  resourceName?: string | null;

  @IsBoolean()
  targetAll!: boolean;

  @IsOptional()
  @IsArray()
  targetColleges?: string[];

  @IsOptional()
  @IsArray()
  targetMajors?: string[];

  @IsOptional()
  @IsArray()
  targetGrades?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number | null;

  @IsOptional()
  @IsISO8601()
  deadline?: string | null;
}

export class UpdateCourseDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  coverUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  instructor?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  summary?: string;

  @IsOptional()
  @IsIn(['ONLINE_RESOURCE', 'OFFLINE', 'LIVE'])
  form?: 'ONLINE_RESOURCE' | 'OFFLINE' | 'LIVE';

  @IsOptional()
  @IsIn(['EXTERNAL_LINK', 'ATTACHMENT'])
  resourceType?: 'EXTERNAL_LINK' | 'ATTACHMENT';

  @IsOptional()
  @IsString()
  @MaxLength(512)
  resourceLink?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  resourceName?: string | null;

  @IsOptional()
  @IsBoolean()
  targetAll?: boolean;

  @IsOptional()
  @IsArray()
  targetColleges?: string[];

  @IsOptional()
  @IsArray()
  targetMajors?: string[];

  @IsOptional()
  @IsArray()
  targetGrades?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number | null;

  @IsOptional()
  @IsISO8601()
  deadline?: string | null;
}

export class CourseStatusDto {
  @IsIn(['PUBLISH', 'OFFLINE'])
  action!: 'PUBLISH' | 'OFFLINE';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

// ---------------------------------------------------------------------------
// F13-02 分类字典
// ---------------------------------------------------------------------------

export class CourseCategoryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

// ---------------------------------------------------------------------------
// F13-03 学生兴趣标签
// ---------------------------------------------------------------------------

export class InterestTagsDto {
  @IsArray()
  @IsString({ each: true })
  tags!: string[];
}
