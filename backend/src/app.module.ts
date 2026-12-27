import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { TerminusModule } from '@nestjs/terminus';
import appConfig from './config/app.config';
import { AppController } from './app.controller';
import { HealthController } from './health/health.controller';
import { AuthModule } from './auth/auth.module';
import { UserModule } from './user/user.module';
import { JwtRolesGuard } from './auth/jwt-roles.guard';
import { StudentModule } from './student/student.module';
import { EnterpriseModule } from './enterprise/enterprise.module';
import { JobModule } from './job/job.module';
import { MatchModule } from './match/match.module';
import { ApplicationModule } from './application/application.module';
import { CrawlModule } from './crawl/crawl.module';
import { DashboardModule } from './dashboard/dashboard.module';
// F11：就业数据分析（历届数据导入管理 / 学生·企业分析 / 趋势报告 / 个体画像）
import { AnalyticsModule } from './analytics/analytics.module';
// F10-04：数据备份恢复（备份列表/立即备份/下载/恢复 + 每日自动备份，仅系统管理员）
import { BackupModule } from './backup/backup.module';
// F9-01：站内消息中心（通知查询/已读/删除，P60）
import { NotificationModule } from './notification/notification.module';
// F10：系统管理（F10-01 账号权限管理 P50 / F10-02 系统配置 / F10-03 操作日志审计）
import { SystemModule } from './system/system.module';
// F13：培训课程管理（P49 课程发布/分类字典/兴趣统计 + P18 学生课程中心）
import { CourseModule } from './course/course.module';
// F12：全员就业指导（P17 就业指导中心 + F12-02 课程/资料推荐）
import { CareerCenterModule } from './career-center/career-center.module';
// F14：学生 AI 求职助手（P19 悬浮球：对话 / 会话管理 / 风控限额）
import { AssistantModule } from './assistant/assistant.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
      cache: true,
    }),
    TerminusModule.forRoot(),
    AuthModule,
    UserModule,
    StudentModule,
    EnterpriseModule,
    JobModule,
    // T11：匹配规则引擎（权重配置接口 + 纯函数打分模块）
    MatchModule,
    // T15：投递闭环（一键投递 / 学生投递管理 / 企业候选人管理 / 状态通知事件）
    ApplicationModule,
    // F5：抓取引擎（抓取源管理/合规校验/定时抓取/结构化解析/人工核对/去重/失败告警/日志）
    CrawlModule,
    // T16：F8-01 数据看板（P40 指标卡 + 图表 + 近期动态）
    DashboardModule,
    // F11：就业数据分析（P46/P47/P48 + P41a/P42a 画像抽屉）
    AnalyticsModule,
    // F10-04：数据备份恢复（P52 备份列表/立即备份/下载/恢复 + 每日自动备份）
    BackupModule,
    // F9-01：站内消息中心（通知查询/已读/删除，P60）
    NotificationModule,
    // F10：系统管理（F10-01 账号列表/新建/禁用启用/角色修改，F10-02 系统配置，F10-03 日志审计，系统管理员专属）
    SystemModule,
    // F13：培训课程管理（P49 课程管理/兴趣统计 + P18 学生课程中心）
    CourseModule,
    // F12：就业指导中心（P17 分年级指导 + 课程/资料推荐）
    CareerCenterModule,
    // F14：学生 AI 求职助手（P19 悬浮球，仅学生端可用）
    AssistantModule,
  ],
  controllers: [AppController, HealthController],
  providers: [
    // 全局守卫：默认所有接口需要登录，公开接口用 @Public() 放行
    { provide: APP_GUARD, useClass: JwtRolesGuard },
  ],
})
export class AppModule {}
