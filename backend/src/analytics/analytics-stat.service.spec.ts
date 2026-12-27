import { AnalyticsStatService } from './analytics-stat.service';

type AnyDb = Record<string, any>;

/** 就业去向记录行构造器（密文字段用预置密文，测试内解密断言） */
function makeRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    graduationYear: 2025,
    studentNoCipher: 'cipher-no',
    nameCipher: 'cipher-name',
    major: '计算机科学与技术',
    college: '计算机学院',
    degree: 'BACHELOR',
    trainingStage: 'BACHELOR_4',
    destinationType: 'EMPLOYED',
    employer: '星辰科技',
    jobTitle: 'Java 开发工程师',
    city: '杭州',
    industry: '软件和信息技术服务业',
    industryRaw: null,
    orgNature: '民企',
    salaryMin: 12000,
    salaryMax: 18000,
    ...overrides,
  };
}

function makeDb(employmentRecords: Array<Record<string, unknown>>, extra: AnyDb = {}): AnyDb {
  return {
    employmentRecord: {
      findMany: jest.fn().mockImplementation(({ where } = {}) =>
        Promise.resolve(
          employmentRecords.filter((r) => {
            if (!where) return true;
            if (where.id !== undefined) {
              if (typeof where.id === 'string' ? r.id !== where.id : where.id?.not === r.id) return false;
            }
            if (where.major) {
              if (typeof where.major === 'string' ? r.major !== where.major : !where.major.in?.includes(r.major)) return false;
            }
            if (where.graduationYear !== undefined && r.graduationYear !== where.graduationYear) return false;
            if (where.college !== undefined && r.college !== where.college) return false;
            if (where.degree !== undefined && r.degree !== where.degree) return false;
            if (where.destinationType !== undefined && r.destinationType !== where.destinationType) return false;
            if (where.employer !== undefined) {
              const employer = String(r.employer ?? '');
              if (where.employer?.not === null ? !employer : !employer.includes(String(where.employer?.contains ?? where.employer))) return false;
            }
            return true;
          }),
        ),
      ),
      findUnique: jest.fn().mockImplementation(({ where }) =>
        Promise.resolve(employmentRecords.find((r) => r.id === where.id) ?? null),
      ),
      count: jest.fn().mockResolvedValue(employmentRecords.length),
    },
    enterprise: {
      findMany: jest.fn().mockResolvedValue(extra.enterprises ?? []),
      findUnique: jest.fn(),
    },
    job: {
      findMany: jest.fn().mockResolvedValue(extra.jobs ?? []),
    },
    ...extra.db,
  };
}

describe('F11-05 学生就业分析（AnalyticsStatService.getStudentAnalysis）', () => {
  it('指标卡可复算：就业率=(就业+出国+自由职业)/总数，升学率=升学/总数', async () => {
    const records = [
      makeRecord(),
      makeRecord({ id: 'r2', destinationType: 'FURTHER_STUDY' }),
      makeRecord({ id: 'r3', destinationType: 'ABROAD' }),
      makeRecord({ id: 'r4', destinationType: 'FREELANCE' }),
      makeRecord({ id: 'r5', destinationType: 'UNEMPLOYED' }),
    ];
    const service = new AnalyticsStatService(makeDb(records) as never);
    const summary = await service.getStudentAnalysis({});

    expect(summary.kpi.total).toBe(5);
    // 口径：就业率 =（就业 + 出国 + 自由职业）/ 总数 = 3/5
    expect(summary.kpi.employmentRate).toBe(60);
    expect(summary.kpi.furtherStudyRate).toBe(20);
    expect(summary.kpi.unemployedRate).toBe(20);
    // 去向分布（中文标签）
    expect(summary.destinationDistribution).toEqual(
      expect.arrayContaining([
        { name: '就业', count: 1 },
        { name: '升学', count: 1 },
        { name: '待就业', count: 1 },
      ]),
    );
  });

  it('主轴筛选（学院/专业/年份/学历）传入 Prisma where', async () => {
    const db = makeDb([]);
    const service = new AnalyticsStatService(db as never);
    await service.getStudentAnalysis({
      college: '计算机学院',
      majors: ['计算机科学与技术', '软件工程'],
      graduationYear: 2025,
      degree: 'MASTER',
    });

    expect(db.employmentRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          graduationYear: 2025,
          college: '计算机学院',
          major: { in: ['计算机科学与技术', '软件工程'] },
          degree: 'MASTER',
        },
      }),
    );
  });

  it('未指定学院时输出学院横向对比；指定学院时为空', async () => {
    const records = [
      makeRecord({ id: 'r1', college: '计算机学院' }),
      makeRecord({ id: 'r2', college: '计算机学院', destinationType: 'FURTHER_STUDY' }),
      makeRecord({ id: 'r3', college: '经管学院', destinationType: 'UNEMPLOYED' }),
    ];
    const service = new AnalyticsStatService(makeDb(records) as never);

    const all = await service.getStudentAnalysis({});
    expect(all.collegeComparison).toEqual([
      expect.objectContaining({ college: '计算机学院', total: 2, employmentRate: 50, furtherStudyRate: 50 }),
      expect.objectContaining({ college: '经管学院', total: 1, employmentRate: 0, furtherStudyRate: 0 }),
    ]);

    const scoped = await service.getStudentAnalysis({ college: '计算机学院' });
    expect(scoped.collegeComparison).toEqual([]);
  });

  it('地区分布按大区聚合并可下钻城市', async () => {
    const records = [
      makeRecord({ id: 'r1', city: '杭州' }),
      makeRecord({ id: 'r2', city: '上海' }),
      makeRecord({ id: 'r3', city: '北京' }),
    ];
    const service = new AnalyticsStatService(makeDb(records) as never);
    const summary = await service.getStudentAnalysis({});

    const east = summary.regionDistribution.find((r) => r.region === '华东');
    expect(east).toMatchObject({ region: '华东', count: 2 });
    expect(east!.cities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ city: '杭州', count: 1 }),
        expect.objectContaining({ city: '上海', count: 1 }),
      ]),
    );
    expect(summary.regionDistribution).toEqual(expect.arrayContaining([expect.objectContaining({ region: '华北', count: 1 })]));
  });

  it('逐年趋势输出就业率/升学率/平均薪资/行业 Top1', async () => {
    const records = [
      makeRecord({ id: 'r1', graduationYear: 2024, salaryMin: 10000 }),
      makeRecord({ id: 'r2', graduationYear: 2024, destinationType: 'UNEMPLOYED', salaryMin: null }),
      makeRecord({ id: 'r3', graduationYear: 2025, industry: '金融业' }),
    ];
    const service = new AnalyticsStatService(makeDb(records) as never);
    const summary = await service.getStudentAnalysis({});

    expect(summary.yearlyTrend).toEqual([
      expect.objectContaining({
        year: 2024,
        total: 2,
        employmentRate: 50,
        avgSalaryMin: 10000,
        industryTop: '软件和信息技术服务业',
      }),
      expect.objectContaining({ year: 2025, total: 1, employmentRate: 100, industryTop: '金融业' }),
    ]);
  });
});

describe('F11-05 个体档案（getStudentRecordProfile）', () => {
  it('返回教育背景 + 去向记录 + 同专业同届聚合对比', async () => {
    const records = [
      makeRecord({ id: 'r1' }),
      makeRecord({ id: 'r2', destinationType: 'FURTHER_STUDY', salaryMin: 0, salaryMax: 0 }),
      makeRecord({ id: 'r3', major: '软件工程' }),
    ];
    const service = new AnalyticsStatService(makeDb(records) as never);
    const profile = await service.getStudentRecordProfile('r1');

    expect(profile.education).toEqual(
      expect.objectContaining({ major: '计算机科学与技术', degreeLabel: '本科', graduationYear: 2025 }),
    );
    expect(profile.peer.peerTotal).toBe(2);
    expect(profile.peer.destinationDistribution).toEqual(
      expect.arrayContaining([
        { name: '就业', count: 1 },
        { name: '升学', count: 1 },
      ]),
    );
    // 软件工程不同专业不计入同类
    expect(profile.peer.industryDistribution.length).toBeLessThanOrEqual(8);
  });

  it('记录不存在时抛错', async () => {
    const service = new AnalyticsStatService(makeDb([]) as never);
    await expect(service.getStudentRecordProfile('missing')).rejects.toMatchObject({ status: 400 });
  });
});

describe('F11-06 企业岗位需求分析（getEnterpriseAnalysis）', () => {
  const enterprises = [
    { id: 'ent-1', name: '星辰科技', industry: '软件和信息技术服务业' },
  ];
  const jobs = [
    {
      companyName: '星辰科技',
      title: 'Java 开发工程师',
      city: '杭州',
      location: '杭州',
      skillTags: ['Java', 'Spring Boot'],
      salaryMin: 15000,
      salaryMax: 25000,
      educationRequirement: 'BACHELOR',
      majorRequirement: '计算机类',
      headcount: 3,
      publishedAt: new Date('2026-11-01T00:00:00Z'),
      enterprise: { industry: '软件和信息技术服务业' },
    },
    {
      companyName: '未入驻公司',
      title: '数据分析师',
      city: '上海',
      location: '上海',
      skillTags: ['SQL', 'Java'],
      salaryMin: 8000,
      salaryMax: null,
      educationRequirement: 'ANY',
      majorRequirement: null,
      headcount: null,
      publishedAt: new Date('2026-12-01T00:00:00Z'),
      enterprise: null,
    },
  ];

  it('历史企业按名称精确匹配标注已入驻/未入驻，区分历史与在招占比', async () => {
    const db = makeDb(
      [
        makeRecord({ id: 'r1', employer: '星辰科技' }),
        makeRecord({ id: 'r2', employer: '星辰科技', jobTitle: '后端开发' }),
        makeRecord({ id: 'r3', employer: '老牌制造', industry: '制造业', city: '沈阳' }),
      ],
      { enterprises, jobs: [] },
    );
    const service = new AnalyticsStatService(db as never);
    const summary = await service.getEnterpriseAnalysis({});

    expect(summary.kpi.historyEmployers).toBe(2);
    const star = summary.companies.find((c) => c.name === '星辰科技');
    const maker = summary.companies.find((c) => c.name === '老牌制造');
    expect(star).toMatchObject({ settled: true, enterpriseId: 'ent-1', historyCount: 2, platformJobCount: 0 });
    expect(maker).toMatchObject({ settled: false, enterpriseId: null, historyCount: 1 });
    // 来源标注：全部公司中出现历史与在招两个口径
    expect(summary.companies.every((c) => 'historyCount' in c && 'platformJobCount' in c)).toBe(true);
  });

  it('技能需求 Top N 为平台岗位技能标签词频统计', async () => {
    const db = makeDb([], { enterprises, jobs });
    const service = new AnalyticsStatService(db as never);
    const summary = await service.getEnterpriseAnalysis({});

    // Java 出现在两个岗位 → 词频 2；Spring Boot 与 SQL 各 1（并列，仅校验数量）
    expect(summary.skillTopN[0]).toEqual({ name: 'Java', count: 2 });
    expect(summary.skillTopN).toHaveLength(3);
    expect(summary.kpi.platformJobs).toBe(2);
    expect(summary.kpi.totalDemand).toBe(3);
    // 学历要求分布带中文标签，不限专业归入「不限专业」
    expect(summary.educationDistribution).toEqual(expect.arrayContaining([{ name: '本科', count: 1 }]));
    expect(summary.majorDistribution).toEqual(expect.arrayContaining([{ name: '不限专业', count: 1 }]));
  });

  it('来源筛选：HISTORY 不查平台岗位；PLATFORM 不查历史记录', async () => {
    const db = makeDb([makeRecord()], { enterprises, jobs });
    const service = new AnalyticsStatService(db as never);

    await service.getEnterpriseAnalysis({ source: 'PLATFORM' });
    expect(db.employmentRecord.findMany).not.toHaveBeenCalled();

    const historyOnly = new AnalyticsStatService(makeDb([makeRecord()], { enterprises, jobs }) as never);
    const summary = await historyOnly.getEnterpriseAnalysis({ source: 'HISTORY' });
    expect(summary.kpi.platformJobs).toBe(0);
  });
});

describe('F11-06 企业档案（getCompanyProfile）', () => {
  const enterprises = [
    { id: 'ent-1', name: '星辰科技', industry: '软件和信息技术服务业' },
  ];

  it('已入驻企业返回历史录用 + 在招需求双视角', async () => {
    const db = makeDb(
      [makeRecord({ id: 'r1', employer: '星辰科技', graduationYear: 2024 }), makeRecord({ id: 'r2', employer: '星辰科技', graduationYear: 2025 })],
      {
        enterprises,
        jobs: [
          {
            title: 'Java 开发工程师',
            skillTags: ['Java'],
            salaryMin: 15000,
            salaryMax: 25000,
            educationRequirement: 'BACHELOR',
          },
        ],
      },
    );
    db.enterprise.findUnique = jest.fn().mockResolvedValue({
      id: 'ent-1',
      industry: '软件和信息技术服务业',
      scale: 'OVER_500',
      status: 'ACTIVE',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });

    const service = new AnalyticsStatService(db as never);
    const profile = await service.getCompanyProfile('星辰科技');

    expect(profile.settled).toBe(true);
    expect(profile.history.total).toBe(2);
    expect(profile.history.trend).toEqual([
      { year: 2024, count: 1 },
      { year: 2025, count: 1 },
    ]);
    expect(profile.platform).toEqual(
      expect.objectContaining({ publishedJobs: 1, skillTopN: [{ name: 'Java', count: 1 }] }),
    );
  });

  it('未入驻企业仅展示历史录用（platform 为 null）', async () => {
    const db = makeDb([makeRecord({ id: 'r1', employer: '老牌制造' })], { enterprises: [], jobs: [] });
    db.enterprise.findUnique = jest.fn().mockResolvedValue(null);

    const service = new AnalyticsStatService(db as never);
    const profile = await service.getCompanyProfile('老牌制造');

    expect(profile.settled).toBe(false);
    expect(profile.platform).toBeNull();
    expect(profile.history.total).toBe(1);
  });
});
