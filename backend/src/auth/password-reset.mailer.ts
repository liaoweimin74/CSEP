import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { AppConfig } from '../config/app.config';

/**
 * F1-07 密码找回邮件发送。
 *
 * - 配置 SMTP_HOST 后走校内 SMTP 网关真实发送；
 * - 未配置 SMTP_HOST 时沿用 T04 的开发/演示口径：邮件内容写入日志，
 *   生产部署只补 SMTP_* 环境变量，无需调整调用方。
 */
@Injectable()
export class PasswordResetMailer {
  private readonly logger = new Logger(PasswordResetMailer.name);
  private transporter: Transporter | null | undefined;

  constructor(private readonly config: ConfigService<AppConfig>) {}

  async sendPasswordReset(
    to: string,
    name: string,
    resetUrl: string,
    expiresAt: Date,
  ): Promise<void> {
    const transporter = this.getTransporter();
    const displayName = name || '同学';

    if (!transporter) {
      this.logger.log(
        `[密码找回邮件] 收件人=${to} 姓名=${displayName} 重置链接=${resetUrl} 过期时间=${expiresAt.toISOString()}（未配置 SMTP_HOST，开发环境仅记录）`,
      );
      return;
    }

    await transporter.sendMail({
      from: this.config.get<string>('smtpFrom') ?? '学生就业平台 <no-reply@csep.edu.cn>',
      to,
      subject: '学生就业平台密码重置链接',
      text: [
        `${displayName}，您好：`,
        '',
        '请通过以下链接重置密码（链接 30 分钟内有效且只能使用一次）：',
        resetUrl,
        '',
        '如非本人操作，请忽略本邮件并联系就业办。',
      ].join('\n'),
      html: [
        `<p>${displayName}，您好：</p>`,
        '<p>请通过以下链接重置密码（链接 30 分钟内有效且只能使用一次）：</p>',
        `<p><a href="${resetUrl}">${resetUrl}</a></p>`,
        '<p>如非本人操作，请忽略本邮件并联系就业办。</p>',
      ].join(''),
    });
  }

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
