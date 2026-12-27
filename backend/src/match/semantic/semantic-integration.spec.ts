/**
 * T12 端到端接线单测（EmbeddingService 真实逻辑 + Prisma 打桩）：
 * 验证「embedding API（打桩 HTTP）→ SemanticMatchService 余弦打分 →
 * computeMatchScore options.semantic 加权」全链路得分可复算、降级路径可控。
 */
import { computeMatchScore, DEFAULT_WEIGHTS } from '../match-engine';
import { EmbeddingService, EMBEDDING_DIMENSION } from './embedding.service';
import { SemanticMatchService, buildJobText } from './semantic-match.service';
import type { StudentMatchInput, JobMatchInput } from '../match-engine/types';
import type { StudentSemanticInput, JobSemanticInput } from './semantic-match.service';

function unitVector(dim = EMBEDDING_DIMENSION, ones = dim): number[] {
  return Array.from({ length: dim }, (_, i) => (i < ones ? 1 : 0));
}

/** 半 1 向量（前半 1 后半 0） */
function halfVector(dim = EMBEDDING_DIMENSION): number[] {
  return unitVector(dim, dim / 2);
}

/** 后半 1 向量（与前半 1 向量正交，点积=0 → cosine=0 → 得分 50） */
function orthoVector(dim = EMBEDDING_DIMENSION): number[] {
  return Array.from({ length: dim }, (_, i) => (i >= dim / 2 ? 1 : 0));
}

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

function installFetchMock(impl: FetchImpl): void {
  (global as unknown as { fetch: unknown }).fetch = jest.fn(impl);
}

function makeFetchReturn(vectorsByCall: number[][][]): FetchImpl {
  let call = 0;
  return () => {
    const vectors = vectorsByCall[Math.min(call, vectorsByCall.length - 1)];
    call++;
    return Promise.resolve(
      new Response(
        JSON.stringify({ data: vectors.map((embedding, index) => ({ index, embedding })) }),
        { status: 200 },
      ),
    );
  };
}

function makeSemanticService(): {
  service: SemanticMatchService;
  prisma: { $executeRawUnsafe: jest.Mock; $queryRaw: jest.Mock };
} {
  const prisma = {
    $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const embedding = EmbeddingService.fromConfig({ embeddingApiKey: 'sk-test' });
  return { service: new SemanticMatchService(prisma as never, embedding), prisma };
}

const STUDENT_MATCH: StudentMatchInput = {
  skills: ['Java', 'Spring Boot', 'MySQL', 'Python'],
  major: '计算机科学与技术',
  degree: 'BACHELOR',
  expectedCities: ['北京'],
  expectedSalaryMin: 15000,
  expectedSalaryMax: 20000,
};

const JOB_MATCH: JobMatchInput = {
  skillTags: ['Java', 'Spring Boot', 'MySQL'],
  majorRequirement: '计算机',
  educationRequirement: 'BACHELOR',
  city: '北京',
  salaryMin: 15000,
  salaryMax: 25000,
};

const STUDENT_SEMANTIC: StudentSemanticInput = {
  expectedJobDirection: 'Java 后端开发',
  summary: '三年后端开发经验',
  skills: ['Java', 'Spring Boot', 'MySQL'],
  projects: [{ name: '教务系统', role: '后端', description: 'Spring Boot 微服务' }],
};

const JOB_SEMANTIC: JobSemanticInput = {
  title: 'Java 后端开发工程师',
  description: '负责业务系统设计与开发',
  skillTags: ['Java', 'Spring Boot'],
};

afterEach(() => {
  jest.restoreAllMocks();
});

describe('T12 全链路：embedding → 语义得分 → 引擎加权', () => {
  it('语义得分传入 computeMatchScore：总分=规则加权 + 语义加权（可复算）', async () => {
    // 方向/岗位向量同为全 1（同向 → 100 分）；经历为前半 1（cos≈0.71 → 85.5 分）
    installFetchMock(makeFetchReturn([[unitVector(), halfVector(), unitVector()]]));
    const { service } = makeSemanticService();

    const semantic = await service.scoreStudentJob(STUDENT_SEMANTIC, JOB_SEMANTIC);
    expect(semantic.details.degraded).toBe(false);
    expect(semantic.directionSemantic).toBe(100);
    expect(semantic.experienceSemantic).toBe(85.5); // cos 收敛两位小数 0.71 → (1+0.71)/2×100
    const result = computeMatchScore(STUDENT_MATCH, JOB_MATCH, DEFAULT_WEIGHTS, {
      semantic: {
        directionSemantic: semantic.directionSemantic,
        experienceSemantic: semantic.experienceSemantic,
      },
    });

    // 规则全命中合计 80；语义 100×0.12 + 85.5×0.08 = 18.84 → 总分 98.84
    expect(result.matchScore).toBe(98.84);
    expect(result.directionSemanticScore).toBe(100);
    expect(result.experienceSemanticScore).toBe(85.5);
    expect(result.reason).toContain('embedding');
    expect(result.dimensionReasons.directionSemantic.summary).toContain('余弦相似度');
  });

  it('正交向量对：cosine=0 → 得分 50（0/1 向量取互斥前半/后半）', async () => {
    // 岗位向量 = 前半 1，方向向量 = 前半 1（同向 100）；经历向量 = 后半 1（与岗位正交 → 50）
    installFetchMock(makeFetchReturn([[halfVector(), orthoVector(), halfVector()]]));
    const { service } = makeSemanticService();

    const semantic = await service.scoreStudentJob(STUDENT_SEMANTIC, JOB_SEMANTIC);
    expect(semantic.directionSemantic).toBe(100); // 岗位 vs 方向同向
    expect(semantic.experienceSemantic).toBe(50); // 岗位(前半1) vs 经历(后半1) 正交
  });

  it('embedding API 故障：语义维度规则兜底，引擎总分仍可解释', async () => {
    installFetchMock(() => Promise.resolve(new Response('gateway down', { status: 502 })));
    const { service } = makeSemanticService();

    const semantic = await service.scoreStudentJob(STUDENT_SEMANTIC, JOB_SEMANTIC);
    expect(semantic.details.degraded).toBe(true);
    expect(semantic.details.degradeReason).toContain('502');
    // 兜底分进入引擎加权（不抛异常、链路不中断）
    const result = computeMatchScore(STUDENT_MATCH, JOB_MATCH, DEFAULT_WEIGHTS, {
      semantic: {
        directionSemantic: semantic.directionSemantic,
        experienceSemantic: semantic.experienceSemantic,
      },
    });
    const rulesOnly = computeMatchScore(STUDENT_MATCH, JOB_MATCH, DEFAULT_WEIGHTS);
    // 兜底分介于 0-100，总分必须落在 [rulesOnly, rulesOnly + 20] 区间
    expect(result.matchScore).toBeGreaterThanOrEqual(rulesOnly.matchScore);
    expect(result.matchScore).toBeLessThanOrEqual(rulesOnly.matchScore + 20 + 0.001);
    expect(result.dimensionReasons.directionSemantic.summary).toContain('余弦相似度');
  });

  it('向量落库 + pgvector 检索（SQL 走 ::vector 与 <=> 距离）', async () => {
    installFetchMock(makeFetchReturn([[unitVector(), halfVector(), unitVector()]]));
    const { service, prisma } = makeSemanticService();

    // 先跑一次打分（把三段文本写入缓存），再单独取岗位文本向量 → 缓存命中不发请求
    await service.scoreStudentJob(STUDENT_SEMANTIC, JOB_SEMANTIC);
    const jobVector = await (
      service as unknown as { embedding: EmbeddingService }
    ).embedding.embedOne(buildJobText(JOB_SEMANTIC));
    expect(jobVector.length).toBe(EMBEDDING_DIMENSION);

    await service.saveJobEmbedding('job-1', jobVector, 'text-embedding-v3');
    expect(String(prisma.$executeRawUnsafe.mock.calls[0][0])).toContain('"jobs"');

    prisma.$queryRaw.mockResolvedValue([{ id: 'job-1', title: 'Java 后端', similarity: 0.98 }]);
    const hits = await service.searchJobsByIntention(jobVector, 3);
    expect(hits[0]).toEqual({ id: 'job-1', title: 'Java 后端', similarity: 0.98 });
    expect(String(prisma.$queryRaw.mock.calls[0][0])).toContain('<=>');
  });
});
