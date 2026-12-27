import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/app.config';
import { NotificationSmsSender } from './notification-sms.sender';

// fetch 打桩（Node 全局）
const fetchMock = jest.fn();
const realFetch = global.fetch;

function makeConfig(values: Record<string, unknown>) {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService<AppConfig>;
}

describe('NotificationSmsSender（F9-03 短信通知通道）', () => {
  beforeAll(() => {
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = realFetch;
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('未配置 SMS_API_URL：返回 SKIPPED 只记日志，不发起 HTTP 请求（降级不报错）', async () => {
    const sender = new NotificationSmsSender(makeConfig({}));

    await expect(
      sender.send({ to: '13800138000', content: '投递状态更新：面试邀约' }),
    ).resolves.toEqual({ status: 'SKIPPED', errorMessage: '短信通道未配置' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('已配置网关：POST { phone, content } 并带 Bearer 鉴权，成功返回 SENT', async () => {
    const sender = new NotificationSmsSender(
      makeConfig({ smsApiUrl: 'https://sms.example.com/api/send', smsApiKey: 'key-123', smsSignName: '学生就业平台' }),
    );
    fetchMock.mockResolvedValue({ ok: true, status: 200 });

    await expect(
      sender.send({ to: '13800138000', content: '投递状态更新：面试邀约' }),
    ).resolves.toEqual({ status: 'SENT' });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://sms.example.com/api/send',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          Authorization: 'Bearer key-123',
        }),
      }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({ phone: '13800138000', content: '投递状态更新：面试邀约', signName: '学生就业平台' });
  });

  it('网关返回非 2xx：返回 FAILED 并带 HTTP 状态，不抛错', async () => {
    const sender = new NotificationSmsSender(
      makeConfig({ smsApiUrl: 'https://sms.example.com/api/send' }),
    );
    fetchMock.mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve('boom') });

    const result = await sender.send({ to: '13800138000', content: '内容' });
    expect(result.status).toBe('FAILED');
    expect(result.errorMessage).toContain('HTTP 500');
    expect(result.errorMessage).toContain('boom');
  });

  it('网关非 2xx 且响应体不可读：仍返回 FAILED', async () => {
    const sender = new NotificationSmsSender(
      makeConfig({ smsApiUrl: 'https://sms.example.com/api/send' }),
    );
    fetchMock.mockResolvedValue({ ok: false, status: 502, text: () => Promise.reject(new Error('stream')) });

    const result = await sender.send({ to: '13800138000', content: '内容' });
    expect(result.status).toBe('FAILED');
    expect(result.errorMessage).toContain('HTTP 502');
  });

  it('网络异常：返回 FAILED 并带原因，不抛错', async () => {
    const sender = new NotificationSmsSender(
      makeConfig({ smsApiUrl: 'https://sms.example.com/api/send' }),
    );
    fetchMock.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));

    await expect(
      sender.send({ to: '13800138000', content: '内容' }),
    ).resolves.toEqual({ status: 'FAILED', errorMessage: 'getaddrinfo ENOTFOUND' });
  });
});
