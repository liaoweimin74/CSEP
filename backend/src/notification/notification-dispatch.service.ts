import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AppConfig } from '../config/app.config';
import { NotificationEmailSender } from './channels/notification-email.sender';
import { NotificationSmsSender } from './channels/notification-sms.sender';
import type { ChannelSendResult } from './channels/channel-send-result';

/**
 * 关键事件通知分发服务（F9-02 邮件提醒 / F9-03 短信提醒）。
 *
 * 规格书口径（F9-02/F9-03）：站内消息为主；审核结果、投递状态等关键事件叠加邮件 + 短信提醒。
 *
 * 分发规则：
 * - 站内（IN_APP）：偏好 notifyInApp=true 时写一条站内通知（沿用 F9-01 口径）；
 * - 邮件（EMAIL）：偏好 notifyEmail=true 且用户有 email 时发送（复用 F1-07 的 SMTP 配置；
 *   未配置 SMTP_HOST 时通道降级记日志，不报错）；
 * - 短信（SMS）：偏好 notifySms=true 且用户有 phone 且已配置短信网关时发送；
 *   网关未配置时降级记日志，不报错。
 * - 每个实际尝试发送的渠道落一条 notifications（channel + deliveryStatus：SENT/FAILED），
 *   失败原因记入 errorMessage 便于追踪；未尝试的渠道（偏好关闭/缺地址/通道未配置）只记日志不落库。
 * - 通知分发全程不抛错、不阻断业务流程（各步骤异常只记警告日志）。
 */

export type NotificationType = 'SYSTEM' | 'AUDIT' | 'MATCH' | 'APPLICATION';

export interface NotificationDispatchInput {
  /** 接收方用户 ID */
  userId: string;
  /** 通知类型（notifications.type 枚举） */
  type: NotificationType;
  /** 标题（同时用作邮件主题；短信为正文前缀） */
  title: string;
  /** 正文内容 */
  content: string;
  /** 站内跳转链接（如 /student/applications） */
  link?: string;
  /** 附加元数据（如 applicationId / jobId / event） */
  metadata?: Record<string, unknown>;
}

@Injectable()
export class NotificationDispatchService {
  private readonly logger = new Logger(NotificationDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailSender: NotificationEmailSender,
    private readonly smsSender: NotificationSmsSender,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  /** 关键事件通知分发（站内 + 邮件 + 短信；按接收方偏好与通道配置决定） */
  async dispatch(input: NotificationDispatchInput): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: input.userId },
        select: {
          notifyInApp: true,
          notifyEmail: true,
          notifySms: true,
          email: true,
          phone: true,
        },
      });
      if (!user) {
        this.logger.warn(
          `[通知分发] 接收方不存在，跳过：userId=${input.userId} 标题=${input.title}`,
        );
        return;
      }

      // 1. 站内消息（F9-01 口径：偏好开启即写 SENT）
      if (user.notifyInApp) {
        await this.writeNotification(input, { status: 'SENT' }, 'IN_APP');
      }

      // 2. 邮件（F9-02）：偏好开启 + 有邮箱；未配置 SMTP 时 SKIPPED 只记日志
      if (user.notifyEmail && user.email) {
        const result = await this.emailSender.send({
          to: user.email,
          subject: input.title,
          text: this.buildEmailText(input),
          html: this.buildEmailHtml(input),
        });
        if (result.status !== 'SKIPPED') {
          await this.writeNotification(input, result, 'EMAIL');
        }
      }

      // 3. 短信（F9-03）：偏好开启 + 有手机号；未配置网关时 SKIPPED 只记日志
      if (user.notifySms && user.phone) {
        const result = await this.smsSender.send({
          to: user.phone,
          content: `${input.title}：${input.content}`,
        });
        if (result.status !== 'SKIPPED') {
          await this.writeNotification(input, result, 'SMS');
        }
      }
    } catch (err) {
      this.logger.warn(
        `[通知分发] 分发失败（不影响业务）：userId=${input.userId} 标题=${input.title}：${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /** 落一条通知（指定渠道）；写库失败只记日志，不抛错 */
  private async writeNotification(
    input: NotificationDispatchInput,
    result: ChannelSendResult,
    channel: 'IN_APP' | 'EMAIL' | 'SMS',
  ): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: {
          userId: input.userId,
          type: input.type,
          channel,
          title: input.title.slice(0, 200),
          content: input.content,
          link: input.link ?? null,
          ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
          deliveryStatus: result.status === 'FAILED' ? 'FAILED' : 'SENT',
          sentAt: result.status === 'SENT' ? new Date() : null,
          ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
        },
      });
    } catch (err) {
      this.logger.warn(
        `[通知分发] 写通知失败（不影响业务）：userId=${input.userId} 渠道=${channel} 标题=${input.title}：${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /** 邮件纯文本正文（附站内跳转的完整链接，便于邮件客户端直达） */
  private buildEmailText(input: NotificationDispatchInput): string {
    const baseUrl = this.config.get<string>('frontendBaseUrl') ?? '';
    const lines = [`${input.content}`];
    if (input.link && baseUrl) {
      lines.push('', `请登录平台查看：${baseUrl}${input.link}`);
    } else if (input.link) {
      lines.push('', `请登录平台查看：${input.link}`);
    }
    lines.push('', '本邮件由学生就业平台系统发送，请勿直接回复。');
    return lines.join('\n');
  }

  /** 邮件 HTML 正文 */
  private buildEmailHtml(input: NotificationDispatchInput): string {
    const baseUrl = this.config.get<string>('frontendBaseUrl') ?? '';
    const linkHtml =
      input.link && baseUrl
        ? `<p><a href="${baseUrl}${input.link}">点击登录平台查看详情</a></p>`
        : '';
    return [
      `<p>${input.content}</p>`,
      linkHtml,
      '<p style="color:#999;font-size:12px;">本邮件由学生就业平台系统发送，请勿直接回复。</p>',
    ].join('');
  }
}
