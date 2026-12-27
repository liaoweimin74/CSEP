import {
  CAREER_STAGE_DESCRIPTIONS,
  CAREER_STAGE_LABELS,
  RECOMMEND_SCORE_RULES,
  STAGE_GUIDANCE,
  rankRecommendations,
  resolveCareerStage,
  scoreRecommendation,
} from './career-center.util';

/** F12-01 培养阶段映射：认知期/准备期/冲刺期差异化 */
describe('resolveCareerStage', () => {
  it('低年级（大一/大二/研一）归入认知期', () => {
    expect(resolveCareerStage('BACHELOR_1')).toBe('COGNITION');
    expect(resolveCareerStage('BACHELOR_2')).toBe('COGNITION');
    expect(resolveCareerStage('MASTER_1')).toBe('COGNITION');
  });

  it('大三/研二归入准备期', () => {
    expect(resolveCareerStage('BACHELOR_3')).toBe('PREPARE');
    expect(resolveCareerStage('MASTER_2')).toBe('PREPARE');
  });

  it('大四/研三/博士归入冲刺期', () => {
    expect(resolveCareerStage('BACHELOR_4')).toBe('SPRINT');
    expect(resolveCareerStage('MASTER_3')).toBe('SPRINT');
    expect(resolveCareerStage('DOCTORATE')).toBe('SPRINT');
  });
});

/** F12-01 阶段化指导内容完整性 */
describe('STAGE_GUIDANCE', () => {
  it('三个阶段均有重点提示、指导文章与资料清单', () => {
    const stages = ['COGNITION', 'PREPARE', 'SPRINT'] as const;
    for (const stage of stages) {
      const guidance = STAGE_GUIDANCE[stage];
      expect(guidance.focus.length).toBeGreaterThan(0);
      expect(guidance.articles.length).toBeGreaterThan(0);
      expect(guidance.resources.length).toBeGreaterThan(0);
      for (const article of guidance.articles) {
        expect(article.title).toBeTruthy();
        expect(article.summary).toBeTruthy();
      }
      for (const resource of guidance.resources) {
        expect(resource.title).toBeTruthy();
        expect(resource.description).toBeTruthy();
      }
    }
  });

  it('阶段标签与描述一一对应', () => {
    expect(CAREER_STAGE_LABELS.COGNITION).toBe('认知期');
    expect(CAREER_STAGE_LABELS.PREPARE).toBe('准备期');
    expect(CAREER_STAGE_LABELS.SPRINT).toBe('冲刺期');
    for (const key of Object.keys(CAREER_STAGE_DESCRIPTIONS) as Array<keyof typeof CAREER_STAGE_DESCRIPTIONS>) {
      expect(CAREER_STAGE_DESCRIPTIONS[key]).toBeTruthy();
    }
  });
});

/** F12-02 推荐打分：规则可复算 */
describe('scoreRecommendation', () => {
  const baseCourse = {
    id: 'course-1',
    title: '数据分析实战',
    categoryName: '数据分析',
    publishedAt: null as Date | null,
    targetAll: true,
    targetColleges: [] as string[],
    targetMajors: [] as string[],
    targetGrades: [] as unknown as Array<Parameters<typeof resolveCareerStage>[0]>,
    favoriteCount: 0,
    enrollCount: 0,
  };
  const context = {
    major: '计算机科学与技术',
    college: '计算机学院',
    gradeStage: 'BACHELOR_3' as const,
    interestTags: ['数据分析', '求职技巧'],
  };

  it('兴趣标签命中课程分类：每个标签 +30，最多两个计入', () => {
    const result = scoreRecommendation(
      { ...baseCourse, categoryName: '数据分析' },
      { ...context, interestTags: ['数据分析', '求职技巧', '行业认知'] },
    );
    // 只有「数据分析」与分类名一致（分类名唯一命中一次）
    expect(result.score).toBe(RECOMMEND_SCORE_RULES.TAG);
    expect(result.reasons[0]).toContain('数据分析');
  });

  // baseCourse.categoryName 与标签「数据分析」重名，定向/热度/新鲜度用例统一去掉标签干扰
  const contextNoTags = { ...context, interestTags: [] };

  it('专业/学院/年级定向命中叠加计分并产出理由', () => {
    const result = scoreRecommendation(
      {
        ...baseCourse,
        targetAll: false,
        targetMajors: ['计算机科学与技术'],
        targetColleges: ['计算机学院'],
        targetGrades: ['BACHELOR_3'],
      },
      contextNoTags,
    );
    expect(result.score).toBe(
      RECOMMEND_SCORE_RULES.MAJOR + RECOMMEND_SCORE_RULES.COLLEGE + RECOMMEND_SCORE_RULES.GRADE,
    );
    expect(result.reasons).toHaveLength(3);
  });

  it('热度按收藏+报名计数累加且封顶 10', () => {
    const capped = scoreRecommendation(
      { ...baseCourse, favoriteCount: 8, enrollCount: 6 },
      contextNoTags,
    );
    expect(capped.score).toBe(RECOMMEND_SCORE_RULES.HEAT_MAX);
    expect(capped.reasons.some((reason) => reason.includes('14'))).toBe(true);

    const partial = scoreRecommendation(
      { ...baseCourse, favoriteCount: 3, enrollCount: 0 },
      contextNoTags,
    );
    expect(partial.score).toBe(3);
  });

  it('近 30 天发布加分，超过不加', () => {
    const now = new Date('2026-12-27T00:00:00Z');
    const recent = scoreRecommendation(
      { ...baseCourse, publishedAt: new Date('2026-12-10T00:00:00Z') },
      contextNoTags,
      now,
    );
    expect(recent.score).toBe(RECOMMEND_SCORE_RULES.RECENT);

    const old = scoreRecommendation(
      { ...baseCourse, publishedAt: new Date('2026-01-01T00:00:00Z') },
      contextNoTags,
      now,
    );
    expect(old.score).toBe(0);
    expect(old.reasons).toHaveLength(0);
  });
});

/** F12-02 推荐排序：分数降序、同分按发布时间倒序 */
describe('rankRecommendations', () => {
  const context = {
    major: '计算机科学与技术',
    college: '计算机学院',
    gradeStage: 'BACHELOR_3' as const,
    interestTags: ['数据分析'],
  };

  it('按分数降序排列，同分按发布时间倒序', () => {
    const courses = [
      {
        id: 'course-a',
        title: 'A（定向专业）',
        categoryName: '行业认知',
        publishedAt: new Date('2026-12-01'),
        targetAll: false,
        targetColleges: [],
        targetMajors: ['计算机科学与技术'],
        targetGrades: [],
        favoriteCount: 0,
        enrollCount: 0,
      },
      {
        id: 'course-b',
        title: 'B（标签命中）',
        categoryName: '数据分析',
        publishedAt: new Date('2026-11-01'),
        targetAll: true,
        targetColleges: [],
        targetMajors: [],
        targetGrades: [],
        favoriteCount: 0,
        enrollCount: 0,
      },
      {
        id: 'course-c',
        title: 'C（同分新课程）',
        categoryName: '行业认知',
        publishedAt: new Date('2026-12-20'),
        targetAll: false,
        targetColleges: [],
        targetMajors: ['计算机科学与技术'],
        targetGrades: [],
        favoriteCount: 0,
        enrollCount: 0,
      },
    ];

    const ranked = rankRecommendations(courses, context, new Date('2026-12-27T00:00:00Z'));
    expect(ranked.map((item) => item.course.id)).toEqual(['course-c', 'course-a', 'course-b']);
    expect(ranked[0].score).toBe(RECOMMEND_SCORE_RULES.MAJOR + RECOMMEND_SCORE_RULES.RECENT);
    expect(ranked[2].score).toBe(RECOMMEND_SCORE_RULES.TAG);
  });
});
