import { Module } from '@nestjs/common';
import { MatchQueueModule } from '../match/queue/match-queue.module';
import { NotificationModule } from '../notification/notification.module';
import { JobController } from './job.controller';
import { JobService } from './job.service';

/**
 * JobModule（T09 岗位全流程）：
 * - 企业发布岗位（草稿/提交审核）、编辑、上下架（P22/P23，F3-02~04）
 * - 就业办岗位审核（通过入库 / 驳回理由，P43，F8-04；关键事件通知叠加邮件/短信 → NotificationModule）
 * - 岗位库统一列表与详情（手工+抓取、来源标注、组合筛选，P30，F4-01~04）
 *
 * 导出 JobService 供后续任务复用（T10 搜索详情、T11 匹配引擎取岗位字段等）。
 * T13 接线：导入 MatchQueueModule，岗位变更/懒惰过期经触发钩子发匹配任务。
 */
@Module({
  imports: [MatchQueueModule, NotificationModule],
  controllers: [JobController],
  providers: [JobService],
  exports: [JobService],
})
export class JobModule {}
