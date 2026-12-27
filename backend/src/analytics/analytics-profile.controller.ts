import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { AnalyticsProfileService } from './analytics-profile.service';
import { AnalyticsExportService } from './analytics-export.service';
import {
  CreateEnterpriseNoteDto,
  CreateStudentGuidanceNoteDto,
  F11_ADMIN_ROLES,
  SetAttentionFlagDto,
} from './dto/analytics.dto';

/**
 * F11-10 学生个体画像 / F11-11 企业个体画像（P41a/P42a 抽屉数据源）。
 * 仅就业办管理员/系统管理员；每次访问写审计（访问留痕）；PDF 一键导出。
 */
@ApiTags('就业个体画像（F11-10/11）')
@ApiBearerAuth()
@UseGuards(JwtRolesGuard)
@Controller('employment-profiles')
export class AnalyticsProfileController {
  constructor(
    private readonly profileService: AnalyticsProfileService,
    private readonly exportService: AnalyticsExportService,
  ) {}

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) throw new BadRequestException('未登录');
    return user;
  }

  // ---------------------------------------------------------------------------
  // F11-10 学生画像
  // ---------------------------------------------------------------------------

  @Get('students/flags')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-10 在册学生重点关注标记（P41 列表列）' })
  async getFlags(@Query('ids') ids?: string): Promise<Record<string, boolean>> {
    const studentIds = (ids ?? '').split(',').filter(Boolean);
    return this.profileService.getAttentionFlags(studentIds);
  }

  @Get('students/:studentId')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-10 学生画像全量模块（访问留痕）' })
  async studentProfile(@Param('studentId') studentId: string, @CurrentUser() user?: RequestUser) {
    return this.profileService.getStudentProfile(studentId, {
      id: this.requireUser(user).id,
      name: this.requireUser(user).name,
      role: this.requireUser(user).role,
    });
  }

  @Get('students/:studentId/summary')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-10 AI 画像摘要（缓存命中/降级）' })
  async studentSummary(@Param('studentId') studentId: string, @CurrentUser() user?: RequestUser) {
    const actor = this.requireUser(user);
    return this.profileService.getStudentAiSummary(studentId, {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    });
  }

  @Post('students/:studentId/summary/refresh')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-10 手动重试 AI 画像摘要' })
  async refreshStudentSummary(
    @Param('studentId') studentId: string,
    @CurrentUser() user?: RequestUser,
  ) {
    const actor = this.requireUser(user);
    return this.profileService.getStudentAiSummary(
      studentId,
      { id: actor.id, name: actor.name, role: actor.role },
      true,
    );
  }

  @Post('students/:studentId/notes')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-10 添加指导记录（时间线）' })
  async addGuidanceNote(
    @Param('studentId') studentId: string,
    dto: CreateStudentGuidanceNoteDto,
    @CurrentUser() user?: RequestUser,
  ) {
    const actor = this.requireUser(user);
    return this.profileService.addGuidanceRecord(
      studentId,
      { method: dto.method, content: dto.content, nextStep: dto.nextStep ?? null },
      { id: actor.id, name: actor.name, role: actor.role },
    );
  }

  @Post('students/:studentId/attention')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-10 标记/取消重点关注' })
  async setAttention(
    @Param('studentId') studentId: string,
    dto: SetAttentionFlagDto,
    @CurrentUser() user?: RequestUser,
  ) {
    const actor = this.requireUser(user);
    return this.profileService.setAttentionFlag(studentId, dto.flagged, dto.reason ?? null, {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    });
  }

  @Get('students/:studentId/export.pdf')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-10 学生画像 PDF 导出' })
  async exportStudentPdf(
    @Param('studentId') studentId: string,
    @CurrentUser() user?: RequestUser,
    @Res() res?: Response,
  ): Promise<void> {
    const actor = this.requireUser(user);
    const file = await this.exportService.exportStudentProfilePdf(studentId, {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    });
    this.sendPdf(res, file.filename, file.buffer);
  }

  // ---------------------------------------------------------------------------
  // F11-11 企业画像
  // ---------------------------------------------------------------------------

  @Get('enterprises/:enterpriseId')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-11 企业画像全量模块（访问留痕）' })
  async enterpriseProfile(
    @Param('enterpriseId') enterpriseId: string,
    @CurrentUser() user?: RequestUser,
  ) {
    const actor = this.requireUser(user);
    return this.profileService.getEnterpriseProfile(enterpriseId, {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    });
  }

  @Get('enterprises/:enterpriseId/summary')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-11 AI 企业画像摘要（缓存命中/降级）' })
  async enterpriseSummary(
    @Param('enterpriseId') enterpriseId: string,
    @CurrentUser() user?: RequestUser,
  ) {
    const actor = this.requireUser(user);
    return this.profileService.getEnterpriseAiSummary(enterpriseId, {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    });
  }

  @Post('enterprises/:enterpriseId/summary/refresh')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-11 手动重试 AI 企业画像摘要' })
  async refreshEnterpriseSummary(
    @Param('enterpriseId') enterpriseId: string,
    @CurrentUser() user?: RequestUser,
  ) {
    const actor = this.requireUser(user);
    return this.profileService.getEnterpriseAiSummary(
      enterpriseId,
      { id: actor.id, name: actor.name, role: actor.role },
      true,
    );
  }

  @Post('enterprises/:enterpriseId/notes')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-11 添加合作备注（对接人/合作历史）' })
  async addCoopNote(
    @Param('enterpriseId') enterpriseId: string,
    dto: CreateEnterpriseNoteDto,
    @CurrentUser() user?: RequestUser,
  ) {
    const actor = this.requireUser(user);
    return this.profileService.addCoopNote(
      enterpriseId,
      { contact: dto.contact ?? null, content: dto.content },
      { id: actor.id, name: actor.name, role: actor.role },
    );
  }

  @Get('enterprises/:enterpriseId/export.pdf')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-11 企业画像 PDF 导出' })
  async exportEnterprisePdf(
    @Param('enterpriseId') enterpriseId: string,
    @CurrentUser() user?: RequestUser,
    @Res() res?: Response,
  ): Promise<void> {
    const actor = this.requireUser(user);
    const file = await this.exportService.exportEnterpriseProfilePdf(enterpriseId, {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    });
    this.sendPdf(res, file.filename, file.buffer);
  }

  private sendPdf(res: Response | undefined, filename: string, buffer: Buffer): void {
    if (!res) throw new BadRequestException('响应对象缺失');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    res.end(buffer);
  }
}
