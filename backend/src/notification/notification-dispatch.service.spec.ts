import { NotificationDispatchService } from './notification-dispatch.service';
import type { NotificationDispatchInput } from './notification-dispatch.service';
import type { ChannelSendResult } from './channels/channel-send-result';

// ---------------------------------------------------------------------------
// 固定值
// ---------------------------------------------------------------------------

const USER_ID = '11111111-1111-4111-8111-111111111111';
const INPUT: NotificationDispatchInput = {
  userId: USER_ID,
  type: 'APPLICATION',
  title: '投递状态更新',
  content: '你投递的「Java开发工程师」已被企业标记为「面试邀约」',
  link: '/student/applications',
  metadata: { applicationId: '22222222-2222-4222-8222-222222222222', event: 'INTERVIEW_INVITED' },
};

// ---------------------------------------------------------------------------
// 打桩
// ---------------------------------------------------------------------------

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    notifyInApp: true,
    notifyEmail: true,
    notifySms: true,
    email: 'stu@example.edu.cn',
    phone: '13800138000',
    ...overrides,
  };
}

function makePrisma(user: Record<string, unknown> | null = makeUser()) {
  return {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    notification: { create: jest.fn().mockResolvedValue({}) },
  };
}

function makeEmailSender(result: ChannelSendResult | null = { status: 'SENT' }) {
  return {
    isConfigured: jest.fn(() => result !== null),
    send: jest.fn(() => Promise.resolve(result ?? { status: 'SKIPPED' })),
  };
}

function makeSmsSender(result: ChannelSendResult | null = { status: 'SENT' }) {
  return {
    isConfigured: jest.fn(() => result !== null),
    send: jest.fn(() => Promise.resolve(result ?? { status: 'SKIPPED' })),
  };
}

function makeConfig() {
  return {
    get: jest.fn((key: string) =>
      key === 'frontendBaseUrl' ? 'http://localhost:5173' : undefined,
    ),
  };
}

function makeService(
  prisma = makePrisma(makeUser()),
  email = makeEmailSender(),
  sms = makeSmsSender(),
) {
  return {
    service: new NotificationDispatchService(
      prisma as never,
      email as never,
      sms as never,
      makeConfig() as never,
    ),
    prisma,
    email,
    sms,
  };
}

/** 取出 create 调用的 data 参数（按渠道过滤） */
function createdRows(prisma: ReturnType<typeof makePrisma>) {
  return prisma.notification.create.mock.calls.map(
    (call: unknown[]) => call[0] as { data: Record<string, any> },
  ).map((c) => c.data);
}

// ---------------------------------------------------------------------------
// 用例
// ---------------------------------------------------------------------------

describe('NotificationDispatchService（F9-02/03 关键事件通知分发）', () => {
  it('偏好全开 + 通道可用：站内/邮件/短信三渠道各落一条通知（SENT）', async () => {
    const { service, prisma, email, sms } = makeService();
    await service.dispatch(INPUT);

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: USER_ID },
      select: { notifyInApp: true, notifyEmail: true, notifySms: true, email: true, phone: true },
    });
    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'stu@example.edu.cn',
        subject: '投递状态更新',
        text: expect.stringContaining('面试邀约'),
        html: expect.stringContaining('面试邀约'),
      }),
    );
    expect(sms.send).toHaveBeenCalledWith({
      to: '13800138000',
      content: '投递状态更新：你投递的「Java开发工程师」已被企业标记为「面试邀约」',
    });

    const rows = createdRows(prisma);
    expect(rows.map((r) => r.channel).sort()).toEqual(['EMAIL', 'IN_APP', 'SMS']);
    for (const row of rows) {
      expect(row).toMatchObject({
        userId: USER_ID,
        type: 'APPLICATION',
        title: '投递状态更新',
        deliveryStatus: 'SENT',
      });
      expect(row.sentAt).toBeInstanceOf(Date);
      expect(row.errorMessage).toBeUndefined();
    }
  });

  it('邮件正文附平台完整链接（frontendBaseUrl + link）', async () => {
    const { service, email } = makeService();
    await service.dispatch(INPUT);

    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('http://localhost:5173/student/applications'),
        html: expect.stringContaining('http://localhost:5173/student/applications'),
      }),
    );
  });

  it('notifyInApp=false：不写站内通知，邮件/短信照发', async () => {
    const { service, prisma } = makeService(makePrisma(makeUser({ notifyInApp: false })));
    await service.dispatch(INPUT);

    const rows = createdRows(prisma);
    expect(rows.map((r) => r.channel).sort()).toEqual(['EMAIL', 'SMS']);
  });

  it('notifyEmail=false：不发邮件也不落 EMAIL 通知', async () => {
    const { service, prisma, email } = makeService(makePrisma(makeUser({ notifyEmail: false })));
    await service.dispatch(INPUT);

    expect(email.send).not.toHaveBeenCalled();
    const rows = createdRows(prisma);
    expect(rows.map((r) => r.channel).sort()).toEqual(['IN_APP', 'SMS']);
  });

  it('notifySms=false：不发短信也不落 SMS 通知', async () => {
    const { service, prisma, sms } = makeService(makePrisma(makeUser({ notifySms: false })));
    await service.dispatch(INPUT);

    expect(sms.send).not.toHaveBeenCalled();
    const rows = createdRows(prisma);
    expect(rows.map((r) => r.channel).sort()).toEqual(['EMAIL', 'IN_APP']);
  });

  it('用户无邮箱：跳过邮件（SKIPPED 不落库、不报错），其余渠道照发', async () => {
    const { service, prisma, email } = makeService(makePrisma(makeUser({ email: null })));
    await service.dispatch(INPUT);

    expect(email.send).not.toHaveBeenCalled();
    const rows = createdRows(prisma);
    expect(rows.map((r) => r.channel).sort()).toEqual(['IN_APP', 'SMS']);
  });

  it('用户无手机号：跳过短信，其余渠道照发', async () => {
    const { service, prisma, sms } = makeService(makePrisma(makeUser({ phone: null })));
    await service.dispatch(INPUT);

    expect(sms.send).not.toHaveBeenCalled();
    const rows = createdRows(prisma);
    expect(rows.map((r) => r.channel).sort()).toEqual(['EMAIL', 'IN_APP']);
  });

  it('邮件发送失败：落 EMAIL 通知 deliveryStatus=FAILED 并记 errorMessage，不抛错', async () => {
    const { service, prisma } = makeService(
      makePrisma(),
      makeEmailSender({ status: 'FAILED', errorMessage: 'SMTP 连接超时' }),
    );
    await expect(service.dispatch(INPUT)).resolves.toBeUndefined();

    const rows = createdRows(prisma);
    const emailRow = rows.find((r) => r.channel === 'EMAIL');
    expect(emailRow).toBeDefined();
    expect(emailRow).toMatchObject({
      deliveryStatus: 'FAILED',
      errorMessage: 'SMTP 连接超时',
    });
    expect(emailRow!.sentAt).toBeNull();
  });

  it('短信发送失败：落 SMS 通知 deliveryStatus=FAILED，不抛错', async () => {
    const { service, prisma } = makeService(
      makePrisma(),
      makeEmailSender(),
      makeSmsSender({ status: 'FAILED', errorMessage: '短信网关返回 HTTP 500' }),
    );
    await expect(service.dispatch(INPUT)).resolves.toBeUndefined();

    const rows = createdRows(prisma);
    const smsRow = rows.find((r) => r.channel === 'SMS');
    expect(smsRow).toBeDefined();
    expect(smsRow).toMatchObject({ deliveryStatus: 'FAILED', errorMessage: '短信网关返回 HTTP 500' });
  });

  it('邮件通道未配置（SKIPPED）：只记日志不落库，其余渠道照发（F9-02 降级口径）', async () => {
    const { service, prisma } = makeService(makePrisma(), makeEmailSender(null));
    await expect(service.dispatch(INPUT)).resolves.toBeUndefined();

    const rows = createdRows(prisma);
    expect(rows.map((r) => r.channel).sort()).toEqual(['IN_APP', 'SMS']);
  });

  it('短信通道未配置（SKIPPED）：只记日志不落库、不报错（F9-03 降级口径）', async () => {
    const { service, prisma } = makeService(makePrisma(), makeEmailSender(), makeSmsSender(null));
    await expect(service.dispatch(INPUT)).resolves.toBeUndefined();

    const rows = createdRows(prisma);
    expect(rows.map((r) => r.channel).sort()).toEqual(['EMAIL', 'IN_APP']);
  });

  it('接收方不存在：直接跳过，不写任何通知、不抛错', async () => {
    const { service, prisma } = makeService(makePrisma(null));
    await expect(service.dispatch(INPUT)).resolves.toBeUndefined();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('站内通知写失败：不抛错、不阻断邮件/短信渠道', async () => {
    const prisma = makePrisma(makeUser());
    prisma.notification.create.mockImplementation(({ data }: { data: { channel: string } }) =>
      data.channel === 'IN_APP' ? Promise.reject(new Error('db down')) : Promise.resolve({}),
    );
    const { service, email, sms } = makeService(prisma);
    await expect(service.dispatch(INPUT)).resolves.toBeUndefined();

    expect(email.send).toHaveBeenCalled();
    expect(sms.send).toHaveBeenCalled();
    const rows = createdRows(prisma);
    // IN_APP 那次 create 调用已失败（被兜底捕获），实际落库的只有 EMAIL/SMS
    expect(rows.filter((r) => r.channel !== 'IN_APP').map((r) => r.channel).sort()).toEqual([
      'EMAIL',
      'SMS',
    ]);
  });

  it('dispatch 整体异常（如查询用户失败）不抛错', async () => {
    const prisma = {
      user: { findUnique: jest.fn().mockRejectedValue(new Error('db down')) },
      notification: { create: jest.fn() },
    };
    const { service } = makeService(prisma as never);
    await expect(service.dispatch(INPUT)).resolves.toBeUndefined();
    expect(prisma.notification.create).not.toHaveBeenCalled();
  });

  it('audit 类型事件（审核结果）按传入类型落库', async () => {
    const { service, prisma } = makeService();
    await service.dispatch({
      userId: USER_ID,
      type: 'AUDIT',
      title: '学生认证审核通过',
      content: '你的学生认证已通过就业办审核。',
      metadata: { event: 'STUDENT_REVIEW_APPROVED' },
    });

    const rows = createdRows(prisma);
    expect(rows.length).toBe(3);
    expect(rows.every((r) => r.type === 'AUDIT' && r.link === null)).toBe(true);
  });
});
