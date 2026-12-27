import { Module } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsProfileController } from './analytics-profile.controller';
import { TrendReportController } from './analytics-report.controller';
import { AnalyticsService } from './analytics.service';
import { AnalyticsStatService } from './analytics-stat.service';
import { AnalyticsProfileService } from './analytics-profile.service';
import { AnalyticsReportService } from './analytics-report.service';
import { AnalyticsExportService } from './analytics-export.service';
import { AnalyticsAuditService } from './analytics-audit.service';
import { AiSummaryService } from './ai-summary.service';

/**
 * F11 就业数据分析（v1.1 新增；画像 v1.3 新增）：
 * - F11-01~04 历届就业数据导入与管理（模板/批量导入/手工补录/记录管理）；
 * - F11-05~07 学生就业分析 / 企业岗位需求分析 / Excel·PDF 双导出；
 * - F11-08~09 就业趋势报告生成与发布管理（AI 摘要 + 降级 + 站内推送）；
 * - F11-10~11 学生/企业个体画像（统计模块 + AI 摘要缓存 + 指导记录/合作备注 + PDF）。
 */
@Module({
  controllers: [AnalyticsController, AnalyticsProfileController, TrendReportController],
  providers: [
    AnalyticsService,
    AnalyticsStatService,
    AnalyticsProfileService,
    AnalyticsReportService,
    AnalyticsExportService,
    AnalyticsAuditService,
    AiSummaryService,
  ],
})
export class AnalyticsModule {}
