/**
 * T17 StudentMatchMailer 单元测试（S-2 并发闸门，nodemailer/Prisma 全打桩）：
 * - 并发闸门：studentMatchMailConcurrency=2 时批量投递在途 sendMail 不超上限；
 * - 发送成功：deliveryStatus=SENT + sentAt；失败：保留 PENDING + errorMessage；
 * - SMTP 未配置：不触发发送，直接 PENDING（PENDING 账本由事务层落库）。
 */
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { SMTP_TIMEOUT_MS, StudentMatchMailer } from './student-match.mailer';

const mockSendMail = jest.fn();

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: mockSendMail })),
}));

function makeMailer(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    smtpHost: 'smtp.university.edu.cn',
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: 'noreply',
    smtpPassword: 'secret',
    smtpFrom: '就业平台 <noreply@university.edu.cn>',
    studentMatchMailConcurrency: 2,
    ...overrides,
  };
  const config = {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService<AppConfig>;
  const prisma = {
    notification: { update: jest.fn(async () => ({})) },
  };
  const mailer = new StudentMatchMailer(prisma as never, config);
  return { mailer, prisma, config };
}

describe('StudentMatchMailer · deliverAutoEnableEmail', () => {
  beforeEach(() => {
    mockSendMail.mockReset();
  });

  it('S-2 并发闸门：5 条并发投递在途 sendMail 不超过 studentMatchMailConcurrency=2', async () => {
    const { mailer, prisma } = makeMailer();
    let inFlight = 0;
    let maxInFlight = 0;
    mockSendMail.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      return {};
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        mailer.deliverAutoEnableEmail({
          notificationId: `n-${i + 1}`,
          to: 'zhangming@university.edu.cn',
          now: new Date('2026-10-15T04:00:00Z'),
        }),
      ),
    );

    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(mockSendMail).toHaveBeenCalledTimes(5);
    expect(results.every((r) => r === 'SENT')).toBe(true);
    // 全部成功：逐行置 SENT + sentAt
    expect(prisma.notification.update).toHaveBeenCalledTimes(5);
    expect(prisma.notification.update).toHaveBeenCalledWith({
      where: { id: 'n-1' },
      data: {
        deliveryStatus: 'SENT',
        sentAt: new Date('2026-10-15T04:00:00Z'),
        errorMessage: null,
      },
    });
  });

  it('发送失败：保留 PENDING + 记录 errorMessage（不抛错，账本不回滚）', async () => {
    const { mailer, prisma } = makeMailer();
    mockSendMail.mockRejectedValue(new Error('SMTP connection timeout'));

    const result = await mailer.deliverAutoEnableEmail({
      notificationId: 'n-fail',
      to: 'zhangming@university.edu.cn',
      now: new Date(),
    });

    expect(result).toBe('PENDING');
    expect(prisma.notification.update).toHaveBeenCalledWith({
      where: { id: 'n-fail' },
      data: { errorMessage: expect.stringContaining('邮件发送失败') },
    });
  });

  it('SMTP 未配置：不触发发送与库更新，直接 PENDING（T20 接线前账本口径）', async () => {
    const { mailer, prisma } = makeMailer({ smtpHost: '' });

    const result = await mailer.deliverAutoEnableEmail({
      notificationId: 'n-1',
      to: 'zhangming@university.edu.cn',
      now: new Date(),
    });

    expect(result).toBe('PENDING');
    expect(mockSendMail).not.toHaveBeenCalled();
    expect(prisma.notification.update).not.toHaveBeenCalled();
  });

  it('发送超时口径：transporter 连接/问候/套接字超时与 SMTP_TIMEOUT_MS 对齐', async () => {
    const { mailer } = makeMailer();
    mockSendMail.mockResolvedValue({});

    await mailer.deliverAutoEnableEmail({
      notificationId: 'n-1',
      to: 'zhangming@university.edu.cn',
      now: new Date(),
    });

    // createTransport 被调用（惰性构建），选项含超时口径
    const { createTransport } = jest.requireMock('nodemailer') as {
      createTransport: jest.Mock;
    };
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ connectionTimeout: SMTP_TIMEOUT_MS }),
    );
  });
});
