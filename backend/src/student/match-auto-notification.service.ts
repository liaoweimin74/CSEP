import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 匹配自动开启通知（F12-04 · F9 通知中心）：
 * - 学生进入毕业学年时，系统自动开启双向匹配并发送站内通知（Notification，
 *   type=MATCH, channel=IN_APP），提醒学生完善求职资料；
 * - 尊重接收方的「站内消息」偏好（notifyInApp=false 时跳过）；
 * - 通知写失败不阻断自动开启主流程（仅记录告警）——匹配开关本身已落库，
 *   通知属于附属事件。
 *
 * 邮件 / 短信渠道由通知网关任务统一实现（当前仅站内，见 T15 同类实现）。
 */
@Injectable()
export class MatchAutoNotificationService {
  constructor(private readonly prisma: PrismaService) {}

  /** 写一条「匹配已自动开启」站内通知；接收方关闭站内通知或写入失败时静默跳过 */
  async notifyMatchAutoEnabled(input: {
    userId: string;
    studentId: string;
    title: string;
    content: string;
    link?: string;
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
          type: 'MATCH',
          channel: 'IN_APP',
          title: input.title,
          content: input.content,
          link: input.link ?? null,
          metadata: {
            studentId: input.studentId,
            scene: 'match.auto.enabled',
          } as Prisma.InputJsonValue,
          deliveryStatus: 'SENT',
          sentAt: new Date(),
        },
      });
    } catch (err) {
      console.warn(
        `[match-auto] 写匹配开启通知失败（studentId=${input.studentId}）：`,
        (err as Error).message,
      );
    }
  }
}
