import { Module } from '@nestjs/common';
import { MatchQueryService } from '../match/match-query.service';
import { PrismaService } from '../prisma/prisma.service';
import { GuidanceController } from './guidance.controller';
import { GuidanceService } from './guidance.service';
import { GuidanceAiService } from './guidance-ai.service';

/**
 * GuidanceModule：F2-11 / P15 求职指导。
 * 当前 T19 AI 服务未接入，采用规则模板兜底；匹配明细复用 T14 查询服务，
 * 避免重复实现打分/隐私/展示口径。
 *
 * 接线提示（协调会话执行）：在 AppModule imports 中加入 GuidanceModule。
 */
@Module({
  controllers: [GuidanceController],
  providers: [GuidanceService, GuidanceAiService, MatchQueryService, PrismaService],
  exports: [GuidanceService],
})
export class GuidanceModule {}
