import { Module } from '@nestjs/common';
import { MatchQueueModule } from '../match/queue/match-queue.module';
import { CrawlAlertService } from './crawl-alert.service';
import { CrawlComplianceService } from './crawl-compliance.service';
import { CrawlController } from './crawl.controller';
import { CrawlEngineService } from './crawl-engine.service';
import { CrawlHttpService } from './crawl-http.service';
import { CrawlLogService } from './crawl-log.service';
import { CrawlReviewService } from './crawl-review.service';
import { CrawlSchedulerService } from './crawl-scheduler.service';
import { CrawlSourceService } from './crawl-source.service';

/**
 * CrawlModule（F5 抓取引擎，F5-01 ~ F5-10）：
 * - CrawlSourceService：抓取源管理（列表/新增编辑/合规校验/启停/手动触发，P45）；
 * - CrawlEngineService：抓取执行编排（结构化解析、去重、低置信度标记、抓取日志）；
 * - CrawlSchedulerService：定时调度（分钟级心跳按各源 cron 表达式触发，F5-05）；
 * - CrawlLogService：抓取日志只读查询（P51，F5-10）；
 * - CrawlReviewService：低置信度人工核对（核对通过后入库，F5-07）；
 * - CrawlComplianceService / CrawlHttpService / CrawlAlertService：合规校验、HTTP 客户端
 *   与失败告警（F5-03 / F5-09）。
 *
 * 复用既有数据模型（crawl_sources / crawl_logs / jobs / notifications / audit_logs），
 * 不新增表；岗位变更经 MatchQueueModule 触发匹配重算。
 */
@Module({
  imports: [MatchQueueModule],
  controllers: [CrawlController],
  providers: [
    CrawlHttpService,
    CrawlComplianceService,
    CrawlAlertService,
    CrawlEngineService,
    CrawlSchedulerService,
    CrawlSourceService,
    CrawlLogService,
    CrawlReviewService,
  ],
})
export class CrawlModule {}
