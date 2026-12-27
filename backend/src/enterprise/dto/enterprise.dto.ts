import { ApiProperty } from '@nestjs/swagger';
import {
  IsDefined,
  IsEmail,
  IsEnum,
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
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AccountStatus, EnterpriseScale } from '@prisma/client';

/** 营业执照允许的 MIME 类型（与原型 P03：JPG/PNG/PDF 一致） */
export const LICENSE_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;

/** 营业执照文件大小上限：5MB */
export const LICENSE_MAX_SIZE = 5 * 1024 * 1024;

/** MinIO 对象 Key 由 /enterprise/licenses 接口生成：licenses/<uuid>.<ext> */
export const LICENSE_OBJECT_KEY_PATTERN =
  /^licenses\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpe?g|png|pdf)$/i;

export class LicenseMetaDto {
  @ApiProperty({ description: '营业执照在 MinIO 中的对象 Key（先调用上传接口获得）' })
  @IsString()
  @Matches(LICENSE_OBJECT_KEY_PATTERN, { message: '营业执照对象 Key 不合法，请重新上传' })
  objectKey!: string;

  @ApiProperty({ description: '原始文件名', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  fileName?: string;

  @ApiProperty({ description: '文件 MIME 类型', required: false, enum: LICENSE_ALLOWED_MIME_TYPES })
  @IsOptional()
  @IsIn(LICENSE_ALLOWED_MIME_TYPES as unknown as string[], {
    message: '营业执照仅支持 JPG/PNG/PDF',
  })
  mimeType?: string;

  @ApiProperty({ description: '文件大小（字节）', required: false })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(LICENSE_MAX_SIZE, { message: '营业执照文件不能超过 5MB' })
  size?: number;
}

export class EnterpriseRegistrationDto {
  @ApiProperty({ description: '登录账号（企业自拟，4-64 位字母/数字/-/_）', example: 'star-tech' })
  @IsString()
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{3,63}$/, {
    message: '账号须为 4-64 位字母、数字、- 或 _，且以字母或数字开头',
  })
  username!: string;

  @ApiProperty({ description: '登录密码（≥8 位，须包含字母和数字）' })
  @IsString()
  @MinLength(8, { message: '密码至少 8 位' })
  @MaxLength(128)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, { message: '密码须同时包含字母和数字' })
  password!: string;

  @ApiProperty({ description: '企业全称（与营业执照一致，不可重复）', example: '星辰科技有限公司' })
  @IsString()
  @IsNotEmpty({ message: '请输入企业名称' })
  @MaxLength(200)
  name!: string;

  @ApiProperty({
    description: '统一社会信用代码（18 位，不可重复）',
    example: '91110108MA00XXXX1A',
  })
  @IsString()
  @Matches(/^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/, {
    message: '统一社会信用代码格式不正确（18 位）',
  })
  unifiedSocialCreditCode!: string;

  @ApiProperty({ description: '所属行业', required: false, example: '互联网/信息技术' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  industry?: string;

  @ApiProperty({ description: '企业规模', required: false, enum: EnterpriseScale })
  @IsOptional()
  @IsEnum(EnterpriseScale, { message: '企业规模取值不正确' })
  scale?: EnterpriseScale;

  @ApiProperty({ description: '联系人姓名', example: '陈HR' })
  @IsString()
  @IsNotEmpty({ message: '请输入联系人' })
  @MaxLength(64)
  contactName!: string;

  @ApiProperty({ description: '联系电话', example: '010-88886666' })
  @IsString()
  @IsNotEmpty({ message: '请输入联系电话' })
  @Matches(/^\+?[0-9\-() ]{6,20}$/, { message: '联系电话格式不正确' })
  contactPhone!: string;

  @ApiProperty({ description: '联系邮箱（选填，用于审核结果通知）', required: false })
  @IsOptional()
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(255)
  email?: string;

  @ApiProperty({ description: '营业执照扫描件元信息' })
  @IsDefined({ message: '请先上传营业执照' })
  @ValidateNested()
  @Type(() => LicenseMetaDto)
  license!: LicenseMetaDto;
}

export class EnterpriseProfileDto {
  @ApiProperty({
    description: '所属行业（未传视为清空）',
    required: false,
    example: '互联网/信息技术',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: '行业不能超过 100 字' })
  industry?: string;

  @ApiProperty({ description: '企业规模', required: false, enum: EnterpriseScale })
  @IsOptional()
  @IsEnum(EnterpriseScale, { message: '企业规模取值不正确' })
  scale?: EnterpriseScale;

  @ApiProperty({ description: '联系人姓名（必填）', example: '刘HR' })
  @IsString()
  @IsNotEmpty({ message: '请输入联系人' })
  @MaxLength(64, { message: '联系人姓名不能超过 64 字' })
  contactName!: string;

  @ApiProperty({ description: '联系电话（必填）', example: '010-88886666' })
  @IsString()
  @IsNotEmpty({ message: '请输入联系电话' })
  @Matches(/^\+?[0-9\-() ]{6,20}$/, { message: '联系电话格式不正确' })
  contactPhone!: string;

  @ApiProperty({ description: '联系邮箱（选填，用于通知）', required: false })
  @IsOptional()
  @IsEmail({}, { message: '邮箱格式不正确' })
  @MaxLength(255, { message: '邮箱不能超过 255 字' })
  email?: string;

  @ApiProperty({
    description: '企业简介（≤2000 字，未传视为清空）',
    required: false,
    example: '星辰科技专注于企业级软件服务，为应届毕业生提供完善的培养体系。',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: '企业简介不能超过 2000 字' })
  description?: string;
}

export class EnterpriseReviewDto {
  @ApiProperty({ description: '审核结果', enum: ['APPROVE', 'REJECT'] })
  @IsIn(['APPROVE', 'REJECT'], { message: '审核结果只能是 APPROVE 或 REJECT' })
  result!: 'APPROVE' | 'REJECT';

  @ApiProperty({ description: '审核备注；驳回时必填', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '理由不能超过 500 字' })
  reason?: string;
}

export class EnterpriseListQueryDto {
  @ApiProperty({ description: '按状态筛选（不传=全部）', required: false, enum: AccountStatus })
  @IsOptional()
  @IsEnum(AccountStatus, { message: '状态取值不正确' })
  status?: AccountStatus;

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
