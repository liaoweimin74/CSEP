import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Express } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import {
  ReplaceEducationDto,
  ReplacePortfolioDto,
  ReplaceProjectsDto,
  ReplaceSkillsDto,
  ResumeAttachmentMetaDto,
  UpdateBasicInfoDto,
  UpdateIntentionDto,
} from './dto/resume.dto';
import { ResumeService } from './resume.service';

/**
 * 学生结构化简历维护（T06 / F2-01~07 / 原型 P11）——七组字段增删改查：
 *  1. GET    /students/me/resume                    简历总览（七组字段 + 完整度）
 *  2. PUT    /students/me/resume/basic-info         基本信息（性别/手机号/简介；学号邮箱锁定）
 *  3. PUT    /students/me/resume/education          教育经历（列表全量保存 = 增删改）
 *  4. PUT    /students/me/resume/skills             技能（列表全量保存）
 *  5. PUT    /students/me/resume/projects           项目/实习（列表全量保存）
 *  6. PUT    /students/me/resume/intention          求职意向（匹配关键字段）
 *  7. PUT    /students/me/resume/portfolio          作品链接（列表全量保存）
 *  8. POST   /students/me/resume/attachment/upload  附件上传 MinIO（PDF/Word ≤5MB）
 *     PUT    /students/me/resume/attachment         绑定附件元信息
 *     GET    /students/me/resume/attachment/url     预览/下载（预签名 URL）
 *     DELETE /students/me/resume/attachment         删除附件
 *
 * 全部挂 JwtRolesGuard + STUDENT 角色（全局守卫 + @Roles 双保险）。
 */
@ApiTags('学生简历')
@Controller('students/me/resume')
@UseGuards(JwtRolesGuard)
@Roles('STUDENT')
export class ResumeController {
  constructor(private readonly resumeService: ResumeService) {}

  @Get()
  @ApiBearerAuth()
  @ApiOperation({ summary: '读取当前学生简历（七组字段 + 资料完整度）' })
  async getMyResume(@CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.resumeService.getMyResume(user.id);
  }

  @Get('basic-info')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '读取当前学生基本信息块（轻量回显，学号/邮箱只读展示；与简历总览 basicInfo 结构一致）',
  })
  async getMyBasicInfo(@CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.resumeService.getMyBasicInfo(user.id);
  }

  @Put('basic-info')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      '更新基本信息（性别/手机号/个人简介 + 培养阶段可选；学号与校内邮箱不可修改——不在 DTO 白名单，提交即 400）',
  })
  async updateBasicInfo(
    @Body() dto: UpdateBasicInfoDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.resumeService.updateBasicInfo(user.id, dto);
  }

  @Put('education')
  @ApiBearerAuth()
  @ApiOperation({ summary: '保存教育经历列表（全量替换，支持多段；起止时间须顺序正确）' })
  async replaceEducation(
    @Body() dto: ReplaceEducationDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.resumeService.replaceEducation(user.id, dto);
  }

  @Put('skills')
  @ApiBearerAuth()
  @ApiOperation({ summary: '保存技能列表（全量替换，名称 + 熟练度可选）' })
  async replaceSkills(@Body() dto: ReplaceSkillsDto, @CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.resumeService.replaceSkills(user.id, dto);
  }

  @Put('projects')
  @ApiBearerAuth()
  @ApiOperation({ summary: '保存项目/实习列表（全量替换：名称、角色、起止时间、描述、链接）' })
  async replaceProjects(
    @Body() dto: ReplaceProjectsDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.resumeService.replaceProjects(user.id, dto);
  }

  @Put('intention')
  @ApiBearerAuth()
  @ApiOperation({ summary: '更新求职意向（期望岗位方向/城市/薪资/工作性质——匹配关键字段）' })
  async updateIntention(
    @Body() dto: UpdateIntentionDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.resumeService.updateIntention(user.id, dto);
  }

  @Put('portfolio')
  @ApiBearerAuth()
  @ApiOperation({ summary: '保存作品链接列表（全量替换：名称 + URL，URL 格式校验）' })
  async replacePortfolio(
    @Body() dto: ReplacePortfolioDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.resumeService.replacePortfolio(user.id, dto);
  }

  @Post('attachment/upload')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file'))
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
      required: ['file'],
    },
  })
  @ApiOperation({ summary: '上传附件简历（PDF/DOC/DOCX，≤5MB），返回 MinIO 对象 Key（未绑定）' })
  async uploadAttachment(
    @UploadedFile() file?: Express.Multer.File,
    @CurrentUser() user?: RequestUser,
  ) {
    this.assertUser(user);
    if (!file) {
      throw new BadRequestException('请选择附件文件（字段名 file）');
    }
    return this.resumeService.uploadAttachment(file);
  }

  @Put('attachment')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '绑定附件简历元信息（覆盖旧附件并清理旧对象）' })
  async bindAttachment(
    @Body() dto: ResumeAttachmentMetaDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.resumeService.bindAttachment(user.id, dto);
  }

  @Get('attachment/url')
  @ApiBearerAuth()
  @ApiOperation({ summary: '获取附件简历预签名 URL（mode=preview 内联预览 / download 触发下载）' })
  async getAttachmentUrl(
    @Query('mode') mode: string | undefined,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.resumeService.getAttachmentUrl(
      user.id,
      mode === 'download' ? 'download' : 'preview',
    );
  }

  @Delete('attachment')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '删除附件简历（对象与元信息一并清除）' })
  async removeAttachment(@CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.resumeService.removeAttachment(user.id);
  }

  /** 全局守卫保证登录，这里再收窄：@CurrentUser 在极端装配场景可能缺省 */
  private assertUser(user: RequestUser | undefined): asserts user is RequestUser & { id: string } {
    if (!user?.id) {
      throw new BadRequestException('未登录或身份信息缺失');
    }
  }
}
