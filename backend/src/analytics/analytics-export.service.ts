import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AnalyticsStatService } from './analytics-stat.service';
import { AnalyticsProfileService } from './analytics-profile.service';
import { decryptField } from './analytics-crypto.util';
import { DEGREE_LABELS, DESTINATION_LABELS } from './analytics-dict.util';
import { buildCsv, buildSpreadsheetXml } from './analytics-spreadsheet.util';
import { buildPdf } from './analytics-pdf.util';
import type { ProfileActor } from './analytics-profile.service';

/**
 * F11-07 分析导出：Excel（明细，仅就业办）与 PDF（报告版）双导出，
 * 数据与页面统计口径同源（AnalyticsStatService），保证导出与页面数据一致。
 */

const STUDENT_EXPORT_HEADERS = [
  '毕业年份',
  '学号',
  '姓名',
  '学院',
  '专业',
  '学历',
  '去向类型',
  '就业单位',
  '岗位名称',
  '城市',
  '行业',
  '单位性质',
  '薪资下限',
  '薪资上限',
] as const;

@Injectable()
export class AnalyticsExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly statService: AnalyticsStatService,
    private readonly profileService: AnalyticsProfileService,
  ) {}

  /**
   * 学生分析导出。
   * - format=xls：SpreadsheetML 明细（解密到人，仅就业办）；
   * - format=csv：同口径文本导出；
   * - format=pdf：报告版（指标卡 + 图表数据表 + 趋势）。
   */
  async exportStudentAnalysis(
    query: { college?: string; majors?: string[]; graduationYear?: number; degree?: string },
    format: 'xls' | 'csv' | 'pdf',
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    const summary = await this.statService.getStudentAnalysis(query);
    const records = await this.prisma.employmentRecord.findMany({
      where: {
        ...(query.graduationYear ? { graduationYear: query.graduationYear } : {}),
        ...(query.college ? { college: query.college } : {}),
        ...(query.majors?.length ? { major: { in: query.majors } } : {}),
        ...(query.degree
          ? { degree: query.degree as 'ASSOCIATE' | 'BACHELOR' | 'MASTER' | 'DOCTORATE' }
          : {}),
      },
      orderBy: [{ graduationYear: 'desc' }, { major: 'asc' }],
    });

    const rows = records.map((r) => [
      r.graduationYear,
      this.decryptSafe(r.studentNoCipher),
      this.decryptSafe(r.nameCipher),
      r.college ?? '',
      r.major,
      DEGREE_LABELS[r.degree] ?? r.degree,
      DESTINATION_LABELS[r.destinationType] ?? r.destinationType,
      r.employer ?? '',
      r.jobTitle ?? '',
      r.city ?? '',
      r.industry ?? '',
      r.orgNature ?? '',
      r.salaryMin ?? '',
      r.salaryMax ?? '',
    ]);

    if (format === 'pdf') {
      return this.studentPdf(query, summary);
    }
    if (format === 'csv') {
      return {
        filename: '学生就业分析明细.csv',
        buffer: buildCsv([...STUDENT_EXPORT_HEADERS], rows),
        contentType: 'text/csv; charset=utf-8',
      };
    }
    return {
      filename: '学生就业分析明细.xls',
      buffer: Buffer.from(
        buildSpreadsheetXml([
          { name: '就业明细', headers: [...STUDENT_EXPORT_HEADERS], rows },
          {
            name: '指标汇总',
            headers: ['指标', '数值'],
            rows: [
              ['总人数', summary.kpi.total],
              ['就业率(%)', summary.kpi.employmentRate],
              ['升学率(%)', summary.kpi.furtherStudyRate],
              ['待就业率(%)', summary.kpi.unemployedRate],
              ...summary.industryDistribution.map((i) => [`行业:${i.name}`, i.count]),
            ],
          },
        ]),
        'utf8',
      ),
      contentType: 'application/vnd.ms-excel',
    };
  }

  /** 企业分析导出（明细=企业关联列表 + 需求分布） */
  async exportEnterpriseAnalysis(
    query: {
      source?: 'ALL' | 'HISTORY' | 'PLATFORM';
      region?: string;
      city?: string;
      industry?: string;
      enterprise?: string;
    },
    format: 'xls' | 'csv' | 'pdf',
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    const summary = await this.statService.getEnterpriseAnalysis(query);

    const rows: Array<Array<string | number | null>> = summary.companies.map((c) => [
      c.name,
      c.settled ? '已入驻' : '未入驻',
      c.industry ?? '',
      c.historyCount,
      c.platformJobCount,
      c.historyCount + c.platformJobCount,
    ]);

    if (format === 'pdf') {
      return this.enterprisePdf(query, summary);
    }
    const headers = ['企业名称', '入驻状态', '行业', '历史录用人数', '在招岗位数', '合计'] as const;
    if (format === 'csv') {
      return {
        filename: '企业岗位需求分析.csv',
        buffer: buildCsv([...headers], rows),
        contentType: 'text/csv; charset=utf-8',
      };
    }
    return {
      filename: '企业岗位需求分析.xls',
      buffer: Buffer.from(
        buildSpreadsheetXml([
          { name: '企业关联列表', headers: [...headers], rows },
          {
            name: '技能需求TopN',
            headers: ['技能', '需求数'],
            rows: summary.skillTopN.map((s) => [s.name, s.count]),
          },
        ]),
        'utf8',
      ),
      contentType: 'application/vnd.ms-excel',
    };
  }

  /** F11-10 学生画像 PDF 导出（图表数据 + AI 摘要） */
  async exportStudentProfilePdf(
    studentId: string,
    actor: ProfileActor,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const profile = await this.profileService.getStudentProfile(studentId, actor);
    let summary: string | null = null;
    try {
      const ai = await this.profileService.getStudentAiSummary(studentId, actor);
      summary = ai.content;
    } catch {
      summary = null;
    }

    const buffer = buildPdf({
      title: `学生个体画像 · ${profile.basic.name}（${profile.basic.studentNo}）`,
      paragraphs: summary ? [summary] : ['（AI 摘要暂不可用，以下为统计模块数据。）'],
      headings: [
        {
          text: '基本信息',
          lines: [
            `学院/专业：${profile.basic.college ?? '—'} / ${profile.basic.major}`,
            `学历/年级：${profile.basic.degreeLabel} / ${profile.basic.gradeStage}`,
            `入学年份：${profile.basic.enrollmentYear}；毕业年份：${profile.basic.graduationYear}`,
            `简历完整度：${profile.basic.profileCompleteness}/100`,
          ],
        },
        {
          text: '能力画像（雷达五维）',
          lines: profile.ability.radar.map((r) => `${r.dimension}：${r.score}`),
        },
        {
          text: '求职意向',
          lines: [
            `岗位方向：${profile.intention.expectedJobDirection ?? '未填写'}`,
            `期望城市：${profile.intention.expectedCities.join('、') || '未填写'}`,
            `期望薪资：${profile.intention.expectedSalaryMin ?? '不限'} ~ ${profile.intention.expectedSalaryMax ?? '不限'} 元/月`,
          ],
        },
        {
          text: '投递漏斗',
          lines: [
            `投递 ${profile.funnel.submitted} → 已查看 ${profile.funnel.viewed}（${profile.funnel.viewedRate}%）→ 面试 ${profile.funnel.interview}（${profile.funnel.interviewRate}%）→ Offer ${profile.funnel.offered}（${profile.funnel.offerRate}%）`,
          ],
        },
        {
          text: '匹配推荐 Top N',
          lines: profile.matchTopN.map(
            (m, i) => `${i + 1}. ${m.jobTitle}（${m.companyName}）匹配度 ${m.matchScore}`,
          ) || ['暂无匹配结果'],
        },
        {
          text: '同类对比（同专业同年级）',
          lines: [
            `同辈人数：${profile.peer.peerTotal}；平均投递 ${profile.peer.avgApplications}；平均技能数 ${profile.peer.avgSkillCount}`,
          ],
        },
        {
          text: '指导记录',
          lines: profile.guidanceRecords.map(
            (g) => `${g.createdAt.slice(0, 10)} ${g.method ?? ''} ${g.createdByName}：${g.content}`,
          ) || ['暂无指导记录'],
        },
      ],
      footer: `生成时间：${new Date().toLocaleString('zh-CN')} · 仅就业办/系统管理员留存`,
    });
    return { filename: `学生画像-${profile.basic.name}.pdf`, buffer };
  }

  /** F11-11 企业画像 PDF 导出（同策略） */
  async exportEnterpriseProfilePdf(
    enterpriseId: string,
    actor: ProfileActor,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const profile = await this.profileService.getEnterpriseProfile(enterpriseId, actor);
    let summary: string | null = null;
    try {
      const ai = await this.profileService.getEnterpriseAiSummary(enterpriseId, actor);
      summary = ai.content;
    } catch {
      summary = null;
    }

    const buffer = buildPdf({
      title: `企业个体画像 · ${profile.basic.name}`,
      paragraphs: summary ? [summary] : ['（AI 摘要暂不可用，以下为统计模块数据。）'],
      headings: [
        {
          text: '企业信息',
          lines: [
            `行业/规模：${profile.basic.industry ?? '—'} / ${profile.basic.scale ?? '—'}`,
            `联系人：${profile.basic.contactName}${profile.basic.contactPhone ? `（${profile.basic.contactPhone}）` : ''}`,
            `入驻时间：${profile.basic.joinedAt.slice(0, 10)}`,
          ],
        },
        {
          text: '岗位发布统计',
          lines: [
            `累计 ${profile.jobs.total} 个，在招 ${profile.jobs.published} 个`,
            `岗位方向：${profile.jobs.directions.map((d) => `${d.name}(${d.count})`).join('、') || '无'}`,
          ],
        },
        {
          text: '技能需求 Top N',
          lines: profile.skillTopN.map((s) => `${s.name}：${s.count}`),
        },
        {
          text: '招聘漏斗与响应时效',
          lines: [
            `投递 ${profile.funnel.submitted} → 已查看 ${profile.funnel.viewed}（${profile.funnel.viewedRate}%）→ 面试 ${profile.funnel.interview}（${profile.funnel.interviewRate}%）→ 录用 ${profile.funnel.offered}（${profile.funnel.offerRate}%）`,
            `平均响应时长：${profile.response.avgResponseHours ?? '—'} 小时（样本 ${profile.response.sampleCount}）`,
          ],
        },
        {
          text: '历史录用（双视角）',
          lines: [
            `历届录用共 ${profile.history.total} 人`,
            ...profile.history.trend.map((t) => `${t.year} 届：${t.count} 人`),
          ],
        },
        {
          text: '合作备注',
          lines: profile.coopNotes.map(
            (n) =>
              `${n.createdAt.slice(0, 10)} ${n.contact ?? ''} ${n.createdByName}：${n.content}`,
          ) || ['暂无合作备注'],
        },
      ],
      footer: `生成时间：${new Date().toLocaleString('zh-CN')} · 仅就业办/系统管理员留存`,
    });
    return { filename: `企业画像-${profile.basic.name}.pdf`, buffer };
  }

  // ---------------------------------------------------------------------------

  private studentPdf(
    query: Record<string, unknown>,
    summary: Awaited<ReturnType<AnalyticsStatService['getStudentAnalysis']>>,
  ): { filename: string; buffer: Buffer; contentType: string } {
    const buffer = buildPdf({
      title: '学生就业分析报告',
      paragraphs: [
        `统计范围：${query.graduationYear ? `${query.graduationYear} 届` : '全部年份'}${query.college ? ` · ${query.college}` : ' · 全部学院'}${query.degree ? ` · ${query.degree}` : ''}`,
        `总人数 ${summary.kpi.total}，就业率 ${summary.kpi.employmentRate}%，升学率 ${summary.kpi.furtherStudyRate}%，待就业率 ${summary.kpi.unemployedRate}%。`,
      ],
      headings: [
        {
          text: '去向分布',
          lines: summary.destinationDistribution.map((d) => `${d.name}：${d.count}`),
        },
        {
          text: '行业分布',
          lines: summary.industryDistribution.map((d) => `${d.name}：${d.count}`),
        },
        {
          text: '单位性质分布',
          lines: summary.orgNatureDistribution.map((d) => `${d.name}：${d.count}`),
        },
        {
          text: '地区分布（大区）',
          lines: summary.regionDistribution.map((d) => `${d.region}：${d.count}`),
        },
        {
          text: '学院横向对比',
          lines: summary.collegeComparison.map(
            (c) =>
              `${c.college}：${c.total} 人，就业率 ${c.employmentRate}%，升学率 ${c.furtherStudyRate}%`,
          ) || ['（已选择具体学院，无横向对比）'],
        },
        {
          text: '逐年趋势',
          lines: summary.yearlyTrend.map(
            (t) =>
              `${t.year} 届：${t.total} 人，就业率 ${t.employmentRate}%，升学率 ${t.furtherStudyRate}%`,
          ),
        },
      ],
      footer: `生成时间：${new Date().toLocaleString('zh-CN')} · 明细导出请使用 Excel 版（仅就业办）`,
    });
    return { filename: '学生就业分析报告.pdf', buffer, contentType: 'application/pdf' };
  }

  private enterprisePdf(
    query: Record<string, unknown>,
    summary: Awaited<ReturnType<AnalyticsStatService['getEnterpriseAnalysis']>>,
  ): { filename: string; buffer: Buffer; contentType: string } {
    const buffer = buildPdf({
      title: '企业岗位需求分析报告',
      paragraphs: [
        `统计范围：来源 ${query.source ?? 'ALL'}${query.region ? ` · ${query.region}` : ''}${query.industry ? ` · ${query.industry}` : ''}`,
        `历史录用企业 ${summary.kpi.historyEmployers} 家（已入驻 ${summary.kpi.settledCount} / 未入驻 ${summary.kpi.unsettledCount}）；平台在招岗位 ${summary.kpi.platformJobs} 个，需求人数 ${summary.kpi.totalDemand}。`,
      ],
      headings: [
        {
          text: '行业需求分布',
          lines: summary.industryDistribution.map((d) => `${d.name}：${d.count}`),
        },
        { text: '技能需求 Top N', lines: summary.skillTopN.map((d) => `${d.name}：${d.count}`) },
        {
          text: '岗位方向需求分布',
          lines: summary.directionDistribution.map((d) => `${d.name}：${d.count}`),
        },
        {
          text: '薪资区间分布（平台在招）',
          lines: summary.salaryBuckets.map((d) => `${d.label}：${d.count}`),
        },
        {
          text: '地区分布（大区）',
          lines: summary.regionDistribution.map((d) => `${d.region}：${d.count}`),
        },
      ],
      footer: `生成时间：${new Date().toLocaleString('zh-CN')} · 数据源：历届去向 + 平台在招岗位（已标注来源）`,
    });
    return { filename: '企业岗位需求分析报告.pdf', buffer, contentType: 'application/pdf' };
  }

  private decryptSafe(cipher: string): string {
    try {
      return decryptField(cipher);
    } catch {
      return '（解密失败）';
    }
  }
}
