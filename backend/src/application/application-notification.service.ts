import { Injectable } from '@nestjs/common';
import { NotificationDispatchService } from '../notification/notification-dispatch.service';

/**
 * 投递状态通知入口（T15 / F9 通知中心 → F2-5/F3-07 状态变更时通知相关方）。
 *
 * F9-02/03 起由 NotificationDispatchService 统一分发：按接收方偏好
 * （notifyInApp/notifyEmail/notifySms）同时发送站内 + 邮件 + 短信三渠道，
 * 并落 notifications（channel + deliveryStatus）便于追踪；通道未配置时降级记日志不报错。
 * 通知失败不影响投递业务流程（分发服务内部兜底，不抛错）。
 */
@Injectable()
export class ApplicationNotificationService {
  constructor(private readonly dispatch: NotificationDispatchService) {}

  /** 发送一条投递状态事件通知（站内为主，关键事件叠加邮件/短信，渠道由分发服务按偏好决定） */
  async notify(input: {
    userId: string;
    title: string;
    content: string;
    link?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.dispatch.dispatch({
      userId: input.userId,
      type: 'APPLICATION',
      title: input.title,
      content: input.content,
      ...(input.link ? { link: input.link } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}),
    });
  }
}
