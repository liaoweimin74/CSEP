import { Module } from '@nestjs/common';
import { EnterpriseModule } from '../enterprise/enterprise.module';
import { NotificationModule } from '../notification/notification.module';
import { ApplicationController } from './application.controller';
import { ApplicationService } from './application.service';
import { ApplicationNotificationService } from './application-notification.service';

/**
 * ApplicationModule（T15 投递闭环：一键投递 / 学生投递管理 / 企业候选人管理）。
 *
 * 路由（前缀 /api/applications）：
 *  - POST /applications                     一键投递（STUDENT）
 *  - POST /applications/attachment/upload   投递附件上传（STUDENT）
 *  - GET  /applications/mine[/...]          学生投递列表/详情/按钮态/撤销（STUDENT）
 *  - GET  /applications/enterprise[/...]    候选人列表/详情/备注/状态变更（ENTERPRISE）
 *
 * 依赖：
 *  - EnterpriseModule 的 MinioStorageService（投递附件对象存储，复用 T05 基础设施）；
 *  - NotificationModule 的 NotificationDispatchService（F9-02/03 关键事件分发：
 *    状态通知按接收方偏好分发站内/邮件/短信三渠道）；
 *  - PrismaService（applications / audit_logs）。
 *
 * 接线提示（协调会话执行）：在 AppModule imports 中加入 ApplicationModule。
 */
@Module({
  imports: [EnterpriseModule, NotificationModule],
  controllers: [ApplicationController],
  providers: [ApplicationService, ApplicationNotificationService],
  exports: [ApplicationService],
})
export class ApplicationModule {}
