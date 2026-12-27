import type { TrainingStage } from '@prisma/client';
import {
  MatchAutoService,
  MATCH_AUTO_ENABLED_TITLE,
  SCAN_PAGE_SIZE,
  type MatchAutoEnableResult,
} from './match-auto.service';
import { currentGraduationCohort } from './match-auto.rules';

/** 固定「当前时刻」：2026-06-01（2025 学年，毕业批次 2026 届） */
const NOW = new Date('2026-06-01T08:00:00+08:00');

/** 候选学生行（students 表相关列） */
function makeStudent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'st-1',
    userId: 'u-1',
    gradeStage: 'BACHELOR_1' as TrainingStage,
    graduationYear: 2030,
    ...overrides,
  };
}

/** 模拟 PrismaService：仅用到 student.findMany / 事务内的 updateMany/findUniqueOrThrow/auditLog */
function makePrismaMock() {
  const updateMany = jest.fn(async () => ({ count: 1 }));
  const findUniqueOrThrow = jest.fn(async (args: { where: { id: string } }) => ({
    id: args.where.id,
    userId: 'u-1',
    name: '张明',
    gradeStage: 'BACHELOR_4' as TrainingStage,
    graduationYear: currentGraduationCohort(NOW),
  }));
  const auditCreate = jest.fn(async () => ({}));
  const prismaMock = {
    student: {
      findMany: jest.fn(async () => [] as Array<Record<string, unknown>>),
      updateMany,
      findUniqueOrThrow,
    },
    auditLog: { create: auditCreate },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        student: { updateMany, findUniqueOrThrow },
        auditLog: { create: auditCreate },
      }),
    ),
  };
  return prismaMock;
}

/** 模拟匹配队列（T13 触发钩子） */
function makeQueueMock() {
  return { enqueueStudentChanged: jest.fn() };
}

/** 模拟站内通知服务 */
function makeNotificationMock() {
  return { notifyMatchAutoEnabled: jest.fn(async () => undefined) };
}

describe('MatchAutoService（F12-04 毕业学年自动开启匹配）', () => {
  function setup(candidates: Array<Record<string, unknown>>) {
    const prisma = makePrismaMock();
    (prisma.student.findMany as jest.Mock).mockImplementation(
      async (args: { cursor?: { id: string }; take?: number }) => {
        // 复现 findMany 的 cursor 分页语义
        const rows = candidates as Array<{ id: string }>;
        if (!args.cursor) return rows.slice(0, args.take ?? 500);
        const start = rows.findIndex((r) => r.id === args.cursor!.id) + 1;
        return rows.slice(start, start + (args.take ?? 500));
      },
    );
    const queue = makeQueueMock();
    const notification = makeNotificationMock();
    const service = new MatchAutoService(prisma as never, queue as never, notification as never);
    return { prisma, queue, notification, service };
  }

  it('毕业阶段年级（大四）→ 自动开启并通知、触发匹配、写审计', async () => {
    const { prisma, queue, notification, service } = setup([
      makeStudent({ gradeStage: 'BACHELOR_4' }),
    ]);
    const result = await service.runAutoEnable(NOW);

    expect(result).toEqual<MatchAutoEnableResult>({ scanned: 1, enabled: 1, skipped: 0 });
    expect(prisma.student.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'st-1', matchEnabled: false },
        data: expect.objectContaining({
          matchEnabled: true,
          matchAutoEnabled: true,
        }),
      }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
    expect(notification.notifyMatchAutoEnabled).toHaveBeenCalledTimes(1);
    expect(notification.notifyMatchAutoEnabled).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u-1', title: MATCH_AUTO_ENABLED_TITLE }),
    );
    expect(queue.enqueueStudentChanged).toHaveBeenCalledWith('st-1', 'match.auto.enabled');
  });

  it('毕业年份到达（毕业批次命中当前学年，年级未到毕业阶段）→ 同样自动开启', async () => {
    const { queue, service } = setup([
      makeStudent({ gradeStage: 'BACHELOR_1', graduationYear: currentGraduationCohort(NOW) }),
    ]);
    const result = await service.runAutoEnable(NOW);

    expect(result.enabled).toBe(1);
    expect(queue.enqueueStudentChanged).toHaveBeenCalledWith('st-1', 'match.auto.enabled');
  });

  it('非毕业年级且毕业年份未到 → 不开启、不通知、不触发匹配', async () => {
    const { prisma, queue, notification, service } = setup([
      makeStudent({ gradeStage: 'BACHELOR_2', graduationYear: 2030 }),
    ]);
    const result = await service.runAutoEnable(NOW);

    expect(result).toEqual<MatchAutoEnableResult>({ scanned: 1, enabled: 0, skipped: 0 });
    expect(prisma.student.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(queue.enqueueStudentChanged).not.toHaveBeenCalled();
    expect(notification.notifyMatchAutoEnabled).not.toHaveBeenCalled();
  });

  it('已开启（match_enabled=true / match_auto_enabled=true）不在候选 → 重复触发零副作用', async () => {
    // 扫描条件 match_enabled=false AND match_auto_enabled=false：已开启学生不会被捞出
    const { prisma, queue, notification, service } = setup([]);
    const first = await service.runAutoEnable(NOW);
    const second = await service.runAutoEnable(NOW);

    expect(first).toEqual<MatchAutoEnableResult>({ scanned: 0, enabled: 0, skipped: 0 });
    expect(second).toEqual<MatchAutoEnableResult>({ scanned: 0, enabled: 0, skipped: 0 });
    expect(prisma.$transaction).toHaveBeenCalledTimes(0);
    expect(queue.enqueueStudentChanged).not.toHaveBeenCalled();
    expect(notification.notifyMatchAutoEnabled).not.toHaveBeenCalled();
  });

  it('并发冲突：updateMany 条件未命中（count=0）→ 幂等跳过，不重复通知', async () => {
    const { prisma, queue, notification, service } = setup([
      makeStudent({ gradeStage: 'BACHELOR_4' }),
    ]);
    (prisma.student.updateMany as jest.Mock).mockResolvedValueOnce({ count: 0 });
    const result = await service.runAutoEnable(NOW);

    expect(result).toEqual<MatchAutoEnableResult>({ scanned: 1, enabled: 0, skipped: 1 });
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
    expect(queue.enqueueStudentChanged).not.toHaveBeenCalled();
    expect(notification.notifyMatchAutoEnabled).not.toHaveBeenCalled();
  });

  it('单个学生开启失败不中断本轮（下轮心跳按幂等条件自动补齐）', async () => {
    const { prisma, service } = setup([
      makeStudent({ id: 'st-1', gradeStage: 'BACHELOR_4' }),
      makeStudent({ id: 'st-2', userId: 'u-2', gradeStage: 'MASTER_3' }),
    ]);
    (prisma.student.updateMany as jest.Mock)
      .mockRejectedValueOnce(new Error('db jitter'))
      .mockResolvedValueOnce({ count: 1 });
    const result = await service.runAutoEnable(NOW);

    expect(result).toEqual<MatchAutoEnableResult>({ scanned: 2, enabled: 1, skipped: 1 });
    expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('候选超过一页时按 cursor 分页全部处理', async () => {
    const students = Array.from({ length: SCAN_PAGE_SIZE + 1 }, (_, i) =>
      makeStudent({
        id: `st-${String(i + 1).padStart(4, '0')}`,
        userId: `u-${i + 1}`,
        gradeStage: 'BACHELOR_4',
      }),
    );
    const { prisma, queue, service } = setup(students);
    const result = await service.runAutoEnable(NOW);

    expect(result).toEqual<MatchAutoEnableResult>({
      scanned: SCAN_PAGE_SIZE + 1,
      enabled: SCAN_PAGE_SIZE + 1,
      skipped: 0,
    });
    expect(prisma.student.findMany).toHaveBeenCalledTimes(2); // 首页 + cursor 翻页
    expect(queue.enqueueStudentChanged).toHaveBeenCalledTimes(SCAN_PAGE_SIZE + 1);
  });

  it('开启失败的学生不写审计；成功路径审计记录系统操作语义', async () => {
    const { prisma, service } = setup([makeStudent({ gradeStage: 'BACHELOR_4' })]);
    await service.runAutoEnable(NOW);

    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'match.auto.enable',
        actorId: null,
        actorRole: null,
        targetType: 'student',
        targetId: 'st-1',
        result: 'SUCCESS',
      }),
    });
  });
});
