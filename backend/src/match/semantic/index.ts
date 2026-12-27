/**
 * T12 匹配 AI 语义模块统一出口（供 T13 异步匹配任务复用）：
 * - EmbeddingService：大模型 embedding API 客户端（重试/缓存/维度校验）；
 * - SemanticMatchService：语义打分编排（向量化 + pgvector 检索 + 降级兜底）；
 * - semantic-score：余弦相似度 → 0-100 得分纯函数；
 * - MatchModule 导出 SemanticMatchService/EmbeddingService。
 */
export * from './semantic-score';
export { EmbeddingService, EmbeddingError, EMBEDDING_DIMENSION } from './embedding.service';
export type { EmbeddingSettings } from './embedding.service';
export {
  SemanticMatchService,
  buildDirectionText,
  buildExperienceText,
  buildJobText,
  toPgVectorLiteral,
} from './semantic-match.service';
export type {
  StudentSemanticInput,
  JobSemanticInput,
  SemanticScoreResult,
} from './semantic-match.service';
