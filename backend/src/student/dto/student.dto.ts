import { ApiProperty } from '@nestjs/swagger';
import type { AccountStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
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

/** 学历枚举（EducationLevel 中不含 ANY——ANY 仅用于岗位要求） */
export const STUDENT_EDUCATION_LEVELS = ['ASSOCIATE', 'BACHELOR', 'MASTER', 'DOCTORATE'] as const;

/** 培养阶段/年级 8 值枚举（与 Prisma TrainingStage 一致：本科大一~大四 / 硕士研一~研三 / 博士） */
export const TRAINING_STAGE_VALUES = [
  'BACHELOR_1',
  'BACHELOR_2',
  'BACHELOR_3',
  'BACHELOR_4',
  'MASTER_1',
  'MASTER_2',
  'MASTER_3',
  'DOCTORATE',
] as const;

export type TrainingStageValue = (typeof TRAINING_STAGE_VALUES)[number];

/** 审核列表允许筛选的账号状态 */
export const STUDENT_REVIEW_STATUSES: AccountStatus[] = [
  'PENDING_REVIEW',
  'ACTIVE',
  'REJECTED',
  'DISABLED',
];

export class SendRegisterCodeDto {
  @ApiProperty({ description: '学号（注册后作为登录账号，不可修改）', example: '2023123456' })
  @IsString()
  @Matches(/^[A-Za-z0-9]{6,32}$/, { message: '学号须为 6-32 位字母或数字' })
  studentNo!: string;

  @ApiProperty({
    description: '校内邮箱（以 .edu.cn 结尾，可用环境变量 CAMPUS_EMAIL_SUFFIX 调整）',
    example: 'zhangming@university.edu.cn',
  })
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(255)
  email!: string;
}

export class StudentRegisterDto {
  @ApiProperty({ description: '学号（注册后作为登录账号，不可修改）', example: '2023123456' })
  @IsString()
  @Matches(/^[A-Za-z0-9]{6,32}$/, { message: '学号须为 6-32 位字母或数字' })
  studentNo!: string;

  @ApiProperty({ description: '真实姓名', example: '张明' })
  @IsString()
  @IsNotEmpty({ message: '请输入姓名' })
  @MaxLength(64)
  name!: string;

  @ApiProperty({
    description: '校内邮箱（以 .edu.cn 结尾）',
    example: 'zhangming@university.edu.cn',
  })
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(255)
  email!: string;

  @ApiProperty({ description: '邮箱验证码（6 位数字，10 分钟内有效）', example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: '验证码须为 6 位数字' })
  code!: string;

  @ApiProperty({ description: '专业', example: '计算机科学与技术' })
  @IsString()
  @IsNotEmpty({ message: '请输入专业' })
  @MaxLength(120)
  major!: string;

  @ApiProperty({ description: '学历', enum: STUDENT_EDUCATION_LEVELS, example: 'BACHELOR' })
  @IsIn(STUDENT_EDUCATION_LEVELS as unknown as string[], { message: '学历取值不正确' })
  degree!: (typeof STUDENT_EDUCATION_LEVELS)[number];

  @ApiProperty({
    description: '培养阶段/年级（本科大一~大四 / 硕士研一~研三 / 博士）',
    enum: TRAINING_STAGE_VALUES,
    example: 'BACHELOR_2',
  })
  @IsIn(TRAINING_STAGE_VALUES as unknown as string[], { message: '培养阶段取值不正确' })
  gradeStage!: TrainingStageValue;

  @ApiProperty({ description: '入学年份', example: 2022 })
  @IsInt()
  @Min(2000, { message: '入学年份不正确' })
  @Max(2100, { message: '入学年份不正确' })
  enrollmentYear!: number;

  @ApiProperty({ description: '毕业年份（须晚于入学年份）', example: 2026 })
  @IsInt()
  @Min(2000, { message: '毕业年份不正确' })
  @Max(2100, { message: '毕业年份不正确' })
  graduationYear!: number;

  @ApiProperty({ description: '登录密码（至少 8 位，须同时包含字母和数字）' })
  @IsString()
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).{8,128}$/, {
    message: '密码须至少 8 位且同时包含字母和数字',
  })
  password!: string;
}

export class StudentReviewQueryDto {
  @ApiProperty({
    description: '按账号状态筛选（默认待审核）',
    enum: STUDENT_REVIEW_STATUSES,
    example: 'PENDING_REVIEW',
  })
  @IsIn(STUDENT_REVIEW_STATUSES as unknown as string[], { message: '状态筛选取值不正确' })
  status!: AccountStatus;

  @ApiProperty({ description: '关键字（学号 / 姓名 / 邮箱模糊匹配）', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  keyword?: string;

  @ApiProperty({ description: '页码（从 1 开始）', example: 1 })
  /**
   * query 参数恒以字符串到达（page=1），M1 全局 pipe 的 enableImplicitConversion
   * 对本 DTO 实测不生效（字符串原样透传，见 student.dto.spec.ts 行为锁），
   * 须显式 @Type(() => Number) 后再过 @IsInt/@Min/@Max——与 match-query/notification/
   * application/system 各分页 DTO 同一口径。
   */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiProperty({ description: '每页条数（1-100）', example: 10 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 10;
}

export class RejectStudentDto {
  @ApiProperty({
    description: '驳回理由（学生修改后可重新提交）',
    example: '学籍信息核验未通过，请核对学号',
  })
  @IsString()
  @IsNotEmpty({ message: '请填写驳回理由' })
  @MinLength(2, { message: '驳回理由至少 2 个字符' })
  @MaxLength(500)
  reason!: string;
}

/** T17 匹配开关手动开启/关闭（API-5）：仅接收开关布尔值，隐私档位不改写 */
export class UpdateMatchEnabledDto {
  @ApiProperty({ description: '企业双向匹配开关（true=开启 / false=关闭）', example: true })
  /**
   * D-03（TC-I-019）：M1 全局 ValidationPipe 开启 `enableImplicitConversion:true`
   * （main.ts:16，M1 既有配置禁改避免回归）。class-transformer 0.5.1 的执行顺序是
   * **先隐式转换（Boolean(value)）、后 @Transform**——恒等 @Transform 拿到的已是
   * 转换后的布尔，拦不住 "true"/"false"/1/0 被放行（TC-I-019 实得 200）。
   * 因此在 transformFn 内改从 `obj`（原始 plain body）取回 raw 值：仅真布尔放行，
   * 其余（字符串/数字/null/缺失）原样返回保持原类型，由 @IsBoolean 拒绝 →
   * 400「matchEnabled 须为布尔值」，与契约 v1.1 API-5「缺失/非布尔 400」口径一致。
   * 行为锁见 student.dto.spec.ts（以与 main.ts 逐项一致的全局 pipe 配置实测）。
   */
  @Transform(
    ({ value, key, obj }) => {
      const raw: unknown = obj?.[key];
      return typeof raw === 'boolean' ? value : raw;
    },
    { toClassOnly: true },
  )
  @IsBoolean({ message: 'matchEnabled 须为布尔值' })
  matchEnabled!: boolean;
}
