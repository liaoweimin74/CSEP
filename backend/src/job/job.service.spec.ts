import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Enterprise, Job } from '@prisma/client';
import { JobService } from './job.service';

function makePrismaMock() {
  return {
    job: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      count: jest.fn().mockResolvedValue(0),
    },
    enterprise: {
      findUnique: jest.fn(),
    },
    auditLog: {
      create: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  };
}

function makeEnterprise(overrides: Partial<Enterprise> = {}): Enterprise {
  return {
    id: 'e-1',
    userId: 'u-ent',
    name: '星辰科技有限公司',
    unifiedSocialCreditCode: '91110108MA00XXXX1A',
    industry: '互联网/信息技术',
    scale: 'SIZE_100_500',
    contactName: '陈HR',
    contactPhone: '010-88886666',
    description: null,
    website: null,
    businessLicenseKey: 'licenses/star-tech/business-license.png',
    businessLicenseName: '营业执照扫描件.png',
    businessLicenseMimeType: 'image/png',
    businessLicenseUploadedAt: new Date('2026-01-01'),
    status: 'ACTIVE',
    rejectionReason: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  } as Enterprise;
}

function makeJob(overrides: Partial<Job> = {}): Job {
  const base = {
    id: 'j-1',
    enterpriseId: 'e-1',
    companyName: '星辰科技有限公司',
    sourceType: 'MANUAL',
    crawlSourceId: null,
    sourceExternalId: null,
    sourceUrl: null,
    title: 'Java开发工程师',
    description: '负责服务端开发',
    salaryMin: 15000,
    salaryMax: 25000,
    location: '北京市海淀区',
    city: '北京',
    educationRequirement: 'BACHELOR',
    majorRequirement: '计算机',
    skillTags: ['Java', 'Spring Boot'],
    employmentType: 'FULL_TIME',
    headcount: 2,
    deadline: new Date(Date.now() + 30 * 24 * 3600 * 1000),
    status: 'DRAFT',
    rejectionReason: null,
    publishedAt: null,
    crawlConfidence: null,
    needsManualReview: false,
    crawlRaw: null,
    crawledAt: null,
    embeddingModel: null,
    embeddingUpdatedAt: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  } as unknown as Job;
  return { ...base, ...overrides };
}

const enterpriseUser = { id: 'u-ent', role: 'ENTERPRISE', name: '陈HR' };
const admin = { id: 'a-1', role: 'EMPLOYMENT_ADMIN', name: '就业办管理员' };

/** 完整可提交的岗位表单 */
const validSubmitDto = {
  title: 'Java开发工程师',
  description: '负责服务端开发与维护',
  salaryMin: 15000,
  salaryMax: 25000,
  location: '北京市海淀区',
  city: '北京',
  educationRequirement: 'BACHELOR' as const,
  majorRequirement: '计算机相关',
  skillTags: ['Java', 'Spring Boot', 'MySQL'],
  employmentType: 'FULL_TIME' as const,
  headcount: 2,
  deadline: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
  action: 'SUBMIT' as const,
};

describe('JobService', () => {
  let service: JobService;
  let prisma: ReturnType<typeof makePrismaMock>;
  // T13 触发钩子打桩：断言岗位变更/过期触发匹配任务
  const matchQueue = {
    enqueueJobChanged: jest.fn(),
    enqueueCleanup: jest.fn(),
  };
  // F9-02/03 关键事件分发打桩：审核结果 → dispatch（邮件/短信按偏好）
  const notificationDispatch = { dispatch: jest.fn().mockResolvedValue(undefined) };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = makePrismaMock();
    service = new JobService(prisma as never, matchQueue as never, notificationDispatch as never);
    // 默认：当前账号有已认证企业
    prisma.enterprise.findUnique.mockResolvedValue(makeEnterprise());
    // 默认：无过期岗位
    prisma.job.updateMany.mockResolvedValue({ count: 0 });
    // create/update 默认回写
    prisma.job.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve(makeJob({ ...data } as Partial<Job>)),
    );
    prisma.job.update.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve(makeJob({ ...data } as Partial<Job>)),
    );
  });

  describe('create（岗位发布 P22）', () => {
    it('提交审核：状态为 PENDING_REVIEW，企业信息取自认证资料，并写审计', async () => {
      const result = await service.create(enterpriseUser.id, validSubmitDto);

      expect(result.status).toBe('PENDING_REVIEW');
      expect(prisma.job.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            enterpriseId: 'e-1',
            companyName: '星辰科技有限公司',
            sourceType: 'MANUAL',
            title: 'Java开发工程师',
            salaryMin: 15000,
            salaryMax: 25000,
            status: 'PENDING_REVIEW',
          }),
        }),
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'job.create', targetType: 'job' }),
        }),
      );
    });

    it('保存草稿：状态为 DRAFT，字段允许不完整', async () => {
      const result = await service.create(enterpriseUser.id, {
        action: 'DRAFT',
        title: '半成品岗位',
      });

      expect(result.status).toBe('DRAFT');
      expect(prisma.job.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ title: '半成品岗位', status: 'DRAFT' }),
        }),
      );
    });

    it('提交审核缺少薪资范围返回 400', async () => {
      await expect(
        service.create(enterpriseUser.id, {
          ...validSubmitDto,
          salaryMin: undefined,
          salaryMax: undefined,
        }),
      ).rejects.toThrow(new BadRequestException('请填写薪资范围（元/月）'));
    });

    it('提交审核薪资上限低于下限返回 400', async () => {
      await expect(
        service.create(enterpriseUser.id, { ...validSubmitDto, salaryMax: 10000 }),
      ).rejects.toThrow(new BadRequestException('薪资上限不能低于薪资下限'));
    });

    it('提交审核截止时间早于当前返回 400（F3-02）', async () => {
      await expect(
        service.create(enterpriseUser.id, {
          ...validSubmitDto,
          deadline: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
        }),
      ).rejects.toThrow(new BadRequestException('截止时间必须晚于当前时间'));
    });

    it('未认证企业发布岗位返回 403', async () => {
      prisma.enterprise.findUnique.mockResolvedValue(makeEnterprise({ status: 'PENDING_REVIEW' }));
      await expect(service.create(enterpriseUser.id, validSubmitDto)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.job.create).not.toHaveBeenCalled();
    });

    it('无企业资料的账号返回 403', async () => {
      prisma.enterprise.findUnique.mockResolvedValue(null);
      await expect(service.create(enterpriseUser.id, validSubmitDto)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('update（岗位编辑 P23，F3-03）', () => {
    it('草稿岗位可编辑并直接提交审核', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'DRAFT' }));

      const result = await service.update(enterpriseUser.id, 'j-1', {
        ...validSubmitDto,
        action: 'SUBMIT',
      });

      expect(result.status).toBe('PENDING_REVIEW');
      expect(prisma.job.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'j-1' },
          data: expect.objectContaining({ status: 'PENDING_REVIEW', rejectionReason: null }),
        }),
      );
    });

    it('驳回岗位保存修改后保持 REJECTED 并保留驳回理由', async () => {
      prisma.job.findUnique.mockResolvedValue(
        makeJob({ status: 'REJECTED', rejectionReason: '薪资范围不规范' }),
      );

      const result = await service.update(enterpriseUser.id, 'j-1', {
        action: 'DRAFT',
        title: 'Java开发工程师（修改）',
      });

      expect(result.status).toBe('REJECTED');
      expect(prisma.job.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            title: 'Java开发工程师（修改）',
            status: 'REJECTED',
            rejectionReason: '薪资范围不规范',
          }),
        }),
      );
    });

    it('已发布岗位不可直接编辑（须先下架）', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'PUBLISHED' }));
      await expect(
        service.update(enterpriseUser.id, 'j-1', { action: 'DRAFT', title: 'x' }),
      ).rejects.toThrow(new BadRequestException('已发布岗位不可直接编辑，请先下架'));
    });

    it('待审核岗位不可编辑', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'PENDING_REVIEW' }));
      await expect(
        service.update(enterpriseUser.id, 'j-1', { action: 'DRAFT', title: 'x' }),
      ).rejects.toThrow(/正在等待就业办审核/);
    });

    it('他企业岗位返回 404（不泄露存在性）', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ enterpriseId: 'e-other' }));
      await expect(
        service.update(enterpriseUser.id, 'j-1', { action: 'DRAFT', title: 'x' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('submit（提交审核）', () => {
    it('草稿提交审核成功并清除旧驳回理由', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'DRAFT' }));

      const result = await service.submit(enterpriseUser.id, 'j-1');

      expect(result.status).toBe('PENDING_REVIEW');
      expect(prisma.job.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'PENDING_REVIEW', rejectionReason: null }),
        }),
      );
    });

    it('已下架岗位可重新提交审核（重新上架须审核）', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'OFFLINE' }));
      const result = await service.submit(enterpriseUser.id, 'j-1');
      expect(result.status).toBe('PENDING_REVIEW');
    });

    it('已发布岗位不可重复提交审核', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'PUBLISHED' }));
      await expect(service.submit(enterpriseUser.id, 'j-1')).rejects.toThrow(BadRequestException);
    });

    it('库中数据缺少截止时间时提交返回 400', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'DRAFT', deadline: null }));
      await expect(service.submit(enterpriseUser.id, 'j-1')).rejects.toThrow(
        new BadRequestException('请填写投递截止时间'),
      );
    });
  });

  describe('offline（下架 F3-04）', () => {
    it('已发布岗位下架成功', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'PUBLISHED' }));
      const result = await service.offline(enterpriseUser.id, 'j-1');
      expect(result.status).toBe('OFFLINE');
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'job.offline' }),
        }),
      );
      // T13 触发钩子：下架退出匹配 → 重算该岗位（处理器清理其失配结果）
      expect(matchQueue.enqueueJobChanged).toHaveBeenCalledWith('j-1', 'job.offline');
    });

    it('草稿岗位不可下架', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'DRAFT' }));
      await expect(service.offline(enterpriseUser.id, 'j-1')).rejects.toThrow(
        new BadRequestException('仅已发布（在招）岗位可以下架'),
      );
    });
  });

  describe('review（就业办审核 P43，F8-04）', () => {
    it('通过审核：岗位入库 PUBLISHED 并记录发布时间', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'PENDING_REVIEW' }));

      const result = await service.review('j-1', 'APPROVE', undefined, admin);

      expect(result.status).toBe('PUBLISHED');
      expect(prisma.job.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'PUBLISHED',
            rejectionReason: null,
            publishedAt: expect.any(Date),
          }),
        }),
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'job.review.approve', result: 'SUCCESS' }),
        }),
      );
      // T13 触发钩子：审核通过入库 → 重算该岗位 × 全部可参与学生
      expect(matchQueue.enqueueJobChanged).toHaveBeenCalledWith('j-1', 'job.review.approve');
    });

    it('驳回：理由必填且落库', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'PENDING_REVIEW' }));

      const result = await service.review(
        'j-1',
        'REJECT',
        '薪资范围不规范，请修改后重新提交',
        admin,
      );

      expect(result.status).toBe('REJECTED');
      expect(prisma.job.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'REJECTED',
            rejectionReason: '薪资范围不规范，请修改后重新提交',
          }),
        }),
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'job.review.reject', result: 'REJECTED' }),
        }),
      );
    });

    it('驳回不带理由返回 400', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'PENDING_REVIEW' }));
      await expect(service.review('j-1', 'REJECT', '  ', admin)).rejects.toThrow(
        new BadRequestException('驳回时必须填写理由'),
      );
      expect(prisma.job.update).not.toHaveBeenCalled();
    });

    it('非待审核状态重复审核返回 400', async () => {
      prisma.job.findUnique.mockResolvedValue(makeJob({ status: 'PUBLISHED' }));
      await expect(service.review('j-1', 'APPROVE', undefined, admin)).rejects.toThrow(
        /不在待审核状态/,
      );
    });

    it('岗位不存在返回 404', async () => {
      prisma.job.findUnique.mockResolvedValue(null);
      await expect(service.review('j-1', 'APPROVE', undefined, admin)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('listMine（企业岗位列表 P23）', () => {
    it('返回分页列表并带投递数；读取前先执行过期下架', async () => {
      prisma.job.updateMany.mockResolvedValue({ count: 1 });
      const job = makeJob({ status: 'PUBLISHED' });
      prisma.$transaction.mockResolvedValue([
        1,
        [{ ...job, _count: { applications: 12 } }],
      ] as never);

      const result = await service.listMine(enterpriseUser.id, { page: 1, pageSize: 10 });

      expect(prisma.job.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: 'PUBLISHED', deadline: expect.anything() }),
        }),
      );
      // T13 触发钩子：懒惰过期岗位退出匹配 → 发失配结果清理任务
      expect(matchQueue.enqueueCleanup).toHaveBeenCalledWith('懒惰过期下架 1 个岗位', 'job.expire');
      expect(result.total).toBe(1);
      expect(result.items[0].applicationCount).toBe(12);
    });

    it('状态筛选透传到查询条件', async () => {
      prisma.$transaction.mockResolvedValue([0, []] as never);
      await service.listMine(enterpriseUser.id, { status: 'DRAFT', page: 1, pageSize: 10 });
      expect(prisma.job.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ enterpriseId: 'e-1', status: 'DRAFT' }),
        }),
      );
    });
  });

  describe('listForAdmin（岗位审核列表 P43）', () => {
    it('关键字与来源筛选 + 来源标注', async () => {
      const manual = makeJob({ status: 'PUBLISHED' });
      const crawled = makeJob({
        id: 'j-2',
        sourceType: 'CRAWLED',
        crawlSourceId: 'cs-1',
      });
      prisma.$transaction.mockResolvedValue([
        2,
        [
          { ...manual, _count: { applications: 3 }, crawlSource: null },
          {
            ...crawled,
            _count: { applications: 0 },
            crawlSource: { name: '国家大学生就业服务平台' },
          },
        ],
      ] as never);

      const result = await service.listForAdmin({
        keyword: 'Java',
        sourceType: 'CRAWLED',
        page: 1,
        pageSize: 10,
      });

      expect(prisma.job.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            sourceType: 'CRAWLED',
            OR: [{ title: { contains: 'Java' } }, { companyName: { contains: 'Java' } }],
          }),
        }),
      );
      expect(result.items[0].sourceType).toBe('MANUAL');
      expect(result.items[0].sourceName).toBeNull();
      expect(result.items[1].sourceName).toBe('国家大学生就业服务平台');
    });
  });

  describe('library（岗位库 P30，F4-01/02）', () => {
    it('只返回已发布岗位；薪资区间按重叠匹配；来源标注准确', async () => {
      const manual = makeJob({ status: 'PUBLISHED' });
      const crawled = makeJob({
        id: 'j-2',
        sourceType: 'CRAWLED',
        crawlSourceId: 'cs-1',
        salaryMin: 12000,
        salaryMax: 20000,
        city: '上海',
        location: '上海',
      });
      prisma.$transaction.mockResolvedValue([
        2,
        [
          { ...manual, crawlSource: null },
          { ...crawled, crawlSource: { name: '国家大学生就业服务平台' } },
        ],
      ] as never);

      const result = await service.library({
        city: '北京',
        salaryMin: 10000,
        salaryMax: 30000,
        page: 1,
        pageSize: 10,
      });

      expect(prisma.job.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'PUBLISHED',
            city: '北京',
            AND: [{ salaryMax: { gte: 10000 } }, { salaryMin: { lte: 30000 } }],
          }),
          orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
        }),
      );
      expect(result.items[0].source.label).toBe('手工发布');
      expect(result.items[1].source.label).toBe('抓取 · 国家大学生就业服务平台');
    });

    it('按薪资排序时使用 salaryMax 降序', async () => {
      prisma.$transaction.mockResolvedValue([0, []] as never);
      await service.library({ sort: 'SALARY', page: 1, pageSize: 10 });
      expect(prisma.job.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ salaryMax: 'desc' }, { createdAt: 'desc' }],
        }),
      );
    });
  });

  describe('getPublicDetail（公开岗位详情）', () => {
    it('已发布岗位返回完整字段与来源信息', async () => {
      prisma.job.findUnique.mockResolvedValue({
        ...makeJob({ status: 'PUBLISHED', crawlSourceId: 'cs-1' }),
        crawlSource: { name: '大厂公开校招公告' },
      });

      const detail = await service.getPublicDetail('j-1');

      expect(detail.status).toBe('PUBLISHED');
      expect(detail.sourceType).toBe('MANUAL');
      expect(detail.description).toBe('负责服务端开发');
    });

    it('非已发布岗位对公开返回 404（过期/下架退出展示）', async () => {
      prisma.job.findUnique.mockResolvedValue({
        ...makeJob({ status: 'EXPIRED' }),
        crawlSource: null,
      });
      await expect(service.getPublicDetail('j-1')).rejects.toThrow(NotFoundException);
    });

    it('岗位不存在返回 404', async () => {
      prisma.job.findUnique.mockResolvedValue(null);
      await expect(service.getPublicDetail('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('search（岗位搜索 T10，P13/P14）', () => {
    /** 搜索返回的原生行（下划线列名） */
    const searchRow = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      title: '数据分析师',
      company_name: '云图数据',
      salary_min: 18000,
      salary_max: 30000,
      location: '深圳市南山区',
      city: '深圳',
      education_requirement: 'MASTER',
      major_requirement: null,
      skill_tags: ['Python', 'SQL'],
      employment_type: 'FULL_TIME',
      deadline: new Date('2026-08-01'),
      published_at: new Date('2026-06-01'),
      source_type: 'CRAWLED',
      source_name: '国家大学生就业服务平台',
    };

    type RawSql = { text: string; values: unknown[] };

    /** $transaction([count 查询, items 查询])：取两次 $queryRaw 的 Sql 参数 */
    const calledSql = (): [RawSql, RawSql] => {
      const calls = prisma.$queryRaw.mock.calls as Array<[RawSql]>;
      return [calls[0][0], calls[1][0]];
    };

    beforeEach(() => {
      prisma.$transaction.mockResolvedValue([[{ count: 1 }], [searchRow]] as never);
    });

    it('匿名默认按发布时间排序，不联查匹配结果；来源标签与岗位库口径一致', async () => {
      const result = await service.search({ page: 1, pageSize: 10 }, null);

      expect(result.total).toBe(1);
      expect(result.items[0].title).toBe('数据分析师');
      expect(result.items[0].source.label).toBe('抓取 · 国家大学生就业服务平台');
      expect(result.items[0].matchScore).toBeNull();
      expect(result.items[0].matchReason).toBeNull();

      const [countSql, itemsSql] = calledSql();
      expect(countSql.text).toContain('count(*)::int');
      expect(countSql.text).toContain("j.status = 'PUBLISHED'");
      expect(countSql.text).not.toContain('match_results');
      expect(itemsSql.text).toContain('j.published_at DESC NULLS LAST');
      expect(itemsSql.text).not.toContain('"matchScore"');
    });

    it('登录学生联查 match_results，MATCH 排序且匹配度转为数值', async () => {
      prisma.$transaction.mockResolvedValue([
        [{ count: 1 }],
        [{ ...searchRow, matchScore: '87.50', matchReason: '技能匹配度高' }],
      ] as never);

      const result = await service.search(
        { sort: 'MATCH', page: 1, pageSize: 10 },
        '66666666-6666-4666-8666-666666666666',
      );

      expect(result.items[0].matchScore).toBe(87.5);
      expect(result.items[0].matchReason).toBe('技能匹配度高');

      const [, itemsSql] = calledSql();
      expect(itemsSql.text).toContain('LEFT JOIN "match_results"');
      expect(itemsSql.text).toContain('"matchScore" DESC NULLS LAST');
      expect(itemsSql.values).toContain('66666666-6666-4666-8666-666666666666');
    });

    it('全部筛选条件进入 SQL：城市/学历/专业/来源/工作性质/薪资/发布时间', async () => {
      await service.search(
        {
          city: '北京',
          educationRequirement: 'BACHELOR',
          major: '计算机',
          sourceType: 'MANUAL',
          employmentType: 'FULL_TIME',
          salaryMin: 10000,
          salaryMax: 30000,
          publishedFrom: '2026-12-01',
          publishedTo: '2026-12-31',
          page: 1,
          pageSize: 10,
        },
        null,
      );

      const [, itemsSql] = calledSql();
      expect(itemsSql.text).toContain('j.city =');
      expect(itemsSql.text).toContain('j.education_requirement::text =');
      expect(itemsSql.text).toContain('j.major_requirement ILIKE');
      expect(itemsSql.text).toContain('j.source_type::text =');
      expect(itemsSql.text).toContain('j.employment_type::text =');
      expect(itemsSql.text).toContain('j.salary_max >=');
      expect(itemsSql.text).toContain('j.salary_min <=');
      expect(itemsSql.text).toContain('j.published_at >=');
      expect(itemsSql.text).toContain('j.published_at <=');
      expect(itemsSql.values).toContain('北京');
      expect(itemsSql.values).toContain('BACHELOR');
      expect(itemsSql.values).toContain('MANUAL');
      // 专业走 ILIKE 子串匹配
      expect(itemsSql.values).toContain('%计算机%');
      // 纯日期的 publishedTo 含当天（23:59:59.999）
      expect(itemsSql.values).toContainEqual(new Date('2026-12-31T23:59:59.999Z'));
    });

    it('关键字走 tsvector 前缀全文检索并叠加 ILIKE 兜底', async () => {
      await service.search({ keyword: 'Java 开发', page: 1, pageSize: 10 }, null);

      const [, itemsSql] = calledSql();
      expect(itemsSql.text).toContain('j.search_vector @@');
      expect(itemsSql.text).toContain('ts_rank');
      expect(itemsSql.text).toContain('j.title ILIKE');
      expect(itemsSql.text).toContain('j.company_name ILIKE');
      // 多词 AND + 前缀匹配（'simple' 配置，小写归一）
      expect(itemsSql.values).toContain('java:* & 开发:*');
    });

    it('纯符号关键字跳过 tsquery，仅保留 ILIKE 兜底', async () => {
      await service.search({ keyword: '!!! ###', page: 1, pageSize: 10 }, null);

      const [, itemsSql] = calledSql();
      expect(itemsSql.text).not.toContain('search_vector @@');
      expect(itemsSql.text).not.toContain('ts_rank');
      expect(itemsSql.text).toContain('j.title ILIKE');
    });

    it('匿名 MATCH 排序按全文相关度回退（有方向检索词时）', async () => {
      await service.search({ direction: '后端开发', sort: 'MATCH', page: 1, pageSize: 10 }, null);

      const [, itemsSql] = calledSql();
      expect(itemsSql.text).toContain('"relevance" DESC');
      expect(itemsSql.text).toContain('j.description ILIKE');
      expect(itemsSql.values).toContain('后端开发:*');
    });

    it('ILIKE 通配符（% _ \\）被转义为字面匹配', async () => {
      await service.search({ keyword: 'a%b_c', page: 1, pageSize: 10 }, null);

      const [, itemsSql] = calledSql();
      expect(itemsSql.values).toContain('%a\\%b\\_c%');
    });
  });
});
