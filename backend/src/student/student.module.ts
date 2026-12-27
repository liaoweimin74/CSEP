import { Module } from '@nestjs/common';
import { EnterpriseModule } from '../enterprise/enterprise.module';
import { MatchQueueModule } from '../match/queue/match-queue.module';
import { NotificationModule } from '../notification/notification.module';
import { StudentController } from './student.controller';
import { StudentService } from './student.service';
import { ResumeController } from './resume.controller';
import { ResumeService } from './resume.service';
import { PrivacyController } from './privacy.controller';
import { PrivacyService } from './privacy.service';
import { MatchAutoSchedulerService } from './match-auto-scheduler.service';
import { MatchAutoService } from './match-auto.service';
import { MatchAutoNotificationService } from './match-auto-notification.service';

/**
 * StudentModule（T04 注册认证 + T06 结构化简历 + T07 隐私设置）。
 *
 * 路由：
 *  - POST /api/students/register/code（公开）：发送校内邮箱验证码
 *  - POST /api/students/register（公开）：提交注册 → 待审核
 *  - GET  /api/students/review/list（就业办）：审核列表
 *  - POST /api/students/review/:userId/approve | reject（就业办）：通过/驳回
 *  - /api/students/me/resume/**（STUDENT）：结构化简历七组字段 + 附件（T06，见 resume.controller.ts）
 *  - /api/students/me/privacy/**（STUDENT）：隐私档位三档 + 数据授权与撤回（T07，见 privacy.controller.ts）
 *
 * T13 接线：导入 MatchQueueModule，简历/隐私/审核变更经触发钩子发 match.calculate 任务。
 * F12-04 接线：MatchAutoService（毕业学年自动开启匹配）+ MatchAutoSchedulerService
 * （每日心跳）+ MatchAutoNotificationService（站内通知，F9 通知中心）。
 * 接线提示（协调会话执行）：在 AppModule imports 中加入 StudentModule。
 */
@Module({
  imports: [EnterpriseModule, MatchQueueModule, NotificationModule],
  controllers: [StudentController, ResumeController, PrivacyController],
  providers: [
    StudentService,
    ResumeService,
    PrivacyService,
    MatchAutoService,
    MatchAutoSchedulerService,
    MatchAutoNotificationService,
  ],
  exports: [StudentService, ResumeService, PrivacyService, MatchAutoService],
})
export class StudentModule {}
