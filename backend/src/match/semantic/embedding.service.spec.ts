/**
 * T12 EmbeddingService 单元测试（fetch/HTTP 全打桩，无真实 API）：
 * - 正常调用：请求体/鉴权头、批量返回顺序、维度校验；
 * - 失败重试：网络错误/HTTP 非 2xx/维度不符/超时（AbortError）后按退避重试；
 * - 降级边界：重试耗尽抛 EmbeddingError、未配置 API Key 直接失败；
 * - 调用缓存：同文本不重复调用、缓存过期/容量上限淘汰、空文本不缓存。
 */
import { EmbeddingError, EmbeddingService, EMBEDDING_DIMENSION } from './embedding.service';

/** 生成指定维度向量（值由索引决定，便于断言顺序） */
function makeVector(dim = EMBEDDING_DIMENSION, seed = 0): number[] {
  return Array.from({ length: dim }, (_, i) => ((i + seed) % 7) * 0.01);
}

function makeResponse(vectors: number[][]): Response {
  return new Response(
    JSON.stringify({
      object: 'list',
      model: 'text-embedding-v3',
      data: vectors.map((embedding, index) => ({ object: 'embedding', index, embedding })),
      usage: { prompt_tokens: 10, total_tokens: 10 },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;
type FetchMock = jest.Mock<Promise<Response>, Parameters<FetchImpl>>;

function installFetchMock(impl: FetchImpl): FetchMock {
  const mock = jest.fn(impl as FetchImpl) as FetchMock;
  (global as unknown as { fetch: unknown }).fetch = mock;
  return mock;
}

/** 构造带测试参数的服务（缓存隔离 + 快退避） */
function makeService(overrides: Record<string, unknown> = {}): EmbeddingService {
  return new EmbeddingService({
    apiUrl: 'https://api.example.com/v1/embeddings',
    apiKey: 'test-key',
    model: 'text-embedding-v3',
    dimension: EMBEDDING_DIMENSION,
    timeoutMs: 200,
    maxRetries: 1,
    retryDelayMs: 1,
    cacheSize: 3,
    cacheTtlMs: 50,
    ...overrides,
  });
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('EmbeddingService · 正常调用', () => {
  it('单文本：POST OpenAI 兼容请求体 + Bearer 鉴权，返回向量', async () => {
    const vector = makeVector(EMBEDDING_DIMENSION, 1);
    const fetchMock = installFetchMock(() => Promise.resolve(makeResponse([vector])));
    const service = makeService();

    const result = await service.embedOne('后端开发工程师');

    expect(result).toEqual(vector);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.example.com/v1/embeddings');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer test-key' });
    expect(JSON.parse(init?.body as string)).toEqual({
      model: 'text-embedding-v3',
      input: ['后端开发工程师'],
    });
  });

  it('批量：按入参顺序返回（响应乱序 index 也归位）', async () => {
    const v1 = makeVector(EMBEDDING_DIMENSION, 1);
    const v2 = makeVector(EMBEDDING_DIMENSION, 2);
    const v3 = makeVector(EMBEDDING_DIMENSION, 3);
    installFetchMock(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            data: [
              { index: 2, embedding: v3 },
              { index: 0, embedding: v1 },
              { index: 1, embedding: v2 },
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    const service = makeService();

    const result = await service.embed(['A', 'B', 'C']);
    expect(result[0]).toEqual(v1);
    expect(result[1]).toEqual(v2);
    expect(result[2]).toEqual(v3);
  });

  it('空输入不发起请求', async () => {
    const fetchMock = installFetchMock(() => Promise.resolve(makeResponse([])));
    const service = makeService();
    await expect(service.embed([])).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('EmbeddingService · 响应校验', () => {
  it('维度不符抛 EmbeddingError（不返回半成品向量）', async () => {
    installFetchMock(() => Promise.resolve(makeResponse([makeVector(768)])));
    const service = makeService();
    await expect(service.embedOne('文本')).rejects.toThrow(EmbeddingError);
    await expect(service.embedOne('文本')).rejects.toThrow(/维度不符/);
  });

  it('data 数量与入参不符抛 EmbeddingError', async () => {
    installFetchMock(() => Promise.resolve(makeResponse([makeVector()])));
    const service = makeService();
    await expect(service.embed(['A', 'B'])).rejects.toThrow(/数量不符/);
  });

  it('向量包含非数值抛 EmbeddingError', async () => {
    const bad = makeVector();
    bad[5] = Number.NaN;
    installFetchMock(() => Promise.resolve(makeResponse([bad])));
    const service = makeService();
    await expect(service.embedOne('文本')).rejects.toThrow(/非数值/);
  });

  it('响应体非 JSON / data 缺失抛 EmbeddingError', async () => {
    installFetchMock(() => Promise.resolve(new Response('oops', { status: 200 })));
    const service = makeService();
    await expect(service.embedOne('文本')).rejects.toThrow(EmbeddingError);
  });
});

describe('EmbeddingService · 失败重试与降级', () => {
  it('HTTP 5xx 重试后成功', async () => {
    const vector = makeVector();
    let calls = 0;
    installFetchMock(() => {
      calls++;
      if (calls === 1) return Promise.resolve(new Response('boom', { status: 503 }));
      return Promise.resolve(makeResponse([vector]));
    });
    const service = makeService();

    await expect(service.embedOne('文本')).resolves.toEqual(vector);
    expect(calls).toBe(2);
  });

  it('重试耗尽抛最后一次错误', async () => {
    let calls = 0;
    installFetchMock(() => {
      calls++;
      return Promise.resolve(new Response(`fail-${calls}`, { status: 500 }));
    });
    const service = makeService({ maxRetries: 2 });

    await expect(service.embedOne('文本')).rejects.toThrow(/fail-3/);
    expect(calls).toBe(3);
  });

  it('网络异常（fetch reject）计入重试', async () => {
    const vector = makeVector();
    let calls = 0;
    installFetchMock(() => {
      calls++;
      if (calls === 1) return Promise.reject(new TypeError('network down'));
      return Promise.resolve(makeResponse([vector]));
    });
    const service = makeService();
    await expect(service.embedOne('文本')).resolves.toEqual(vector);
    expect(calls).toBe(2);
  });

  it('超时（AbortError）抛 EmbeddingError 并重试', async () => {
    let calls = 0;
    installFetchMock((_url, init) => {
      calls++;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });
    const service = makeService({ timeoutMs: 20 });

    await expect(service.embedOne('文本')).rejects.toThrow(/超时/);
    expect(calls).toBe(2);
  });

  it('未配置 API Key 直接抛错，不发请求', async () => {
    const fetchMock = installFetchMock(() => Promise.resolve(makeResponse([makeVector()])));
    const service = new EmbeddingService({
      apiUrl: 'https://api.example.com/v1/embeddings',
      apiKey: '',
      model: 'm',
      dimension: EMBEDDING_DIMENSION,
      timeoutMs: 100,
      maxRetries: 2,
      retryDelayMs: 1,
      cacheSize: 10,
      cacheTtlMs: 1000,
    });
    await expect(service.embedOne('文本')).rejects.toThrow(/EMBEDDING_API_KEY 未配置/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(service.available).toBe(false);
  });

  it('available=true 当配置了 API Key', () => {
    const service = makeService();
    expect(service.available).toBe(true);
    expect(service.model).toBe('text-embedding-v3');
  });
});

describe('EmbeddingService · 调用缓存', () => {
  it('同文本第二次命中缓存，不再发请求', async () => {
    const vector = makeVector();
    const fetchMock = installFetchMock(() => Promise.resolve(makeResponse([vector])));
    const service = makeService();

    const first = await service.embedOne('Java 开发');
    const second = await service.embedOne('Java 开发');

    expect(first).toEqual(vector);
    expect(second).toEqual(vector);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('批量内同文本去重请求', async () => {
    const vector = makeVector();
    const fetchMock = installFetchMock(() => Promise.resolve(makeResponse([vector, vector])));
    const service = makeService();

    const result = await service.embed(['同一文本', '同一文本', '另一文本']);
    expect(result).toHaveLength(3);
    expect(result[0]).toEqual(vector);
    // 一次请求只带去重后的两个不同文本（第二个同文本命中批量内去重）
    const body = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
    expect(body.input).toEqual(['同一文本', '另一文本']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('缓存过期后重新调用', async () => {
    const vector = makeVector();
    const fetchMock = installFetchMock(() => Promise.resolve(makeResponse([vector])));
    const service = makeService({ cacheTtlMs: 10 });

    await service.embedOne('短期缓存');
    await new Promise((r) => setTimeout(r, 15));
    await service.embedOne('短期缓存');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('容量上限：LRU 淘汰最久未用条目', async () => {
    const fetchMock = installFetchMock(() => Promise.resolve(makeResponse([makeVector()])));
    const service = makeService({ cacheSize: 2 });

    await service.embedOne('A');
    await service.embedOne('B');
    await service.embedOne('C'); // 淘汰 A
    await service.embedOne('A'); // A 已被淘汰 → 新请求

    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('空/空白文本不读不写缓存，仍可正常返回', async () => {
    const vector = makeVector();
    const fetchMock = installFetchMock(() => Promise.resolve(makeResponse([vector])));
    const service = makeService();

    await service.embedOne('   ');
    await service.embedOne('   ');

    // 空白文本每次都请求（无缓存键），但服务不报错
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('EmbeddingService.fromConfig（环境配置装配）', () => {
  it('从配置对象读取，缺省回退默认值', () => {
    const configured = EmbeddingService.fromConfig({
      embeddingApiUrl: 'https://llm.example.com/embeddings',
      embeddingApiKey: 'sk-xxx',
      embeddingModel: 'custom-model',
      embeddingDimension: 1024,
    });
    expect(configured.available).toBe(true);
    expect(configured.model).toBe('custom-model');

    const fallback = EmbeddingService.fromConfig({});
    expect(fallback.available).toBe(false);
    expect(fallback.model).toBe('text-embedding-v3');
  });
});
