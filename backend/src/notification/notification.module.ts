import { Module } from '@nestjs/common';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';

/**
 * NotificationModule（F9-01 站内消息中心：通知查询 / 已读 / 删除）。
 *
 * 路由（前缀 /api/notifications）：
 *  - GET    /notifications               我的通知列表（类型/已读状态筛选 + 分页 + 未读数）
 *  - GET    /notifications/unread-count  未读数（顶栏角标）
 *  - POST   /notifications/read-all      全部已读
 *  - POST   /notifications/:id/read      标记单条已读
 *  - DELETE /notifications/:id           删除单条通知
 *
 * 全部登录用户可用（P60 为公共页面）；数据范围严格限定接收方本人。
 * 依赖：PrismaService（notifications 表）。
 * 写入侧：投递状态变更事件由 ApplicationNotificationService 写通知；
 * 邮件/短信网关（F9-02/03）与通知偏好设置（F9-04）由后续任务接入。
 */
@Module({
  controllers: [NotificationController],
  providers: [NotificationService],
})
export class NotificationModule {}
