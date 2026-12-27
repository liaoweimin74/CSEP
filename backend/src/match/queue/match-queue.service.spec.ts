/**
 * T13 MatchQueueService 单元测试（BullMQ 打桩，无真实 Redis）：
 * - 初始化：Redis 探测成功 → Queue + Worker 装配（并发/连接参数）；探测超时降级停用；
 *   MATCH_QUEUE_ENABLED=false 停用；优雅关闭顺序（先 Worker 后 Queue）；
 * - 生产者：学生/岗位/清理/全量重算入队的任务名、稳定 jobId 去重键与重试策略；
 *   fire-and-forget（入队失败不抛错，只计指标）；
 * - Worker 事件：completed/failed → 监控指标；
 * - withTimeout 工具。
 */
import type { AppConfig } from '../../config/app.config';
import {
  CLEANUP_JOB_ID,
  MATCH_JOB_CALCULATE,
  MATCH_JOB_CLEANUP,
  MATCH_JOB_RECALCULATE_ALL,
  MATCH_QUEUE_NAME,
  RECALCULATE_ALL_JOB_ID,
} from './match-queue.constants';
import {
  DEFAULT_WORKER_CONCURRENCY,
  MatchQueueService,
  REDIS_PROBE_TIMEOUT_MS,
  withTimeout,
} from './match-queue.service';

// ---------------------------------------------------------------------------
// BullMQ 打桩（实例与装配参数可在断言中检查）
// ---------------------------------------------------------------------------

interface FakeQueueInstance {
  name: string;
  opts: Record<string, unknown>;
  add: jest.Mock;
  close: jest.Mock;
  on: jest.Mock;
  getBackend: () => FakeBackendInstance;
}

interface FakeBackendInstance {
  connection: {
    client: Promise<{ ping?: jest.Mock }>;
    on: jest.Mock;
    disconnect: jest.Mock;
  };
}

interface FakeWorkerInstance {
  name: string;
  processor: (job: unknown) => Promise<unknown>;
  opts: Record<string, unknown>;
  on: jest.Mock;
  close: jest.Mock;
  emit: (name: string, ...args: unknown[]) => void;
}

jest.mock('bullmq', () => {
  const state = { queues: [] as FakeQueueInstance[], workers: [] as FakeWorkerInstance[] };
  let connectionMode: 'ok' | 'hang' = 'ok';

  class FakeConnection {
    client: Promise<{ ping?: jest.Mock }>;
    on = jest.fn();
    disconnect = jest.fn(async () => undefined);
    constructor() {
      if (connectionMode === 'hang') {
        this.client = new Promise(() => undefined);
      } else {
        this.client = Promise.resolve({ ping: jest.fn(async () => 'PONG') });
      }
    }
  }

  class FakeQueue {
    name: string;
    opts: Record<string, unknown>;
    add = jest.fn(async (name: string, data: unknown, opts?: Record<string, unknown>) => ({
      id: (opts?.jobId as string | undefined) ?? 'auto-id',
      name,
      data,
      // 与真实 BullMQ 一致：defaultJobOptions 与任务级 opts 合并（任务级优先）
      opts: {
        ...((this.opts.defaultJobOptions as Record<string, unknown>) ?? {}),
        ...(opts ?? {}),
      },
    }));
    close = jest.fn(async () => undefined);
    on = jest.fn();
    private backend: FakeBackendInstance;
    constructor(name: string, opts: Record<string, unknown>) {
      this.name = name;
      this.opts = opts;
      this.backend = { connection: new FakeConnection() };
      state.queues.push(this as unknown as FakeQueueInstance);
    }
    getBackend(): FakeBackendInstance {
      return this.backend;
    }
  }

  class FakeWorker {
    name: string;
    processor: (job: unknown) => Promise<unknown>;
    opts: Record<string, unknown>;
    private handlers = new Map<string, Array<(...args: unknown[]) => void>>();
    close = jest.fn(async () => undefined);
    on = jest.fn((name: string, handler: (...args: unknown[]) => void): void => {
      const list = this.handlers.get(name) ?? [];
      list.push(handler);
      this.handlers.set(name, list);
    });
    emit(name: string, ...args: unknown[]): void {
      for (const handler of this.handlers.get(name) ?? []) {
        handler(...args);
      }
    }
    constructor(
      name: string,
      processor: (job: unknown) => Promise<unknown>,
      opts: Record<string, unknown>,
    ) {
      this.name = name;
      this.processor = processor;
      this.opts = opts;
      state.workers.push(this as unknown as FakeWorkerInstance);
    }
  }

  return {
    __state: state,
    __setConnectionMode: (mode: 'ok' | 'hang') => {
      connectionMode = mode;
    },
    Queue: FakeQueue,
    Worker: FakeWorker,
  };
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const bullmqMock = jest.requireMock('bullmq') as {
  __state: { queues: FakeQueueInstance[]; workers: FakeWorkerInstance[] };
  __setConnectionMode: (mode: 'ok' | 'hang') => void;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/** 等待入队链路（ensureInit → add → 记数）完成的宏任务冲刷 */
async function flushAsync(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

function makeDeps(configOverrides: Partial<AppConfig> = {}) {
  const configValues: Partial<AppConfig> = {
    matchQueueEnabled: true,
    redisUrl: 'redis://localhost:6379',
    matchWorkerConcurrency: DEFAULT_WORKER_CONCURRENCY,
    matchJobMaxAttempts: 3,
    ...configOverrides,
  };
  const config = { get: jest.fn((key: string) => configValues[key as keyof AppConfig]) };
  const processor = {
    process: jest.fn(async () => ({
      kind: MATCH_JOB_CALCULATE,
      studentsScanned: 1,
      jobsScanned: 1,
      pairsComputed: 1,
      resultsUpserted: 1,
      resultsRemoved: 0,
      semanticDegraded: 0,
    })),
  };
  const metrics = {
    setAvailability: jest.fn(),
    recordEnqueued: jest.fn(),
    recordEnqueueSkipped: jest.fn(),
    recordEnqueueFailed: jest.fn(),
    recordCompleted: jest.fn(),
    recordFailed: jest.fn(),
  };
  const service = new MatchQueueService(config as never, processor as never, metrics as never);
  return { service, config, processor, metrics };
}

type Deps = ReturnType<typeof makeDeps>;

function lastQueue(): FakeQueueInstance {
  const queues = bullmqMock.__state.queues;
  return queues[queues.length - 1];
}

function lastWorker(): FakeWorkerInstance {
  const workers = bullmqMock.__state.workers;
  return workers[workers.length - 1];
}

describe('MatchQueueService · 初始化与生命周期', () => {
  beforeEach(() => {
    bullmqMock.__state.queues.length = 0;
    bullmqMock.__state.workers.length = 0;
    bullmqMock.__setConnectionMode('ok');
  });

  it('Redis 可用：装配 Queue + Worker（连接 URL、并发数、错误事件监听）', async () => {
    const deps = makeDeps({ redisUrl: 'redis://cache:6380', matchWorkerConcurrency: 3 });
    await deps.service.onModuleInit();

    expect(bullmqMock.__state.queues).toHaveLength(1);
    const queue = lastQueue();
    expect(queue.name).toBe(MATCH_QUEUE_NAME);
    expect(queue.opts.connection).toEqual({
      url: 'redis://cache:6380',
      maxRetriesPerRequest: null,
    });
    expect(queue.opts.defaultJobOptions).toEqual({ removeOnComplete: true, removeOnFail: true });
    expect(queue.on).toHaveBeenCalledWith('error', expect.any(Function));
    expect(queue.getBackend().connection.on).toHaveBeenCalledWith('error', expect.any(Function));

    expect(bullmqMock.__state.workers).toHaveLength(1);
    const worker = lastWorker();
    expect(worker.name).toBe(MATCH_QUEUE_NAME);
    expect(worker.opts.concurrency).toBe(3);
    expect(worker.opts.connection).toEqual({
      url: 'redis://cache:6380',
      maxRetriesPerRequest: null,
    });
    expect(worker.on).toHaveBeenCalledWith('completed', expect.any(Function));
    expect(worker.on).toHaveBeenCalledWith('failed', expect.any(Function));
    expect(worker.on).toHaveBeenCalledWith('error', expect.any(Function));

    expect(deps.service.isAvailable).toBe(true);
    expect(deps.metrics.setAvailability).toHaveBeenCalledWith(true, null);
  });

  it('MATCH_QUEUE_ENABLED=false：停用队列，入队跳过并计入 skip 指标', async () => {
    const deps = makeDeps({ matchQueueEnabled: false });
    await deps.service.onModuleInit();

    expect(bullmqMock.__state.queues).toHaveLength(0);
    expect(bullmqMock.__state.workers).toHaveLength(0);
    expect(deps.service.isAvailable).toBe(false);
    expect(deps.metrics.setAvailability).toHaveBeenCalledWith(
      false,
      expect.stringContaining('MATCH_QUEUE_ENABLED'),
    );

    deps.service.enqueueStudentChanged('st-1', 'test');
    await flushAsync();
    expect(deps.metrics.recordEnqueueSkipped).toHaveBeenCalledWith(MATCH_JOB_CALCULATE);
    expect(deps.metrics.recordEnqueued).not.toHaveBeenCalled();

    const result = await deps.service.recalculateAll('test', 'test');
    expect(result.queued).toBe(false);
    expect(result.reason).toContain('MATCH_QUEUE_ENABLED');
  });

  it('Redis 探测超时：降级停用（关闭半初始化连接），入队跳过', async () => {
    const deps = makeDeps();
    bullmqMock.__setConnectionMode('hang');

    await deps.service.onModuleInit();

    expect(bullmqMock.__state.workers).toHaveLength(0);
    expect(deps.service.isAvailable).toBe(false);
    expect(deps.metrics.setAvailability).toHaveBeenCalledWith(
      false,
      expect.stringContaining('Redis 不可用'),
    );
    // 半初始化队列被丢弃（断开连接 + close，均限时）
    const queue = lastQueue();
    expect(queue.getBackend().connection.disconnect).toHaveBeenCalledWith(true);
    expect(queue.close).toHaveBeenCalled();
  }, 15000);

  it('优雅关闭：先停 Worker 再关 Queue（不丢在途任务）', async () => {
    const deps = makeDeps();
    await deps.service.onModuleInit();
    const queue = lastQueue();
    const worker = lastWorker();
    const closeOrder: string[] = [];
    worker.close.mockImplementation(async () => {
      closeOrder.push('worker');
    });
    queue.close.mockImplementation(async () => {
      closeOrder.push('queue');
    });

    await deps.service.onModuleDestroy();

    expect(closeOrder).toEqual(['worker', 'queue']);
    expect(deps.service.currentQueue).toBeNull();
  });
});

describe('MatchQueueService · 生产者（触发钩子入队）', () => {
  let deps: Deps;
  let queue: FakeQueueInstance;

  beforeEach(async () => {
    bullmqMock.__state.queues.length = 0;
    bullmqMock.__state.workers.length = 0;
    bullmqMock.__setConnectionMode('ok');
    deps = makeDeps();
    await deps.service.onModuleInit();
    queue = lastQueue();
  });

  it('enqueueStudentChanged：match.calculate(STUDENT) + 稳定 jobId 去重键 + 重试策略', async () => {
    deps.service.enqueueStudentChanged('st-1', 'resume.skills.replace');
    await flushAsync();

    expect(queue.add).toHaveBeenCalledWith(
      MATCH_JOB_CALCULATE,
      {
        kind: MATCH_JOB_CALCULATE,
        scope: 'STUDENT',
        studentId: 'st-1',
        source: 'resume.skills.replace',
      },
      expect.objectContaining({
        jobId: 'match-calc-student-st-1',
        attempts: 3,
        backoff: { type: 'exponential', delay: 3000 },
      }),
    );
    expect(deps.metrics.recordEnqueued).toHaveBeenCalledWith(MATCH_JOB_CALCULATE);
  });

  it('enqueueJobChanged：match.calculate(JOB) + 稳定 jobId', async () => {
    deps.service.enqueueJobChanged('job-9', 'job.review.approve');
    await flushAsync();

    expect(queue.add).toHaveBeenCalledWith(
      MATCH_JOB_CALCULATE,
      { kind: MATCH_JOB_CALCULATE, scope: 'JOB', jobId: 'job-9', source: 'job.review.approve' },
      expect.objectContaining({ jobId: 'match-calc-job-job-9' }),
    );
  });

  it('enqueueFullRecalculation：match.recalculateAll + 稳定 jobId + 不自动重试', async () => {
    deps.service.enqueueFullRecalculation('权重配置变更', 'weights:admin01');
    await flushAsync();

    expect(queue.add).toHaveBeenCalledWith(
      MATCH_JOB_RECALCULATE_ALL,
      { kind: MATCH_JOB_RECALCULATE_ALL, reason: '权重配置变更', source: 'weights:admin01' },
      expect.objectContaining({ jobId: RECALCULATE_ALL_JOB_ID, attempts: 1 }),
    );
  });

  it('enqueueCleanup：match.cleanup + 稳定 jobId + 固定退避重试', async () => {
    deps.service.enqueueCleanup('懒惰过期下架 3 个岗位', 'job.expire');
    await flushAsync();

    expect(queue.add).toHaveBeenCalledWith(
      MATCH_JOB_CLEANUP,
      { kind: MATCH_JOB_CLEANUP, reason: '懒惰过期下架 3 个岗位', source: 'job.expire' },
      expect.objectContaining({
        jobId: CLEANUP_JOB_ID,
        attempts: 2,
        backoff: { type: 'fixed', delay: 5000 },
      }),
    );
  });

  it('recalculateAll（awaitable）：返回入队结果与 jobId', async () => {
    const result = await deps.service.recalculateAll('手动触发', 'manual:admin01');

    expect(result).toMatchObject({ queued: true, jobId: RECALCULATE_ALL_JOB_ID, reason: null });
    expect(deps.metrics.recordEnqueued).toHaveBeenCalledWith(MATCH_JOB_RECALCULATE_ALL);
  });

  it('入队写入失败：不抛错（fire-and-forget），计入 failed 指标', async () => {
    queue.add.mockRejectedValueOnce(new Error('redis write failed'));

    expect(() => deps.service.enqueueStudentChanged('st-1', 'test')).not.toThrow();
    await flushAsync();

    expect(deps.metrics.recordEnqueueFailed).toHaveBeenCalledWith(MATCH_JOB_CALCULATE);
    expect(deps.metrics.recordEnqueued).not.toHaveBeenCalled();
  });
});

describe('MatchQueueService · Worker 事件 → 监控指标', () => {
  let deps: Deps;
  let worker: FakeWorkerInstance;

  beforeEach(async () => {
    bullmqMock.__state.queues.length = 0;
    bullmqMock.__state.workers.length = 0;
    bullmqMock.__setConnectionMode('ok');
    deps = makeDeps();
    await deps.service.onModuleInit();
    worker = lastWorker();
  });

  it('Worker 处理器委托 MatchProcessorService.process', async () => {
    const job = {
      data: { kind: MATCH_JOB_CALCULATE, scope: 'STUDENT', studentId: 'st-1', source: 'test' },
    };
    await worker.processor(job);

    expect(deps.processor.process).toHaveBeenCalledWith(job);
  });

  it('completed 事件：按任务类型记录耗时与产出摘要', () => {
    const processedOn = Date.now() - 150;
    worker.emit(
      'completed',
      { data: { kind: MATCH_JOB_CALCULATE }, processedOn, timestamp: processedOn - 10 },
      { pairsComputed: 5, resultsUpserted: 5, resultsRemoved: 1, semanticDegraded: 2 },
    );

    expect(deps.metrics.recordCompleted).toHaveBeenCalledWith(
      MATCH_JOB_CALCULATE,
      expect.any(Number),
      { pairsComputed: 5, resultsUpserted: 5, resultsRemoved: 1, semanticDegraded: 2 },
    );
  });

  it('failed 事件：按任务类型记录失败', () => {
    worker.emit('failed', { data: { kind: MATCH_JOB_RECALCULATE_ALL } }, new Error('boom'));

    expect(deps.metrics.recordFailed).toHaveBeenCalledWith(MATCH_JOB_RECALCULATE_ALL);
  });

  it('completed 摘要缺失时按空对象计（耗时仍记录）', () => {
    worker.emit(
      'completed',
      { data: { kind: MATCH_JOB_CLEANUP }, processedOn: Date.now() - 30, timestamp: Date.now() },
      undefined,
    );

    expect(deps.metrics.recordCompleted).toHaveBeenCalledWith(
      MATCH_JOB_CLEANUP,
      expect.any(Number),
      {},
    );
  });
});

describe('withTimeout', () => {
  it('正常完成：透传结果并清理定时器', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 1000, 'timeout')).resolves.toBe('ok');
  });

  it('超时：按给定 message 拒绝', async () => {
    await expect(withTimeout(new Promise(() => undefined), 20, 'probe timeout')).rejects.toThrow(
      'probe timeout',
    );
  }, 5000);

  it('探测超时常量为 3 秒（文档口径）', () => {
    expect(REDIS_PROBE_TIMEOUT_MS).toBe(3000);
  });
});
