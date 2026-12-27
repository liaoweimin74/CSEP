import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MatchQueryService } from '../match/match-query.service';
import type { MatchDetailResponse, MatchedJobBrief } from '../match/match-query.service';
import type { MatchDimension } from '../match/match-engine/types';
import { GuidanceAiService } from './guidance-ai.service';
import type { GuidanceAiBlocks } from './guidance-ai.service';

/**
 * F2-11 / P15 求职指导（F7-01~03 指导引擎已接入 AI 生成）。
 *
 * 可用性口径与 F2-11 一致：仅「账号 ACTIVE + 学生隐私档位=对企业可见」的学生可用；
 * 岗位与匹配明细复用 T14 的已发布/未过期/匹配结果口径。
 * 输出固定为「匹配理由 / 简历优化建议 / 投递话术 / 面试要点」四块。
 * 生成链路：优先 AI（复用 aiChat 网关配置，结果随岗位/简历/匹配明细缓存），
 * 未配置网关或 AI 失败时降级为下方规则模板（source=RULE_TEMPLATE，行为与原实现一致）。
 */

/** JSON 对象数组清洗 */
function objectArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is Record<string, unknown> =>
      !!item && typeof item === 'object' && !Array.isArray(item),
  );
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function degreeLabel(degree: string): string {
  if (degree === 'DOCTORATE') return '博士生';
  if (degree === 'MASTER') return '硕士生';
  if (degree === 'BACHELOR') return '本科生';
  if (degree === 'ASSOCIATE') return '专科生';
  return '学生';
}

/** P15 选择器只需要学生本人的简历/意向与岗位摘要，不取附件等高成本字段 */
const GuidanceStudentSelect = {
  id: true,
  name: true,
  major: true,
  degree: true,
  school: true,
  summary: true,
  skills: true,
  projects: true,
  portfolioLinks: true,
  expectedJobDirection: true,
  expectedCities: true,
  expectedSalaryMin: true,
  expectedSalaryMax: true,
  profileCompleteness: true,
} as const;

type GuidanceStudent = Prisma.StudentGetPayload<{ select: typeof GuidanceStudentSelect }>;

export interface GuidanceJobItem {
  jobId: string;
  /** T17：开关未开启态为 null（GET /match/me/jobs 双态 DTO，REV-3 定稿） */
  matchId: string | null;
  /** T17：开关未开启态为 null */
  matchScore: number | null;
  /** T14 匹配结果摘要；T17：开关未开启态为 null */
  reason: string | null;
  /** T17：开关未开启态为 null */
  computedAt: string | null;
  job: MatchedJobBrief;
}

export interface GuidanceJobList {
  total: number;
  items: GuidanceJobItem[];
}

export interface GuidanceDimensionView {
  score: number;
  summary: string;
  matched?: string[];
  missing?: string[];
  cosine?: number | null;
  source?: string | null;
}

export interface GuidanceResponse {
  /** AI = 网关生成；RULE_TEMPLATE = AI 不可用时的规则模板兜底 */
  source: 'AI' | 'RULE_TEMPLATE';
  generatedAt: string;
  /** 是否命中 AI 结果缓存 */
  cached: boolean;
  job: MatchedJobBrief;
  match: {
    matchId: string;
    matchScore: number;
    reason: string;
    computedAt: string;
    dimensions: Record<MatchDimension, GuidanceDimensionView>;
  };
  matchReason: string[];
  resumeSuggestions: string[];
  applicationPitch: string[];
  interviewPoints: string[];
  resume: {
    name: string;
    major: string;
    degree: string;
    school: string;
    expectedCities: string[];
    expectedSalaryMin: number | null;
    expectedSalaryMax: number | null;
    skillNames: string[];
    projectNames: string[];
    profileCompleteness: number;
  };
}

@Injectable()
export class GuidanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matchQuery: MatchQueryService,
    private readonly guidanceAi: GuidanceAiService,
  ) {}

  /** P15 岗位选择器：默认匹配度降序，一次最多返回 100 条推荐岗位 */
  async listGuidanceJobs(userId: string): Promise<GuidanceJobList> {
    // 资格校验（403 口径不变）；传参为 users.id（MatchQueryService 按 userId 查学生档案）——
    // T16 既有缺陷随 T17 B 轮修复（原误传 students.id 导致 P15 运行时 404）
    await this.requireEligibleStudent(userId);
    const result = await this.matchQuery.listStudentMatchedJobs(userId, {
      page: 1,
      pageSize: 100,
      sort: 'MATCH',
    });

    return {
      total: result.total,
      items: result.items.map((item) => ({
        jobId: item.job.id,
        matchId: item.matchId,
        matchScore: item.matchScore,
        reason: item.reason,
        computedAt: item.computedAt,
        job: item.job,
      })),
    };
  }

  /** 指定岗位的完整指导内容：AI 生成（带缓存）+ 规则模板兜底，保证随最新简历/匹配明细变化 */
  async getGuidance(
    userId: string,
    jobId: string,
    options: { refresh?: boolean } = {},
  ): Promise<GuidanceResponse> {
    const student = await this.requireEligibleStudent(userId);
    // 传参为 users.id（同 listGuidanceJobs，T16 既有缺陷随 T17 修复）
    const detail = await this.matchQuery.getStudentJobMatch(userId, jobId);
    if (!detail.job) {
      // T14 学生视角必然携带岗位；该分支仅为类型安全兜底
      throw new NotFoundException('岗位不存在或已退出展示');
    }

    const skillNames = this.skillNames(student.skills);
    const projects = objectArray(student.projects)
      .map((project) => ({
        name: str(project.name) ?? '',
        role: str(project.role),
        description: str(project.description) ?? '',
      }))
      .filter((project) => project.name);

    const matchReason = this.buildMatchReason(detail, student);
    const resumeSuggestions = this.buildResumeSuggestions(
      detail.job,
      student,
      skillNames,
      projects,
    );
    const applicationPitch = this.buildApplicationPitch(detail, student, skillNames, projects);
    const interviewPoints = this.buildInterviewPoints(detail, student, projects);
    const ruleTemplate: GuidanceAiBlocks = {
      matchReason,
      resumeSuggestions,
      applicationPitch,
      interviewPoints,
    };

    // F7-01~03：优先 AI 生成（缓存见 GuidanceAiService）；失败/未配置回退规则模板结果
    const ai = await this.guidanceAi.generate({
      studentId: student.id,
      jobId: detail.job.id,
      snapshot: this.buildSnapshot(detail, student, skillNames, projects),
      prompt: this.buildPrompt(detail, student, skillNames, projects, ruleTemplate),
      ruleTemplate,
      refresh: options.refresh,
    });

    return {
      source: ai.source,
      generatedAt: new Date().toISOString(),
      cached: ai.cached,
      job: detail.job,
      match: {
        matchId: detail.matchId,
        matchScore: detail.matchScore,
        reason: detail.reason,
        computedAt: detail.computedAt,
        dimensions: detail.dimensions,
      },
      matchReason: ai.matchReason,
      resumeSuggestions: ai.resumeSuggestions,
      applicationPitch: ai.applicationPitch,
      interviewPoints: ai.interviewPoints,
      resume: {
        name: student.name,
        major: student.major,
        degree: degreeLabel(student.degree),
        school: student.school,
        expectedCities: student.expectedCities,
        expectedSalaryMin: student.expectedSalaryMin,
        expectedSalaryMax: student.expectedSalaryMax,
        skillNames,
        projectNames: projects.map((project) => project.name),
        profileCompleteness: student.profileCompleteness,
      },
    };
  }

  /**
   * F2-11 使用门槛：账号仍为 ACTIVE 且学生档案对企业可见。
   * 这里在 T14 之外二次复核，避免匹配队列延迟或隐私变更窗口期越权。
   */
  private async requireEligibleStudent(userId: string): Promise<GuidanceStudent> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        student: { select: { ...GuidanceStudentSelect, privacyLevel: true } },
      },
    });

    if (!user || user.status !== 'ACTIVE' || !user.student) {
      throw new ForbiddenException('当前账号不能使用求职指导');
    }
    if (user.student.privacyLevel !== 'VISIBLE_TO_ENTERPRISE') {
      throw new ForbiddenException('请先在隐私设置中开启「对企业可见」后使用求职指导');
    }

    return user.student;
  }

  private skillNames(skills: unknown): string[] {
    return objectArray(skills)
      .map((skill) => str(skill.name))
      .filter((name): name is string => !!name);
  }

  /** AI 缓存快照：岗位 + 匹配明细 + 简历上下文；任一变化即视为数据重大变化 */
  private buildSnapshot(
    detail: MatchDetailResponse,
    student: GuidanceStudent,
    skillNames: string[],
    projects: Array<{ name: string; role: string | null; description: string }>,
  ): unknown {
    return {
      job: detail.job,
      match: {
        matchScore: detail.matchScore,
        dimensions: detail.dimensions,
      },
      resume: {
        major: student.major,
        degree: degreeLabel(student.degree),
        school: student.school,
        summary: str(student.summary),
        skills: skillNames,
        projects,
        portfolioLinks: objectArray(student.portfolioLinks).length,
        expectedJobDirection: student.expectedJobDirection,
        expectedCities: student.expectedCities,
        expectedSalaryMin: student.expectedSalaryMin,
        expectedSalaryMax: student.expectedSalaryMax,
        profileCompleteness: student.profileCompleteness,
      },
    };
  }

  /** AI 提示词：输入结构化上下文，并附规则模板结果作为基准参考 */
  private buildPrompt(
    detail: MatchDetailResponse,
    student: GuidanceStudent,
    skillNames: string[],
    projects: Array<{ name: string; role: string | null; description: string }>,
    ruleTemplate: GuidanceAiBlocks,
  ): string {
    const job = detail.job;
    if (!job) {
      // T14 学生视角必然携带岗位；此处仅为类型安全兜底（AI 分支不会走到）
      return '';
    }
    const dimensions = detail.dimensions;
    const lines: string[] = [
      `目标岗位：${job.title}（${job.companyName}，${job.city || job.location}，${job.educationRequirement}，要求专业：${job.majorRequirement || '不限'}）`,
      `岗位职责技能标签：${job.skillTags.join('、') || '无'}`,
      `综合匹配度：${Math.round(detail.matchScore)}/100；各维度：技能 ${Math.round(dimensions.skill.score)}（命中：${dimensions.skill.matched?.join('、') || '无'}；缺失：${dimensions.skill.missing?.join('、') || '无'}）、学历/专业 ${Math.round(dimensions.educationMajor.score)}、地点 ${Math.round(dimensions.location.score)}、薪资 ${Math.round(dimensions.salary.score)}、方向语义 ${Math.round(dimensions.directionSemantic.score)}、经历相关 ${Math.round(dimensions.experienceSemantic.score)}。`,
      `学生：${student.school} ${student.major} ${degreeLabel(student.degree)}，求职方向「${student.expectedJobDirection || '未填写'}」，期望城市 ${student.expectedCities.join('、') || '未填写'}，期望薪资 ${student.expectedSalaryMin ?? '不限'}~${student.expectedSalaryMax ?? '不限'} 元/月，简历完整度 ${student.profileCompleteness}/100。`,
      `掌握技能：${skillNames.join('、') || '无'}`,
      `项目/实习经历：${projects.map((project) => `${project.name}${project.role ? `（${project.role}）` : ''}：${project.description}`).join('；') || '无'}`,
      `个人简介：${str(student.summary) || '未填写'}`,
      '',
      '规则模板生成的基准参考（请在保持信息准确的前提下重写为更个性化、具体、可执行的表述，不要照抄）：',
      `【匹配理由】${ruleTemplate.matchReason.join(' ')}`,
      `【简历优化建议】${ruleTemplate.resumeSuggestions.join(' ')}`,
      `【投递话术】${ruleTemplate.applicationPitch.join(' ')}`,
      `【面试要点】${ruleTemplate.interviewPoints.join(' ')}`,
      '',
      '请按系统提示输出 JSON：四个字段均为字符串数组，匹配理由 3~6 条，简历优化建议 2~6 条，投递话术 2~4 条（可直接作为发送给 HR 的完整话术），面试要点 3~6 条。',
    ];
    return lines.join('\n');
  }

  private buildMatchReason(detail: MatchDetailResponse, student: GuidanceStudent): string[] {
    const { dimensions, matchScore } = detail;
    const job = detail.job;
    if (!job) {
      return [];
    }
    const reasons: string[] = [];

    if (dimensions.skill.matched?.length) {
      reasons.push(
        `技能匹配度 ${Math.round(dimensions.skill.score)}/100，已覆盖：${dimensions.skill.matched.join('、')}。`,
      );
    } else {
      reasons.push(
        `技能匹配度 ${Math.round(dimensions.skill.score)}/100；当前简历与岗位「${job.skillTags.join('、') || '任职要求'}」的直接重合有限。`,
      );
    }

    reasons.push(
      `学历/专业匹配度 ${Math.round(dimensions.educationMajor.score)}/100（${student.major} / ${degreeLabel(student.degree)}，岗位要求${job.majorRequirement || '不限专业'}）。`,
    );

    const cities = student.expectedCities.length
      ? student.expectedCities.join('、')
      : '未填写期望城市';
    reasons.push(
      `地点匹配度 ${Math.round(dimensions.location.score)}/100（期望：${cities}；岗位：${job.city || job.location}）。`,
    );

    const salary =
      student.expectedSalaryMin !== null || student.expectedSalaryMax !== null
        ? `${student.expectedSalaryMin ?? '不限'}~${student.expectedSalaryMax ?? '不限'} 元/月`
        : '未填写期望薪资';
    reasons.push(
      `薪资匹配度 ${Math.round(dimensions.salary.score)}/100（期望：${salary}；岗位：${job.salaryMin ?? '不限'}~${job.salaryMax ?? '不限'} 元/月）。`,
    );

    if (str(dimensions.directionSemantic.summary)) {
      reasons.push(`岗位方向语义：${dimensions.directionSemantic.summary}`);
    }
    if (str(dimensions.experienceSemantic.summary)) {
      reasons.push(`经历相关度：${dimensions.experienceSemantic.summary}`);
    }
    reasons.push(`综合匹配度 ${Math.round(matchScore)}/100。`);

    return reasons;
  }

  private buildResumeSuggestions(
    job: MatchedJobBrief,
    student: GuidanceStudent,
    skillNames: string[],
    projects: Array<{ name: string; role: string | null; description: string }>,
  ): string[] {
    const suggestions: string[] = [];

    if (job.skillTags.length) {
      const matched = new Set(skillNames.map((name) => name.toLowerCase()));
      const missing = job.skillTags.filter((tag) => !matched.has(tag.toLowerCase()));
      if (missing.length) {
        suggestions.push(
          `补充「${missing.slice(0, 3).join('、')}」相关学习/实践经历，并在项目描述中说明使用场景与结果。`,
        );
      }
    }

    if (!projects.length) {
      suggestions.push(
        '至少补充一段与目标岗位相关的项目/实习经历，按「背景-任务-动作-结果」组织。',
      );
    } else {
      const quantified = projects.some((project) =>
        /\d|%|提升|优化|减少|覆盖/.test(project.description),
      );
      if (!quantified) {
        suggestions.push('为项目成果补充可量化数据，例如性能提升百分比、服务用户数或交付范围。');
      }
      suggestions.push(
        `把「${projects[0].name}」中与「${job.title}」最相关的职责前置，突出可迁移能力。`,
      );
    }

    if (!str(student.summary)) {
      suggestions.push(
        `完善个人简介，用 2–3 句概括专业方向、核心技能和求职意向「${student.expectedJobDirection || job.title}」。`,
      );
    }

    if (student.profileCompleteness < 80) {
      suggestions.push(
        `当前简历完整度 ${student.profileCompleteness}/100，优先补齐缺失模块后再投递。`,
      );
    }

    if (!objectArray(student.portfolioLinks).length) {
      suggestions.push('若有作品、代码仓库或公开项目，可增加作品链接增强可信度。');
    }

    if (!suggestions.length) {
      suggestions.push('简历结构已较完整，建议定期结合最新岗位职责更新关键词与成果描述。');
    }

    return suggestions.slice(0, 6);
  }

  private buildApplicationPitch(
    detail: MatchDetailResponse,
    student: GuidanceStudent,
    skillNames: string[],
    projects: Array<{ name: string; role: string | null; description: string }>,
  ): string[] {
    const job = detail.job;
    if (!job) return [];

    const pitch: string[] = [
      `您好，我是${student.school} ${student.major}专业的${degreeLabel(student.degree)}，关注贵司「${job.title}」岗位。`,
    ];

    if (detail.dimensions.skill.matched?.length) {
      pitch.push(
        `我掌握${detail.dimensions.skill.matched.slice(0, 3).join('、')}，与岗位要求的${job.skillTags.slice(0, 3).join('、') || '核心技术'}较为契合。`,
      );
    } else if (skillNames.length) {
      pitch.push(
        `我的核心技能是${skillNames.slice(0, 3).join('、')}，正在向岗位要求的技术方向持续补齐。`,
      );
    }

    if (projects.length) {
      pitch.push(
        `在「${projects[0].name}」${projects[0].role ? `中担任${projects[0].role}，` : '中，'}完成了${projects[0].description || '相关任务'}，可对应岗位职责展开说明。`,
      );
    }

    pitch.push(
      `该岗位与我的求职方向${student.expectedJobDirection ? `「${student.expectedJobDirection}」` : ''}一致，期待有机会加入团队，附件是我的简历，谢谢。`,
    );
    return pitch;
  }

  private buildInterviewPoints(
    detail: MatchDetailResponse,
    student: GuidanceStudent,
    projects: Array<{ name: string; role: string | null; description: string }>,
  ): string[] {
    const job = detail.job;
    if (!job) return [];

    const points: string[] = [
      `准备「${job.title}」岗位的一分钟自我介绍：专业背景、核心技能、求职动机按顺序展开。`,
    ];

    const technicalTags = job.skillTags.slice(0, 3);
    if (technicalTags.length) {
      points.push(
        `重点准备${technicalTags.map((tag) => `「${tag}」`).join('、')}的原理、实践场景和踩坑复盘。`,
      );
    }

    if (projects.length) {
      points.push(
        `用 STAR 方法讲清「${projects[0].name}」的背景、任务、动作和量化结果，并与岗位职责对应。`,
      );
    }

    if (detail.dimensions.skill.missing?.length) {
      points.push(
        `面试前准备${detail.dimensions.skill.missing
          .slice(0, 2)
          .map((tag) => `「${tag}」`)
          .join('、')}的学习计划，诚实说明当前掌握程度。`,
      );
    }

    if (student.expectedCities.length && job.city && !student.expectedCities.includes(job.city)) {
      points.push(`岗位在${job.city}，提前准备异地工作安排与稳定性的回答。`);
    }

    points.push('结尾准备 1–2 个关于团队分工、业务挑战或成长路径的问题，体现主动了解意愿。');
    return points.slice(0, 6);
  }
}
