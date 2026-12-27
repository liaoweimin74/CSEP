/**
 * T12 匹配 AI 语义 · Embedding 服务（大模型 API 向量化）
 *
 * 设计（技术栈与技术路线 §2.4 / F6-1 AI 语义 2 维）：
 * - OpenAI 兼容 embeddings API（国内通义/DeepSeek 等均兼容该协议），Provider 可配：
 *   EMBEDDING_API_URL（默认 https://api.deepseek.com/v1/embeddings）+ EMBEDDING_API_KEY + EMBEDDING_MODEL；
 * - 输出向量维度须与 pgvector 列一致（students.intention_embedding / jobs.embedding，1536 维），
 *   维度不符视为失败走降级（不落库、不参与相似度计算）；
 * - 失败降级：重试（次数/退避可配）→ 仍失败抛 EmbeddingError，调用方捕获后走规则分兜底，
 *   匹配链路不因 AI API 故障中断；
 * - 调用缓存：进程内 LRU（容量/过期可配）避免同文本重复计费；Redis 迁移由 T13 统一处理。
 */
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import type { AppConfig } from '../../config/app.config';

/** 向量维度（与 prisma schema vector(1536) 列、迁移 §9 HNSW 索引一致） */
export const EMBEDDING_DIMENSION = 1536;

/** embedding 相关配置键（环境变量缺失时优雅降级，不阻塞服务启动） */
export interface EmbeddingSettings {
  apiUrl: string;
  apiKey: string;
  model: string;
  dimension: number;
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
  cacheSize: number;
  cacheTtlMs: number;
}

export class EmbeddingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmbeddingError';
  }
}

/** OpenAI 兼容 embeddings 响应（usage 仅供日志/计费观测） */
interface EmbeddingsApiResponse {
  data?: Array<{ index?: number; embedding?: number[] }>;
  model?: string;
  usage?: { prompt_tokens?: number; total_tokens?: number };
}

const DEFAULT_SETTINGS: EmbeddingSettings = {
  apiUrl: 'https://api.deepseek.com/v1/embeddings',
  apiKey: '',
  model: 'text-embedding-v3',
  dimension: EMBEDDING_DIMENSION,
  timeoutMs: 15000,
  maxRetries: 2,
  retryDelayMs: 500,
  cacheSize: 2000,
  cacheTtlMs: 24 * 60 * 60 * 1000,
};

/** 缓存条目（命中时校验过期） */
interface CacheEntry {
  vector: number[];
  expiresAt: number;
}

/** 简单 LRU（Map 按插入序迭代，get 后重写实现 O(1) 淘汰） */
class LruCache {
  private readonly map = new Map<string, CacheEntry>();

  constructor(private readonly capacity: number) {}

  get(key: string): CacheEntry | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    this.map.delete(key);
    this.map.set(key, entry);
    return entry;
  }

  set(key: string, value: CacheEntry): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.capacity) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
  }

  get size(): number {
    return this.map.size;
  }
}

@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);
  private readonly cache: LruCache;

  constructor(private readonly settings: EmbeddingSettings = DEFAULT_SETTINGS) {
    this.cache = new LruCache(settings.cacheSize);
  }

  static fromConfig(config: Partial<AppConfig> & Record<string, unknown>): EmbeddingService {
    return new EmbeddingService({
      ...DEFAULT_SETTINGS,
      apiUrl: (config.embeddingApiUrl as string) || DEFAULT_SETTINGS.apiUrl,
      apiKey: (config.embeddingApiKey as string) || '',
      model: (config.embeddingModel as string) || DEFAULT_SETTINGS.model,
      dimension: Number(config.embeddingDimension) || DEFAULT_SETTINGS.dimension,
      timeoutMs: Number(config.embeddingTimeoutMs) || DEFAULT_SETTINGS.timeoutMs,
      maxRetries:
        config.embeddingMaxRetries != null
          ? Number(config.embeddingMaxRetries)
          : DEFAULT_SETTINGS.maxRetries,
      cacheSize: Number(config.embeddingCacheSize) || DEFAULT_SETTINGS.cacheSize,
      cacheTtlMs: Number(config.embeddingCacheTtlMs) || DEFAULT_SETTINGS.cacheTtlMs,
    });
  }

  /** 服务是否可用（无 API Key 时调用方直接走降级，不发请求） */
  get available(): boolean {
    return this.settings.apiKey.length > 0;
  }

  get model(): string {
    return this.settings.model;
  }

  /**
   * 批量向量化（一次请求，返回按入参顺序的向量数组）。
   * - 空输入返回 []；
   * - 缓存命中不重复调用 API，批量内同文本去重（同一请求只带一份）；
   * - 全部重试失败抛 EmbeddingError（调用方降级）。
   */
  async embed(texts: string[]): Promise<number[][]> {
    const results: Array<number[] | null> = new Array(texts.length).fill(null);
    const pending: Array<{ index: number; text: string }> = [];

    for (let i = 0; i < texts.length; i++) {
      const key = this.cacheKey(texts[i]);
      const cached = key ? this.cache.get(key) : undefined;
      if (cached && cached.expiresAt > Date.now()) {
        results[i] = cached.vector;
      } else {
        pending.push({ index: i, text: texts[i] });
      }
    }

    if (pending.length === 0) {
      return results as number[][];
    }

    if (!this.available) {
      throw new EmbeddingError('EMBEDDING_API_KEY 未配置，embedding 服务不可用');
    }

    // 批量内去重：同文本只请求一份（缓存键去重；空白文本无缓存键按原文去重但不落缓存）
    const uniqueTexts: string[] = [];
    const positionByKey = new Map<string, number>();
    for (const item of pending) {
      const key = this.cacheKey(item.text) ?? `raw:${item.text}`;
      if (!positionByKey.has(key)) {
        positionByKey.set(key, uniqueTexts.length);
        uniqueTexts.push(item.text);
      }
    }

    const vectors = await this.callWithRetry(uniqueTexts);
    for (const item of pending) {
      const key = this.cacheKey(item.text);
      const position = positionByKey.get(key ?? `raw:${item.text}`) as number;
      const vector = vectors[position];
      results[item.index] = vector;
      if (key) {
        this.cache.set(key, {
          vector,
          expiresAt: Date.now() + this.settings.cacheTtlMs,
        });
      }
    }
    return results as number[][];
  }

  /** 单文本便捷封装 */
  async embedOne(text: string): Promise<number[]> {
    const [vector] = await this.embed([text]);
    return vector;
  }

  /** 缓存键：模型 + 文本 SHA-256（避免超长文本占内存） */
  private cacheKey(text: string): string | null {
    if (!text.trim()) return null;
    return `${this.settings.model}:${createHash('sha256').update(text).digest('hex')}`;
  }

  /** 重试封装（线性退避；网络异常/HTTP 非 2xx/响应不合法均计为失败） */
  private async callWithRetry(texts: string[]): Promise<number[][]> {
    let lastError: Error = new EmbeddingError('embedding 请求未执行');
    for (let attempt = 0; attempt <= this.settings.maxRetries; attempt++) {
      if (attempt > 0) {
        await this.sleep(this.settings.retryDelayMs * attempt);
      }
      try {
        return await this.callOnce(texts);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        this.logger.warn(
          `embedding 调用失败（第 ${attempt + 1}/${this.settings.maxRetries + 1} 次）：${lastError.message}`,
        );
      }
    }
    throw lastError;
  }

  private async callOnce(texts: string[]): Promise<number[][]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.settings.timeoutMs);
    try {
      const response = await fetch(this.settings.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.settings.apiKey}`,
        },
        body: JSON.stringify({ model: this.settings.model, input: texts }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new EmbeddingError(`HTTP ${response.status}：${body.slice(0, 200)}`);
      }

      const payload = (await response.json()) as EmbeddingsApiResponse;
      const data = payload.data;
      if (!Array.isArray(data) || data.length !== texts.length) {
        throw new EmbeddingError(
          `响应 data 数量不符（期望 ${texts.length}，实际 ${data?.length ?? 0}）`,
        );
      }

      // 按响应 index 归位（OpenAI 兼容协议：index 对应请求 input 下标；缺省按位置）
      const vectors = new Array<number[]>(texts.length);
      for (let i = 0; i < data.length; i++) {
        const embedding = data[i]?.embedding;
        if (!Array.isArray(embedding) || embedding.length !== this.settings.dimension) {
          throw new EmbeddingError(
            `向量维度不符（期望 ${this.settings.dimension}，实际 ${embedding?.length ?? '非法'}）`,
          );
        }
        if (!embedding.every((n) => Number.isFinite(n))) {
          throw new EmbeddingError('向量包含非数值项');
        }
        const rawIndex = data[i].index;
        const position = typeof rawIndex === 'number' ? rawIndex : i;
        if (!Number.isInteger(position) || position < 0 || position >= texts.length) {
          throw new EmbeddingError(`响应 index 越界（${position}）`);
        }
        vectors[position] = embedding;
      }
      if (vectors.some((v) => !v)) {
        throw new EmbeddingError('响应 data 缺少部分下标的向量');
      }
      return vectors;
    } catch (error) {
      if (error instanceof EmbeddingError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new EmbeddingError(`请求超时（${this.settings.timeoutMs}ms）`);
      }
      throw new EmbeddingError(
        `网络错误：${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
