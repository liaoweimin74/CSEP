import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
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
import { ApplicationService } from './application.service';
import {
  ApplyDto,
  EnterpriseApplicationListQueryDto,
  EnterpriseNoteDto,
  EnterpriseStatusChangeDto,
  StudentApplicationListQueryDto,
} from './dto/application.dto';

/**
 * 投递闭环（T15 / F2-5 投递管理 + F3-4 候选人管理 / 原型 P14/P16/P25）。
 *
 * 学生端（STUDENT）：
 * - POST /applications                        一键投递（简历快照 + 可选附件；同岗位防重复）
 * - POST /applications/attachment/upload      投递附件上传 MinIO（PDF/Word ≤5MB）
 * - GET  /applications/mine                   我的投递列表（状态筛选 + 分页，P16）
 * - GET  /applications/mine/by-job/:jobId     同岗位当前投递状态（P14 按钮态）
 * - GET  /applications/mine/:id               投递详情（状态时间线 + 附件下载）
 * - POST /applications/mine/:id/withdraw      撤销投递（进行中可撤销）
 *
 * 企业端（ENTERPRISE）：
 * - GET  /applications/enterprise             候选人列表（岗位/状态/关键字筛选 + 分页，P25）
 * - GET  /applications/enterprise/:id         候选人详情（自动标记已查看；附件预签名 URL）
 * - PUT  /applications/enterprise/:id/note    候选人备注（仅企业可见）
 * - POST /applications/enterprise/:id/status  状态变更（面试邀约/录用/拒绝/标记已查看）→ 通知学生
 *
 * 全部挂 JwtRolesGuard（全局守卫 + @Roles 双保险）。
 */
@ApiTags('投递')
@Controller('applications')
@UseGuards(JwtRolesGuard)
export class ApplicationController {
  constructor(private readonly applicationService: ApplicationService) {}

  // -------------------------------------------------------------------------
  // 学生端
  // -------------------------------------------------------------------------

  @Post()
  @Roles('STUDENT')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '一键投递（结构化简历快照 + 可选附件；同岗位防重复，终态可重投）' })
  async apply(@CurrentUser() user: RequestUser | undefined, @Body() dto: ApplyDto) {
    this.assertUser(user);
    return this.applicationService.apply(user, dto);
  }

  @Post('attachment/upload')
  @Roles('STUDENT')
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
  @ApiOperation({
    summary: '上传投递附件（PDF/DOC/DOCX，≤5MB），返回 MinIO 对象 Key（随 apply 提交绑定）',
  })
  async uploadAttachment(
    @UploadedFile() file?: Express.Multer.File,
    @CurrentUser() user?: RequestUser,
  ) {
    this.assertUser(user);
    return this.applicationService.uploadAttachment(file as Express.Multer.File);
  }

  @Get('mine')
  @Roles('STUDENT')
  @ApiBearerAuth()
  @ApiOperation({ summary: '我的投递列表（状态筛选 + 分页，P16 投递管理）' })
  async listMine(
    @CurrentUser() user: RequestUser | undefined,
    @Query() query: StudentApplicationListQueryDto,
  ) {
    this.assertUser(user);
    return this.applicationService.listMine(user.id, query);
  }

  /** 字面量路由置于 :id 之前，避免被参数路由捕获 */
  @Get('mine/by-job/:jobId')
  @Roles('STUDENT')
  @ApiBearerAuth()
  @ApiOperation({ summary: '同岗位当前投递状态（P14 一键投递按钮态：进行中禁投 / 终态可重投）' })
  async getMineByJob(
    @CurrentUser() user: RequestUser | undefined,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    this.assertUser(user);
    return this.applicationService.getMineByJob(user.id, jobId);
  }

  @Get('mine/:id')
  @Roles('STUDENT')
  @ApiBearerAuth()
  @ApiOperation({ summary: '投递详情（状态时间线 + 附件下载 URL；不含企业备注）' })
  async getMineDetail(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.assertUser(user);
    return this.applicationService.getMineDetail(user.id, id);
  }

  @Post('mine/:id/withdraw')
  @Roles('STUDENT')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '撤销投递（进行中的投递可撤销；通知企业）' })
  async withdraw(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.assertUser(user);
    return this.applicationService.withdraw(user, id);
  }

  // -------------------------------------------------------------------------
  // 企业端（候选人管理）
  // -------------------------------------------------------------------------

  @Get('enterprise')
  @Roles('ENTERPRISE')
  @ApiBearerAuth()
  @ApiOperation({ summary: '候选人列表（岗位/状态/关键字筛选 + 分页，P25 候选人管理）' })
  async listForEnterprise(
    @CurrentUser() user: RequestUser | undefined,
    @Query() query: EnterpriseApplicationListQueryDto,
  ) {
    this.assertUser(user);
    return this.applicationService.listForEnterprise(user.id, query);
  }

  @Get('enterprise/:id')
  @Roles('ENTERPRISE')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '候选人详情（自动标记已查看；含学生简历、附件预签名 URL 与状态时间线）',
  })
  async getEnterpriseDetail(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.assertUser(user);
    return this.applicationService.getEnterpriseDetail(user.id, id);
  }

  @Put('enterprise/:id/note')
  @Roles('ENTERPRISE')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '候选人备注（仅企业自己可见；空串清除备注）' })
  async updateNote(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnterpriseNoteDto,
  ) {
    this.assertUser(user);
    return this.applicationService.updateNote(user, id, dto.note);
  }

  @Post('enterprise/:id/status')
  @Roles('ENTERPRISE')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '投递状态变更（面试邀约/录用/拒绝/标记已查看；按状态机校验并通知学生）',
  })
  async changeStatus(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnterpriseStatusChangeDto,
  ) {
    this.assertUser(user);
    return this.applicationService.changeStatus(user, id, dto);
  }

  /** 全局守卫保证登录，这里再收窄：@CurrentUser 在极端装配场景可能缺省 */
  private assertUser(user: RequestUser | undefined): asserts user is RequestUser {
    if (!user?.id) {
      throw new BadRequestException('未登录或身份信息缺失');
    }
  }
}
