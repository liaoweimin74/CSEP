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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import {
  CrawlLogListQueryDto,
  CrawlReviewDto,
  CrawlReviewListQueryDto,
  CrawlSourceListQueryDto,
  CrawlSourceUpsertDto,
} from './dto/crawl.dto';
import { CrawlLogService } from './crawl-log.service';
import { CrawlReviewService } from './crawl-review.service';
import { CrawlSourceService } from './crawl-source.service';

/**
 * 抓取引擎（F5，P45 抓取源管理 / P51 日志审计；F8-06 同页面复用）：
 * - GET    /crawl/sources                  抓取源列表（F5-01：源 + 状态 + 合规状态）
 * - GET    /crawl/sources/:id              抓取源详情（编辑回填）
 * - POST   /crawl/sources                  新增抓取源（F5-02：规则必填）
 * - PUT    /crawl/sources/:id              编辑抓取源（地址变更重置合规状态）
 * - POST   /crawl/sources/:id/compliance   合规校验（F5-03：robots.txt + 授权）
 * - POST   /crawl/sources/:id/enable       启用（F5-04：须合规通过）
 * - POST   /crawl/sources/:id/disable      停用（退出定时调度）
 * - POST   /crawl/sources/:id/run          手动执行一次抓取（F5-05 手动路径）
 * - GET    /crawl/logs                     抓取日志列表（F5-10：状态/条数/失败原因）
 * - GET    /crawl/logs/:id                 抓取日志详情（含逐条明细）
 * - GET    /crawl/reviews                  低置信度待核对列表（F5-07）
 * - POST   /crawl/reviews/:jobId           人工核对：通过（修正后入库）/ 驳回
 *
 * 定时抓取（F5-05）由 CrawlSchedulerService 分钟级心跳按 cron_expression 触发，无 HTTP 入口。
 */
@ApiTags('抓取引擎')
@Controller('crawl')
@UseGuards(JwtRolesGuard)
@Roles('EMPLOYMENT_ADMIN')
export class CrawlController {
  constructor(
    private readonly sourceService: CrawlSourceService,
    private readonly logService: CrawlLogService,
    private readonly reviewService: CrawlReviewService,
  ) {}

  // -------------------------------------------------------------------------
  // 抓取源（F5-01 ~ F5-04）
  // -------------------------------------------------------------------------

  @Get('sources')
  @ApiBearerAuth()
  @ApiOperation({ summary: '抓取源列表（源 + 启停状态 + 合规校验状态，F5-01）' })
  async listSources(@Query() query: CrawlSourceListQueryDto) {
    return this.sourceService.list(query);
  }

  @Get('sources/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: '抓取源详情（编辑回填）' })
  async getSource(@Param('id', ParseUUIDPipe) id: string) {
    return this.sourceService.get(id);
  }

  @Post('sources')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '新增抓取源（规则必填；创建后先合规校验再启用，F5-02）' })
  async createSource(
    @Body() dto: CrawlSourceUpsertDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.sourceService.create(dto, this.requireAdmin(user));
  }

  @Put('sources/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: '编辑抓取源（baseUrl 变更重置合规状态，F5-02）' })
  async updateSource(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CrawlSourceUpsertDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.sourceService.update(id, dto, this.requireAdmin(user));
  }

  @Post('sources/:id/compliance')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '执行合规校验（robots.txt + 授权，结果写回源记录，F5-03）' })
  async runCompliance(@Param('id', ParseUUIDPipe) id: string) {
    return this.sourceService.runCompliance(id);
  }

  @Post('sources/:id/enable')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '启用抓取源（须先合规通过，F5-04）' })
  async enableSource(@Param('id', ParseUUIDPipe) id: string) {
    return this.sourceService.enable(id);
  }

  @Post('sources/:id/disable')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '停用抓取源（退出定时调度）' })
  async disableSource(@Param('id', ParseUUIDPipe) id: string) {
    return this.sourceService.disable(id);
  }

  @Post('sources/:id/run')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '手动执行一次抓取（仅已启用且合规通过的来源）' })
  async triggerSource(@Param('id', ParseUUIDPipe) id: string) {
    return this.sourceService.triggerOnce(id);
  }

  // -------------------------------------------------------------------------
  // 抓取日志（F5-10）
  // -------------------------------------------------------------------------

  @Get('logs')
  @ApiBearerAuth()
  @ApiOperation({ summary: '抓取日志列表（状态/来源筛选，含条数与失败原因，F5-10）' })
  async listLogs(@Query() query: CrawlLogListQueryDto) {
    return this.logService.list(query);
  }

  @Get('logs/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: '抓取日志详情（含逐条失败/告警明细）' })
  async getLog(@Param('id', ParseUUIDPipe) id: string) {
    return this.logService.get(id);
  }

  // -------------------------------------------------------------------------
  // 低置信度人工核对（F5-07）
  // -------------------------------------------------------------------------

  @Get('reviews')
  @ApiBearerAuth()
  @ApiOperation({ summary: '低置信度待核对岗位列表（F5-07）' })
  async listReviews(@Query() query: CrawlReviewListQueryDto) {
    return this.reviewService.listPending(query);
  }

  @Post('reviews/:jobId')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '人工核对：通过（可修正字段后入库发布）/ 驳回（理由必填）' })
  async review(
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Body() dto: CrawlReviewDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.reviewService.review(jobId, dto, this.requireAdmin(user));
  }

  private requireAdmin(user: RequestUser | undefined): { id: string; name: string } {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return { id: user.id, name: user.name };
  }
}
