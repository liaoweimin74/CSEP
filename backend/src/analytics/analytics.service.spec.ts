import { AnalyticsService } from './analytics.service';

// PrismaService 用宽松对象 mock（与 T15 spec 同一手法）
type AnyDb = Record<string, any>;

function makePrisma(opts: {
  industryTerms?: Array<{ name: string; aliases: string[]; enabled: boolean }>;
  majorMaps?: Array<{ major: string; college: string }>;
  existingRecords?: Array<Record<string, unknown>>;
  created?: Array<Record<string, unknown>>;
}) {
  const industryTerms = opts.industryTerms ?? [
    { name: '软件和信息技术服务业', aliases: ['互联网', 'IT', '软件'], enabled: true },
    { name: '金融业', aliases: ['银行', '证券'], enabled: true },
  ];
  const majorMaps = opts.majorMaps ?? [{ major: '计算机科学与技术', college: '计算机学院' }];
  const existingRecords = [...(opts.existingRecords ?? [])];
  const created: Array<Record<string, unknown>> = [];

  return {
    industryTerm: {
      findMany: jest.fn().mockResolvedValue(industryTerms),
    },
    majorCollegeMap: {
      findMany: jest.fn().mockResolvedValue(majorMaps),
      findUnique: jest.fn(),
    },
    employmentRecord: {
      findMany: jest.fn().mockImplementation(({ where }) => {
        const or = (where as AnyDb)?.OR as Array<Record<string, unknown>>;
        if (!or) return Promise.resolve(existingRecords);
        return Promise.resolve(
          existingRecords.filter((r) =>
            or.some(
              (cond) =>
                cond.graduationYear === r.graduationYear &&
                cond.studentNoHash === r.studentNoHash,
            ),
          ),
        );
      }),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn().mockImplementation(({ data }) => {
        const row = {
          id: `rec-${created.length + 1}`,
          overwriteCount: 0,
          lastOverwriteAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        created.push(row);
        return Promise.resolve(row);
      }),
      update: jest.fn(),
      delete: jest.fn(),
    },
    _created: created,
  } as unknown as AnyDb;
}

function csvOf(...lines: string[]): string {
  return `毕业年份,学号,姓名,专业,学院,学历,培养阶段,去向类型,就业单位,岗位名称,城市,行业,单位性质,薪资下限(元/月),薪资上限(元/月)\n${lines.join(
    '\n',
  )}`;
}

const ACTOR = { id: 'admin-1', name: '就业办管理员', role: 'EMPLOYMENT_ADMIN' as const };

describe('F11-02 批量导入预览（AnalyticsService.previewImport）', () => {
  it('合法行解析为结构化记录（学历/去向/单位性质归一化）', async () => {
    const db = makePrisma({});
    const service = new AnalyticsService(db as never);
    const report = await service.previewImport(
      'data.csv',
      Buffer.from(csvOf('2025,2021150001,张三,计算机科学与技术,,本科,大四,就业,星辰科技,Java 开发,杭州,互联网,民企,12k,18k')),
    );

    expect(report.totalRows).toBe(1);
    expect(report.errorCount).toBe(0);
    expect(report.validCount).toBe(1);
    const row = report.rows[0];
    expect(row).toMatchObject({
      graduationYear: 2025,
      studentNo: '2021150001',
      name: '张三',
      major: '计算机科学与技术',
      degree: 'BACHELOR',
      trainingStage: 'BACHELOR_4',
      destinationType: 'EMPLOYED',
      employer: '星辰科技',
      city: '杭州',
      industry: '软件和信息技术服务业',
      industryMatched: true,
      orgNature: '民企',
      salaryMin: 12000,
      salaryMax: 18000,
    });
    // 学院缺失按专业字典回填
    expect(row.college).toBe('计算机学院');
    expect(row.collegeBackfilled).toBe(true);
    expect(report.backfilledColleges).toEqual([
      { major: '计算机科学与技术', college: '计算机学院' },
    ]);
  });

  it('学号缺失/非法年份/未知去向输出行级错误', async () => {
    const db = makePrisma({});
    const service = new AnalyticsService(db as never);
    const report = await service.previewImport(
      'data.csv',
      Buffer.from(
        csvOf(
          '2025,,张三,计算机科学与技术,计算机学院,本科,大四,就业,星辰科技,开发,杭州,互联网,民企,12000,18000',
          '20x5,2021150002,李四,软件工程,计算机学院,本科,大四,就业,某公司,开发,北京,互联网,民企,12000,18000',
          '2025,2021150003,王五,软件工程,计算机学院,本科,大四,环游世界,某公司,开发,北京,互联网,民企,12000,18000',
        ),
      ),
    );

    expect(report.errorCount).toBe(3);
    expect(report.validCount).toBe(0);
    expect(report.errors).toEqual([
      expect.objectContaining({ row: 1, field: '学号' }),
      expect.objectContaining({ row: 2, field: '毕业年份' }),
      expect.objectContaining({ row: 3, field: '去向类型' }),
    ]);
  });

  it('行业不在字典时归入「其他」并列入报告（供补充字典）', async () => {
    const db = makePrisma({});
    const service = new AnalyticsService(db as never);
    const report = await service.previewImport(
      'data.csv',
      Buffer.from(
        csvOf(
          '2025,2021150004,赵六,计算机科学与技术,计算机学院,本科,大四,就业,某公司,开发,北京,锦鲤养殖,其他,12000,18000',
        ),
      ),
    );

    expect(report.rows[0].industry).toBe('其他');
    expect(report.rows[0].industryMatched).toBe(false);
    expect(report.unknownIndustries).toEqual(['锦鲤养殖']);
  });

  it('专业无法回填学院时行报错待人工补录', async () => {
    const db = makePrisma({ majorMaps: [] });
    const service = new AnalyticsService(db as never);
    const report = await service.previewImport(
      'data.csv',
      Buffer.from(
        csvOf(
          '2025,2021150005,钱七,考古学,,本科,大四,就业,某公司,开发,北京,互联网,民企,12000,18000',
        ),
      ),
    );

    expect(report.errors).toEqual([
      expect.objectContaining({ row: 1, field: '学院', message: expect.stringContaining('无法按专业字典回填') }),
    ]);
  });

  it('「毕业年份+学号」命中既有记录且姓名不一致 → 标记 nameConflict（覆盖前人工确认）', async () => {
    const existing = [
      {
        graduationYear: 2025,
        studentNoHash: (await import('./analytics-crypto.util')).hashStudentNo(2025, '2021150001'),
        nameCipher: (await import('./analytics-crypto.util')).encryptField('老张'),
      },
    ];
    const db = makePrisma({ existingRecords: existing });
    const service = new AnalyticsService(db as never);
    const report = await service.previewImport(
      'data.csv',
      Buffer.from(
        csvOf('2025,2021150001,张三,计算机科学与技术,计算机学院,本科,大四,就业,某公司,开发,北京,互联网,民企,12000,18000'),
      ),
    );

    expect(report.rows[0].nameConflict).toBe(true);
    expect(report.nameConflicts).toEqual([
      expect.objectContaining({ studentNo: '2021150001', existingName: '老张', importName: '张三' }),
    ]);
  });
});

describe('F11-02 确认入库（AnalyticsService.confirmImport）', () => {
  it('新建行 create、命中唯一键的行覆盖更新并留痕（overwriteCount/lastOverwriteAt）', async () => {
    const existingId = 'rec-existing';
    const db = makePrisma({
      existingRecords: [
        {
          id: existingId,
          graduationYear: 2025,
          studentNoHash: (await import('./analytics-crypto.util')).hashStudentNo(2025, '2021150001'),
        },
      ],
    });
    (db.employmentRecord.findUnique as jest.Mock).mockImplementation(({ where }) => {
      const key = where.graduationYear_studentNoHash;
      if (key.graduationYear === 2025 && key.studentNoHash === (db as any)._existingHash) {
        return Promise.resolve({ id: existingId });
      }
      return Promise.resolve(null);
    });
    (db.employmentRecord.update as jest.Mock).mockResolvedValue({ id: existingId });

    const { hashStudentNo } = await import('./analytics-crypto.util');
    (db as any)._existingHash = hashStudentNo(2025, '2021150001');

    const service = new AnalyticsService(db as never);
    const result = await service.confirmImport(
      'batch-001',
      [
        {
          graduationYear: 2025,
          studentNo: '2021150001',
          name: '张三',
          major: '计算机科学与技术',
          college: '计算机学院',
          degree: 'BACHELOR',
          destinationType: 'EMPLOYED',
        },
        {
          graduationYear: 2025,
          studentNo: '2021150002',
          name: '李四',
          major: '软件工程',
          college: '软件学院',
          degree: 'BACHELOR',
          destinationType: 'FURTHER_STUDY',
        },
      ],
      ACTOR,
    );

    expect(result).toEqual({ batchNo: 'batch-001', imported: 1, overwritten: 1, failed: 0 });
    // 覆盖更新留痕
    expect(db.employmentRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: existingId },
        data: expect.objectContaining({
          overwriteCount: { increment: 1 },
          lastOverwriteAt: expect.any(Date),
        }),
      }),
    );
    // 新建行落库，姓名/学号密文存储
    expect(db.employmentRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        studentNoCipher: expect.not.stringContaining('2021150002'),
        nameCipher: expect.not.stringContaining('李四'),
        source: 'IMPORT',
        importBatchNo: 'batch-001',
        lastUpdatedByName: '就业办管理员',
      }),
    });
  });
});

describe('F11-03 手工补录 / F11-01 模板下载', () => {
  it('手工补录命中既有唯一键时 409 提示走编辑（不静默覆盖）', async () => {
    const { hashStudentNo } = await import('./analytics-crypto.util');
    const db = makePrisma({});
    (db.employmentRecord.findUnique as jest.Mock).mockResolvedValue({ id: 'rec-1' });
    const service = new AnalyticsService(db as never);

    await expect(
      service.createRecord(
        {
          graduationYear: 2025,
          studentNo: '2021150001',
          name: '张三',
          major: '计算机科学与技术',
          degree: 'BACHELOR',
          destinationType: 'EMPLOYED',
        },
        ACTOR,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(hashStudentNo(2025, '2021150001')).toBeTruthy();
  });

  it('模板下载提供 CSV（UTF-8 BOM）与 Excel 双格式', async () => {
    const service = new AnalyticsService(makePrisma({}) as never);
    const csv = service.buildTemplate('csv');
    expect(csv.buffer.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(csv.buffer.toString('utf8')).toContain('毕业年份,学号,姓名');

    const xls = service.buildTemplate('xls');
    expect(xls.buffer.toString('utf8')).toContain('mso-application progid="Excel.Sheet"');
    expect(xls.buffer.toString('utf8')).toContain('毕业年份');
    expect(xls.buffer.toString('utf8')).toContain('单位性质');
  });
});
