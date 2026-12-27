import { NotFoundException } from '@nestjs/common';
import { NotificationService } from './notification.service';

// ---------------------------------------------------------------------------
// 固定 ID（UUID v4 形态）
// ---------------------------------------------------------------------------

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
const N1_ID = '33333333-3333-4333-8333-333333333333';
const N2_ID = '44444444-4444-4444-8444-444444444444';
const N3_ID = '55555555-5555-4555-8555-555555555555';

// ---------------------------------------------------------------------------
// 行构造器
// ---------------------------------------------------------------------------

function makeNotificationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: N1_ID,
    userId: USER_ID,
    type: 'APPLICATION',
    channel: 'IN_APP',
    title: '投递状态更新',
    content: '你投递的「Java开发工程师」已被企业标记为「面试邀约」',
    link: '/jobs/66666666-6666-4666-8666-666666666666',
    metadata: { jobId: '66666666-6666-4666-8666-666666666666', status: 'INTERVIEW_INVITED' },
    isRead: false,
    readAt: null,
    deliveryStatus: 'SENT',
    sentAt: new Date('2026-01-02T00:00:00Z'),
    errorMessage: null,
    createdAt: new Date('2026-01-02T00:00:00Z'),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Prisma 打桩（notifications 表内存实现，覆盖本服务用到的调用形态）
// ---------------------------------------------------------------------------

type Row = Record<string, any>;

/** findMany/count 的 where 匹配（覆盖本服务用到的过滤形态） */
const match = (a: Row, where: Row): boolean => {
  if (where.id && a.id !== where.id) return false;
  if (where.userId && a.userId !== where.userId) return false;
  if (where.type && a.type !== where.type) return false;
  if (where.isRead !== undefined && a.isRead !== where.isRead) return false;
  return true;
};

function makePrisma(notifications: Row[] = [], users: Row[] = []) {
  const rows: Row[] = [...notifications];
  const userRows: Row[] = [...users];
  const db = {
    notification: {
      count: jest.fn(
        async ({ where }: { where: Row }) => rows.filter((r) => match(r, where)).length,
      ),
      findMany: jest.fn(async ({ where, skip, take }: { where: Row; skip: number; take: number }) =>
        rows
          .filter((r) => match(r, where))
          .sort((x, y) => (y.createdAt as Date).getTime() - (x.createdAt as Date).getTime())
          .slice(skip, skip + take),
      ),
      findFirst: jest.fn(
        async ({ where }: { where: Row }) => rows.find((r) => match(r, where)) ?? null,
      ),
      update: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const row = rows.find((r) => r.id === where.id);
        if (!row) throw new Error('record not found');
        Object.assign(row, data);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        let count = 0;
        for (const r of rows) {
          if (match(r, where)) {
            Object.assign(r, data);
            count += 1;
          }
        }
        return { count };
      }),
      deleteMany: jest.fn(async ({ where }: { where: Row }) => {
        let count = 0;
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (match(rows[i], where)) {
            rows.splice(i, 1);
            count += 1;
          }
        }
        return { count };
      }),
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: Row }) => {
        const row = userRows.find((r) => r.id === where.id);
        return row ? { ...row } : null;
      }),
      update: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const row = userRows.find((r) => r.id === where.id);
        if (!row) throw new Error('record not found');
        Object.assign(row, data);
        return { ...row };
      }),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Row }) => data),
    },
    /** 事务透传：直接以同一桩对象执行回调（单测无需真实事务语义） */
    $transaction: jest.fn(
      async (fn: (tx: never) => Promise<unknown>) => fn(db as never),
    ),
  };
  return db;
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  return new NotificationService(prisma as never);
}

// ---------------------------------------------------------------------------
// 用例
// ---------------------------------------------------------------------------

describe('NotificationService（F9-01 站内消息中心 · 查询侧）', () => {
  function seed(): Row[] {
    return [
      // N1：未读 · 投递（最新）
      makeNotificationRow({ id: N1_ID, createdAt: new Date('2026-01-03T00:00:00Z') }),
      // N2：未读 · 匹配
      makeNotificationRow({
        id: N2_ID,
        type: 'MATCH',
        title: '新匹配岗位',
        content: '为你匹配到 3 个新岗位',
        link: '/student/jobs',
        createdAt: new Date('2026-01-02T00:00:00Z'),
      }),
      // N3：已读 · 审核
      makeNotificationRow({
        id: N3_ID,
        type: 'AUDIT',
        title: '简历审核通过',
        content: '你的简历已通过就业办审核',
        link: null,
        metadata: null,
        isRead: true,
        readAt: new Date('2026-01-01T12:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
      }),
    ];
  }

  describe('list（列表分页/筛选）', () => {
    it('返回本人全部通知（时间倒序）并附未读数', async () => {
      const prisma = makePrisma(seed());
      const res = await makeService(prisma).list(USER_ID, {});

      expect(res.total).toBe(3);
      expect(res.unreadCount).toBe(2);
      expect(res.items.map((i) => i.id)).toEqual([N1_ID, N2_ID, N3_ID]);
      expect(res.items[0]).toMatchObject({
        id: N1_ID,
        type: 'APPLICATION',
        isRead: false,
        link: '/jobs/66666666-6666-4666-8666-666666666666',
      });
      expect(res.items[0].createdAt).toBe('2026-01-03T00:00:00.000Z');
      expect(res.items[0].readAt).toBeNull();
    });

    it('按类型筛选（MATCH）只返回匹配类通知', async () => {
      const prisma = makePrisma(seed());
      const res = await makeService(prisma).list(USER_ID, { type: 'MATCH' });

      expect(res.total).toBe(1);
      expect(res.items.map((i) => i.id)).toEqual([N2_ID]);
    });

    it('按未读状态筛选（read=false）只返回未读通知', async () => {
      const prisma = makePrisma(seed());
      const res = await makeService(prisma).list(USER_ID, { read: false });

      expect(res.total).toBe(2);
      expect(res.items.every((i) => !i.isRead)).toBe(true);
    });

    it('分页参数生效（skip/take）', async () => {
      const prisma = makePrisma(seed());
      const res = await makeService(prisma).list(USER_ID, { page: 2, pageSize: 2 });

      expect(res.total).toBe(3);
      expect(res.page).toBe(2);
      expect(res.pageSize).toBe(2);
      expect(res.items.map((i) => i.id)).toEqual([N3_ID]);
    });

    it('只返回本人的通知（不泄漏他人数据）', async () => {
      const prisma = makePrisma([
        ...seed(),
        makeNotificationRow({ id: OTHER_USER_ID, userId: OTHER_USER_ID }),
      ]);
      const res = await makeService(prisma).list(USER_ID, {});

      expect(res.total).toBe(3);
      expect(res.items.every((i) => i.id !== OTHER_USER_ID)).toBe(true);
    });
  });

  describe('unreadCount（未读数）', () => {
    it('只统计本人未读通知', async () => {
      const prisma = makePrisma([
        ...seed(),
        makeNotificationRow({ id: '66666666-6666-4666-8666-666666666666', userId: OTHER_USER_ID }),
      ]);
      const res = await makeService(prisma).unreadCount(USER_ID);

      expect(res.count).toBe(2);
    });
  });

  describe('markRead（标记单条已读）', () => {
    it('未读通知标记已读并写入 readAt', async () => {
      const prisma = makePrisma(seed());
      const res = await makeService(prisma).markRead(USER_ID, N1_ID);

      expect(res.isRead).toBe(true);
      expect(res.readAt).toBeTruthy();
      expect(prisma.notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: N1_ID },
          data: expect.objectContaining({ isRead: true }),
        }),
      );
    });

    it('已读通知重复标记：幂等返回，不重复写入', async () => {
      const prisma = makePrisma(seed());
      const res = await makeService(prisma).markRead(USER_ID, N3_ID);

      expect(res.isRead).toBe(true);
      expect(res.readAt).toBe('2026-01-01T12:00:00.000Z');
      expect(prisma.notification.update).not.toHaveBeenCalled();
    });

    it('他人通知不可标记（404）', async () => {
      const prisma = makePrisma(seed());
      await expect(makeService(prisma).markRead(USER_ID, OTHER_USER_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('不存在通知返回 404', async () => {
      const prisma = makePrisma(seed());
      await expect(
        makeService(prisma).markRead(USER_ID, '77777777-7777-4777-8777-777777777777'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('markAllRead（全部已读）', () => {
    it('只标记本人未读通知并返回条数', async () => {
      const prisma = makePrisma([
        ...seed(),
        makeNotificationRow({ id: '88888888-8888-4888-8888-888888888888', userId: OTHER_USER_ID }),
      ]);
      const res = await makeService(prisma).markAllRead(USER_ID);

      expect(res.updated).toBe(2);
      const unread = await makeService(prisma).unreadCount(USER_ID);
      expect(unread.count).toBe(0);
    });

    it('没有未读时返回 0', async () => {
      const prisma = makePrisma([
        makeNotificationRow({ id: N3_ID, isRead: true, readAt: new Date() }),
      ]);
      const res = await makeService(prisma).markAllRead(USER_ID);

      expect(res.updated).toBe(0);
    });
  });

  describe('remove（删除单条）', () => {
    it('删除本人通知', async () => {
      const prisma = makePrisma(seed());
      const res = await makeService(prisma).remove(USER_ID, N1_ID);

      expect(res.id).toBe(N1_ID);
      const res2 = await makeService(prisma).list(USER_ID, {});
      expect(res2.total).toBe(2);
    });

    it('他人通知不可删除（404）', async () => {
      const prisma = makePrisma(seed());
      await expect(makeService(prisma).remove(USER_ID, OTHER_USER_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('不存在通知返回 404', async () => {
      const prisma = makePrisma(seed());
      await expect(
        makeService(prisma).remove(USER_ID, '77777777-7777-4777-8777-777777777777'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});

// ---------------------------------------------------------------------------
// 通知偏好（F9-04 / P60 通知偏好设置区）
// ---------------------------------------------------------------------------

/** 用户偏好行构造器（users 表本服务用到的字段） */
function makeUserRow(overrides: Record<string, unknown> = {}) {
  return {
    id: USER_ID,
    name: '张三',
    role: 'STUDENT',
    email: 'zhang@example.com',
    phone: '13800000000',
    notifyInApp: true,
    notifyEmail: true,
    notifySms: false,
    marketingOptIn: false,
    marketingOptInAt: null,
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

describe('NotificationService（F9-04 通知偏好）', () => {
  describe('getPreferences（读取偏好）', () => {
    it('返回当前用户的通知偏好（含邮箱/手机绑定状态）', async () => {
      const prisma = makePrisma([], [makeUserRow()]);
      const res = await makeService(prisma).getPreferences(USER_ID);

      expect(res).toMatchObject({
        notifyInApp: true,
        notifyEmail: true,
        notifySms: false,
        marketingOptIn: false,
        marketingOptInAt: null,
        emailBound: true,
        phoneBound: true,
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
    });

    it('未绑定邮箱/手机号时 emailBound/phoneBound 为 false', async () => {
      const prisma = makePrisma([], [makeUserRow({ email: null, phone: null })]);
      const res = await makeService(prisma).getPreferences(USER_ID);

      expect(res.emailBound).toBe(false);
      expect(res.phoneBound).toBe(false);
    });

    it('账号不存在返回 404', async () => {
      const prisma = makePrisma();
      await expect(makeService(prisma).getPreferences(USER_ID)).rejects.toThrow(NotFoundException);
    });
  });

  describe('updatePreferences（保存偏好）', () => {
    it('只更新传入的渠道开关字段，其余保持不变', async () => {
      const prisma = makePrisma([], [makeUserRow()]);
      const res = await makeService(prisma).updatePreferences(USER_ID, { notifySms: true });

      expect(res.notifySms).toBe(true);
      expect(res.notifyInApp).toBe(true);
      expect(res.notifyEmail).toBe(true);
      expect(res.marketingOptIn).toBe(false);
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: USER_ID },
          data: { notifySms: true },
        }),
      );
      // 纯渠道开关不写营销授权审计
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('营销订阅授权：写入 marketingOptIn/At 并记审计日志', async () => {
      const prisma = makePrisma([], [makeUserRow()]);
      const res = await makeService(prisma).updatePreferences(USER_ID, { marketingOptIn: true });

      expect(res.marketingOptIn).toBe(true);
      expect(res.marketingOptInAt).toBeTruthy();
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            actorId: USER_ID,
            actorRole: 'STUDENT',
            action: 'privacy.marketing.grant',
            targetType: 'user',
            targetId: USER_ID,
          }),
        }),
      );
    });

    it('营销订阅撤回：清除授权时间并记撤回审计', async () => {
      const prisma = makePrisma(
        [],
        [makeUserRow({ marketingOptIn: true, marketingOptInAt: new Date('2026-01-02T00:00:00Z') })],
      );
      const res = await makeService(prisma).updatePreferences(USER_ID, { marketingOptIn: false });

      expect(res.marketingOptIn).toBe(false);
      expect(res.marketingOptInAt).toBeNull();
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'privacy.marketing.withdraw' }),
        }),
      );
    });

    it('营销订阅值未变化时不重复记审计', async () => {
      const prisma = makePrisma([], [makeUserRow({ marketingOptIn: false })]);
      await makeService(prisma).updatePreferences(USER_ID, { marketingOptIn: false });

      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it('渠道开关与营销订阅可一次同时保存', async () => {
      const prisma = makePrisma([], [makeUserRow()]);
      const res = await makeService(prisma).updatePreferences(USER_ID, {
        notifyEmail: false,
        notifySms: true,
        marketingOptIn: true,
      });

      expect(res).toMatchObject({ notifyEmail: false, notifySms: true, marketingOptIn: true });
    });

    it('企业用户同样可保存偏好（审计 actorRole 为 ENTERPRISE）', async () => {
      const prisma = makePrisma(
        [],
        [makeUserRow({ role: 'ENTERPRISE', email: null, phone: '13900000000' })],
      );
      const res = await makeService(prisma).updatePreferences(USER_ID, { marketingOptIn: true });

      expect(res.emailBound).toBe(false);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ actorRole: 'ENTERPRISE' }),
        }),
      );
    });

    it('账号不存在返回 404', async () => {
      const prisma = makePrisma();
      await expect(
        makeService(prisma).updatePreferences(USER_ID, { notifyInApp: false }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
