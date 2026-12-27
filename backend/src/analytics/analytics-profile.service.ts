import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AnalyticsAuditService } from './analytics-audit.service';
import { AiSummaryService } from './ai-summary.service';
import { DEGREE_LABELS } from './analytics-dict.util';
import type { UserRole } from '@prisma/client';

/**
 * F11-10 学生个体画像 / F11-11 企业个体画像（v1.3，仅就业办/系统管理员，访问留痕）。
 *
 * 模块数值全部由平台数据聚合（可复算）；AI 摘要走 AiSummaryService
 * （首次生成+缓存，数据重大变化后过期重算，失败降级纯统计，可手动重试）。
 */

export interface ProfileActor {
  id: string;
  name: string;
  role: UserRole;
}

export interface StudentProfileView {
  basic: {
    studentId: string;
    studentNo: string;
    name: string;
    college: string | null;
    major: string;
    degree: string;
    degreeLabel: string;
    gradeStage: string;
    enrollmentYear: number;
    graduationYear: number;
    matchEnabled: boolean;
    profileCompleteness: number;
  };
  /** 能力画像（五维雷达，口径见 buildAbilityRadar） */
  ability: {
    radar: Array<{ dimension: string; score: number }>;
    skillNames: string[];
    certificates: string[];
    projectCount: number;
    projects: Array<{ name: string; type: string | null }>;
  };
  intention: {
    expectedJobDirection: string | null;
    expectedCities: string[];
    expectedSalaryMin: number | null;
    expectedSalaryMax: number | null;
    employmentType: string;
  };
  /** 投递漏斗：投递 → 已查看 → 面试 → Offer 转化 */
  funnel: {
    submitted: number;
    viewed: number;
    interview: number;
    offered: number;
    viewedRate: number;
    interviewRate: number;
    offerRate: number;
  };
  matchTopN: Array<{
    jobId: string;
    jobTitle: string;
    companyName: string;
    matchScore: number;
    reason: string;
  }>;
  /** 同类对比：同专业同年级在读生聚合 */
  peer: {
    peerTotal: number;
    avgApplications: number | null;
    avgSkillCount: number | null;
    topSkills: Array<{ name: string; count: number }>;
    mySkillCount: number;
    myApplicationCount: number;
  };
  activity: {
    lastLoginAt: string | null;
    resumeUpdatedAt: string | null;
    accountCreatedAt: string;
  };
  guidanceRecords: Array<{
    id: string;
    method: string | null;
    content: string;
    nextStep: string | null;
    createdByName: string;
    createdAt: string;
  }>;
  attentionFlagged: boolean;
  attentionReason: string | null;
}

export interface EnterpriseProfileView {
  basic: {
    enterpriseId: string;
    name: string;
    industry: string | null;
    scale: string | null;
    contactName: string;
    contactPhone: string | null;
    joinedAt: string;
  };
  jobs: {
    total: number;
    published: number;
    directions: Array<{ name: string; count: number }>;
  };
  skillTopN: Array<{ name: string; count: number }>;
  salary: { avgMin: number | null; avgMax: number | null };
  educationDistribution: Record<string, number>;
  /** 招聘漏斗：岗位浏览→投递→处理→录用（口径：投递状态计数转化） */
  funnel: {
    submitted: number;
    viewed: number;
    interview: number;
    offered: number;
    viewedRate: number;
    interviewRate: number;
    offerRate: number;
  };
  /** 响应时效：投递到首次状态流转的平均处理时长（小时） */
  response: { avgResponseHours: number | null; sampleCount: number };
  /** 历史录用双视角：名称关联历届去向数据 */
  history: {
    total: number;
    trend: Array<{ year: number; count: number }>;
    directions: Array<{ name: string; count: number }>;
  };
  activity: { lastLoginAt: string | null; recentPublishedJobs: number };
  coopNotes: Array<{
    id: string;
    contact: string | null;
    content: string;
    createdByName: string;
    createdAt: string;
  }>;
}

const GRADE_STAGE_LABELS: Record<string, string> = {
  BACHELOR_1: '本科一年级',
  BACHELOR_2: '本科二年级',
  BACHELOR_3: '本科三年级',
  BACHELOR_4: '本科四年级（毕业学年）',
  MASTER_1: '硕士一年级',
  MASTER_2: '硕士二年级',
  MASTER_3: '硕士三年级（毕业学年）',
  DOCTORATE: '博士',
};

@Injectable()
export class AnalyticsProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AnalyticsAuditService,
    private readonly aiSummary: AiSummaryService,
  ) {}

  // ---------------------------------------------------------------------------
  // F11-10 学生个体画像
  // ---------------------------------------------------------------------------

  async getStudentProfile(studentId: string, actor: ProfileActor): Promise<StudentProfileView> {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        studentNo: true,
        name: true,
        major: true,
        degree: true,
        gradeStage: true,
        enrollmentYear: true,
        graduationYear: true,
        matchEnabled: true,
        profileCompleteness: true,
        skills: true,
        projects: true,
        educationExperiences: true,
        expectedJobDirection: true,
        expectedCities: true,
        expectedSalaryMin: true,
        expectedSalaryMax: true,
        employmentType: true,
        updatedAt: true,
        createdAt: true,
        user: { select: { lastLoginAt: true, status: true } },
      },
    });
    if (!student) throw new NotFoundException('学生不存在');

    const [applications, matchResults, peers, notes, majorMap] = await Promise.all([
      this.prisma.application.findMany({
        where: { studentId },
        select: { status: true },
      }),
      this.prisma.matchResult.findMany({
        where: { studentId },
        orderBy: { matchScore: 'desc' },
        take: 5,
        select: {
          matchScore: true,
          reason: true,
          job: { select: { id: true, title: true, companyName: true } },
        },
      }),
      // 同类对比：同专业同年级在读生
      this.prisma.student.findMany({
        where: { major: student.major, gradeStage: student.gradeStage, id: { not: studentId } },
        select: {
          skills: true,
          _count: { select: { applications: true } },
        },
      }),
      this.prisma.studentProfileNote.findMany({
        where: { studentId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.majorCollegeMap.findUnique({
        where: { major: student.major },
        select: { college: true },
      }),
    ]);

    const skillNames = this.objectArray(student.skills)
      .map((s) => (typeof s.name === 'string' ? s.name : null))
      .filter((name): name is string => !!name);
    const projects = this.objectArray(student.projects).map((p) => ({
      name: typeof p.name === 'string' ? p.name : '',
      type: typeof p.type === 'string' ? p.type : null,
    }));
    const certificates = this.objectArray(student.educationExperiences)
      .map((e) => (typeof e.certificate === 'string' ? e.certificate : null))
      .filter((name): name is string => !!name);

    const statusCount = (status: string): number =>
      applications.filter((a) => a.status === status).length;
    const submitted = applications.length;
    const viewed =
      statusCount('VIEWED') + statusCount('INTERVIEW_INVITED') + statusCount('OFFERED');
    const interview = statusCount('INTERVIEW_INVITED') + statusCount('OFFERED');
    const offered = statusCount('OFFERED');

    const peerApplications = peers.map((p) => p._count.applications);
    const peerSkillCounts = peers.map((p) => this.objectArray(p.skills).length);
    const peerSkillCounter = new Map<string, number>();
    for (const peer of peers) {
      for (const skill of this.objectArray(peer.skills)) {
        if (typeof skill.name === 'string') {
          peerSkillCounter.set(skill.name, (peerSkillCounter.get(skill.name) ?? 0) + 1);
        }
      }
    }

    const guidanceRecords = notes
      .filter((n) => n.kind === 'GUIDANCE')
      .map((n) => ({
        id: n.id,
        method: n.method,
        content: n.content,
        nextStep: n.nextStep,
        createdByName: n.createdByName,
        createdAt: n.createdAt.toISOString(),
      }));
    const flagNote = notes.find((n) => n.kind === 'FLAG');

    const view: StudentProfileView = {
      basic: {
        studentId: student.id,
        studentNo: student.studentNo,
        name: student.name,
        college: majorMap?.college ?? null,
        major: student.major,
        degree: student.degree,
        degreeLabel: DEGREE_LABELS[student.degree] ?? student.degree,
        gradeStage: GRADE_STAGE_LABELS[student.gradeStage] ?? student.gradeStage,
        enrollmentYear: student.enrollmentYear,
        graduationYear: student.graduationYear,
        matchEnabled: student.matchEnabled,
        profileCompleteness: student.profileCompleteness,
      },
      ability: {
        radar: this.buildStudentAbilityRadar({
          skillCount: skillNames.length,
          projectCount: projects.length,
          completeness: student.profileCompleteness,
          degree: student.degree,
          applicationCount: submitted,
        }),
        skillNames,
        certificates,
        projectCount: projects.length,
        projects,
      },
      intention: {
        expectedJobDirection: student.expectedJobDirection,
        expectedCities: student.expectedCities,
        expectedSalaryMin: student.expectedSalaryMin,
        expectedSalaryMax: student.expectedSalaryMax,
        employmentType: student.employmentType,
      },
      funnel: {
        submitted,
        viewed,
        interview,
        offered,
        viewedRate: this.rate(viewed, submitted),
        interviewRate: this.rate(interview, submitted),
        offerRate: this.rate(offered, submitted),
      },
      matchTopN: matchResults.map((m) => ({
        jobId: m.job.id,
        jobTitle: m.job.title,
        companyName: m.job.companyName,
        matchScore: Number(m.matchScore),
        reason: m.reason,
      })),
      peer: {
        peerTotal: peers.length,
        avgApplications: this.avg(peerApplications),
        avgSkillCount: this.avg(peerSkillCounts),
        topSkills: [...peerSkillCounter.entries()]
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 5),
        mySkillCount: skillNames.length,
        myApplicationCount: submitted,
      },
      activity: {
        lastLoginAt: student.user?.lastLoginAt?.toISOString() ?? null,
        resumeUpdatedAt: student.updatedAt.toISOString(),
        accountCreatedAt: student.createdAt.toISOString(),
      },
      guidanceRecords,
      attentionFlagged: flagNote?.flagged === true,
      attentionReason: flagNote?.flagged === true ? (flagNote.content ?? null) : null,
    };

    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.student_profile.view',
      targetType: 'student',
      targetId: studentId,
      detail: { studentNo: student.studentNo, name: student.name },
    });

    return view;
  }

  /** AI 画像摘要（首次生成+缓存，数据重大变化过期重算，可手动重试） */
  async getStudentAiSummary(
    studentId: string,
    actor: ProfileActor,
    refresh = false,
  ): Promise<{ content: string; source: string; generatedAt: string; cached: boolean }> {
    const view = await this.getStudentProfile(studentId, actor);
    const stats = this.studentStatsSnapshot(view);
    const prompt = [
      `请为高校就业办生成学生个体画像摘要（150 字内），指出优势、短板与指导切入点。`,
      `学生：${view.basic.name}，${view.basic.major}专业 ${view.basic.degreeLabel}，${view.basic.gradeStage}。`,
      `技能（${view.ability.skillNames.length} 项）：${view.ability.skillNames.slice(0, 8).join('、') || '未填写'}。`,
      `项目/实习 ${view.ability.projectCount} 段；简历完整度 ${view.basic.profileCompleteness}/100。`,
      `求职意向：${view.intention.expectedJobDirection ?? '未填写'}；期望城市 ${view.intention.expectedCities.join('、') || '未填写'}。`,
      `投递漏斗：投递 ${view.funnel.submitted} → 查看 ${view.funnel.viewed} → 面试 ${view.funnel.interview} → Offer ${view.funnel.offered}。`,
      `同类对比：投递均值 ${view.peer.avgApplications}，技能数均值 ${view.peer.avgSkillCount}。`,
    ].join('\n');

    const result = await this.aiSummary.getSummary({
      targetType: 'STUDENT_PROFILE',
      targetId: studentId,
      prompt,
      stats,
      fallbackTitle: `${view.basic.name} 的画像`,
      refresh,
    });
    return result;
  }

  /** 添加指导记录（时间线：时间/方式/内容/下一步），操作留审计痕迹 */
  async addGuidanceRecord(
    studentId: string,
    input: { method: string; content: string; nextStep?: string | null },
    actor: ProfileActor,
  ): Promise<{ id: string }> {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true },
    });
    if (!student) throw new NotFoundException('学生不存在');
    const note = await this.prisma.studentProfileNote.create({
      data: {
        studentId,
        kind: 'GUIDANCE',
        method: input.method,
        content: input.content,
        nextStep: input.nextStep ?? null,
        createdById: actor.id,
        createdByName: actor.name,
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.student_profile.guidance_note',
      targetType: 'student',
      targetId: studentId,
    });
    return { id: note.id };
  }

  /** 标记/取消「重点关注」（与 F7 互通展示），操作留审计痕迹 */
  async setAttentionFlag(
    studentId: string,
    flagged: boolean,
    reason: string | null,
    actor: ProfileActor,
  ): Promise<{ flagged: boolean }> {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true },
    });
    if (!student) throw new NotFoundException('学生不存在');
    await this.prisma.studentProfileNote.create({
      data: {
        studentId,
        kind: 'FLAG',
        content: flagged
          ? reason?.trim() || '标记为重点关注'
          : `取消重点关注${reason?.trim() ? `：${reason.trim()}` : ''}`,
        flagged,
        createdById: actor.id,
        createdByName: actor.name,
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.student_profile.attention_flag',
      targetType: 'student',
      targetId: studentId,
      detail: { flagged, reason },
    });
    return { flagged };
  }

  /** 在册学生「重点关注」标记批量查询（P41 列表列展示用） */
  async getAttentionFlags(studentIds: string[]): Promise<Record<string, boolean>> {
    if (!studentIds.length) return {};
    const flags = await this.prisma.studentProfileNote.findMany({
      where: { studentId: { in: studentIds }, kind: 'FLAG' },
      orderBy: { createdAt: 'desc' },
      select: { studentId: true, flagged: true },
    });
    // 每个学生取最新一条 FLAG 的值
    const result: Record<string, boolean> = {};
    for (const flag of flags) {
      if (!(flag.studentId in result)) {
        result[flag.studentId] = flag.flagged === true;
      }
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // F11-11 企业个体画像
  // ---------------------------------------------------------------------------

  async getEnterpriseProfile(
    enterpriseId: string,
    actor: ProfileActor,
  ): Promise<EnterpriseProfileView> {
    const enterprise = await this.prisma.enterprise.findUnique({
      where: { id: enterpriseId },
      select: {
        id: true,
        name: true,
        industry: true,
        scale: true,
        contactName: true,
        contactPhone: true,
        createdAt: true,
        user: { select: { lastLoginAt: true } },
        jobs: {
          select: {
            id: true,
            title: true,
            skillTags: true,
            salaryMin: true,
            salaryMax: true,
            educationRequirement: true,
            status: true,
            publishedAt: true,
          },
        },
      },
    });
    if (!enterprise) throw new NotFoundException('企业不存在');

    const [applications, notes, historyRecords] = await Promise.all([
      this.prisma.application.findMany({
        where: { job: { enterpriseId } },
        select: { status: true, createdAt: true, statusHistory: true },
      }),
      this.prisma.enterpriseProfileNote.findMany({
        where: { enterpriseId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      // 历史录用双视角：企业名称精确关联历届去向
      this.prisma.employmentRecord.findMany({
        where: { employer: enterprise.name, destinationType: 'EMPLOYED' },
        select: { graduationYear: true, jobTitle: true },
      }),
    ]);

    const publishedJobs = enterprise.jobs.filter((j) => j.status === 'PUBLISHED');
    const directionCounter = new Map<string, number>();
    const skillCounter = new Map<string, number>();
    for (const job of publishedJobs) {
      directionCounter.set(job.title, (directionCounter.get(job.title) ?? 0) + 1);
      for (const tag of job.skillTags) skillCounter.set(tag, (skillCounter.get(tag) ?? 0) + 1);
    }

    const statusCount = (status: string): number =>
      applications.filter((a) => a.status === status).length;
    const submitted = applications.length;
    const viewed =
      statusCount('VIEWED') + statusCount('INTERVIEW_INVITED') + statusCount('OFFERED');
    const interview = statusCount('INTERVIEW_INVITED') + statusCount('OFFERED');
    const offered = statusCount('OFFERED');

    // 响应时效：投递 → 首次状态流转 的平均处理时长（小时）
    const responseHours: number[] = [];
    for (const application of applications) {
      const history = this.objectArray(application.statusHistory);
      const firstMove = history.find((h) => h.status && h.status !== 'SUBMITTED');
      if (firstMove && typeof firstMove.at === 'string') {
        const at = new Date(firstMove.at).getTime();
        if (!Number.isNaN(at)) {
          responseHours.push(Math.max(0, (at - application.createdAt.getTime()) / 3600000));
        }
      }
    }

    const historyYearCounter = new Map<number, number>();
    const historyDirections = new Map<string, number>();
    for (const record of historyRecords) {
      historyYearCounter.set(
        record.graduationYear,
        (historyYearCounter.get(record.graduationYear) ?? 0) + 1,
      );
      historyDirections.set(
        record.jobTitle ?? '未标注',
        (historyDirections.get(record.jobTitle ?? '未标注') ?? 0) + 1,
      );
    }

    // 活跃度：最近登录 + 近 30 天发布岗位数
    const thirtyDaysAgo = Date.now() - 30 * 24 * 3600 * 1000;
    const recentPublishedJobs = publishedJobs.filter(
      (j) => j.publishedAt && j.publishedAt.getTime() >= thirtyDaysAgo,
    ).length;

    const educationDistribution: Record<string, number> = {};
    for (const edu of new Set(publishedJobs.map((j) => j.educationRequirement))) {
      educationDistribution[DEGREE_LABELS[edu] ?? edu] = publishedJobs.filter(
        (j) => j.educationRequirement === edu,
      ).length;
    }

    const view: EnterpriseProfileView = {
      basic: {
        enterpriseId: enterprise.id,
        name: enterprise.name,
        industry: enterprise.industry,
        scale: enterprise.scale,
        contactName: enterprise.contactName,
        contactPhone: enterprise.contactPhone,
        joinedAt: enterprise.createdAt.toISOString(),
      },
      jobs: {
        total: enterprise.jobs.length,
        published: publishedJobs.length,
        directions: [...directionCounter.entries()]
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
      },
      skillTopN: [...skillCounter.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      salary: {
        avgMin: this.avg(publishedJobs.map((j) => j.salaryMin)),
        avgMax: this.avg(publishedJobs.map((j) => j.salaryMax)),
      },
      educationDistribution,
      funnel: {
        submitted,
        viewed,
        interview,
        offered,
        viewedRate: this.rate(viewed, submitted),
        interviewRate: this.rate(interview, submitted),
        offerRate: this.rate(offered, submitted),
      },
      response: {
        avgResponseHours: responseHours.length
          ? Math.round((responseHours.reduce((a, b) => a + b, 0) / responseHours.length) * 10) / 10
          : null,
        sampleCount: responseHours.length,
      },
      history: {
        total: historyRecords.length,
        trend: [...historyYearCounter.entries()]
          .map(([year, count]) => ({ year, count }))
          .sort((a, b) => a.year - b.year),
        directions: [...historyDirections.entries()]
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
      },
      activity: {
        lastLoginAt: enterprise.user?.lastLoginAt?.toISOString() ?? null,
        recentPublishedJobs,
      },
      coopNotes: notes.map((n) => ({
        id: n.id,
        contact: n.contact,
        content: n.content,
        createdByName: n.createdByName,
        createdAt: n.createdAt.toISOString(),
      })),
    };

    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.enterprise_profile.view',
      targetType: 'enterprise',
      targetId: enterpriseId,
      detail: { name: enterprise.name },
    });

    return view;
  }

  /** AI 企业画像摘要（策略同 F11-10） */
  async getEnterpriseAiSummary(
    enterpriseId: string,
    actor: ProfileActor,
    refresh = false,
  ): Promise<{ content: string; source: string; generatedAt: string; cached: boolean }> {
    const view = await this.getEnterpriseProfile(enterpriseId, actor);
    const stats = this.enterpriseStatsSnapshot(view);
    const prompt = [
      `请为高校就业办生成企业画像摘要（150 字内），指出招聘偏好、合作价值与对接建议。`,
      `企业：${view.basic.name}，行业 ${view.basic.industry ?? '未标注'}，规模 ${view.basic.scale ?? '未标注'}。`,
      `在招岗位 ${view.jobs.published} 个（累计 ${view.jobs.total}）；技能需求 Top N：${
        view.skillTopN
          .slice(0, 5)
          .map((s) => `${s.name}(${s.count})`)
          .join('、') || '无'
      }。`,
      `招聘漏斗：投递 ${view.funnel.submitted} → 查看 ${view.funnel.viewed} → 面试 ${view.funnel.interview} → 录用 ${view.funnel.offered}；平均响应 ${view.response.avgResponseHours ?? '—'} 小时。`,
      `历史录用（近几届）：共 ${view.history.total} 人。`,
    ].join('\n');

    return this.aiSummary.getSummary({
      targetType: 'ENTERPRISE_PROFILE',
      targetId: enterpriseId,
      prompt,
      stats,
      fallbackTitle: `${view.basic.name} 的画像`,
      refresh,
    });
  }

  /** 添加合作备注（对接人/合作历史），操作留审计痕迹 */
  async addCoopNote(
    enterpriseId: string,
    input: { contact?: string | null; content: string },
    actor: ProfileActor,
  ): Promise<{ id: string }> {
    const enterprise = await this.prisma.enterprise.findUnique({
      where: { id: enterpriseId },
      select: { id: true },
    });
    if (!enterprise) throw new NotFoundException('企业不存在');
    const note = await this.prisma.enterpriseProfileNote.create({
      data: {
        enterpriseId,
        contact: input.contact ?? null,
        content: input.content,
        createdById: actor.id,
        createdByName: actor.name,
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorRole: actor.role,
      actorName: actor.name,
      action: 'analytics.enterprise_profile.coop_note',
      targetType: 'enterprise',
      targetId: enterpriseId,
    });
    return { id: note.id };
  }

  // ---------------------------------------------------------------------------
  // 内部
  // ---------------------------------------------------------------------------

  /**
   * 学生能力雷达（五维，口径固定可复算）：
   * 技能广度 = min(技能数,10)×10；项目经历 = min(段数,5)×20；
   * 简历完整度 = profileCompleteness；学历背景 = 学历基准分（专科60/本科75/硕士90/博士100）；
   * 投递活跃度 = min(投递数,10)×10。
   */
  private buildStudentAbilityRadar(input: {
    skillCount: number;
    projectCount: number;
    completeness: number;
    degree: string;
    applicationCount: number;
  }): Array<{ dimension: string; score: number }> {
    const degreeScore =
      input.degree === 'DOCTORATE'
        ? 100
        : input.degree === 'MASTER'
          ? 90
          : input.degree === 'BACHELOR'
            ? 75
            : 60;
    return [
      { dimension: '技能广度', score: Math.min(input.skillCount, 10) * 10 },
      { dimension: '项目经历', score: Math.min(input.projectCount, 5) * 20 },
      { dimension: '简历完整度', score: input.completeness },
      { dimension: '学历背景', score: degreeScore },
      { dimension: '投递活跃度', score: Math.min(input.applicationCount, 10) * 10 },
    ];
  }

  /** 摘要输入快照（哈希判断数据重大变化：模块数值变化即触发重算） */
  private studentStatsSnapshot(view: StudentProfileView): Record<string, unknown> {
    return {
      funnel: view.funnel,
      radar: view.ability.radar,
      skillCount: view.ability.skillNames.length,
      projectCount: view.ability.projectCount,
      completeness: view.basic.profileCompleteness,
      intention: view.intention,
      peer: { avgApplications: view.peer.avgApplications, avgSkillCount: view.peer.avgSkillCount },
      matchTopCount: view.matchTopN.length,
    };
  }

  private enterpriseStatsSnapshot(view: EnterpriseProfileView): Record<string, unknown> {
    return {
      jobs: { total: view.jobs.total, published: view.jobs.published },
      skillTopN: view.skillTopN,
      funnel: view.funnel,
      response: view.response,
      history: { total: view.history.total, trend: view.history.trend },
      activity: view.activity,
    };
  }

  private objectArray(value: unknown): Array<Record<string, unknown>> {
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is Record<string, unknown> =>
        !!item && typeof item === 'object' && !Array.isArray(item),
    );
  }

  private rate(part: number, total: number): number {
    return total === 0 ? 0 : Math.round((part / total) * 1000) / 10;
  }

  private avg(values: Array<number | null | undefined>): number | null {
    const nums = values.filter((v): v is number => v !== null && v !== undefined);
    return nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
  }
}
