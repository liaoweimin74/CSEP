/**
 * T12 语义打分纯函数单元测试（无数据库/框架/网络依赖）：
 * - 余弦相似度：平行/正交/反向/零向量/长度不一致/非数值；
 * - 相似度 → 0-100 线性映射与 clamp；
 * - 规则分兜底：字符交集/空文本/有无经历；
 * - computeSemanticScores：齐备走 embedding、缺失走兜底。
 */
import {
  computeSemanticScores,
  cosineSimilarity,
  cosineToScore,
  dotProduct,
  fallbackDirectionScore,
  fallbackExperienceScore,
  roundSemanticScore,
} from './semantic-score';

describe('roundSemanticScore（得分收敛）', () => {
  it('clamp 到 [0,100] 并保留两位小数', () => {
    expect(roundSemanticScore(123.456)).toBe(100);
    expect(roundSemanticScore(-5)).toBe(0);
    expect(roundSemanticScore(66.6666)).toBe(66.67);
    expect(roundSemanticScore(50)).toBe(50);
  });
});

describe('dotProduct（点积）', () => {
  it('等长向量返回点积', () => {
    expect(dotProduct([1, 2, 3], [4, 5, 6])).toBe(32);
  });

  it('长度不一致返回 null', () => {
    expect(dotProduct([1, 2], [1, 2, 3])).toBeNull();
  });

  it('空向量返回 null', () => {
    expect(dotProduct([], [])).toBeNull();
  });

  it('包含非数值返回 null', () => {
    expect(dotProduct([1, Number.NaN], [1, 2])).toBeNull();
    expect(dotProduct([1, Number.POSITIVE_INFINITY], [1, 2])).toBeNull();
  });
});

describe('cosineSimilarity（余弦相似度）', () => {
  it('同向向量为 1', () => {
    expect(cosineSimilarity([1, 0, 2], [2, 0, 4])).toBe(1);
  });

  it('正交向量为 0', () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
  });

  it('反向向量为 -1', () => {
    expect(cosineSimilarity([1, 2], [-1, -2])).toBe(-1);
  });

  it('一般夹角收敛两位小数', () => {
    // [1,1] 与 [1,0] 夹角 45°，cos = √2/2 ≈ 0.7071 → 0.71
    expect(cosineSimilarity([1, 1], [1, 0])).toBe(0.71);
  });

  it('零向量返回 null（无有效方向）', () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBeNull();
    expect(cosineSimilarity([1, 1], [0, 0, 0])).toBeNull();
  });

  it('长度不一致返回 null', () => {
    expect(cosineSimilarity([1, 2], [1, 2, 3])).toBeNull();
  });

  it('非数值分量返回 null', () => {
    expect(cosineSimilarity([Number.NaN, 1], [1, 1])).toBeNull();
  });
});

describe('cosineToScore（相似度 → 0-100 线性映射）', () => {
  it('[-1,1] 全程映射到 [0,100]', () => {
    expect(cosineToScore(1)).toBe(100);
    expect(cosineToScore(0)).toBe(50);
    expect(cosineToScore(-1)).toBe(0);
    expect(cosineToScore(0.5)).toBe(75);
    expect(cosineToScore(-0.25)).toBe(37.5);
  });

  it('越界输入 clamp（防御外部数值）', () => {
    expect(cosineToScore(2)).toBe(100);
    expect(cosineToScore(-3)).toBe(0);
  });
});

describe('fallbackDirectionScore（岗位方向规则兜底）', () => {
  it('字符交集达到阈值 → 60（弱命中）', () => {
    // 「前端开发」四个不同字符全部出现在岗位文本中
    expect(fallbackDirectionScore('前端开发', '招聘前端开发工程师')).toBe(60);
  });

  it('交集不足 → 40（弱不命中）', () => {
    expect(fallbackDirectionScore('财务会计', '招聘Java开发工程师')).toBe(40);
  });

  it('空文本 → 40', () => {
    expect(fallbackDirectionScore('', '岗位文本')).toBe(40);
    expect(fallbackDirectionScore('求职方向', '')).toBe(40);
    expect(fallbackDirectionScore('   ', '   ')).toBe(40);
  });
});

describe('fallbackExperienceScore（经历规则兜底）', () => {
  it('有经历 → 50（中性）', () => {
    expect(fallbackExperienceScore(true)).toBe(50);
  });

  it('无经历 → 40', () => {
    expect(fallbackExperienceScore(false)).toBe(40);
  });
});

describe('computeSemanticScores（打分入口）', () => {
  it('三向量齐备 → 两维度均走 embedding 余弦得分', () => {
    const result = computeSemanticScores({
      directionVector: [1, 0, 1],
      experienceVector: [1, 1, 0],
      jobVector: [1, 0, 1],
    });
    expect(result.directionSemantic.source).toBe('embedding');
    expect(result.directionSemantic.score).toBe(100);
    expect(result.directionSemantic.cosine).toBe(1);
    expect(result.experienceSemantic.source).toBe('embedding');
    // [1,1,0] vs [1,0,1]：cos = 1/2 → 75
    expect(result.experienceSemantic.score).toBe(75);
    expect(result.experienceSemantic.cosine).toBe(0.5);
  });

  it('任一向量缺失 → 对应维度走兜底（cosine=null）', () => {
    const result = computeSemanticScores({
      directionVector: null,
      experienceVector: [1, 1],
      jobVector: [1, 1],
    });
    expect(result.directionSemantic.source).toBe('fallback');
    expect(result.directionSemantic.cosine).toBeNull();
    expect(result.experienceSemantic.source).toBe('embedding');
    expect(result.experienceSemantic.score).toBe(100);
  });

  it('向量长度不一致 → 该维度兜底', () => {
    const result = computeSemanticScores({
      directionVector: [1, 2, 3],
      experienceVector: [1, 1],
      jobVector: [1, 1],
    });
    expect(result.directionSemantic.source).toBe('fallback');
    expect(result.experienceSemantic.source).toBe('embedding');
  });

  it('全部缺失 → 双兜底', () => {
    const result = computeSemanticScores({
      directionVector: null,
      experienceVector: null,
      jobVector: null,
    });
    expect(result.directionSemantic.source).toBe('fallback');
    expect(result.experienceSemantic.source).toBe('fallback');
    expect(result.experienceSemantic.score).toBe(fallbackExperienceScore(false));
  });
});
