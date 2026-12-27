import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { AppConfig } from '../../config/app.config';
import { ChannelSendResult } from './channel-send-result';

/**
 * F9-02 邮件通知通道。
 *
 * - 复用 F1-07 password-reset.mailer.ts 的 SMTP 模式：配置了 SMTP_HOST 才实际发送；
 * - 未配置 SMTP_HOST 时降级：只记日志、返回 SKIPPED，不抛错（通知失败不阻断业务）；
 * - 发送异常返回 FAILED 并带原因，由分发服务（notification-dispatch.service）落库追踪。
 */
@Injectable()
export class NotificationEmailSender {
  private readonly logger = new Logger(NotificationEmailSender.name);
  private transporter: Transporter | null | undefined;

  constructor(private readonly config: ConfigService<AppConfig>) {}

  /** SMTP 通道是否已配置（分发服务可用于提前判断） */
  isConfigured(): boolean {
    return this.getTransporter() !== null;
  }

  /**
   * 发送一封关键事件通知邮件。
   * 返回发送结果（SENT / FAILED / SKIPPED），不抛错。
   */
  async send(input: { to: string; subject: string; text: string; html?: string }): Promise<ChannelSendResult> {
    const transporter = this.getTransporter();
    if (!transporter) {
      this.logger.log(
        `[邮件通知] 未配置 SMTP_HOST，降级记录日志：收件人=${input.to} 主题=${input.subject}`,
      );
      return { status: 'SKIPPED', errorMessage: 'SMTP 未配置' };
    }

    try {
      await transporter.sendMail({
        from: this.config.get<string>('smtpFrom') ?? '学生就业平台 <no-reply@csep.edu.cn>',
        to: input.to,
        subject: input.subject,
        text: input.text,
        ...(input.html ? { html: input.html } : {}),
      });
      return { status: 'SENT' };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `[邮件通知] 发送失败：收件人=${input.to} 主题=${input.subject}：${message}`,
      );
      return { status: 'FAILED', errorMessage: message };
    }
  }

  /** 懒加载 SMTP transporter（与密码找回邮件一致的配置口径） */
  private getTransporter(): Transporter | null {
    if (this.transporter !== undefined) {
      return this.transporter;
    }

    const host = this.config.get<string>('smtpHost');
    if (!host) {
      this.transporter = null;
      return null;
    }

    this.transporter = nodemailer.createTransport({
      host,
      port: this.config.get<number>('smtpPort') ?? 587,
      secure: this.config.get<boolean>('smtpSecure') ?? false,
      auth: {
        user: this.config.get<string>('smtpUser') ?? '',
        pass: this.config.get<string>('smtpPassword') ?? '',
      },
    });
    return this.transporter;
  }
}
