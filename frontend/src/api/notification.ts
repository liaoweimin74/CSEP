/**
 * 站内消息中心相关类型（对应后端 F9-01 /notifications 路由）：
 * 通知列表（类型/已读状态筛选 + 分页）、未读数、已读/全部已读、删除。
 * 通知类型与 Prisma NotificationType 枚举一致：系统 / 审核 / 匹配 / 投递。
 */

/** 通知类型 */
export type NotificationType = "SYSTEM" | "AUDIT" | "MATCH" | "APPLICATION";

/** 通知类型 → 展示文案/颜色（与原型 P60 类型图标一致） */
export const NOTIFICATION_TYPE_META: Record<
  NotificationType,
  { label: string; color: string }
> = {
  SYSTEM: { label: "系统", color: "default" },
  AUDIT: { label: "审核", color: "blue" },
  MATCH: { label: "匹配", color: "green" },
  APPLICATION: { label: "投递", color: "gold" },
};

export function notificationTypeLabel(type: string): string {
  return NOTIFICATION_TYPE_META[type as NotificationType]?.label ?? type;
}

/** 列表条目（P60 消息列表行：类型、标题、内容、时间、已读状态） */
export interface NotificationItem {
  id: string;
  type: NotificationType;
  channel: string;
  title: string;
  content: string;
  /** 站内跳转链接（如 /jobs/{id}、/student/applications），可空 */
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
  /** 全量未读数（不受当前筛选影响） */
  unreadCount: number;
  items: NotificationItem[];
}

export interface NotificationQuery {
  /** 按类型筛选（不传 = 全部） */
  type?: NotificationType;
  /** 按已读状态筛选（不传 = 全部） */
  read?: boolean;
  page?: number;
  pageSize?: number;
}

/** 通知偏好（F9-04 / P60 通知偏好设置区） */
export interface NotificationPreferences {
  /** 站内消息接收开关 */
  notifyInApp: boolean;
  /** 邮件提醒开关（需已绑定邮箱） */
  notifyEmail: boolean;
  /** 短信提醒开关（需已绑定手机号） */
  notifySms: boolean;
  /** 营销类消息订阅（需单独明示授权） */
  marketingOptIn: boolean;
  marketingOptInAt: string | null;
  /** 是否已绑定邮箱（未绑定时邮件通道无法送达） */
  emailBound: boolean;
  /** 是否已绑定手机号（未绑定时短信通道无法送达） */
  phoneBound: boolean;
  updatedAt: string;
}

/** 通知偏好更新（只传需要修改的字段） */
export type NotificationPreferencesUpdate = Partial<
  Pick<NotificationPreferences, "notifyInApp" | "notifyEmail" | "notifySms" | "marketingOptIn">
>;

// ---------------------------------------------------------------------------
// API 调用
// ---------------------------------------------------------------------------

import { api } from "./client";

export const notificationApi = {
  /** 我的通知列表（类型/已读状态筛选 + 分页 + 未读数，P60） */
  list: (params: NotificationQuery) =>
    api.get<NotificationList>("/notifications", { params }),

  /** 未读通知数（顶栏角标） */
  unreadCount: () => api.get<{ count: number }>("/notifications/unread-count"),

  /** 标记单条已读 */
  markRead: (id: string) =>
    api.post<{ id: string; isRead: true; readAt: string | null }>(
      `/notifications/${id}/read`,
    ),

  /** 全部已读（返回本次标记的条数） */
  markAllRead: () => api.post<{ updated: number }>("/notifications/read-all"),

  /** 删除单条通知 */
  remove: (id: string) => api.delete<{ id: string }>(`/notifications/${id}`),

  /** 读取通知偏好（F9-04：站内/邮件/短信开关 + 营销订阅） */
  getPreferences: () => api.get<NotificationPreferences>("/notifications/preferences"),

  /** 保存通知偏好（只更新传入字段；保存即时生效；营销订阅需单独明示授权） */
  updatePreferences: (data: NotificationPreferencesUpdate) =>
    api.put<NotificationPreferences>("/notifications/preferences", data),
};
