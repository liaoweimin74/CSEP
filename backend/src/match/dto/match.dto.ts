import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Max, Min } from 'class-validator';

/**
 * 匹配权重更新请求（P44 权重配置保存，F6-03/F8-05）。
 *
 * 交互口径为百分比（0-100），6 维总和必须等于 100（服务层校验，
 * 错误信息会给出当前总和）；落库前换算为小数（与 seed.ts `match.weights` 结构一致）。
 * AI 语义两维权重已随系统开放配置，得分由 T12 语义引擎产出（上线前按 0 分计入）。
 */
export class UpdateMatchWeightsDto {
  @ApiProperty({ description: '技能匹配权重（百分比）', example: 30 })
  @IsNumber({}, { message: '技能匹配权重须为数字' })
  @Min(0, { message: '技能匹配权重不能小于 0' })
  @Max(100, { message: '技能匹配权重不能超过 100' })
  skill!: number;

  @ApiProperty({ description: '学历/专业权重（百分比）', example: 20 })
  @IsNumber({}, { message: '学历/专业权重须为数字' })
  @Min(0, { message: '学历/专业权重不能小于 0' })
  @Max(100, { message: '学历/专业权重不能超过 100' })
  educationMajor!: number;

  @ApiProperty({ description: '求职地点权重（百分比）', example: 15 })
  @IsNumber({}, { message: '求职地点权重须为数字' })
  @Min(0, { message: '求职地点权重不能小于 0' })
  @Max(100, { message: '求职地点权重不能超过 100' })
  location!: number;

  @ApiProperty({ description: '薪资匹配权重（百分比）', example: 15 })
  @IsNumber({}, { message: '薪资匹配权重须为数字' })
  @Min(0, { message: '薪资匹配权重不能小于 0' })
  @Max(100, { message: '薪资匹配权重不能超过 100' })
  salary!: number;

  @ApiProperty({ description: '岗位方向语义权重（百分比，AI 维度）', example: 12 })
  @IsNumber({}, { message: '岗位方向语义权重须为数字' })
  @Min(0, { message: '岗位方向语义权重不能小于 0' })
  @Max(100, { message: '岗位方向语义权重不能超过 100' })
  directionSemantic!: number;

  @ApiProperty({ description: '经历相关度语义权重（百分比，AI 维度）', example: 8 })
  @IsNumber({}, { message: '经历相关度语义权重须为数字' })
  @Min(0, { message: '经历相关度语义权重不能小于 0' })
  @Max(100, { message: '经历相关度语义权重不能超过 100' })
  experienceSemantic!: number;
}
