import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationListQueryDto, UpdateNotificationPreferenceDto } from './dto/notification.dto';

/**
 * 通知查询侧（F9-01 站内消息中心 / 原型 P60）：
 * - 通知列表：仅本人（接收方）可见，类型/已读状态筛选 + 分页，时间倒序；
 * - 未读数：顶栏角标与列表 Tab 展示用；
 * - 已读 / 全部已读 / 删除：只作用于接收方自己的通知；
 * - 通知偏好（F9-04）：读取/保存站内·邮件·短信接收开关与营销订阅。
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

/** 通知偏好视图（F9-04 / P60 通知偏好设置区数据契约） */
export interface NotificationPreferenceView {
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifySms: boolean;
  marketingOptIn: boolean;
  marketingOptInAt: string | null;
  /** 是否已绑定邮箱（未绑定时邮件通道无法送达，前端展示提示） */
  emailBound: boolean;
  /** 是否已绑定手机号（未绑定时短信通道无法送达，前端展示提示） */
  phoneBound: boolean;
  updatedAt: string;
}

/** 通知偏好相关的 users 表字段（读取与回显共用） */
const PREFERENCE_SELECT = {
  notifyInApp: true,
  notifyEmail: true,
  notifySms: true,
  marketingOptIn: true,
  marketingOptInAt: true,
  email: true,
  phone: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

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

  // -------------------------------------------------------------------------
  // 通知偏好（F9-04 / P60 通知偏好设置区）
  // -------------------------------------------------------------------------

  /** 读取当前登录用户的通知偏好（全角色可用：学生 / 企业 / 就业办 / 系统管理员） */
  async getPreferences(userId: string): Promise<NotificationPreferenceView> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: PREFERENCE_SELECT,
    });
    if (!user) {
      throw new NotFoundException('当前账号不存在');
    }
    return this.toPreferenceView(user);
  }

  /**
   * 保存通知偏好（只更新传入的字段；保存后即时生效）。
   *
   * 与 F9-02/03 分发判断的一致性：NotificationDispatchService 分发时直接读取
   * users 表的 notifyInApp / notifyEmail / notifySms 字段，本方法更新的正是
   * 同一批字段，因此下一次关键事件分发即按新偏好执行，无需额外同步。
   *
   * 营销类订阅（marketingOptIn）需单独明示授权：授权/撤回写审计日志
   * （privacy.marketing.grant / privacy.marketing.withdraw，与 P12 学生隐私
   * 的营销授权同一 action 口径），撤回时清除授权时间。
   */
  async updatePreferences(
    userId: string,
    dto: UpdateNotificationPreferenceDto,
  ): Promise<NotificationPreferenceView> {
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { ...PREFERENCE_SELECT, name: true, role: true },
    });
    if (!current) {
      throw new NotFoundException('当前账号不存在');
    }

    const data: Prisma.UserUpdateInput = {};
    if (dto.notifyInApp !== undefined) data.notifyInApp = dto.notifyInApp;
    if (dto.notifyEmail !== undefined) data.notifyEmail = dto.notifyEmail;
    if (dto.notifySms !== undefined) data.notifySms = dto.notifySms;
    if (dto.marketingOptIn !== undefined) {
      data.marketingOptIn = dto.marketingOptIn;
      data.marketingOptInAt = dto.marketingOptIn ? new Date() : null;
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.update({ where: { id: userId }, data });
      // 营销订阅变化（授权 / 撤回）写审计日志；纯渠道开关不写
      if (
        dto.marketingOptIn !== undefined &&
        dto.marketingOptIn !== current.marketingOptIn
      ) {
        await tx.auditLog.create({
          data: {
            actorId: userId,
            actorRole: current.role,
            actorName: current.name,
            action: dto.marketingOptIn ? 'privacy.marketing.grant' : 'privacy.marketing.withdraw',
            targetType: 'user',
            targetId: userId,
            result: 'SUCCESS',
            reason: dto.marketingOptIn ? '同意营销类消息订阅' : '撤回营销类消息订阅',
          },
        });
      }
      return row;
    });

    return this.toPreferenceView({ ...current, ...updated });
  }

  private toPreferenceView(
    user: Prisma.UserGetPayload<{ select: typeof PREFERENCE_SELECT }>,
  ): NotificationPreferenceView {
    return {
      notifyInApp: user.notifyInApp,
      notifyEmail: user.notifyEmail,
      notifySms: user.notifySms,
      marketingOptIn: user.marketingOptIn,
      marketingOptInAt: user.marketingOptInAt?.toISOString() ?? null,
      emailBound: Boolean(user.email),
      phoneBound: Boolean(user.phone),
      updatedAt: user.updatedAt.toISOString(),
    };
  }
}
