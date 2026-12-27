import type { TrainingStage } from '@prisma/client';
import type { CourseTargeting } from '../course/course-interest.util';

/**
 * F12-01 / F12-02 就业指导中心（P17）纯函数与规则内容：
 * - 分年级培养阶段映射与阶段化指导内容（认知期/准备期/冲刺期差异化，规则打底，无 AI 依赖）；
 * - F12-02 课程/资料推荐打分：兴趣标签 + 专业/学院/年级定向 + 平台热度，规则排序、结果可复算。
 */

// ---------------------------------------------------------------------------
// 培养阶段映射（F12-01 分年级指导）
// ---------------------------------------------------------------------------

export type CareerStage = 'COGNITION' | 'PREPARE' | 'SPRINT';

export const CAREER_STAGE_LABELS: Record<CareerStage, string> = {
  COGNITION: '认知期',
  PREPARE: '准备期',
  SPRINT: '冲刺期',
};

export const CAREER_STAGE_DESCRIPTIONS: Record<CareerStage, string> = {
  COGNITION: '尽早了解行业趋势与职业方向，探索兴趣，夯实专业基础。',
  PREPARE: '明确目标方向，针对性补齐能力差距，积累项目与实习经历。',
  SPRINT: '求职导向：完善简历、参与匹配与投递，秋招/春招全力冲刺。',
};

/**
 * 培养阶段 → 指导阶段映射（规格书 F12-01：认知期=大一/大二，准备期=大三/研二，冲刺期=大四/研三；
 * 研一归入认知期；博士不细分年级，按高年级求职导向归入冲刺期）。
 */
export function resolveCareerStage(gradeStage: TrainingStage): CareerStage {
  switch (gradeStage) {
    case 'BACHELOR_1':
    case 'BACHELOR_2':
    case 'MASTER_1':
      return 'COGNITION';
    case 'BACHELOR_3':
    case 'MASTER_2':
      return 'PREPARE';
    case 'BACHELOR_4':
    case 'MASTER_3':
    case 'DOCTORATE':
      return 'SPRINT';
    default: {
      const exhaustive: never = gradeStage;
      void exhaustive;
      return 'COGNITION';
    }
  }
}

// ---------------------------------------------------------------------------
// 阶段化指导内容（规则模板：指导文章 + 资料清单 + 本阶段重点）
// ---------------------------------------------------------------------------

export interface GuidanceArticle {
  title: string;
  summary: string;
}

export interface GuidanceResource {
  title: string;
  description: string;
}

export interface StageGuidance {
  /** 本阶段重点提示（页面顶部要点） */
  focus: string[];
  /** 指导文章清单 */
  articles: GuidanceArticle[];
  /** 资料清单（就业办沉淀的通用资料入口，按阶段差异化） */
  resources: GuidanceResource[];
}

export const STAGE_GUIDANCE: Record<CareerStage, StageGuidance> = {
  COGNITION: {
    focus: [
      '浏览已发布的就业趋势报告，了解本专业行业趋势',
      '在课程中心按兴趣标签选课，探索职业方向',
      '填写职业方向意向即可，暂不要求完整求职意向',
    ],
    articles: [
      { title: '大学四年怎么规划？从认知期开始', summary: '低年级如何了解行业、找准职业方向的时间表。' },
      { title: '本专业毕业后能做什么', summary: '结合历届去向概览，介绍本专业的典型职业路径。' },
      { title: '如何选择第一段实习/项目', summary: '从兴趣出发选择实践机会，积累可迁移能力。' },
    ],
    resources: [
      { title: '行业趋势报告合集（就业办发布）', description: '历届就业率/升学率与行业分布聚合数据，仅聚合内容。' },
      { title: '职业方向介绍手册', description: '主流岗位方向职责、技能要求与发展路径速览。' },
      { title: '生涯探索工具包', description: '职业兴趣自测表与方向探索行动清单。' },
    ],
  },
  PREPARE: {
    focus: [
      '选定目标方向，对照在招岗位技能需求补齐差距',
      '通过课程/证书/项目建立学习路径并落地',
      '积累一段与目标方向相关的项目或实习经历',
    ],
    articles: [
      { title: '大三/研二：从方向到能力的补齐计划', summary: '如何把岗位技能需求拆解成可执行的学习路径。' },
      { title: '简历怎么写出项目含金量', summary: '按「背景-任务-动作-结果」组织项目描述与量化成果。' },
      { title: '暑期实习投递时间线', summary: '从简历准备到投递、面试的关键节点提醒。' },
    ],
    resources: [
      { title: '目标方向技能需求清单（平台岗位统计）', description: '按岗位方向聚合的在招岗位技能标签词频排行。' },
      { title: '项目/实习经历模板库', description: '常用项目描述与量化模板，可直接套用。' },
      { title: '证书与考试日历', description: '与求职强相关的证书考试时间与准备建议。' },
    ],
  },
  SPRINT: {
    focus: [
      '毕业学年自动开启求职匹配，可提前手动开启',
      '完善简历并保持完整度 80 分以上，及时投递',
      '结合推荐岗位与求职指导（P15）准备笔试面试',
    ],
    articles: [
      { title: '秋招/春招投递节奏指南', summary: '批次、时间窗与补录机会，避免错过关键节点。' },
      { title: '面试高频问题与 STAR 表达', summary: '用 STAR 方法讲清项目经历，准备反问环节。' },
      { title: 'Offer 决策与三方协议注意事项', summary: '从薪资构成到违约条款，签约前逐项确认。' },
    ],
    resources: [
      { title: '面试准备清单', description: '自我介绍/项目讲述/反问三件套模板。' },
      { title: '签约流程与材料说明', description: '三方协议、报到证与档案转递要点。' },
      { title: '求职权益与防坑提示', description: '识别招聘常见风险，保护个人信息与资金安全。' },
    ],
  },
};

// ---------------------------------------------------------------------------
// F12-02 课程/资料推荐打分（规则排序，无 AI）
// ---------------------------------------------------------------------------

/** 学生推荐上下文（学院由「专业→学院」字典回填） */
export interface RecommendationContext {
  major: string;
  college: string | null;
  gradeStage: TrainingStage;
  /** 显式兴趣标签（课程分类名称多选，来自 StudentInterestTag） */
  interestTags: string[];
}

/** 参与推荐的课程输入（已发布且定向命中本人，热度计数已聚合） */
export interface RecommendationCourseInput extends CourseTargeting {
  id: string;
  title: string;
  categoryName: string;
  publishedAt: Date | null;
  favoriteCount: number;
  enrollCount: number;
}

/** 打分权重（固定规则，验收「数值可复算」） */
export const RECOMMEND_SCORE_RULES = {
  /** 兴趣标签命中课程分类：每个 +30，最多两个标签计入 */
  TAG: 30,
  TAG_MAX_COUNT: 2,
  /** 定向范围命中学生专业 */
  MAJOR: 30,
  /** 定向范围命中学生学院 */
  COLLEGE: 15,
  /** 定向范围命中学生培养阶段 */
  GRADE: 20,
  /** 平台热度：收藏数 + 报名数，每 1 次 +1，最高 +10 */
  HEAT_MAX: 10,
  /** 近 30 天内发布 */
  RECENT_DAYS: 30,
  RECENT: 5,
} as const;

export interface RecommendationScore {
  courseId: string;
  score: number;
  /** 命中维度说明（按打分顺序排列，供前端展示推荐理由） */
  reasons: string[];
}

/** 单门课程打分：兴趣标签 + 定向命中 + 热度 + 新鲜度，全部规则可复算 */
export function scoreRecommendation(
  course: RecommendationCourseInput,
  context: RecommendationContext,
  now: Date = new Date(),
): RecommendationScore {
  const reasons: string[] = [];
  let score = 0;

  const tagHits = context.interestTags.filter((tag) => tag === course.categoryName);
  if (tagHits.length) {
    const counted = Math.min(tagHits.length, RECOMMEND_SCORE_RULES.TAG_MAX_COUNT);
    score += counted * RECOMMEND_SCORE_RULES.TAG;
    reasons.push(
      `兴趣标签「${tagHits.slice(0, RECOMMEND_SCORE_RULES.TAG_MAX_COUNT).join('」「')}」命中课程类型`,
    );
  }

  if (course.targetMajors.includes(context.major)) {
    score += RECOMMEND_SCORE_RULES.MAJOR;
    reasons.push(`定向范围包含你的专业「${context.major}」`);
  }
  if (context.college && course.targetColleges.includes(context.college)) {
    score += RECOMMEND_SCORE_RULES.COLLEGE;
    reasons.push(`定向范围包含你的学院「${context.college}」`);
  }
  if (course.targetGrades.includes(context.gradeStage)) {
    score += RECOMMEND_SCORE_RULES.GRADE;
    reasons.push('定向范围包含你的培养阶段');
  }

  const heat = course.favoriteCount + course.enrollCount;
  if (heat > 0) {
    score += Math.min(heat, RECOMMEND_SCORE_RULES.HEAT_MAX);
    reasons.push(`平台热度高（收藏/报名 ${heat} 次）`);
  }

  if (
    course.publishedAt &&
    now.getTime() - course.publishedAt.getTime() <=
      RECOMMEND_SCORE_RULES.RECENT_DAYS * 24 * 60 * 60 * 1000
  ) {
    score += RECOMMEND_SCORE_RULES.RECENT;
    reasons.push('近 30 天内发布');
  }

  return { courseId: course.id, score, reasons };
}

/**
 * 推荐排序：候选课程先按定向可见性过滤（matchesTargeting），再按分数降序，
 * 同分按发布时间倒序（新课程优先），稳定可复算。
 */
export function rankRecommendations<T extends RecommendationCourseInput>(
  courses: T[],
  context: RecommendationContext,
  now: Date = new Date(),
): Array<RecommendationScore & { course: T }> {
  return courses
    .map((course) => ({
      course,
      ...scoreRecommendation(course, context, now),
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const ta = a.course.publishedAt?.getTime() ?? 0;
      const tb = b.course.publishedAt?.getTime() ?? 0;
      return tb - ta;
    });
}
