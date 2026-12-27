import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 投递状态通知事件（T15 / F9 通知中心 · F2-5 状态变更触发通知）：
 * - 写站内通知（Notification，type=APPLICATION, channel=IN_APP）；
 * - 尊重接收方的「站内消息」偏好（notifyInApp=false 时跳过）；
 * - 通知写失败不阻断投递主流程（仅记录告警）——投递状态本身已落库，通知属于附属事件。
 *
 * 邮件 / 短信渠道由通知网关任务统一实现（当前仅站内）。
 */
@Injectable()
export class ApplicationNotificationService {
  constructor(private readonly prisma: PrismaService) {}

  /** 写一条投递类站内通知；接收方关闭站内通知或写入失败时静默跳过 */
  async notify(input: {
    userId: string;
    title: string;
    content: string;
    link?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: input.userId },
        select: { notifyInApp: true },
      });
      if (!user?.notifyInApp) {
        return;
      }
      await this.prisma.notification.create({
        data: {
          userId: input.userId,
          type: 'APPLICATION',
          channel: 'IN_APP',
          title: input.title,
          content: input.content,
          link: input.link ?? null,
          ...(input.metadata ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
          deliveryStatus: 'SENT',
          sentAt: new Date(),
        },
      });
    } catch (err) {
      console.warn(
        `[application] 写投递通知失败（userId=${input.userId}）：`,
        (err as Error).message,
      );
    }
  }
}
