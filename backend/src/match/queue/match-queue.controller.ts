/**
 * T13 异步匹配流水线 · 队列观测接口（就业办/系统管理员）
 *
 * - GET /match/queue/metrics：队列监控指标快照（入队/完成/失败计数、耗时、
 *   实时积压、最近一次全量重算摘要）——就业办看板（P40/T22）与运维排障使用；
 * - POST /match/recalculate：手动触发全量重算（F6-08 的显式入口；权重保存时
 *   也会自动触发，Redis 故障期间丢失的触发可由此补齐）。
 */
import { BadRequestException, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/current-user.decorator';
import { JwtRolesGuard } from '../../auth/jwt-roles.guard';
import { Roles } from '../../auth/roles.decorator';
import type { RequestUser } from '../../auth/auth.types';
import type { MatchQueueMetricsSnapshot } from './match-queue-metrics.service';
import { MatchQueueMetricsService } from './match-queue-metrics.service';
import { MatchQueueService } from './match-queue.service';

@ApiTags('匹配引擎 · 异步队列')
@ApiBearerAuth()
@Controller('match')
@UseGuards(JwtRolesGuard)
export class MatchQueueController {
  constructor(
    private readonly queue: MatchQueueService,
    private readonly metrics: MatchQueueMetricsService,
  ) {}

  @Get('queue/metrics')
  @Roles('EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN')
  @ApiOperation({ summary: '匹配队列监控指标（入队/完成/失败/积压/最近全量重算）' })
  async getQueueMetrics(): Promise<MatchQueueMetricsSnapshot> {
    return this.metrics.snapshot(this.queue.currentQueue);
  }

  @Post('recalculate')
  @Roles('EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN')
  @ApiOperation({ summary: '手动触发全量重算（全部可参与学生 × 全部在招岗位）' })
  async recalculate(
    @CurrentUser() user: RequestUser | undefined,
  ): Promise<{ queued: boolean; jobId: string | null; reason: string | null; message: string }> {
    if (!user) {
      throw new BadRequestException('未登录');
    }
    const result = await this.queue.recalculateAll('手动触发全量重算', `manual:${user.username}`);
    return {
      ...result,
      message: result.queued
        ? '全量重算任务已入队，计算完成后匹配结果将按当前权重刷新，可通过队列指标查看进度'
        : `全量重算未入队：${result.reason ?? '队列不可用'}`,
    };
  }
}
