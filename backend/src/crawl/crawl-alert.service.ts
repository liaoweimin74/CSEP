/**
 * F5-09 失败告警（P45）：抓取失败时向就业办发送站内告警消息。
 *
 * 就业办（EMPLOYMENT_ADMIN）全员接收；尊重接收方站内通知偏好（notifyInApp=false 跳过）；
 * 告警写失败只记日志，不阻断抓取主流程（失败本身已落 crawl_logs，可追溯）。
 */
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class CrawlAlertService {
  private readonly logger = new Logger(CrawlAlertService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 抓取失败告警：站内消息通知全部在职就业办管理员 */
  async notifyCrawlFailure(input: {
    sourceId: string | null;
    sourceName: string | null;
    logId: string;
    errorMessage: string;
  }): Promise<void> {
    try {
      const admins = await this.prisma.user.findMany({
        where: { role: 'EMPLOYMENT_ADMIN', status: 'ACTIVE', notifyInApp: true },
        select: { id: true },
      });
      if (admins.length === 0) {
        this.logger.warn('无在职就业办管理员可接收抓取失败告警');
        return;
      }

      const sourceLabel = input.sourceName ?? (input.sourceId ? `#${input.sourceId}` : '未知来源');
      await this.prisma.notification.createMany({
        data: admins.map((admin) => ({
          userId: admin.id,
          type: 'SYSTEM',
          channel: 'IN_APP',
          title: `抓取失败告警：${sourceLabel}`,
          content: `抓取源「${sourceLabel}」本轮抓取失败：${input.errorMessage}。已保留上一版岗位数据（不覆盖），请查看抓取日志排查。`,
          link: '/admin/crawl-logs',
          metadata: {
            sourceId: input.sourceId,
            logId: input.logId,
            errorMessage: input.errorMessage,
          } as Prisma.InputJsonValue,
          deliveryStatus: 'SENT',
          sentAt: new Date(),
        })),
      });
    } catch (err) {
      this.logger.warn(
        `写抓取失败告警失败（logId=${input.logId}）：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
