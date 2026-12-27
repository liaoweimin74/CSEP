/**
 * F10-03 操作日志审计查询单元测试：
 * 分页默认值、各筛选条件（操作类型前缀/操作人/对象/结果/时间范围/关键字）与排序。
 */
import { AuditLogService } from './audit-log.service';

function makeLog(overrides: Record<string, unknown> = {}) {
  return {
    id: 'log-1',
    actorId: 'admin-1',
    actorRole: 'SYSTEM_ADMIN',
    actorName: '系统管理员',
    action: 'system.config.update',
    targetType: 'config',
    targetId: 'mail.smtp.host',
    result: 'SUCCESS',
    reason: null,
    detail: { category: 'mail', isSecret: true, valueChanged: true },
    ipAddress: '10.0.0.8',
    userAgent: 'Mozilla/5.0',
    createdAt: new Date('2026-12-27T08:30:00Z'),
    ...overrides,
  };
}

describe('AuditLogService（F10-03 操作日志查询）', () => {
  let service: AuditLogService;
  let prisma: { auditLog: { count: jest.Mock; findMany: jest.Mock }; $transaction: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      auditLog: { count: jest.fn(), findMany: jest.fn() },
      $transaction: jest.fn(async (ops: unknown[]) => ops),
    };
    service = new AuditLogService(prisma as never);
  });

  it('默认分页与时间倒序', async () => {
    prisma.$transaction.mockResolvedValue([1, [makeLog()]]);

    const result = await service.list({});

    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(10);
    expect(result.total).toBe(1);
    expect(result.items[0].action).toBe('system.config.update');
    expect(result.items[0].actorRole).toBe('SYSTEM_ADMIN');
    expect(prisma.auditLog.findMany.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        where: {},
        orderBy: { createdAt: 'desc' },
        skip: 0,
        take: 10,
      }),
    );
  });

  it('操作类型按前缀匹配（user.review 命中子操作）', async () => {
    prisma.$transaction.mockResolvedValue([0, []]);
    await service.list({ action: 'user.review' });
    expect(prisma.auditLog.count.mock.calls[0][0].where).toEqual({
      action: { startsWith: 'user.review' },
    });
  });

  it('时间范围与操作人组合筛选', async () => {
    prisma.$transaction.mockResolvedValue([0, []]);
    await service.list({
      actorName: '张三',
      result: 'FAILURE',
      start: '2026-12-01T00:00:00.000Z',
      end: '2026-12-31T23:59:59.000Z',
    });
    expect(prisma.auditLog.count.mock.calls[0][0].where).toEqual({
      actorName: { contains: '张三' },
      result: 'FAILURE',
      createdAt: {
        gte: new Date('2026-12-01T00:00:00.000Z'),
        lte: new Date('2026-12-31T23:59:59.000Z'),
      },
    });
  });

  it('关键字模糊匹配操作类型/对象 ID/操作人/说明', async () => {
    prisma.$transaction.mockResolvedValue([0, []]);
    await service.list({ keyword: 'mail' });
    const where = prisma.auditLog.count.mock.calls[0][0].where;
    expect(where.OR).toEqual([
      { action: { contains: 'mail' } },
      { targetId: { contains: 'mail' } },
      { actorName: { contains: 'mail' } },
      { reason: { contains: 'mail' } },
    ]);
  });

  it('分页参数透传（第 3 页、每页 20）', async () => {
    prisma.$transaction.mockResolvedValue([0, []]);
    await service.list({ page: 3, pageSize: 20 });
    expect(prisma.auditLog.findMany.mock.calls[0][0]).toEqual(
      expect.objectContaining({ skip: 40, take: 20 }),
    );
  });
});
