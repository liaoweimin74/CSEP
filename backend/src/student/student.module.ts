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
import { GraduationMatchService } from './graduation-match.service';
import { StudentMatchMailer } from './student-match.mailer';
import { StudentMatchMetricsService } from './student-match.metrics.service';
import { StudentMatchScheduler } from './student-match.scheduler';
import { StudentMatchQueueService } from './student-match.queue';

/**
 * StudentModule（T04 注册认证 + T06 结构化简历 + T07 隐私设置 + T17 年级与匹配开关）。
 *
 * 路由：
 *  - POST /api/students/register/code（公开）：发送校内邮箱验证码
 *  - POST /api/students/register（公开）：提交注册 → 待审核（注册 DTO 增必填 gradeStage）
 *  - GET  /api/students/review/list（就业办）：审核列表
 *  - POST /api/students/review/:userId/approve | reject（就业办）：通过/驳回（通过后惰性兜底自动开启）
 *  - /api/students/me/resume/**（STUDENT）：结构化简历七组字段 + 附件（T06，见 resume.controller.ts；
 *    basicInfo 增 gradeStage，新增 GET /students/me/resume/basic-info 轻量回显）
 *  - /api/students/me/privacy/**（STUDENT）：隐私档位三档 + 数据授权与撤回（T07，见 privacy.controller.ts）
 *  - GET  /api/students/me/match-status（STUDENT）：匹配开关状态（T17 API-4，触发惰性兜底）
 *  - PUT  /api/students/me/match-enabled（STUDENT）：手动开启/关闭匹配开关（T17 API-5）
 *
 * T13 接线：导入 MatchQueueModule，简历/隐私/审核/开关变更经触发钩子发 match.calculate 任务。
 * F12-04/T17 归并（本合并）：毕业学年自动开启统一由 T17 GraduationMatchService 承接
 * （eventKey 幂等账本 + Student 行 CAS + opt-out 标记 + 站内/邮件事件 + 审计），
 * F12-04 的 match-auto.service / match-auto-scheduler.service / match-auto-notification.service
 * 与 match-auto.rules 已删除（与 T17 功能重复，见 T17-F2-08-实现说明.md）。
 *
 * T17 接线（REV-5 方向 ①）：
 *  - GraduationMatchService：自动开启状态机（eventKey 幂等账本 + Student 行 CAS + 通知/审计），
 *    定时扫描 / 惰性兜底 / 回填脚本共用；
 *  - StudentMatchQueueService：独立最小队列 csep.student-match（repeatable 每日 01:00，
 *    学年时区），Worker concurrency=1 仅调 StudentMatchScheduler.runDailyScan；
 *  - StudentMatchScheduler：游标分页 + system_configs 断点续跑 + Advisory 锁（Lua compare-and-del）
 *    + 背压转 deferred 补偿（OBS-1/OBS-2 指标经 StudentMatchMetricsService）；
 *  - StudentMatchMailer：毕业学年自动开启邮件事件行真实投递（SMTP 未配置保留 PENDING 账本）。
 */
@Module({
  imports: [EnterpriseModule, MatchQueueModule, NotificationModule],
  controllers: [StudentController, ResumeController, PrivacyController],
  providers: [
    StudentService,
    ResumeService,
    PrivacyService,
    GraduationMatchService,
    StudentMatchMailer,
    StudentMatchMetricsService,
    StudentMatchScheduler,
    StudentMatchQueueService,
  ],
  exports: [StudentService, ResumeService, PrivacyService, GraduationMatchService],
})
export class StudentModule {}
