import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationListQueryDto } from './dto/notification.dto';

/**
 * 通知查询侧（F9-01 站内消息中心 / 原型 P60）：
 * - 通知列表：仅本人（接收方）可见，类型/已读状态筛选 + 分页，时间倒序；
 * - 未读数：顶栏角标与列表 Tab 展示用；
 * - 已读 / 全部已读 / 删除：只作用于接收方自己的通知。
 *
 * 写入侧（投递状态变更 → 站内通知）由 ApplicationNotificationService 实现；
 * 邮件 / 短信渠道由通知网关任务（F9-02/03）统一实现，本服务只做查询与已读管理。
 */

/** 通知列表条目（P60 消息列表行：类型图标、标题、内容、时间、已读状态） */
export interface NotificationItem {
  id: string;
  type: 'SYSTEM' | 'AUDIT' | 'MATCH' | 'APPLICATION';
  channel: string;
  title: string;
  content: string;
  link: string | null;
  metadata: Record<string, unknown> | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  total: number;
  page: number;
  pageSize: number;
  unreadCount: number;
  items: NotificationItem[];
}

const NOTIFICATION_SELECT = {
  id: true,
  type: true,
  channel: true,
  title: true,
  content: true,
  link: true,
  metadata: true,
  isRead: true,
  readAt: true,
  createdAt: true,
} satisfies Prisma.NotificationSelect;

@Injectable()
export class NotificationService {
  constructor(private readonly prisma: PrismaService) {}

  /** 我的通知列表（P60：类型/已读状态 Tab 筛选 + 分页，时间倒序；附未读数） */
  async list(userId: string, query: NotificationListQueryDto): Promise<NotificationList> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(query.type ? { type: query.type } : {}),
      ...(query.read === undefined ? {} : { isRead: query.read }),
    };
    const [total, unreadCount, rows] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId, isRead: false } }),
      this.prisma.notification.findMany({
        where,
        select: NOTIFICATION_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      unreadCount,
      items: rows.map((row) => this.toItem(row)),
    };
  }

  /** 未读数（顶栏角标 / Tab 提示） */
  async unreadCount(userId: string): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({
      where: { userId, isRead: false },
    });
    return { count };
  }

  /** 标记单条已读（接收方本人） */
  async markRead(
    userId: string,
    id: string,
  ): Promise<{ id: string; isRead: true; readAt: string | null }> {
    const row = await this.prisma.notification.findFirst({
      where: { id, userId },
      select: { id: true, isRead: true, readAt: true },
    });
    if (!row) {
      throw new NotFoundException('通知不存在');
    }
    if (row.isRead) {
      return { id: row.id, isRead: true, readAt: row.readAt?.toISOString() ?? null };
    }
    const readAt = new Date();
    await this.prisma.notification.update({
      where: { id: row.id },
      data: { isRead: true, readAt },
    });
    return { id: row.id, isRead: true, readAt: readAt.toISOString() };
  }

  /** 全部已读（接收方本人；返回本次标记条数） */
  async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { updated: result.count };
  }

  /** 删除单条通知（接收方本人） */
  async remove(userId: string, id: string): Promise<{ id: string }> {
    const result = await this.prisma.notification.deleteMany({
      where: { id, userId },
    });
    if (result.count === 0) {
      throw new NotFoundException('通知不存在');
    }
    return { id };
  }

  private toItem(
    row: Prisma.NotificationGetPayload<{ select: typeof NOTIFICATION_SELECT }>,
  ): NotificationItem {
    return {
      id: row.id,
      type: row.type,
      channel: row.channel,
      title: row.title,
      content: row.content,
      link: row.link,
      metadata: (row.metadata as Record<string, unknown> | null) ?? null,
      isRead: row.isRead,
      readAt: row.readAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
