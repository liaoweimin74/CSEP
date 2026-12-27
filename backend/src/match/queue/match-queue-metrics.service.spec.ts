/**
 * T13 MatchQueueMetricsService 单元测试：
 * - 计数器：入队/跳过/失败/完成/失败分列 + 结果产出累计；
 * - 耗时统计：平均与最大（failed 不计入）；
 * - 快照：队列实时计数合并（getJobCounts 异常不阻塞）、可用性与最近全量重算。
 */
import {
  MATCH_JOB_CALCULATE,
  MATCH_JOB_CLEANUP,
  MATCH_JOB_RECALCULATE_ALL,
} from './match-queue.constants';
import { MatchQueueMetricsService } from './match-queue-metrics.service';

function makeQueueMock(counts: Record<string, number>, fail = false) {
  return {
    getJobCounts: jest.fn(
      fail
        ? async () => {
            throw new Error('redis down');
          }
        : async () => counts,
    ),
  };
}

describe('MatchQueueMetricsService（T13 队列监控指标）', () => {
  it('初始快照：计数全 0、队列未初始化为不可用', async () => {
    const metrics = new MatchQueueMetricsService();
    const snap = await metrics.snapshot();

    expect(snap.enabled).toBe(false);
    expect(snap.disabledReason).toContain('尚未初始化');
    expect(snap.counters.enqueued[MATCH_JOB_CALCULATE]).toBe(0);
    expect(snap.counters.pairsComputed).toBe(0);
    expect(snap.counters.resultsRemoved).toBe(0);
    expect(snap.counters.semanticDegraded).toBe(0);
    expect(snap.lastRecalcAll).toBeNull();
    expect(snap.queue).toBeNull();
  });

  it('入队计数按任务类型分列', async () => {
    const metrics = new MatchQueueMetricsService();
    metrics.recordEnqueued(MATCH_JOB_CALCULATE);
    metrics.recordEnqueued(MATCH_JOB_CALCULATE);
    metrics.recordEnqueued(MATCH_JOB_RECALCULATE_ALL);
    metrics.recordEnqueueSkipped(MATCH_JOB_CLEANUP);
    metrics.recordEnqueueFailed(MATCH_JOB_RECALCULATE_ALL);

    const snap = await metrics.snapshot();
    expect(snap.counters.enqueued[MATCH_JOB_CALCULATE]).toBe(2);
    expect(snap.counters.enqueued[MATCH_JOB_RECALCULATE_ALL]).toBe(1);
    expect(snap.counters.enqueueSkipped[MATCH_JOB_CLEANUP]).toBe(1);
    expect(snap.counters.enqueueFailed[MATCH_JOB_RECALCULATE_ALL]).toBe(1);
    expect(snap.counters.enqueueSkipped[MATCH_JOB_CALCULATE]).toBe(0);
  });

  it('完成计数累计耗时统计与结果产出', async () => {
    const metrics = new MatchQueueMetricsService();
    metrics.recordCompleted(MATCH_JOB_CALCULATE, 100, {
      pairsComputed: 10,
      resultsUpserted: 10,
      resultsRemoved: 2,
      semanticDegraded: 3,
    });
    metrics.recordCompleted(MATCH_JOB_CALCULATE, 200, { pairsComputed: 5, resultsUpserted: 5 });

    const snap = await metrics.snapshot();
    const stat = snap.durations[MATCH_JOB_CALCULATE];
    expect(stat.count).toBe(2);
    expect(stat.totalMs).toBe(300);
    expect(stat.avgMs).toBe(150);
    expect(stat.maxMs).toBe(200);
    expect(snap.counters.completed[MATCH_JOB_CALCULATE]).toBe(2);
    expect(snap.counters.pairsComputed).toBe(15);
    expect(snap.counters.resultsUpserted).toBe(15);
    expect(snap.counters.resultsRemoved).toBe(2);
    expect(snap.counters.semanticDegraded).toBe(3);
  });

  it('失败计数独立于完成与耗时', async () => {
    const metrics = new MatchQueueMetricsService();
    metrics.recordFailed(MATCH_JOB_RECALCULATE_ALL);
    metrics.recordResultsRemoved(7);

    const snap = await metrics.snapshot();
    expect(snap.counters.failed[MATCH_JOB_RECALCULATE_ALL]).toBe(1);
    expect(snap.counters.completed[MATCH_JOB_RECALCULATE_ALL]).toBe(0);
    expect(snap.durations[MATCH_JOB_RECALCULATE_ALL].count).toBe(0);
    expect(snap.counters.resultsRemoved).toBe(7);
  });

  it('recordRecalcAll 记录最近一次全量重算摘要', async () => {
    const metrics = new MatchQueueMetricsService();
    metrics.recordRecalcAll({
      at: '2026-12-22T10:00:00.000Z',
      reason: '权重配置变更',
      durationMs: 1234,
      studentsScanned: 50,
      jobsScanned: 20,
      pairsComputed: 1000,
      resultsUpserted: 1000,
      resultsRemoved: 3,
    });

    const snap = await metrics.snapshot();
    expect(snap.lastRecalcAll).toEqual({
      at: '2026-12-22T10:00:00.000Z',
      reason: '权重配置变更',
      durationMs: 1234,
      studentsScanned: 50,
      jobsScanned: 20,
      pairsComputed: 1000,
      resultsUpserted: 1000,
      resultsRemoved: 3,
    });
  });

  it('可用性开关：启用/停用与原因', async () => {
    const metrics = new MatchQueueMetricsService();
    metrics.setAvailability(true, null);
    let snap = await metrics.snapshot();
    expect(snap.enabled).toBe(true);
    expect(snap.disabledReason).toBeNull();

    metrics.setAvailability(false, 'Redis 不可用');
    snap = await metrics.snapshot();
    expect(snap.enabled).toBe(false);
    expect(snap.disabledReason).toBe('Redis 不可用');
  });

  it('快照合并队列实时计数（getJobCounts 正常）', async () => {
    const metrics = new MatchQueueMetricsService();
    metrics.setAvailability(true, null);
    const snap = await metrics.snapshot(
      makeQueueMock({
        waiting: 3,
        active: 1,
        completed: 0,
        failed: 0,
        delayed: 2,
        paused: 0,
      }) as never,
    );

    expect(snap.queue).toEqual({
      waiting: 3,
      active: 1,
      completed: 0,
      failed: 0,
      delayed: 2,
      paused: 0,
    });
  });

  it('快照容忍队列读取失败（live 回落 null，不阻塞）', async () => {
    const metrics = new MatchQueueMetricsService();
    const snap = await metrics.snapshot(makeQueueMock({}, true) as never);

    expect(snap.queue).toBeNull();
    expect(snap.enabled).toBe(false);
  });

  it('快照返回计数器副本（外部修改不影响内部状态）', async () => {
    const metrics = new MatchQueueMetricsService();
    const snap = await metrics.snapshot();
    snap.counters.pairsComputed = 999;

    const snap2 = await metrics.snapshot();
    expect(snap2.counters.pairsComputed).toBe(0);
  });
});
