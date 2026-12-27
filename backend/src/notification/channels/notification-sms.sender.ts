import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/app.config';
import { ChannelSendResult } from './channel-send-result';

/**
 * F9-03 短信通知通道（可配置 provider）。
 *
 * - 走通用 HTTP JSON 网关：SMS_API_URL + SMS_API_KEY（Bearer）+ SMS_SIGN_NAME（可选签名），
 *   请求体 { phone, content, signName? }，对常见云厂商网关（阿里云短信 HTTP 服务、
 *   校内网关等）按 OpenAPI 风格适配，provider 差异由网关侧封装；
 * - 未配置 SMS_API_URL 时降级：只记日志（手机号脱敏）、返回 SKIPPED，不抛错、不落库；
 * - 发送异常返回 FAILED 并带原因，由分发服务（notification-dispatch.service）落库追踪。
 */
@Injectable()
export class NotificationSmsSender {
  private readonly logger = new Logger(NotificationSmsSender.name);

  constructor(private readonly config: ConfigService<AppConfig>) {}

  /** 短信通道是否已配置（分发服务可用于提前判断） */
  isConfigured(): boolean {
    return Boolean(this.config.get<string>('smsApiUrl'));
  }

  /**
   * 发送一条关键事件通知短信。
   * 返回发送结果（SENT / FAILED / SKIPPED），不抛错。
   */
  async send(input: { to: string; content: string }): Promise<ChannelSendResult> {
    const apiUrl = this.config.get<string>('smsApiUrl');
    if (!apiUrl) {
      this.logger.log(
        `[短信通知] 未配置 SMS_API_URL，降级记录日志：手机号=${this.maskPhone(input.to)} 内容=${input.content}`,
      );
      return { status: 'SKIPPED', errorMessage: '短信通道未配置' };
    }

    try {
      const apiKey = this.config.get<string>('smsApiKey') ?? '';
      const signName = this.config.get<string>('smsSignName') ?? '';
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          phone: input.to,
          content: input.content,
          ...(signName ? { signName } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.text().catch(() => '')) || '';
        const message = `短信网关返回 HTTP ${res.status}${body ? `：${body.slice(0, 200)}` : ''}`;
        this.logger.warn(
          `[短信通知] 发送失败：手机号=${this.maskPhone(input.to)}：${message}`,
        );
        return { status: 'FAILED', errorMessage: message };
      }
      return { status: 'SENT' };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`[短信通知] 发送失败：手机号=${this.maskPhone(input.to)}：${message}`);
      return { status: 'FAILED', errorMessage: message };
    }
  }

  /** 日志中手机号脱敏（保留前 3 后 4） */
  private maskPhone(phone: string): string {
    if (phone.length < 8) {
      return `${phone.slice(0, 2)}****`;
    }
    return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
  }
}
