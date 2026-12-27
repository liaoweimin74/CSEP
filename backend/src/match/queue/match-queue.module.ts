import { forwardRef, Module } from '@nestjs/common';
import { MatchModule } from '../match.module';
import { MatchQueueController } from './match-queue.controller';
import { MatchProcessorService } from './match-processor';
import { MatchQueueMetricsService } from './match-queue-metrics.service';
import { MatchQueueService } from './match-queue.service';

/**
 * MatchQueueModule（T13 异步匹配流水线）：
 * - MatchQueueService：BullMQ 队列装配（Queue + Worker 生命周期、Redis 探测降级）
 *   与生产者入口（学生/岗位变更、全量重算、清理任务）；学生/岗位模块注入即用；
 * - MatchProcessorService：任务处理器（规则+语义合并算分、match_results 幂等落库、
 *   失配结果清理）；依赖 MatchModule 的权重服务与语义服务；
 * - MatchQueueMetricsService：进程内监控指标（GET /match/queue/metrics 消费）。
 *
 * 与 MatchModule 相互复用（MatchController 权重保存后触发全量重算），模块间以
 * forwardRef 解决循环依赖；PrismaService 由全局 PrismaModule 提供。
 */
@Module({
  imports: [forwardRef(() => MatchModule)],
  controllers: [MatchQueueController],
  providers: [MatchQueueMetricsService, MatchProcessorService, MatchQueueService],
  exports: [MatchQueueService, MatchQueueMetricsService],
})
export class MatchQueueModule {}
