/**
 * T13 队列端到端冒烟（可选验证脚本，非 jest 用例）：
 *   npx ts-node test/verify-queue.ts
 *
 * 使用真实 BullMQ + Redis（REDIS_URL，默认 redis://localhost:6379）验证：
 * MatchQueueService 初始化 → 入队（match.calculate / match.recalculateAll）→
 * Worker 消费并调用 MatchProcessorService.process → 监控指标累计 → 优雅关闭。
 * 处理器为打桩实现，不写数据库；Redis 不可用时脚本报错退出（区别于服务的降级容错）。
 */
import { MatchQueueMetricsService } from '../src/match/queue/match-queue-metrics.service';
import {
  MATCH_JOB_CALCULATE,
  MATCH_JOB_RECALCULATE_ALL,
} from '../src/match/queue/match-queue.constants';
import { MatchQueueService } from '../src/match/queue/match-queue.service';

interface ProcessedJob {
  kind: string;
  studentId?: string;
  reason?: string;
}

async function main(): Promise<void> {
  const config = {
    get: (key: string) =>
      ({
        redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
        matchQueueEnabled: true,
        matchWorkerConcurrency: 1,
        matchJobMaxAttempts: 1,
        matchRecalcPageSize: 10,
      })[key],
  };
  const processed: ProcessedJob[] = [];
  const processor = {
    process: async (job: { data: ProcessedJob }) => {
      processed.push({
        kind: job.data.kind,
        studentId: job.data.studentId,
        reason: job.data.reason,
      });
      return {
        kind: job.data.kind,
        studentsScanned: 0,
        jobsScanned: 0,
        pairsComputed: 0,
        resultsUpserted: 0,
        resultsRemoved: 0,
        semanticDegraded: 0,
      };
    },
  };
  const metrics = new MatchQueueMetricsService();
  const queue = new MatchQueueService(config as never, processor as never, metrics);

  await queue.onModuleInit();
  if (!queue.isAvailable) {
    throw new Error('队列未连接：Redis 不可用（启动 deploy/redis 或设置 REDIS_URL 后重试）');
  }

  const studentId = crypto.randomUUID();
  queue.enqueueStudentChanged(studentId, 'smoke');
  queue.enqueueFullRecalculation('smoke 全量重算', 'verify-queue');
  await new Promise((resolve) => setTimeout(resolve, 2000));

  const snapshot = await metrics.snapshot(queue.currentQueue);
  console.log(
    JSON.stringify(
      {
        processed,
        enqueued: snapshot.counters.enqueued,
        completed: snapshot.counters.completed,
        live: snapshot.queue,
      },
      null,
      2,
    ),
  );
  await queue.onModuleDestroy();

  const calculated = processed.find((p) => p.kind === MATCH_JOB_CALCULATE);
  const recalced = processed.find((p) => p.kind === MATCH_JOB_RECALCULATE_ALL);
  if (!calculated || calculated.studentId !== studentId || !recalced) {
    throw new Error('冒烟失败：任务未按预期被 Worker 处理');
  }
  console.log('✅ 队列端到端冒烟通过：2 个任务入队 → Worker 消费 → 指标累计 → 优雅关闭');
}

void main();
