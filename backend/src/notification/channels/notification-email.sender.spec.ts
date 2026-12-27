import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/app.config';
import { NotificationEmailSender } from './notification-email.sender';

// nodemailer 打桩：createTransport 返回可控的 transporter
const sendMail = jest.fn();
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail })),
}));

function makeConfig(values: Record<string, unknown>) {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService<AppConfig>;
}

describe('NotificationEmailSender（F9-02 邮件通知通道）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sendMail.mockReset();
  });

  it('未配置 SMTP_HOST：返回 SKIPPED 只记日志，不调用 sendMail', async () => {
    const sender = new NotificationEmailSender(makeConfig({}));

    await expect(
      sender.send({ to: 'stu@example.edu.cn', subject: '审核结果', text: '正文' }),
    ).resolves.toEqual({ status: 'SKIPPED', errorMessage: 'SMTP 未配置' });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('已配置 SMTP：sendMail 收到发件人/收件人/主题/正文', async () => {
    const sender = new NotificationEmailSender(
      makeConfig({
        smtpHost: 'smtp.example.edu.cn',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'no-reply@example.edu.cn',
        smtpPassword: 'secret',
        smtpFrom: '学生就业平台 <no-reply@example.edu.cn>',
      }),
    );

    sendMail.mockResolvedValue({});
    await expect(
      sender.send({ to: 'stu@example.edu.cn', subject: '审核结果', text: '纯文本', html: '<p>HTML</p>' }),
    ).resolves.toEqual({ status: 'SENT' });

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '学生就业平台 <no-reply@example.edu.cn>',
        to: 'stu@example.edu.cn',
        subject: '审核结果',
        text: '纯文本',
        html: '<p>HTML</p>',
      }),
    );
  });

  it('未传 html：sendMail 不带 html 字段', async () => {
    const sender = new NotificationEmailSender(makeConfig({ smtpHost: 'smtp.example.edu.cn' }));
    sendMail.mockResolvedValue({});
    await sender.send({ to: 'stu@example.edu.cn', subject: '审核结果', text: '纯文本' });

    expect(sendMail).toHaveBeenCalledWith(expect.not.objectContaining({ html: expect.anything() }));
  });

  it('sendMail 抛错：返回 FAILED 并带原因，不抛错', async () => {
    const sender = new NotificationEmailSender(makeConfig({ smtpHost: 'smtp.example.edu.cn' }));
    sendMail.mockRejectedValue(new Error('SMTP 连接超时'));

    await expect(
      sender.send({ to: 'stu@example.edu.cn', subject: '审核结果', text: '正文' }),
    ).resolves.toEqual({ status: 'FAILED', errorMessage: 'SMTP 连接超时' });
  });
});
