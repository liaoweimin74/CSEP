import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { AnalyticsReportService } from './analytics-report.service';
import {
  F11_ADMIN_ROLES,
  GenerateTrendReportDto,
  OfflineTrendReportDto,
  UpdateTrendReportDto,
} from './dto/analytics.dto';

/**
 * F11-08 趋势报告生成 / F11-09 发布管理（P48，就业办）；
 * GET published* 端点开放给学生（发布闭环：人工发布后全员学生可见，仅聚合内容）。
 */
@ApiTags('就业趋势报告（F11-08/09）')
@ApiBearerAuth()
@UseGuards(JwtRolesGuard)
@Controller('trend-reports')
export class TrendReportController {
  constructor(private readonly reportService: AnalyticsReportService) {}

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) throw new BadRequestException('未登录');
    return user;
  }

  // ---------------------------------------------------------------------------
  // 就业办（草稿/发布/下架）
  // ---------------------------------------------------------------------------

  @Post('generate')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-08 生成报告草稿（统计自动计算 + AI 摘要，降级可用）' })
  async generate(@Body() dto: GenerateTrendReportDto, @CurrentUser() user?: RequestUser) {
    const actor = this.requireUser(user);
    return this.reportService.generate(
      { graduationYear: dto.graduationYear, colleges: dto.colleges, majors: dto.majors },
      { id: actor.id, name: actor.name, role: actor.role },
    );
  }

  @Get('list')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-09 报告版本列表（全状态，发布历史留存）' })
  async list(): Promise<unknown> {
    return this.reportService.list();
  }

  @Get('detail/:id')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-08/09 报告详情（统计数据 + 摘要）' })
  async detail(@Param('id') id: string): Promise<unknown> {
    return this.reportService.get(id);
  }

  @Put(':id')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-08 编辑报告标题/摘要（发布前预览编辑）' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateTrendReportDto,
    @CurrentUser() user?: RequestUser,
  ) {
    const actor = this.requireUser(user);
    return this.reportService.update(
      id,
      { title: dto.title, aiSummary: dto.aiSummary },
      { id: actor.id, name: actor.name, role: actor.role },
    );
  }

  @Post(':id/publish')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-09 发布报告（全员学生可见 + 站内推送）' })
  async publish(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    const actor = this.requireUser(user);
    return this.reportService.publish(id, { id: actor.id, name: actor.name, role: actor.role });
  }

  @Post(':id/offline')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-09 下架报告（留痕，保留发布历史）' })
  async offline(
    @Param('id') id: string,
    @Body() dto: OfflineTrendReportDto,
    @CurrentUser() user?: RequestUser,
  ) {
    const actor = this.requireUser(user);
    return this.reportService.offline(id, dto.reason ?? null, {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    });
  }

  // ---------------------------------------------------------------------------
  // 学生端（F11-09 发布闭环 / F12-03）：仅已发布，聚合内容
  // ---------------------------------------------------------------------------

  @Get('published')
  @Roles('STUDENT', ...F11_ADMIN_ROLES)
  @ApiOperation({ summary: '已发布报告列表（学生可见，仅聚合内容）' })
  async publishedList(): Promise<unknown> {
    return this.reportService.listPublished();
  }

  @Get('published/:id')
  @Roles('STUDENT', ...F11_ADMIN_ROLES)
  @ApiOperation({ summary: '已发布报告详情（仅聚合内容，无个人信息）' })
  async publishedDetail(@Param('id') id: string): Promise<unknown> {
    return this.reportService.getPublished(id);
  }
}
