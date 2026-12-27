import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ResumeService } from './resume.service';

/** 构造带学生资料的 Prisma 行 */
function makeStudentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'st-1',
    userId: 'u-1',
    studentNo: '2023123456',
    name: '张明',
    gender: 'UNDISCLOSED',
    major: '计算机科学与技术',
    degree: 'BACHELOR',
    gradeStage: 'BACHELOR_3',
    enrollmentYear: 2022,
    graduationYear: 2026,
    school: '本校',
    summary: null,
    educationExperiences: [],
    skills: [],
    projects: [],
    expectedJobDirection: null,
    expectedCities: [] as string[],
    expectedSalaryMin: null,
    expectedSalaryMax: null,
    employmentType: 'FULL_TIME',
    portfolioLinks: [],
    resumeAttachment: null,
    privacyLevel: 'ADMIN_ONLY',
    profileCompleteness: 0,
    userPhone: null,
    userEmail: 'zhangming@university.edu.cn',
    ...overrides,
  };
}

/** 模拟 PrismaService（仅用到 user/student/auditLog/$transaction） */
function makePrismaMock(initialRow: Record<string, unknown> | null) {
  let row: Record<string, unknown> | null = initialRow;
  const prismaMock = {
    get current() {
      return row;
    },
    user: {
      findUnique: jest.fn(async () =>
        row
          ? {
              id: 'u-1',
              role: 'STUDENT',
              status: 'ACTIVE',
              phone: row.userPhone,
              email: row.userEmail,
              student: row,
            }
          : null,
      ),
    },
    student: {
      update: jest.fn(async (args: { data: Record<string, unknown> }) => {
        row = { ...row, ...args.data };
        // 模拟 Prisma.DbNull：删除附件时元信息置回 null（DbNull 序列化为空对象，按引用比较）
        if (args.data.resumeAttachment === Prisma.DbNull) row.resumeAttachment = null;
        return row;
      }),
    },
    auditLog: { create: jest.fn(async () => ({})) },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        student: {
          update: jest.fn(async (args: { data: Record<string, unknown> }) => {
            row = { ...row, ...args.data };
            return row;
          }),
        },
        user: {
          update: jest.fn(async (args: { data: Record<string, unknown> }) => {
            row = { ...row, ...args.data };
            return {};
          }),
        },
      };
      return fn(tx);
    }),
  };
  return prismaMock;
}

type PrismaMock = ReturnType<typeof makePrismaMock>;

const storageMock = {
  putObject: jest.fn(async () => undefined),
  presignedGetUrl: jest.fn(async () => 'https://minio.example.com/signed'),
  presignedGetUrlWithDisposition: jest.fn(async () => 'https://minio.example.com/signed-download'),
  removeObject: jest.fn(async () => undefined),
};

// T13 触发钩子打桩：简历信息变更 → match.calculate(STUDENT)
const matchQueueMock = {
  enqueueStudentChanged: jest.fn(),
};

function makeService(prisma: PrismaMock): ResumeService {
  return new ResumeService(
    prisma as unknown as never,
    storageMock as never,
    matchQueueMock as never,
  );
}

const attachmentMeta = {
  objectKey: 'resumes/11111111-1111-4111-8111-111111111111.pdf',
  fileName: '我的简历.pdf',
  mimeType: 'application/pdf' as const,
  size: 1024,
};

describe('ResumeService（T06 学生结构化简历）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getMyResume（简历总览）', () => {
    it('返回七组字段与资料完整度（空简历 → 基本分 20）', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      const view = await service.getMyResume('u-1');
      expect(view.basicInfo.name).toBe('张明');
      expect(view.basicInfo.studentNo).toBe('2023123456');
      expect(view.basicInfo.email).toBe('zhangming@university.edu.cn');
      // T17：培养阶段/年级入 basicInfo（F12 展示，不作匹配开关判据）
      expect(view.basicInfo.gradeStage).toBe('BACHELOR_3');
      expect(view.educationExperiences).toEqual([]);
      expect(view.skills).toEqual([]);
      expect(view.projects).toEqual([]);
      expect(view.portfolioLinks).toEqual([]);
      expect(view.resumeAttachment).toBeNull();
      // 仅手机号为空 → 基本信息不计分
      expect(view.profileCompleteness).toBe(0);
    });

    it('非学生账号访问被拒绝（403）', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u-2',
        role: 'ENTERPRISE',
        status: 'ACTIVE',
        phone: null,
        email: null,
        student: null as unknown as Record<string, unknown>,
      });
      const service = makeService(prisma);

      await expect(service.getMyResume('u-2')).rejects.toThrow(ForbiddenException);
    });
  });

  describe('updateBasicInfo（基本信息）', () => {
    it('更新性别/手机号/简介并写审计', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      const view = await service.updateBasicInfo('u-1', {
        gender: 'MALE',
        phone: '13800006688',
        summary: '热爱后端开发',
      });
      expect(view.basicInfo.gender).toBe('MALE');
      expect(view.basicInfo.phone).toBe('13800006688');
      expect(view.basicInfo.summary).toBe('热爱后端开发');
      // 手机号填写 → 基本信息分
      expect(view.profileCompleteness).toBe(20);
      expect(prisma.auditLog.create).toHaveBeenCalled();
    });
  });

  describe('replaceEducation（教育经历）', () => {
    it('全量替换教育经历并校验起止顺序', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      const view = await service.replaceEducation('u-1', {
        items: [
          {
            school: '本校',
            major: '计算机科学与技术',
            degree: 'BACHELOR',
            startDate: '2022-09',
            endDate: '2026-06',
            gpa: 3.6,
          },
        ],
      });
      expect(view.educationExperiences).toHaveLength(1);
      expect(view.educationExperiences[0]?.gpa).toBe(3.6);
      expect(view.profileCompleteness).toBe(15);
    });

    it('结束时间早于开始时间时拒绝（400）', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      await expect(
        service.replaceEducation('u-1', {
          items: [
            {
              school: '本校',
              major: '计算机科学与技术',
              degree: 'BACHELOR',
              startDate: '2022-09',
              endDate: '2021-06',
            },
          ],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('replaceSkills（技能）', () => {
    it('全量替换技能列表（名称 + 熟练度）', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      const view = await service.replaceSkills('u-1', {
        items: [{ name: 'Java', level: 'ADVANCED' }, { name: 'Python' }],
      });
      expect(view.skills).toHaveLength(2);
      expect(view.skills[0]).toEqual({ name: 'Java', level: 'ADVANCED' });
      expect(view.profileCompleteness).toBe(20);
      // T13 触发钩子：技能变更 → 重算该学生匹配结果
      expect(matchQueueMock.enqueueStudentChanged).toHaveBeenCalledWith(
        'st-1',
        'resume.skills.replace',
      );
    });
  });

  describe('replaceProjects（项目/实习）', () => {
    it('全量替换项目/实习列表', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      const view = await service.replaceProjects('u-1', {
        items: [
          {
            name: '校园二手交易平台',
            role: '后端开发',
            type: 'PROJECT',
            startDate: '2025-03',
            endDate: '2025-06',
            description: '基于 Spring Boot 实现商品发布、订单管理与消息通知模块',
            link: 'https://github.com/example/campus-market',
          },
        ],
      });
      expect(view.projects).toHaveLength(1);
      expect(view.projects[0]?.role).toBe('后端开发');
      expect(view.profileCompleteness).toBe(15);
    });
  });

  describe('updateIntention（求职意向）', () => {
    it('更新求职意向（匹配关键字段）', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      const view = await service.updateIntention('u-1', {
        expectedJobDirection: '后端开发',
        expectedCities: ['北京'],
        expectedSalaryMin: 15000,
        expectedSalaryMax: 25000,
        employmentType: 'FULL_TIME',
      });
      expect(view.intention.expectedJobDirection).toBe('后端开发');
      expect(view.intention.expectedCities).toEqual(['北京']);
      expect(view.profileCompleteness).toBe(20);
    });

    it('薪资上限低于下限时拒绝（400）', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      await expect(
        service.updateIntention('u-1', {
          expectedJobDirection: '后端开发',
          expectedCities: ['北京'],
          expectedSalaryMin: 25000,
          expectedSalaryMax: 15000,
          employmentType: 'FULL_TIME',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('replacePortfolio（作品链接）', () => {
    it('全量替换作品链接', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      const view = await service.replacePortfolio('u-1', {
        items: [{ name: '个人博客', url: 'https://blog.example.com' }],
      });
      expect(view.portfolioLinks).toHaveLength(1);
      expect(view.portfolioLinks[0]?.url).toBe('https://blog.example.com');
    });
  });

  describe('附件简历（上传 → 绑定 → 预览/下载 → 删除）', () => {
    it('上传校验：非 PDF/Word 拒绝', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      await expect(
        service.uploadAttachment({
          originalname: 'photo.jpg',
          mimetype: 'image/jpeg',
          size: 100,
          buffer: Buffer.from('x'),
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('上传校验：超过 5MB 拒绝', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      await expect(
        service.uploadAttachment({
          originalname: 'big.pdf',
          mimetype: 'application/pdf',
          size: 5 * 1024 * 1024 + 1,
          buffer: Buffer.from('x'),
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('上传成功返回对象 Key（resumes/<uuid>.pdf）', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      const result = await service.uploadAttachment({
        originalname: '我的简历.pdf',
        mimetype: 'application/pdf',
        size: 1024,
        buffer: Buffer.from('pdf'),
      });
      expect(result.objectKey).toMatch(/^resumes\/[0-9a-f-]{36}\.pdf$/);
      expect(result.mimeType).toBe('application/pdf');
    });

    it('绑定附件元信息并覆盖旧附件（旧对象清理）', async () => {
      const prisma = makePrismaMock(
        makeStudentRow({
          resumeAttachment: {
            objectKey: 'resumes/22222222-2222-4222-8222-222222222222.docx',
            fileName: 'old.docx',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            size: 100,
            uploadedAt: new Date().toISOString(),
          },
        }),
      );
      const service = makeService(prisma);

      const view = await service.bindAttachment('u-1', attachmentMeta);
      expect(view.resumeAttachment?.objectKey).toBe(attachmentMeta.objectKey);
      expect(view.profileCompleteness).toBe(5);
      expect(storageMock.removeObject).toHaveBeenCalledWith(
        'resumes/22222222-2222-4222-8222-222222222222.docx',
      );
      // 附件不影响任何打分输入 → 不触发匹配重算
      expect(matchQueueMock.enqueueStudentChanged).not.toHaveBeenCalled();
    });

    it('预览返回预签名 URL；下载走 Content-Disposition', async () => {
      const prisma = makePrismaMock(
        makeStudentRow({
          resumeAttachment: { ...attachmentMeta, uploadedAt: new Date().toISOString() },
        }),
      );
      const service = makeService(prisma);

      const preview = await service.getAttachmentUrl('u-1', 'preview');
      expect(preview.url).toBe('https://minio.example.com/signed');
      expect(storageMock.presignedGetUrl).toHaveBeenCalledWith(attachmentMeta.objectKey);

      const download = await service.getAttachmentUrl('u-1', 'download');
      expect(download.fileName).toBe('我的简历.pdf');
      expect(storageMock.presignedGetUrlWithDisposition).toHaveBeenCalledWith(
        attachmentMeta.objectKey,
        '我的简历.pdf',
      );
    });

    it('未上传附件时预览返回 404', async () => {
      const prisma = makePrismaMock(makeStudentRow());
      const service = makeService(prisma);

      await expect(service.getAttachmentUrl('u-1', 'preview')).rejects.toThrow(NotFoundException);
    });

    it('删除附件清除元信息并删除对象', async () => {
      const prisma = makePrismaMock(
        makeStudentRow({
          resumeAttachment: { ...attachmentMeta, uploadedAt: new Date().toISOString() },
        }),
      );
      const service = makeService(prisma);

      const view = await service.removeAttachment('u-1');
      expect(view.resumeAttachment).toBeNull();
      expect(storageMock.removeObject).toHaveBeenCalledWith(attachmentMeta.objectKey);
    });
  });

  describe('资料完整度（七组字段加权合计 100）', () => {
    it('全部填写时完整度为 100', async () => {
      const prisma = makePrismaMock(
        makeStudentRow({
          phone: undefined,
          summary: '简介',
          educationExperiences: [
            {
              school: '本校',
              major: '计算机科学与技术',
              degree: 'BACHELOR',
              startDate: '2022-09',
              endDate: '2026-06',
            },
          ],
          skills: [{ name: 'Java', level: 'ADVANCED' }],
          projects: [
            {
              name: '项目',
              role: '后端',
              startDate: '2025-03',
              endDate: '2025-06',
              description: '描述',
            },
          ],
          expectedJobDirection: '后端开发',
          expectedCities: ['北京'],
          expectedSalaryMin: 15000,
          expectedSalaryMax: 25000,
          portfolioLinks: [{ name: '博客', url: 'https://blog.example.com' }],
          resumeAttachment: { ...attachmentMeta, uploadedAt: new Date().toISOString() },
        }),
      );
      prisma.user.findUnique.mockImplementation(async () => {
        const current = prisma.current;
        return current
          ? {
              id: 'u-1',
              role: 'STUDENT',
              status: 'ACTIVE',
              phone: '13800006688',
              email: 'zhangming@university.edu.cn',
              student: current,
            }
          : null;
      });
      const service = makeService(prisma);

      const view = await service.getMyResume('u-1');
      expect(view.profileCompleteness).toBe(100);
    });
  });
});
