import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { AnalyticsService } from './analytics.service';
import { AnalyticsStatService } from './analytics-stat.service';
import { AnalyticsExportService } from './analytics-export.service';
import { AnalyticsAuditService } from './analytics-audit.service';
import { ConfirmImportDto, F11_ADMIN_ROLES, UpsertEmploymentRecordDto } from './dto/analytics.dto';
import type { UserRole } from '@prisma/client';

/**
 * F11 就业数据分析控制器（仅就业办管理员/系统管理员，权限抽查 403）：
 * - F11-01~04 /employment-data：模板下载、批量导入（预览+确认）、手工补录、记录管理；
 * - F11-05~07 /employment-analysis：学生分析、企业需求分析、Excel/PDF 导出。
 */
@ApiTags('就业数据分析（F11）')
@ApiBearerAuth()
@UseGuards(JwtRolesGuard)
@Controller()
export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly statService: AnalyticsStatService,
    private readonly exportService: AnalyticsExportService,
    private readonly audit: AnalyticsAuditService,
  ) {}

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) throw new BadRequestException('未登录');
    return user;
  }

  private actor(user: RequestUser): { id: string; name: string; role: UserRole } {
    return { id: user.id, name: user.name, role: user.role };
  }

  // ---------------------------------------------------------------------------
  // F11-01 模板下载
  // ---------------------------------------------------------------------------

  @Get('employment-data/template')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-01 下载导入模板（format=csv|xls）' })
  downloadTemplate(@Query('format') format: string | undefined, @Res() res: Response): void {
    const template = this.analyticsService.buildTemplate(format === 'csv' ? 'csv' : 'xls');
    res.setHeader('Content-Type', template.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(template.filename)}`,
    );
    res.end(template.buffer);
  }

  // ---------------------------------------------------------------------------
  // F11-02 批量导入（预览校验 → 确认入库）
  // ---------------------------------------------------------------------------

  @Post('employment-data/import/preview')
  @Roles(...F11_ADMIN_ROLES)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @ApiOperation({ summary: 'F11-02 批量导入预览（行级校验报告，不落库）' })
  async previewImport(@UploadedFile() file?: Express.Multer.File): Promise<unknown> {
    if (!file?.buffer?.length) {
      throw new BadRequestException('请上传 Excel/CSV 导入文件');
    }
    return this.analyticsService.previewImport(file.originalname, file.buffer);
  }

  @Post('employment-data/import/confirm')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-02 确认入库（合法行覆盖更新留痕）' })
  async confirmImport(
    dto: ConfirmImportDto,
    @CurrentUser() user: RequestUser | undefined,
  ): Promise<unknown> {
    const actor = this.actor(this.requireUser(user));
    return this.analyticsService.confirmImport(dto.batchNo, dto.rows, actor);
  }

  // ---------------------------------------------------------------------------
  // F11-03 手工补录
  // ---------------------------------------------------------------------------

  @Post('employment-data/records')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-03 手工补录一条就业去向记录' })
  async createRecord(
    dto: UpsertEmploymentRecordDto,
    @CurrentUser() user: RequestUser | undefined,
  ): Promise<unknown> {
    const actor = this.actor(this.requireUser(user));
    const result = await this.analyticsService.createRecord(dto, actor);
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.employment_record.create',
      targetType: 'employment_record',
      targetId: result.id,
    });
    return result;
  }

  // ---------------------------------------------------------------------------
  // F11-04 记录管理
  // ---------------------------------------------------------------------------

  @Get('employment-data/records')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-04 记录列表（筛选：年份/学院/专业/去向）' })
  async listRecords(
    @Query('graduationYear') graduationYear?: string,
    @Query('college') college?: string,
    @Query('major') major?: string,
    @Query('destinationType') destinationType?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ): Promise<unknown> {
    return this.analyticsService.listRecords({
      ...(graduationYear ? { graduationYear: Number(graduationYear) } : {}),
      ...(college ? { college } : {}),
      ...(major ? { major } : {}),
      ...(destinationType ? { destinationType } : {}),
      page: Math.max(1, Number(page ?? 1)),
      pageSize: Math.min(100, Math.max(1, Number(pageSize ?? 20))),
    });
  }

  @Get('employment-data/records/:id')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-04 记录详情（姓名/学号解密，仅就业办可见）' })
  async getRecord(@Param('id') id: string): Promise<unknown> {
    return this.analyticsService.getRecord(id);
  }

  @Put('employment-data/records/:id')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-04 编辑记录' })
  async updateRecord(
    @Param('id') id: string,
    dto: UpsertEmploymentRecordDto,
    @CurrentUser() user: RequestUser | undefined,
  ): Promise<unknown> {
    const actor = this.actor(this.requireUser(user));
    const result = await this.analyticsService.updateRecord(id, dto, actor);
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.employment_record.update',
      targetType: 'employment_record',
      targetId: id,
    });
    return result;
  }

  @Delete('employment-data/records/:id')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-04 删除记录' })
  async deleteRecord(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser | undefined,
  ): Promise<{ deleted: true }> {
    const actor = this.actor(this.requireUser(user));
    await this.analyticsService.deleteRecord(id, actor);
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.employment_record.delete',
      targetType: 'employment_record',
      targetId: id,
    });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // F11-05 学生就业分析
  // ---------------------------------------------------------------------------

  private studentQuery(
    college?: string,
    majors?: string,
    graduationYear?: string,
    degree?: string,
  ): { college?: string; majors?: string[]; graduationYear?: number; degree?: string } {
    return {
      ...(college && college !== 'ALL' ? { college } : {}),
      ...(majors ? { majors: majors.split(',').filter(Boolean) } : {}),
      ...(graduationYear ? { graduationYear: Number(graduationYear) } : {}),
      ...(degree && degree !== 'ANY' ? { degree } : {}),
    };
  }

  @Get('employment-analysis/student/summary')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-05 学生就业分析（指标卡+切面+学院对比+趋势）' })
  async studentSummary(
    @Query('college') college?: string,
    @Query('majors') majors?: string,
    @Query('graduationYear') graduationYear?: string,
    @Query('degree') degree?: string,
  ): Promise<unknown> {
    return this.statService.getStudentAnalysis(
      this.studentQuery(college, majors, graduationYear, degree),
    );
  }

  @Get('employment-analysis/student/records')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-05 学生就业明细（到人，仅就业办可见）' })
  async studentRecords(
    @Query('college') college?: string,
    @Query('majors') majors?: string,
    @Query('graduationYear') graduationYear?: string,
    @Query('degree') degree?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @CurrentUser() user?: RequestUser,
  ): Promise<unknown> {
    const result = await this.statService.listStudentRecords({
      ...this.studentQuery(college, majors, graduationYear, degree),
      page: Math.max(1, Number(page ?? 1)),
      pageSize: Math.min(100, Math.max(1, Number(pageSize ?? 20))),
    });
    const actor = this.actor(this.requireUser(user));
    // 明细到人：访问留痕（A3 口径）
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.student_records.list',
      targetType: 'employment_record',
      targetId: '*',
      detail: {
        filters: { college, majors, graduationYear, degree },
        returned: result.items.length,
      },
    });
    return result;
  }

  @Get('employment-analysis/student/records/:id/profile')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-05 个体档案（教育背景+去向记录+同类聚合对比）' })
  async studentRecordProfile(@Param('id') id: string): Promise<unknown> {
    return this.statService.getStudentRecordProfile(id);
  }

  // ---------------------------------------------------------------------------
  // F11-06 企业岗位需求分析
  // ---------------------------------------------------------------------------

  @Get('employment-analysis/enterprise/summary')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-06 企业岗位需求分析（合并历史去向+平台在招）' })
  async enterpriseSummary(
    @Query('source') source?: string,
    @Query('region') region?: string,
    @Query('city') city?: string,
    @Query('industry') industry?: string,
    @Query('enterprise') enterprise?: string,
  ): Promise<unknown> {
    return this.statService.getEnterpriseAnalysis({
      ...(source && ['ALL', 'HISTORY', 'PLATFORM'].includes(source)
        ? { source: source as 'ALL' | 'HISTORY' | 'PLATFORM' }
        : {}),
      ...(region ? { region } : {}),
      ...(city ? { city } : {}),
      ...(industry ? { industry } : {}),
      ...(enterprise ? { enterprise } : {}),
    });
  }

  @Get('employment-analysis/enterprise/company')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-06 企业档案（历史录用+在招需求双视角）' })
  async companyProfile(@Query('name') name?: string): Promise<unknown> {
    return this.statService.getCompanyProfile(name ?? '');
  }

  // ---------------------------------------------------------------------------
  // F11-07 分析导出
  // ---------------------------------------------------------------------------

  @Get('employment-analysis/export')
  @Roles(...F11_ADMIN_ROLES)
  @ApiOperation({ summary: 'F11-07 分析导出（scope=student|enterprise，format=xls|csv|pdf）' })
  async exportAnalysis(
    @Query('scope') scope?: string,
    @Query('format') format?: string,
    @Query('college') college?: string,
    @Query('majors') majors?: string,
    @Query('graduationYear') graduationYear?: string,
    @Query('degree') degree?: string,
    @Query('source') source?: string,
    @Query('region') region?: string,
    @Query('city') city?: string,
    @Query('industry') industry?: string,
    @Query('enterprise') enterprise?: string,
    @Res() res?: Response,
  ): Promise<void> {
    const exportFormat = ['xls', 'csv', 'pdf'].includes(format ?? '')
      ? (format as 'xls' | 'csv' | 'pdf')
      : 'xls';
    const file =
      scope === 'enterprise'
        ? await this.exportService.exportEnterpriseAnalysis(
            {
              ...(source && ['ALL', 'HISTORY', 'PLATFORM'].includes(source)
                ? { source: source as 'ALL' | 'HISTORY' | 'PLATFORM' }
                : {}),
              ...(region ? { region } : {}),
              ...(city ? { city } : {}),
              ...(industry ? { industry } : {}),
              ...(enterprise ? { enterprise } : {}),
            },
            exportFormat,
          )
        : await this.exportService.exportStudentAnalysis(
            this.studentQuery(college, majors, graduationYear, degree),
            exportFormat,
          );
    if (!res) throw new BadRequestException('响应对象缺失');
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    );
    res.end(file.buffer);
  }
}
