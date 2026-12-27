import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { decryptField } from './analytics-crypto.util';
import {
  DEGREE_LABELS,
  DESTINATION_LABELS,
  groupByRegion,
  regionOfCity,
} from './analytics-dict.util';

/**
 * F11-05 学生就业分析 / F11-06 企业岗位需求分析（P47 统计服务，纯聚合、数值可复算）。
 *
 * 口径说明：
 * - 就业率 =（就业 + 出国 + 自由职业）/ 总数；升学率 = 升学 / 总数；待就业率 = 待就业 / 总数；
 * - 企业分析合并两个数据源：历届去向记录（历史视角）+ 平台已发布岗位（现状需求），
 *   所有分布按来源拆分标注；历史企业按名称精确匹配 Enterprise.name 判定「已入驻」。
 */

export interface StudentAnalysisQuery {
  /** 学院（空/未传 = 全部学院，触发学院横向对比） */
  college?: string;
  /** 专业（级联选择，可多选） */
  majors?: string[];
  /** 毕业年份（单选主轴） */
  graduationYear?: number;
  /** 学历主轴 */
  degree?: string;
}

export interface EnterpriseAnalysisQuery {
  /** 数据来源：ALL=合并 / HISTORY=仅历史去向 / PLATFORM=仅平台在招 */
  source?: 'ALL' | 'HISTORY' | 'PLATFORM';
  region?: string;
  city?: string;
  industry?: string;
  enterprise?: string;
}

export interface DistributionItem {
  name: string;
  count: number;
}

export interface RegionDistributionItem {
  region: string;
  count: number;
  cities: Array<{ city: string; count: number }>;
}

export interface CollegeCompareItem {
  college: string;
  total: number;
  employmentRate: number;
  furtherStudyRate: number;
  destinations: Record<string, number>;
}

export interface YearTrendItem {
  year: number;
  total: number;
  employmentRate: number;
  furtherStudyRate: number;
  avgSalaryMin: number | null;
  avgSalaryMax: number | null;
  industryTop: string | null;
}

export interface StudentAnalysisSummary {
  kpi: {
    total: number;
    employed: number;
    furtherStudy: number;
    unemployed: number;
    employmentRate: number;
    furtherStudyRate: number;
    unemployedRate: number;
    avgSalaryMin: number | null;
    avgSalaryMax: number | null;
  };
  destinationDistribution: DistributionItem[];
  industryDistribution: DistributionItem[];
  orgNatureDistribution: DistributionItem[];
  directionDistribution: DistributionItem[];
  regionDistribution: RegionDistributionItem[];
  /** 未选择具体学院时展示各学院横向对比 */
  collegeComparison: CollegeCompareItem[];
  yearlyTrend: YearTrendItem[];
}

export interface StudentRecordDetail {
  id: string;
  graduationYear: number;
  studentNo: string;
  name: string;
  major: string;
  college: string | null;
  degree: string;
  destinationType: string;
  employer: string | null;
  jobTitle: string | null;
  city: string | null;
  industry: string | null;
  orgNature: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
}

export interface StudentPeerCompare {
  peerMajor: string;
  peerYear: number;
  peerTotal: number;
  destinationDistribution: DistributionItem[];
  industryDistribution: DistributionItem[];
  /** 同专业同届平均薪资（选填数据，无薪资返回 null） */
  avgSalaryMin: number | null;
  avgSalaryMax: number | null;
}

export interface CompanyListItem {
  name: string;
  settled: boolean;
  enterpriseId: string | null;
  industry: string | null;
  historyCount: number;
  platformJobCount: number;
}

export interface EnterpriseAnalysisSummary {
  kpi: {
    historyEmployers: number;
    settledCount: number;
    unsettledCount: number;
    platformJobs: number;
    totalDemand: number;
  };
  /** 岗位需求量趋势（平台岗位按发布月份，近 12 个月） */
  demandTrend: Array<{ month: string; count: number }>;
  industryDistribution: DistributionItem[];
  directionDistribution: DistributionItem[];
  skillTopN: DistributionItem[];
  salaryBuckets: Array<{ label: string; count: number }>;
  educationDistribution: DistributionItem[];
  majorDistribution: DistributionItem[];
  regionDistribution: RegionDistributionItem[];
  companies: CompanyListItem[];
}

export interface CompanyProfile {
  name: string;
  settled: boolean;
  enterpriseId: string | null;
  industry: string | null;
  scale: string | null;
  joinedAt: string | null;
  history: {
    total: number;
    trend: Array<{ year: number; count: number }>;
    directions: DistributionItem[];
    majors: DistributionItem[];
  };
  /** 在招需求视角（仅已入驻企业）；未入驻企业为 null（仅展示历史录用） */
  platform: {
    publishedJobs: number;
    directions: DistributionItem[];
    skillTopN: DistributionItem[];
    salaryMin: number | null;
    salaryMax: number | null;
    educationDistribution: Record<string, number>;
  } | null;
}

const SALARY_BUCKETS: Array<{ label: string; min: number | null; max: number | null }> = [
  { label: '5千以下', min: null, max: 5000 },
  { label: '5千-8千', min: 5000, max: 8000 },
  { label: '8千-1.2万', min: 8000, max: 12000 },
  { label: '1.2万-1.5万', min: 12000, max: 15000 },
  { label: '1.5万-2万', min: 15000, max: 20000 },
  { label: '2万-3万', min: 20000, max: 30000 },
  { label: '3万以上', min: 30000, max: null },
];

function rate(part: number, total: number): number {
  return total === 0 ? 0 : Math.round((part / total) * 1000) / 10;
}

function toDistribution(counter: Map<string, number>, topN?: number): DistributionItem[] {
  const items = [...counter.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
  return topN ? items.slice(0, topN) : items;
}

function bump(counter: Map<string, number>, key: string | null | undefined): void {
  if (!key) return;
  counter.set(key, (counter.get(key) ?? 0) + 1);
}

function avgNullable(values: Array<number | null | undefined>): number | null {
  const nums = values.filter((v): v is number => v !== null && v !== undefined);
  return nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
}

@Injectable()
export class AnalyticsStatService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------------------
  // F11-05 学生就业分析
  // ---------------------------------------------------------------------------

  private recordWhere(query: StudentAnalysisQuery): Prisma.EmploymentRecordWhereInput {
    return {
      ...(query.graduationYear ? { graduationYear: query.graduationYear } : {}),
      ...(query.college ? { college: query.college } : {}),
      ...(query.majors?.length ? { major: { in: query.majors } } : {}),
      ...(query.degree
        ? { degree: query.degree as Prisma.EnumEducationLevelFilter['equals'] }
        : {}),
    };
  }

  /** 主统计：指标卡 + 四类切面 + 大区分布 + 学院对比 + 逐年趋势 */
  async getStudentAnalysis(query: StudentAnalysisQuery): Promise<StudentAnalysisSummary> {
    const records = await this.prisma.employmentRecord.findMany({
      where: this.recordWhere(query),
      select: {
        graduationYear: true,
        college: true,
        destinationType: true,
        industry: true,
        orgNature: true,
        jobTitle: true,
        city: true,
        salaryMin: true,
        salaryMax: true,
      },
    });

    const total = records.length;
    const destination = new Map<string, number>();
    const industry = new Map<string, number>();
    const orgNature = new Map<string, number>();
    const direction = new Map<string, number>();
    const cityCounter = new Map<string, number>();

    for (const record of records) {
      bump(destination, DESTINATION_LABELS[record.destinationType] ?? record.destinationType);
      bump(industry, record.industry ?? '未填写');
      bump(orgNature, record.orgNature ?? '未填写');
      bump(direction, record.jobTitle ?? '未填写岗位名称');
      bump(cityCounter, record.city?.trim() || '未知');
    }

    const isEmployed = (type: string): boolean =>
      ['EMPLOYED', 'ABROAD', 'FREELANCE'].includes(type);
    const employed = records.filter((r) => isEmployed(r.destinationType)).length;
    const furtherStudy = records.filter((r) => r.destinationType === 'FURTHER_STUDY').length;
    const unemployed = records.filter((r) => r.destinationType === 'UNEMPLOYED').length;

    // 学院横向对比（全部学院口径）
    const collegeComparison: CollegeCompareItem[] = [];
    if (!query.college) {
      const byCollege = new Map<string, typeof records>();
      for (const record of records) {
        const key = record.college ?? '未分配学院';
        if (!byCollege.has(key)) byCollege.set(key, []);
        byCollege.get(key)!.push(record);
      }
      for (const [college, list] of byCollege) {
        const dest = new Map<string, number>();
        for (const record of list) {
          bump(dest, DESTINATION_LABELS[record.destinationType] ?? record.destinationType);
        }
        collegeComparison.push({
          college,
          total: list.length,
          employmentRate: rate(
            list.filter((r) => isEmployed(r.destinationType)).length,
            list.length,
          ),
          furtherStudyRate: rate(
            list.filter((r) => r.destinationType === 'FURTHER_STUDY').length,
            list.length,
          ),
          destinations: Object.fromEntries(dest),
        });
      }
      collegeComparison.sort((a, b) => b.total - a.total);
    }

    // 逐年趋势（未指定年份时展开全部年份）
    const byYear = new Map<number, typeof records>();
    for (const record of records) {
      if (!byYear.has(record.graduationYear)) byYear.set(record.graduationYear, []);
      byYear.get(record.graduationYear)!.push(record);
    }
    const yearlyTrend: YearTrendItem[] = [...byYear.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([year, list]) => {
        const yearIndustry = new Map<string, number>();
        for (const record of list) bump(yearIndustry, record.industry ?? '未填写');
        return {
          year,
          total: list.length,
          employmentRate: rate(
            list.filter((r) => isEmployed(r.destinationType)).length,
            list.length,
          ),
          furtherStudyRate: rate(
            list.filter((r) => r.destinationType === 'FURTHER_STUDY').length,
            list.length,
          ),
          avgSalaryMin: avgNullable(list.map((r) => r.salaryMin)),
          avgSalaryMax: avgNullable(list.map((r) => r.salaryMax)),
          industryTop: toDistribution(yearIndustry, 1)[0]?.name ?? null,
        };
      });

    return {
      kpi: {
        total,
        employed,
        furtherStudy,
        unemployed,
        employmentRate: rate(employed, total),
        furtherStudyRate: rate(furtherStudy, total),
        unemployedRate: rate(unemployed, total),
        avgSalaryMin: avgNullable(records.map((r) => r.salaryMin)),
        avgSalaryMax: avgNullable(records.map((r) => r.salaryMax)),
      },
      destinationDistribution: toDistribution(destination),
      industryDistribution: toDistribution(industry, 12),
      orgNatureDistribution: toDistribution(orgNature, 8),
      directionDistribution: toDistribution(direction, 10),
      regionDistribution: groupByRegion(
        [...cityCounter.entries()].map(([city, count]) => ({ city, count })),
      ),
      collegeComparison,
      yearlyTrend,
    };
  }

  /** 明细表格（到人，仅就业办可见；访问留痕由控制器层写审计） */
  async listStudentRecords(
    query: StudentAnalysisQuery & { page: number; pageSize: number },
  ): Promise<{ total: number; page: number; pageSize: number; items: StudentRecordDetail[] }> {
    const where = this.recordWhere(query);
    const [total, records] = await Promise.all([
      this.prisma.employmentRecord.count({ where }),
      this.prisma.employmentRecord.findMany({
        where,
        orderBy: [{ graduationYear: 'desc' }, { major: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: records.map((record) => this.toRecordDetail(record)),
    };
  }

  /** 个体档案（F11-05）：教育背景 + 去向记录 + 同类聚合对比（同专业同届） */
  async getStudentRecordProfile(id: string): Promise<{
    record: StudentRecordDetail;
    education: {
      major: string;
      college: string | null;
      degree: string;
      degreeLabel: string;
      graduationYear: number;
    };
    peer: StudentPeerCompare;
  }> {
    const record = await this.prisma.employmentRecord.findUnique({ where: { id } });
    if (!record) throw new BadRequestException('去向记录不存在');

    const peers = await this.prisma.employmentRecord.findMany({
      where: { major: record.major, graduationYear: record.graduationYear },
      select: { destinationType: true, industry: true, salaryMin: true, salaryMax: true },
    });
    const peerDest = new Map<string, number>();
    const peerIndustry = new Map<string, number>();
    for (const peer of peers) {
      bump(peerDest, DESTINATION_LABELS[peer.destinationType] ?? peer.destinationType);
      bump(peerIndustry, peer.industry ?? '未填写');
    }

    return {
      record: this.toRecordDetail(record),
      education: {
        major: record.major,
        college: record.college,
        degree: record.degree,
        degreeLabel: DEGREE_LABELS[record.degree] ?? record.degree,
        graduationYear: record.graduationYear,
      },
      peer: {
        peerMajor: record.major,
        peerYear: record.graduationYear,
        peerTotal: peers.length,
        destinationDistribution: toDistribution(peerDest),
        industryDistribution: toDistribution(peerIndustry, 8),
        avgSalaryMin: avgNullable(peers.map((p) => p.salaryMin)),
        avgSalaryMax: avgNullable(peers.map((p) => p.salaryMax)),
      },
    };
  }

  // ---------------------------------------------------------------------------
  // F11-06 企业岗位需求分析
  // ---------------------------------------------------------------------------

  /** 主统计：合并历史去向 + 平台在招，全部图表带来源口径 */
  async getEnterpriseAnalysis(query: EnterpriseAnalysisQuery): Promise<EnterpriseAnalysisSummary> {
    const source = query.source ?? 'ALL';

    // 已入驻企业名单（历史企业按名称精确匹配判定）
    const enterprises = await this.prisma.enterprise.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, name: true, industry: true },
    });
    const settledNames = new Set(enterprises.map((e) => e.name));
    const enterpriseByIndustry = new Map(enterprises.map((e) => [e.name, e.industry] as const));

    // 历史视角：历届就业去向（EMPLOYED 且有单位）
    const historyRecords =
      source === 'PLATFORM'
        ? []
        : await this.prisma.employmentRecord.findMany({
            where: {
              destinationType: 'EMPLOYED',
              employer: { not: null },
              ...(query.city ? { city: { contains: query.city } } : {}),
              ...(query.industry ? { industry: query.industry } : {}),
              ...(query.enterprise ? { employer: { contains: query.enterprise } } : {}),
            },
            select: { employer: true, jobTitle: true, city: true, industry: true },
          });

    // 现状视角：平台已发布岗位（手工 + 抓取）
    const platformJobs =
      source === 'HISTORY'
        ? []
        : await this.prisma.job.findMany({
            where: {
              status: 'PUBLISHED',
              ...(query.city ? { city: { contains: query.city } } : {}),
              ...(query.enterprise ? { companyName: { contains: query.enterprise } } : {}),
              ...(query.industry ? { enterprise: { is: { industry: query.industry } } } : {}),
            },
            select: {
              companyName: true,
              title: true,
              city: true,
              location: true,
              skillTags: true,
              salaryMin: true,
              salaryMax: true,
              educationRequirement: true,
              majorRequirement: true,
              headcount: true,
              publishedAt: true,
              enterprise: { select: { industry: true } },
            },
          });

    // 地区过滤（大区口径）：数据库筛过城市后，这里按大区二次过滤
    const historyFiltered = query.region
      ? historyRecords.filter((r) => regionOfCity(r.city) === query.region)
      : historyRecords;
    const jobsFiltered = query.region
      ? platformJobs.filter((j) => regionOfCity(j.city ?? j.location) === query.region)
      : platformJobs;

    // 行业分布（合并来源标注；平台岗位行业取入驻企业行业，缺失时按企业名展示）
    const industryCounter = new Map<string, number>();
    for (const record of historyFiltered) bump(industryCounter, record.industry ?? '未标注');
    for (const job of jobsFiltered) {
      bump(
        industryCounter,
        job.enterprise?.industry ?? enterpriseByIndustry.get(job.companyName) ?? '未标注',
      );
    }

    // 岗位方向（岗位名称聚合 Top N；历史/平台来源合并）
    const directionCounter = new Map<string, number>();
    for (const record of historyFiltered) bump(directionCounter, record.jobTitle ?? '未标注');
    for (const job of jobsFiltered) bump(directionCounter, job.title);

    // 技能需求 Top N（平台岗位技能标签词频统计）
    const skillCounter = new Map<string, number>();
    for (const job of jobsFiltered) {
      for (const tag of job.skillTags) bump(skillCounter, tag);
    }

    // 薪资区间分布（平台岗位按薪资下限归档）
    const salaryBuckets = SALARY_BUCKETS.map((bucket) => ({
      label: bucket.label,
      count: jobsFiltered.filter((job) => {
        const value = job.salaryMin ?? job.salaryMax;
        if (value === null || value === undefined) return false;
        if (bucket.min === null) return value < (bucket.max ?? Number.MAX_SAFE_INTEGER);
        if (bucket.max === null) return value >= bucket.min;
        return value >= bucket.min && value < bucket.max;
      }).length,
    })).filter((b) => b.count > 0);

    // 学历/专业要求分布（平台岗位）
    const educationCounter = new Map<string, number>();
    for (const job of jobsFiltered) {
      bump(educationCounter, DEGREE_LABELS[job.educationRequirement] ?? job.educationRequirement);
    }
    const majorCounter = new Map<string, number>();
    for (const job of jobsFiltered) bump(majorCounter, job.majorRequirement || '不限专业');

    // 地区分布（大区聚合，可下钻城市）
    const cityCounter = new Map<string, number>();
    for (const record of historyFiltered) bump(cityCounter, record.city?.trim() || '未知');
    for (const job of jobsFiltered) bump(cityCounter, job.city?.trim() || job.location || '未知');

    // 岗位需求量趋势（平台岗位按发布月份，近 12 个月）
    const monthCounter = new Map<string, number>();
    const now = new Date();
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthCounter.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, 0);
    }
    for (const job of jobsFiltered) {
      if (!job.publishedAt) continue;
      const key = `${job.publishedAt.getFullYear()}-${String(job.publishedAt.getMonth() + 1).padStart(2, '0')}`;
      if (monthCounter.has(key)) monthCounter.set(key, monthCounter.get(key)! + 1);
    }

    // 企业关联列表（名称精确匹配判定已入驻/未入驻，区分历史与在招占比）
    const historyByEmployer = new Map<string, number>();
    for (const record of historyFiltered) bump(historyByEmployer, record.employer!);
    const platformByCompany = new Map<string, number>();
    for (const job of jobsFiltered) bump(platformByCompany, job.companyName);

    const allNames = [...new Set([...historyByEmployer.keys(), ...platformByCompany.keys()])];
    const companies: CompanyListItem[] = allNames
      .map((name) => ({
        name,
        settled: settledNames.has(name),
        enterpriseId: null as string | null,
        industry: enterpriseByIndustry.get(name) ?? null,
        historyCount: historyByEmployer.get(name) ?? 0,
        platformJobCount: platformByCompany.get(name) ?? 0,
      }))
      .sort((a, b) => b.historyCount + b.platformJobCount - (a.historyCount + a.platformJobCount))
      .slice(0, 200);

    // enterpriseId 需要按名称反查（列表默认不带，抽屉跳转用）
    const enterpriseIdByName = new Map(enterprises.map((e) => [e.name, e.id] as const));
    for (const company of companies) {
      company.enterpriseId = enterpriseIdByName.get(company.name) ?? null;
    }

    return {
      kpi: {
        historyEmployers: historyByEmployer.size,
        settledCount: companies.filter((c) => c.settled).length,
        unsettledCount: companies.filter((c) => !c.settled).length,
        platformJobs: jobsFiltered.length,
        totalDemand: jobsFiltered.reduce((sum, job) => sum + (job.headcount ?? 0), 0),
      },
      demandTrend: [...monthCounter.entries()].map(([month, count]) => ({ month, count })),
      industryDistribution: toDistribution(industryCounter, 12),
      directionDistribution: toDistribution(directionCounter, 10),
      skillTopN: toDistribution(skillCounter, 10),
      salaryBuckets,
      educationDistribution: toDistribution(educationCounter),
      majorDistribution: toDistribution(majorCounter, 8),
      regionDistribution: groupByRegion(
        [...cityCounter.entries()].map(([city, count]) => ({ city, count })),
      ),
      companies,
    };
  }

  /** 企业档案抽屉（F11-06）：历史录用 + 在招需求双视角（未入驻仅历史） */
  async getCompanyProfile(name: string): Promise<CompanyProfile> {
    const trimmed = name.trim();
    if (!trimmed) throw new BadRequestException('企业名称不能为空');

    const enterprise = await this.prisma.enterprise.findUnique({
      where: { name: trimmed },
      select: { id: true, industry: true, scale: true, status: true, createdAt: true },
    });

    // 历史视角：按名称精确匹配历届录用记录
    const historyRecords = await this.prisma.employmentRecord.findMany({
      where: { employer: trimmed, destinationType: 'EMPLOYED' },
      select: { graduationYear: true, jobTitle: true, major: true },
    });
    const yearCounter = new Map<number, number>();
    const historyDirections = new Map<string, number>();
    const historyMajors = new Map<string, number>();
    for (const record of historyRecords) {
      yearCounter.set(record.graduationYear, (yearCounter.get(record.graduationYear) ?? 0) + 1);
      bump(historyDirections, record.jobTitle ?? '未标注');
      bump(historyMajors, record.major);
    }

    const profile: CompanyProfile = {
      name: trimmed,
      settled: !!enterprise && enterprise.status === 'ACTIVE',
      enterpriseId: enterprise?.id ?? null,
      industry: enterprise?.industry ?? null,
      scale: enterprise?.scale ?? null,
      joinedAt: enterprise?.createdAt.toISOString() ?? null,
      history: {
        total: historyRecords.length,
        trend: [...yearCounter.entries()]
          .map(([year, count]) => ({ year, count }))
          .sort((a, b) => a.year - b.year),
        directions: toDistribution(historyDirections, 8),
        majors: toDistribution(historyMajors, 6),
      },
      platform: null,
    };

    // 在招视角（仅已入驻企业展示）
    if (profile.settled && enterprise) {
      const jobs = await this.prisma.job.findMany({
        where: { enterpriseId: enterprise.id, status: 'PUBLISHED' },
        select: {
          title: true,
          skillTags: true,
          salaryMin: true,
          salaryMax: true,
          educationRequirement: true,
        },
      });
      const directions = new Map<string, number>();
      const skills = new Map<string, number>();
      for (const job of jobs) {
        bump(directions, job.title);
        for (const tag of job.skillTags) bump(skills, tag);
      }
      profile.platform = {
        publishedJobs: jobs.length,
        directions: toDistribution(directions, 8),
        skillTopN: toDistribution(skills, 10),
        salaryMin: avgNullable(jobs.map((j) => j.salaryMin)),
        salaryMax: avgNullable(jobs.map((j) => j.salaryMax)),
        educationDistribution: Object.fromEntries(
          [...new Set(jobs.map((j) => j.educationRequirement))].map((edu) => [
            DEGREE_LABELS[edu] ?? edu,
            jobs.filter((j) => j.educationRequirement === edu).length,
          ]),
        ),
      };
    }

    return profile;
  }

  // ---------------------------------------------------------------------------

  private toRecordDetail(record: {
    id: string;
    graduationYear: number;
    studentNoCipher: string;
    nameCipher: string;
    major: string;
    college: string | null;
    degree: string;
    destinationType: string;
    employer: string | null;
    jobTitle: string | null;
    city: string | null;
    industry: string | null;
    orgNature: string | null;
    salaryMin: number | null;
    salaryMax: number | null;
  }): StudentRecordDetail {
    return {
      id: record.id,
      graduationYear: record.graduationYear,
      studentNo: this.decryptSafe(record.studentNoCipher),
      name: this.decryptSafe(record.nameCipher),
      major: record.major,
      college: record.college,
      degree: record.degree,
      destinationType: record.destinationType,
      employer: record.employer,
      jobTitle: record.jobTitle,
      city: record.city,
      industry: record.industry,
      orgNature: record.orgNature,
      salaryMin: record.salaryMin,
      salaryMax: record.salaryMax,
    };
  }

  private decryptSafe(cipher: string): string {
    try {
      return decryptField(cipher);
    } catch {
      return '（解密失败）';
    }
  }
}
