/**
 * T12 匹配 AI 语义 · 语义打分服务（模块编排层）
 *
 * 职责（F6-1 AI 语义 2 维，得分传入 T11 computeMatchScore 的 options.semantic）：
 * 1. 组装学生（求职方向/项目经历）与岗位（标题+职责+技能标签）文本；
 * 2. 调 EmbeddingService 向量化（缓存复用）+ pgvector 向量检索取相近岗位/相似度；
 * 3. embedding 不可用或调用失败 → 规则分兜底（降级可观测：degraded/降级原因入明细）；
 * 4. 输出两个语义维度得分 + 逐维明细（写入 match_results.dimension_reasons）。
 *
 * pgvector 说明：Prisma 不支持 vector 类型查询，向量写入/检索走 $executeRaw/$queryRaw
 * （::vector 转型，与迁移 §9 HNSW cosine 索引一致）。
 */
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { EmbeddingError, EmbeddingService, EMBEDDING_DIMENSION } from './embedding.service';
import {
  computeSemanticScores,
  cosineSimilarity,
  cosineToScore,
  fallbackDirectionScore,
  fallbackExperienceScore,
} from './semantic-score';
import type { SemanticDimensionScore, SemanticScoreInput } from './semantic-score';

/** 学生语义文本输入（由调用方从 students 行组装，JSONB 字段结构见 resume.service.ts） */
export interface StudentSemanticInput {
  /** 求职意向（expected_job_direction，可空） */
  expectedJobDirection: string | null | undefined;
  /** 个人简介（summary，可空） */
  summary: string | null | undefined;
  /** 技能名列表（skills[].name） */
  skills: string[];
  /** 项目/实习：[{name, role, type?, description, ...}]（students.projects JSONB） */
  projects: Array<{ name?: string | null; role?: string | null; description?: string | null }>;
}

/** 岗位语义文本输入（jobs 行字段） */
export interface JobSemanticInput {
  title: string;
  description: string;
  skillTags: string[];
}

/** 两个语义维度得分 + 可解释明细（对应 T11 SemanticScoresInput 的扩展） */
export interface SemanticScoreResult {
  directionSemantic: number;
  experienceSemantic: number;
  /** 逐维可解释明细（score/cosine/来源） */
  details: {
    direction: SemanticDimensionScore;
    experience: SemanticDimensionScore;
    /** 本轮语义打分是否走了降级（规则分兜底） */
    degraded: boolean;
    /** 降级原因（degraded=false 时为 null） */
    degradeReason: string | null;
    /** 向量化所用模型（降级为 null） */
    model: string | null;
  };
}

/** pgvector 检索行（岗位向量相似度检索） */
interface JobVectorRow {
  id: string;
  title: string;
  similarity: number;
}

/** 文本清洗：JSONB 字段拼接为 embedding 输入文本（去空白、截断到安全长度） */
const MAX_TEXT_LENGTH = 8000;

function joinTexts(...parts: Array<string | null | undefined>): string {
  const text = parts
    .map((p) => p?.trim() ?? '')
    .filter((p) => p.length > 0)
    .join('\n');
  return text.slice(0, MAX_TEXT_LENGTH);
}

/** 学生求职方向文本（方向语义维度：求职方向/岗位名称 vs 岗位职责） */
export function buildDirectionText(student: StudentSemanticInput): string {
  return joinTexts(student.expectedJobDirection, student.summary, student.skills.join('、'));
}

/** 学生经历文本（经历相关度维度：项目/实习 vs 岗位职责） */
export function buildExperienceText(student: StudentSemanticInput): string {
  return joinTexts(...student.projects.map((p) => joinTexts(p.name, p.role, p.description) || ''));
}

/** 岗位文本（标题 + 职责要求 + 技能标签，与 jobs.embedding 口径一致） */
export function buildJobText(job: JobSemanticInput): string {
  return joinTexts(job.title, job.description, job.skillTags.join('、'));
}

/** float[] → pgvector 字面量（'[1,2,3]'），非法值置 0 保证可转型 */
export function toPgVectorLiteral(vector: number[]): string {
  if (vector.length !== EMBEDDING_DIMENSION) {
    throw new EmbeddingError(`向量维度不符（期望 ${EMBEDDING_DIMENSION}，实际 ${vector.length}）`);
  }
  return `[${vector.map((n) => (Number.isFinite(n) ? n : 0)).join(',')}]`;
}

@Injectable()
export class SemanticMatchService {
  private readonly logger = new Logger(SemanticMatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embedding: EmbeddingService,
  ) {}

  /**
   * 计算学生 × 岗位的两个语义维度得分（永不抛异常——AI 失败一律降级规则分）：
   * - embedding 可用且调用成功 → cosine 相似度得分；
   * - embedding 不可用/失败/维度不符 → 规则分兜底，degraded=true 标注原因。
   */
  async scoreStudentJob(
    student: StudentSemanticInput,
    job: JobSemanticInput,
  ): Promise<SemanticScoreResult> {
    const directionText = buildDirectionText(student);
    const experienceText = buildExperienceText(student);
    const jobText = buildJobText(job);

    if (!jobText) {
      return this.fallbackBoth('岗位文本为空，跳过向量化', student, '');
    }
    if (!this.embedding.available) {
      return this.fallbackBoth('EMBEDDING_API_KEY 未配置，语义维度降级规则分', student, jobText);
    }

    try {
      const [directionVector, experienceVector, jobVector] = await this.embedding.embed([
        directionText || ' ',
        experienceText || ' ',
        jobText,
      ]);

      const input: SemanticScoreInput = {
        directionVector,
        experienceVector,
        jobVector,
      };
      const scored = computeSemanticScores(input);

      // 方向语义文本为空时该向量无语义意义，走兜底而不是伪相似度
      const direction: SemanticDimensionScore = directionText
        ? scored.directionSemantic
        : { score: fallbackDirectionScore('', jobText), cosine: null, source: 'fallback' };
      const experience: SemanticDimensionScore = experienceText
        ? scored.experienceSemantic
        : { score: fallbackExperienceScore(false), cosine: null, source: 'fallback' };

      return {
        directionSemantic: direction.score,
        experienceSemantic: experience.score,
        details: {
          direction,
          experience,
          degraded: false,
          degradeReason: null,
          model: this.embedding.model,
        },
      };
    } catch (error) {
      const reason = error instanceof EmbeddingError ? error.message : String(error);
      this.logger.warn(`语义打分降级（规则分兜底）：${reason}`);
      return this.fallbackBoth(reason, student, jobText);
    }
  }

  /**
   * 写入/更新学生向量（students.intention_embedding / experience_embedding）。
   * 向量长度不符抛 EmbeddingError（调用方决定降级路径）。
   */
  async saveStudentEmbedding(
    studentId: string,
    directionVector: number[],
    experienceVector: number[],
    model: string,
  ): Promise<void> {
    await this.prisma.$executeRawUnsafe(
      `UPDATE "students" SET "intention_embedding" = $1::vector, "experience_embedding" = $2::vector,
        "embedding_model" = $3, "embedding_updated_at" = NOW()
       WHERE "id" = $4::uuid`,
      toPgVectorLiteral(directionVector),
      toPgVectorLiteral(experienceVector),
      model,
      studentId,
    );
  }

  /**
   * 写入/更新岗位向量（jobs.embedding）。
   */
  async saveJobEmbedding(jobId: string, vector: number[], model: string): Promise<void> {
    await this.prisma.$executeRawUnsafe(
      `UPDATE "jobs" SET "embedding" = $1::vector, "embedding_model" = $2,
        "embedding_updated_at" = NOW()
       WHERE "id" = $3::uuid`,
      toPgVectorLiteral(vector),
      model,
      jobId,
    );
  }

  /**
   * 向量检索：取与给定学生意向向量余弦最相近的已发布岗位（pgvector HNSW）。
   * 返回按相似度降序的岗位列表（similarity ∈ [0,1]，1 - cosine_distance）。
   * 查询失败（如列空/数据库异常）返回空数组——检索是优化路径，不阻塞打分。
   */
  async searchJobsByIntention(
    intentionVector: number[],
    limit = 10,
  ): Promise<Array<{ id: string; title: string; similarity: number }>> {
    try {
      const rows = await this.prisma.$queryRaw<JobVectorRow[]>`
        SELECT "id", "title",
               1 - ("embedding" <=> ${toPgVectorLiteral(intentionVector)}::vector) AS "similarity"
        FROM "jobs"
        WHERE "embedding" IS NOT NULL AND "status" = 'PUBLISHED'
        ORDER BY "embedding" <=> ${toPgVectorLiteral(intentionVector)}::vector
        LIMIT ${limit}`;
      return rows.map((r) => ({ id: r.id, title: r.title, similarity: Number(r.similarity) }));
    } catch (error) {
      this.logger.warn(
        `pgvector 岗位检索失败（返回空结果）：${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
  }

  /** 与岗位向量直接比对的单对相似度（供缓存外复算/校验，非法输入返回 null） */
  similarityToJob(vector: number[], jobVector: number[]): number | null {
    const cosine = cosineSimilarity(vector, jobVector);
    return cosine != null ? cosineToScore(cosine) : null;
  }

  /** 双维度规则分兜底（jobText 供方向维度的字符交集兜底判定） */
  private fallbackBoth(
    reason: string,
    student: StudentSemanticInput,
    jobText: string,
  ): SemanticScoreResult {
    const direction = {
      score: fallbackDirectionScore(buildDirectionText(student), jobText),
      cosine: null,
      source: 'fallback' as const,
    };
    const experience = {
      score: fallbackExperienceScore(student.projects.length > 0),
      cosine: null,
      source: 'fallback' as const,
    };
    return {
      directionSemantic: direction.score,
      experienceSemantic: experience.score,
      details: {
        direction,
        experience,
        degraded: true,
        degradeReason: reason,
        model: null,
      },
    };
  }
}
