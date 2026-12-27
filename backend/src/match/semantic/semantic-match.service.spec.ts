/**
 * T12 SemanticMatchService 单元测试（Prisma/EmbeddingService 打桩，无真实 DB/API）：
 * - 文本组装：方向/经历/岗位文本（JSONB 字段拼接 + 空值清洗）；
 * - 打分编排：embedding 成功 → 余弦得分；API 失败 → 规则分兜底（degraded 标注）；
 * - pgvector：向量字面量、写入 SQL 参数、检索行映射与失败返回空；
 * - 向量持久化：维度不符拒绝写入。
 */
import { SemanticMatchService, buildJobText, toPgVectorLiteral } from './semantic-match.service';
import { buildDirectionText, buildExperienceText } from './semantic-match.service';
import { EmbeddingError, EmbeddingService, EMBEDDING_DIMENSION } from './embedding.service';
import type { StudentSemanticInput, JobSemanticInput } from './semantic-match.service';

function makeVector(dim = EMBEDDING_DIMENSION, seed = 0): number[] {
  return Array.from({ length: dim }, (_, i) => ((i + seed) % 7) * 0.01);
}

const STUDENT: StudentSemanticInput = {
  expectedJobDirection: '后端开发',
  summary: '三年 Java 开发经验',
  skills: ['Java', 'Spring Boot', 'MySQL'],
  projects: [
    { name: '教务系统', role: '后端负责人', description: '基于 Spring Boot 的选课系统' },
    { name: '爬虫平台', description: '数据抓取与清洗' },
  ],
};

const JOB: JobSemanticInput = {
  title: 'Java 后端开发工程师',
  description: '负责业务系统设计与开发，熟悉 Spring Boot、MySQL',
  skillTags: ['Java', 'Spring Boot', 'MySQL'],
};

function makeService(
  overrides: {
    embedding?: Partial<Record<keyof EmbeddingService, unknown>>;
  } = {},
): { service: SemanticMatchService; prisma: Record<string, jest.Mock> } {
  const prisma = {
    $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const embedding = {
    available: true,
    model: 'text-embedding-v3',
    embed: jest
      .fn()
      .mockResolvedValue([
        makeVector(EMBEDDING_DIMENSION, 1),
        makeVector(EMBEDDING_DIMENSION, 2),
        makeVector(EMBEDDING_DIMENSION, 3),
      ]),
    embedOne: jest.fn().mockResolvedValue(makeVector()),
    ...overrides.embedding,
  } as unknown as EmbeddingService;
  return { service: new SemanticMatchService(prisma as never, embedding), prisma };
}

describe('文本组装（纯函数）', () => {
  it('buildDirectionText：求职方向 + 简介 + 技能拼接', () => {
    const text = buildDirectionText(STUDENT);
    expect(text).toContain('后端开发');
    expect(text).toContain('三年 Java 开发经验');
    expect(text).toContain('Java、Spring Boot、MySQL');
  });

  it('buildExperienceText：项目名 + 角色 + 描述逐条拼接', () => {
    const text = buildExperienceText(STUDENT);
    expect(text).toContain('教务系统');
    expect(text).toContain('后端负责人');
    expect(text).toContain('选课系统');
    expect(text).toContain('爬虫平台');
  });

  it('空字段清洗：null/undefined/空白被剔除，全空返回空串', () => {
    expect(
      buildDirectionText({
        expectedJobDirection: null,
        summary: undefined,
        skills: [],
        projects: [],
      }),
    ).toBe('');
    expect(
      buildExperienceText({
        expectedJobDirection: null,
        summary: null,
        skills: [],
        projects: [{ name: '  ', description: null }],
      }),
    ).toBe('');
  });

  it('buildJobText：标题 + 职责 + 技能标签拼接', () => {
    const text = buildJobText(JOB);
    expect(text).toContain('Java 后端开发工程师');
    expect(text).toContain('Spring Boot、MySQL');
  });

  it('超长文本截断到安全长度', () => {
    const long = 'a'.repeat(20000);
    const text = buildJobText({ title: long, description: '', skillTags: [] });
    expect(text.length).toBeLessThanOrEqual(8000);
  });
});

describe('toPgVectorLiteral（pgvector 字面量）', () => {
  it('输出 [n,n,...] 形式（1536 维）', () => {
    const literal = toPgVectorLiteral(makeVector(EMBEDDING_DIMENSION, 1));
    expect(literal.startsWith('[')).toBe(true);
    expect(literal.endsWith(']')).toBe(true);
    expect(literal.split(',').length).toBe(EMBEDDING_DIMENSION);
    expect(literal).not.toContain(' ');
  });

  it('非数值分量置 0（可安全转型）', () => {
    const vector = makeVector(EMBEDDING_DIMENSION);
    vector[0] = Number.NaN;
    vector[1] = Number.POSITIVE_INFINITY;
    const literal = toPgVectorLiteral(vector);
    const parts = literal.slice(1, -1).split(',');
    expect(parts[0]).toBe('0');
    expect(parts[1]).toBe('0');
    expect(parts.length).toBe(EMBEDDING_DIMENSION);
  });

  it('维度不符抛 EmbeddingError', () => {
    expect(() => toPgVectorLiteral([1, 2])).toThrow(EmbeddingError);
    expect(() => toPgVectorLiteral([1, 2])).toThrow(/维度不符/);
  });
});

describe('SemanticMatchService · scoreStudentJob', () => {
  it('embedding 成功：两维度余弦得分（degraded=false）', async () => {
    // 意向向量与岗位向量同向 → 方向语义 100
    const { service } = makeService({
      embedding: {
        embed: jest
          .fn()
          .mockResolvedValue([
            makeVector(EMBEDDING_DIMENSION, 5),
            makeVector(EMBEDDING_DIMENSION, 2),
            makeVector(EMBEDDING_DIMENSION, 5),
          ]),
      },
    });
    const result = await service.scoreStudentJob(STUDENT, JOB);

    expect(result.directionSemantic).toBe(100);
    expect(result.directionSemantic).toBe(result.details.direction.score);
    expect(result.details.direction.source).toBe('embedding');
    expect(result.details.direction.cosine).toBe(1);
    expect(result.details.degraded).toBe(false);
    expect(result.details.degradeReason).toBeNull();
    expect(result.details.model).toBe('text-embedding-v3');
    expect(result.experienceSemantic).toBeGreaterThanOrEqual(0);
    expect(result.experienceSemantic).toBeLessThanOrEqual(100);
  });

  it('embedding 失败：整体降级规则分（degraded=true + 原因）', async () => {
    const { service } = makeService({
      embedding: { embed: jest.fn().mockRejectedValue(new EmbeddingError('HTTP 503：quota')) },
    });
    const result = await service.scoreStudentJob(STUDENT, JOB);

    expect(result.details.degraded).toBe(true);
    expect(result.details.degradeReason).toContain('HTTP 503');
    expect(result.details.model).toBeNull();
    expect(result.details.direction.source).toBe('fallback');
    expect(result.details.direction.cosine).toBeNull();
    // 学生文本与岗位文本字符交集大 → 方向兜底弱命中 60
    expect(result.directionSemantic).toBe(60);
    // 有项目经历 → 经历兜底中性 50
    expect(result.experienceSemantic).toBe(50);
  });

  it('embedding 未配置：直接降级不发请求', async () => {
    const { service } = makeService({
      embedding: { available: false, embed: jest.fn() },
    });
    const result = await service.scoreStudentJob(STUDENT, JOB);
    expect(result.details.degraded).toBe(true);
    expect(result.details.degradeReason).toContain('EMBEDDING_API_KEY 未配置');
  });

  it('岗位文本为空：跳过向量化降级', async () => {
    const { service } = makeService();
    const result = await service.scoreStudentJob(STUDENT, {
      title: '  ',
      description: '',
      skillTags: [],
    });
    expect(result.details.degraded).toBe(true);
    expect(result.details.degradeReason).toContain('岗位文本为空');
  });

  it('学生方向文本为空：该维度兜底 40，另一维度正常', async () => {
    const { service } = makeService({
      embedding: {
        embed: jest
          .fn()
          .mockResolvedValue([
            makeVector(EMBEDDING_DIMENSION, 1),
            makeVector(EMBEDDING_DIMENSION, 5),
            makeVector(EMBEDDING_DIMENSION, 5),
          ]),
      },
    });
    const result = await service.scoreStudentJob(
      { ...STUDENT, expectedJobDirection: null, summary: null, skills: [] },
      JOB,
    );
    // 方向文本为空 → 不产生伪相似度，兜底 40
    expect(result.details.direction.source).toBe('fallback');
    expect(result.directionSemantic).toBe(40);
    // 经历向量与岗位向量同向 → 100
    expect(result.details.experience.source).toBe('embedding');
    expect(result.experienceSemantic).toBe(100);
    // 只有经历维度真实计算，方向降级仍应标注（非全局 degraded）
    expect(result.details.degraded).toBe(false);
  });
});

describe('SemanticMatchService · 向量持久化（pgvector）', () => {
  it('saveStudentEmbedding：UPDATE 语句带 ::vector 转型与模型/时间戳', async () => {
    const { service, prisma } = makeService();
    await service.saveStudentEmbedding(
      's-uuid',
      makeVector(EMBEDDING_DIMENSION, 1),
      makeVector(EMBEDDING_DIMENSION, 2),
      'm1',
    );

    expect(prisma.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    const [sql, ...args] = prisma.$executeRawUnsafe.mock.calls[0] as [string, ...unknown[]];
    expect(sql).toContain('UPDATE "students"');
    expect(sql).toContain('intention_embedding');
    expect(sql).toContain('::vector');
    expect(sql).toContain('embedding_model');
    expect(sql).toContain('embedding_updated_at');
    expect(args[0]).toMatch(/^\[/);
    expect(args[2]).toBe('m1');
    expect(args[3]).toBe('s-uuid');
  });

  it('saveJobEmbedding：UPDATE jobs.embedding', async () => {
    const { service, prisma } = makeService();
    await service.saveJobEmbedding('j-uuid', makeVector(EMBEDDING_DIMENSION), 'm2');

    const [sql, ...args] = prisma.$executeRawUnsafe.mock.calls[0] as [string, ...unknown[]];
    expect(sql).toContain('UPDATE "jobs"');
    expect(sql).toContain('"embedding" = $1::vector');
    expect(args[2]).toBe('j-uuid');
  });

  it('维度不符拒绝写入（抛 EmbeddingError，不落库）', async () => {
    const { service, prisma } = makeService();
    await expect(service.saveStudentEmbedding('s', [1], [2], 'm')).rejects.toThrow(EmbeddingError);
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});

describe('SemanticMatchService · pgvector 岗位检索', () => {
  it('返回相似度降序行（similarity 数值化）', async () => {
    const { service, prisma } = makeService();
    prisma.$queryRaw.mockResolvedValue([
      { id: 'j1', title: 'Java 开发', similarity: '0.923' },
      { id: 'j2', title: '前端开发', similarity: 0.51 },
    ]);

    const rows = await service.searchJobsByIntention(makeVector(EMBEDDING_DIMENSION), 5);
    expect(rows).toEqual([
      { id: 'j1', title: 'Java 开发', similarity: 0.923 },
      { id: 'j2', title: '前端开发', similarity: 0.51 },
    ]);
    const sql = String(prisma.$queryRaw.mock.calls[0][0]);
    expect(sql).toContain('<=>');
  });

  it('仅检索已发布岗位且按余弦距离排序', async () => {
    const { service, prisma } = makeService();
    prisma.$queryRaw.mockResolvedValue([]);
    await service.searchJobsByIntention(makeVector(EMBEDDING_DIMENSION));
    const sql = String(prisma.$queryRaw.mock.calls[0][0]);
    expect(sql).toContain(`'PUBLISHED'`);
    expect(sql).toContain('ORDER BY');
  });

  it('检索异常返回空数组（不阻塞打分链路）', async () => {
    const { service, prisma } = makeService();
    prisma.$queryRaw.mockRejectedValue(new Error('db down'));
    await expect(service.searchJobsByIntention(makeVector(EMBEDDING_DIMENSION))).resolves.toEqual(
      [],
    );
  });
});

describe('SemanticMatchService · similarityToJob（单对复算）', () => {
  it('同向 → 100；正交 → 50；零向量 → null', () => {
    const { service } = makeService();
    expect(service.similarityToJob([1, 0], [2, 0])).toBe(100);
    expect(service.similarityToJob([1, 0], [0, 1])).toBe(50);
    expect(service.similarityToJob([0, 0], [1, 1])).toBeNull();
  });
});
