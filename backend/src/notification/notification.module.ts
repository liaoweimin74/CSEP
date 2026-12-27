import { Module } from '@nestjs/common';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import { NotificationDispatchService } from './notification-dispatch.service';
import { NotificationEmailSender } from './channels/notification-email.sender';
import { NotificationSmsSender } from './channels/notification-sms.sender';

/**
 * NotificationModule（F9 通知中心：F9-01 查询/已读/删除 + F9-02/03 关键事件分发与邮件/短信通道）。
 *
 * 路由（前缀 /api/notifications）：
 *  - GET    /notifications               我的通知列表（类型/已读状态筛选 + 分页 + 未读数）
 *  - GET    /notifications/unread-count  未读数（顶栏角标）
 *  - GET    /notifications/preferences   通知偏好读取（F9-04：站内/邮件/短信 + 营销订阅）
 *  - PUT    /notifications/preferences   通知偏好保存（F9-04，保存即时生效）
 *  - POST   /notifications/read-all      全部已读
 *  - POST   /notifications/:id/read      标记单条已读
 *  - DELETE /notifications/:id           删除单条通知
 *
 * 全部登录用户可用（P60 为公共页面）；数据范围严格限定接收方本人。
 * 依赖：PrismaService（notifications 表）、ConfigService（SMTP/短信网关配置）。
 * 写入侧：NotificationDispatchService（F9-02/03）按接收方偏好分发站内/邮件/短信三渠道；
 * 投递状态变更（ApplicationNotificationService）与审核结果（学生/企业/岗位审核）
 * 等关键事件经该分发服务发送。
 */
@Module({
  controllers: [NotificationController],
  providers: [
    NotificationService,
    NotificationDispatchService,
    NotificationEmailSender,
    NotificationSmsSender,
  ],
  exports: [NotificationDispatchService],
})
export class NotificationModule {}
