import { forwardRef, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { StudentModule } from '../student/student.module';
import { MatchController } from './match.controller';
import { MatchQueryController } from './match-query.controller';
import { MatchQueryService } from './match-query.service';
import { MatchService } from './match.service';
import { EmbeddingService } from './semantic/embedding.service';
import { SemanticMatchService } from './semantic/semantic-match.service';
import { MatchQueueModule } from './queue/match-queue.module';

/**
 * MatchModule（F6 匹配引擎）：
 * - match-engine/（T11）：规则打分纯函数（技能/学历专业/地点/薪资 4 维 0-100 打分 +
 *   语义 2 维入参 + 权重模型与校验），无框架依赖，便于单测与 T13 复用；
 * - MatchService（T11）：权重配置读写（system_configs 'match.weights'）+ 审计留痕 +
 *   当前生效权重读取（供 T13 异步匹配任务取权重快照）；
 * - MatchController：P44 权重配置接口（GET/PUT /match/weights，仅就业办），
 *   保存成功后经 MatchQueueService 触发全量重算（F6-08）；
 * - MatchQueryController/MatchQueryService（T14）：匹配结果查询接口——学生端推荐岗位
 *   （GET /match/me/jobs[/:jobId]）与企业端推荐学生（GET /match/jobs/:jobId/students[/:studentId]），
 *   默认匹配度降序、可切换时间/薪资排序，6 维明细与匹配理由直接取自 match_results；
 *   T17 B-1：学生端列表入口注入 GraduationMatchService（惰性兜底自动开启，设计定稿三入口之一）；
 * - semantic/（T12）：EmbeddingService（大模型 embedding API，重试 + 进程内缓存 +
 *   维度校验 + 失败降级）与 SemanticMatchService（两个语义维度打分编排 + pgvector
 *   向量检索，embedding 失败走规则分兜底）；
 * - queue/（T13）：MatchQueueModule——BullMQ 异步匹配流水线（match.calculate /
 *   match.recalculateAll / match.cleanup 任务 + match_results 幂等落库 + 队列监控指标）。
 *
 * T17：导入 StudentModule 以向 MatchQueryService 提供 GraduationMatchService；
 * StudentModule → MatchQueueModule → MatchModule 成环，双方均以 forwardRef 声明。
 */
@Module({
  imports: [forwardRef(() => MatchQueueModule), forwardRef(() => StudentModule)],
  controllers: [MatchController, MatchQueryController],
  providers: [
    MatchService,
    MatchQueryService,
    SemanticMatchService,
    {
      // EmbeddingService 的构造参数为配置对象（接口，运行时无 token），
      // 以工厂从 ConfigService 装配（未配置项回退内置默认，见 fromConfig）
      provide: EmbeddingService,
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig>) =>
        EmbeddingService.fromConfig({
          embeddingApiUrl: config.get<string>('embeddingApiUrl'),
          embeddingApiKey: config.get<string>('embeddingApiKey'),
          embeddingModel: config.get<string>('embeddingModel'),
          embeddingDimension: config.get<number>('embeddingDimension'),
          embeddingTimeoutMs: config.get<number>('embeddingTimeoutMs'),
          embeddingMaxRetries: config.get<number>('embeddingMaxRetries'),
          embeddingCacheSize: config.get<number>('embeddingCacheSize'),
          embeddingCacheTtlMs: config.get<number>('embeddingCacheTtlMs'),
        }),
    },
  ],
  exports: [MatchService, MatchQueryService, EmbeddingService, SemanticMatchService],
})
export class MatchModule {}
