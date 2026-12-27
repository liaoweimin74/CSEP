import { Module } from '@nestjs/common';
import { EnterpriseModule } from '../enterprise/enterprise.module';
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
 *  - PrismaService（applications / notifications / audit_logs）；
 *  - 状态通知事件写 notifications（type=APPLICATION），邮件/短信网关由后续任务统一接入。
 *
 * 接线提示（协调会话执行）：在 AppModule imports 中加入 ApplicationModule。
 */
@Module({
  imports: [EnterpriseModule],
  controllers: [ApplicationController],
  providers: [ApplicationService, ApplicationNotificationService],
  exports: [ApplicationService],
})
export class ApplicationModule {}
