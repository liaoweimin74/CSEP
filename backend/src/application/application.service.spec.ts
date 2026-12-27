import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ApplicationService } from './application.service';

// ---------------------------------------------------------------------------
// 固定 ID（UUID v4 形态）
// ---------------------------------------------------------------------------

const STUDENT_USER_ID = '11111111-1111-4111-8111-111111111111';
const ENT_USER_ID = '22222222-2222-4222-8222-222222222222';
const STUDENT_ID = '33333333-3333-4333-8333-333333333333';
const ENTERPRISE_ID = '44444444-4444-4444-8444-444444444444';
const JOB_ID = '55555555-5555-4555-8555-555555555555';
const APP_ID = '66666666-6666-4666-8666-666666666666';
const OTHER_JOB_ID = '77777777-7777-4777-8777-777777777777';

// ---------------------------------------------------------------------------
// 行构造器
// ---------------------------------------------------------------------------

function makeStudentUserRow(overrides: Record<string, unknown> = {}) {
  return {
    id: STUDENT_USER_ID,
    role: 'STUDENT',
    status: 'ACTIVE',
    name: '张明',
    email: 'zhangming@university.edu.cn',
    phone: '13800000000',
    student: {
      id: STUDENT_ID,
      userId: STUDENT_USER_ID,
      name: '张明',
      studentNo: '2023123456',
      gender: 'MALE',
      major: '计算机科学与技术',
      degree: 'BACHELOR',
      school: '本校',
      graduationYear: 2026,
      summary: null,
      educationExperiences: [],
      skills: [{ name: 'Java', level: 'ADVANCED' }],
      projects: [{ name: '校园二手交易平台', role: '后端开发' }],
      expectedJobDirection: '后端开发',
      expectedCities: ['北京'],
      expectedSalaryMin: 15000,
      expectedSalaryMax: 25000,
      employmentType: 'FULL_TIME',
      portfolioLinks: [],
      resumeAttachment: null,
      profileCompleteness: 80,
    },
    ...overrides,
  };
}

function makeEnterpriseUserRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ENT_USER_ID,
    role: 'ENTERPRISE',
    status: 'ACTIVE',
    name: '刘HR',
    email: null,
    phone: null,
    enterprise: {
      id: ENTERPRISE_ID,
      userId: ENT_USER_ID,
      name: '星辰科技',
      contactName: '刘HR',
    },
    ...overrides,
  };
}

function makeJobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: JOB_ID,
    title: 'Java开发工程师',
    companyName: '星辰科技',
    city: '北京',
    location: '北京',
    salaryMin: 15000,
    salaryMax: 25000,
    employmentType: 'FULL_TIME',
    deadline: new Date('2027-06-30T00:00:00Z'),
    publishedAt: new Date('2026-01-01T00:00:00Z'),
    status: 'PUBLISHED',
    enterpriseId: ENTERPRISE_ID,
    enterprise: { userId: ENT_USER_ID },
    ...overrides,
  };
}

function makeApplicationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: APP_ID,
    studentId: STUDENT_ID,
    jobId: JOB_ID,
    status: 'VIEWED',
    resumeSnapshot: { name: '张明', major: '计算机科学与技术' },
    attachmentSnapshot: null,
    matchScoreSnapshot: 88.5,
    employerNote: null,
    statusHistory: [
      {
        status: 'SUBMITTED',
        at: '2026-01-01T00:00:00.000Z',
        byUserId: STUDENT_USER_ID,
        byRole: 'STUDENT',
        note: '一键投递',
      },
      {
        status: 'VIEWED',
        at: '2026-01-02T00:00:00.000Z',
        byUserId: ENT_USER_ID,
        byRole: 'ENTERPRISE',
        note: null,
      },
    ],
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
    // 内部字段：job.enterpriseId 冗余（findFirst 的 job: { enterpriseId } 过滤用）
    _jobEnterpriseId: ENTERPRISE_ID,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Prisma / MinIO / 通知 打桩
// ---------------------------------------------------------------------------

type Row = Record<string, any>;

function makePrisma(
  opts: {
    studentUser?: Row | null;
    enterpriseUser?: Row | null;
    job?: Row | null;
    applications?: Row[];
    matchScore?: number | null;
  } = {},
) {
  const studentUser = opts.studentUser === undefined ? makeStudentUserRow() : opts.studentUser;
  const enterpriseUser =
    opts.enterpriseUser === undefined ? makeEnterpriseUserRow() : opts.enterpriseUser;
  const job = opts.job === undefined ? makeJobRow() : opts.job;
  const applications: Row[] = [...(opts.applications ?? [])];

  /** findFirst/findMany 的 where 匹配（覆盖本服务用到的过滤形态） */
  const match = (a: Row, where: Row): boolean => {
    if (where.id && a.id !== where.id) return false;
    if (where.studentId && a.studentId !== where.studentId) return false;
    if (where.jobId && a.jobId !== where.jobId) return false;
    if (where.status?.in && !where.status.in.includes(a.status)) return false;
    if (where.status && typeof where.status === 'string' && a.status !== where.status) return false;
    if (where.job?.enterpriseId && a._jobEnterpriseId !== where.job.enterpriseId) return false;
    if (where.job?.id && a.jobId !== where.job.id) return false;
    if (where.student?.OR) {
      const kw = String(where.student.OR[0]?.name?.contains ?? '').toLowerCase();
      const st = a._student ?? {};
      const hit =
        String(st.name ?? '')
          .toLowerCase()
          .includes(kw) ||
        String(st.studentNo ?? '')
          .toLowerCase()
          .includes(kw);
      if (!hit) return false;
    }
    return true;
  };

  /** findMany include 展开（job 简要 + student 简要，供视图映射） */
  const expand = (a: Row): Row => ({
    ...a,
    job: a.job ?? { ...job, id: a.jobId },
    student:
      a.student ??
      a._student ??
      (studentUser?.student
        ? { ...studentUser.student }
        : {
            id: STUDENT_ID,
            userId: STUDENT_USER_ID,
            name: '张明',
            studentNo: '2023123456',
            major: '计算机科学与技术',
            degree: 'BACHELOR',
            graduationYear: 2026,
            school: '本校',
          }),
  });

  const prisma = {
    user: {
      findUnique: jest.fn(async (args: { where: { id: string } }) => {
        const id = args.where.id;
        if (studentUser && id === studentUser.id) return studentUser;
        if (enterpriseUser && id === enterpriseUser.id) return enterpriseUser;
        return null;
      }),
    },
    job: {
      findUnique: jest.fn(async () => job),
    },
    application: {
      findFirst: jest.fn(async (args: { where: Row; orderBy?: Row }) => {
        const found = applications.filter((a) => match(a, args.where));
        if (args.orderBy?.createdAt === 'desc') {
          found.sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime());
        }
        const row = found[0];
        return row ? expand(row) : null;
      }),
      findMany: jest.fn(
        async (args: { where: Row; orderBy?: Row; skip?: number; take?: number }) => {
          const found = applications.filter((a) => match(a, args.where));
          if (args.orderBy?.createdAt === 'desc') {
            found.sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime());
          }
          const start = args.skip ?? 0;
          return found.slice(start, start + (args.take ?? found.length)).map(expand);
        },
      ),
      count: jest.fn(
        async (args: { where: Row }) => applications.filter((a) => match(a, args.where)).length,
      ),
      create: jest.fn(async (args: { data: Row }) => {
        const row = {
          id: `app-${applications.length + 1}`.padEnd(36, '0'),
          matchScoreSnapshot: null,
          attachmentSnapshot: null,
          employerNote: null,
          statusHistory: [],
          createdAt: new Date('2026-01-10T00:00:00Z'),
          updatedAt: new Date('2026-01-10T00:00:00Z'),
          _jobEnterpriseId: job?.enterpriseId ?? null,
          ...args.data,
        };
        applications.push(row);
        return row;
      }),
      update: jest.fn(async (args: { where: { id: string }; data: Row }) => {
        const row = applications.find((a) => a.id === args.where.id);
        if (!row) throw new Error('update target missing');
        Object.assign(row, args.data);
        return row;
      }),
    },
    matchResult: {
      findUnique: jest.fn(async () =>
        opts.matchScore === undefined || opts.matchScore === null
          ? null
          : { matchScore: opts.matchScore },
      ),
    },
    auditLog: { create: jest.fn(async () => ({})) },
    $transaction: jest.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops)),
  };
  return { prisma, applications, job };
}

const storageMock = () => ({
  putObject: jest.fn(async () => undefined),
  presignedGetUrlWithDisposition: jest.fn(async () => 'https://minio.example.com/download'),
  objectExists: jest.fn(async () => true),
});

const notificationMock = () => ({ notify: jest.fn(async () => undefined) });

type NotifyInput = {
  userId: string;
  title: string;
  content: string;
  link?: string;
  metadata?: Record<string, unknown>;
};

/** 取最近一次 notify 调用参数（未调用时直接失败） */
function lastNotifyCall(notify: { notify: jest.Mock }): NotifyInput {
  const calls = notify.notify.mock.calls as NotifyInput[][];
  const arg = calls[calls.length - 1]?.[0];
  if (!arg) {
    throw new Error('notify 未被调用');
  }
  return arg;
}

function makeService(prisma: Row, storage: Row, notification: Row): ApplicationService {
  return new ApplicationService(prisma as never, storage as never, notification as never);
}

const studentActor = {
  id: STUDENT_USER_ID,
  username: '2023123456',
  role: 'STUDENT' as const,
  name: '张明',
};
const enterpriseActor = {
  id: ENT_USER_ID,
  username: 'star-tech',
  role: 'ENTERPRISE' as const,
  name: '刘HR',
};

// ---------------------------------------------------------------------------
// 用例
// ---------------------------------------------------------------------------

describe('ApplicationService（T15 投递闭环）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('apply（一键投递）', () => {
    it('正常投递：写简历快照 + 状态时间线 + 审计 + 企业通知', async () => {
      const studentUser = makeStudentUserRow({
        student: {
          ...makeStudentUserRow().student,
          resumeAttachment: {
            objectKey: 'resumes/aaaa.pdf',
            fileName: '简历.pdf',
            mimeType: 'application/pdf',
            size: 1024,
            uploadedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      });
      const db = makePrisma({ studentUser, matchScore: 88.5 });
      const storage = storageMock();
      const notify = notificationMock();
      const service = makeService(db.prisma, storage, notify);

      const res = await service.apply(studentActor, { jobId: JOB_ID });
      expect(res.status).toBe('SUBMITTED');
      expect(db.prisma.application.create).toHaveBeenCalledTimes(1);
      const data = db.prisma.application.create.mock.calls[0][0].data;
      expect(data.status).toBe('SUBMITTED');
      expect(data.studentId).toBe(STUDENT_ID);
      expect(data.jobId).toBe(JOB_ID);
      // 结构化简历快照（七组字段 + 完整度）
      expect(data.resumeSnapshot.name).toBe('张明');
      expect(data.resumeSnapshot.studentNo).toBe('2023123456');
      expect(data.resumeSnapshot.skills).toEqual([{ name: 'Java', level: 'ADVANCED' }]);
      expect(data.resumeSnapshot.intention.expectedJobDirection).toBe('后端开发');
      expect(data.resumeSnapshot.profileCompleteness).toBe(80);
      // 附件：未显式传入 → 自动携带当前简历绑定附件
      expect(data.attachmentSnapshot.objectKey).toBe('resumes/aaaa.pdf');
      // 匹配度快照
      expect(Number(data.matchScoreSnapshot)).toBe(88.5);
      // 状态时间线（已投递 by STUDENT）
      expect(data.statusHistory).toHaveLength(1);
      expect(data.statusHistory[0]).toMatchObject({
        status: 'SUBMITTED',
        byRole: 'STUDENT',
        note: '一键投递',
      });
      // 审计 + 企业通知
      expect(db.prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'application.submit' }),
        }),
      );
      expect(notify.notify).toHaveBeenCalledTimes(1);
      const notifyArg = lastNotifyCall(notify);
      expect(notifyArg.userId).toBe(ENT_USER_ID);
      expect(notifyArg.title).toBe('收到新的投递');
      expect(notifyArg.link).toBe('/company/applications');
      expect(notifyArg.metadata).toMatchObject({ event: 'SUBMITTED', jobId: JOB_ID });
    });

    it('未激活学生（PENDING_REVIEW）不可投递（F1-1）', async () => {
      const db = makePrisma({
        studentUser: makeStudentUserRow({ status: 'PENDING_REVIEW' }),
      });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      await expect(service.apply(studentActor, { jobId: JOB_ID })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('非「已发布」岗位不可投递', async () => {
      const db = makePrisma({ job: makeJobRow({ status: 'OFFLINE' }) });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      await expect(service.apply(studentActor, { jobId: JOB_ID })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('已截止岗位不可投递', async () => {
      const db = makePrisma({ job: makeJobRow({ deadline: new Date('2020-01-01T00:00:00Z') }) });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      await expect(service.apply(studentActor, { jobId: JOB_ID })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('同岗位进行中的投递防重复（409，提示可撤销后重投）', async () => {
      const db = makePrisma({
        applications: [makeApplicationRow({ status: 'INTERVIEW_INVITED' })],
      });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      await expect(service.apply(studentActor, { jobId: JOB_ID })).rejects.toThrow(
        ConflictException,
      );
      expect(db.prisma.application.create).not.toHaveBeenCalled();
    });

    it('已撤销/已拒绝为终态：允许重新投递', async () => {
      for (const status of ['WITHDRAWN', 'REJECTED']) {
        jest.clearAllMocks();
        const db = makePrisma({ applications: [makeApplicationRow({ status })] });
        const service = makeService(db.prisma, storageMock(), notificationMock());
        const res = await service.apply(studentActor, { jobId: JOB_ID });
        expect(res.status).toBe('SUBMITTED');
      }
    });

    it('显式附件：对象不存在时拒绝（400）', async () => {
      const db = makePrisma();
      const storage = storageMock();
      storage.objectExists.mockResolvedValue(false);
      const service = makeService(db.prisma, storage, notificationMock());
      await expect(
        service.apply(studentActor, {
          jobId: JOB_ID,
          attachment: {
            objectKey: 'applications/88888888-8888-4888-8888-888888888888.pdf',
            fileName: '投递简历.pdf',
            mimeType: 'application/pdf',
            size: 2048,
          },
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getMineByJob（P14 按钮态）', () => {
    it('无投递 → 可投递', async () => {
      const db = makePrisma();
      const service = makeService(db.prisma, storageMock(), notificationMock());
      const state = await service.getMineByJob(STUDENT_USER_ID, JOB_ID);
      expect(state).toEqual({
        applied: false,
        status: null,
        applicationId: null,
        createdAt: null,
        canReapply: true,
      });
    });

    it('进行中投递 → applied=true、canReapply=false', async () => {
      const db = makePrisma({ applications: [makeApplicationRow({ status: 'SUBMITTED' })] });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      const state = await service.getMineByJob(STUDENT_USER_ID, JOB_ID);
      expect(state.applied).toBe(true);
      expect(state.canReapply).toBe(false);
      expect(state.status).toBe('SUBMITTED');
    });

    it('已撤销投递 → applied=false、canReapply=true', async () => {
      const db = makePrisma({ applications: [makeApplicationRow({ status: 'WITHDRAWN' })] });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      const state = await service.getMineByJob(STUDENT_USER_ID, JOB_ID);
      expect(state.applied).toBe(false);
      expect(state.canReapply).toBe(true);
      expect(state.status).toBe('WITHDRAWN');
    });
  });

  describe('withdraw（学生撤销）', () => {
    it('进行中的投递可撤销：状态 + 时间线 + 企业通知', async () => {
      const row = makeApplicationRow({ status: 'SUBMITTED' });
      const db = makePrisma({ applications: [row] });
      const notify = notificationMock();
      const service = makeService(db.prisma, storageMock(), notify);

      const res = await service.withdraw(studentActor, APP_ID);
      expect(res).toEqual({ id: APP_ID, status: 'WITHDRAWN' });
      const updateArg = db.prisma.application.update.mock.calls[0][0];
      expect(updateArg.data.status).toBe('WITHDRAWN');
      expect(updateArg.data.statusHistory).toHaveLength(3);
      expect(updateArg.data.statusHistory[2]).toMatchObject({
        status: 'WITHDRAWN',
        byRole: 'STUDENT',
      });
      expect(db.prisma.$transaction).toHaveBeenCalledTimes(1);
      const notifyArg = lastNotifyCall(notify);
      expect(notifyArg.userId).toBe(ENT_USER_ID);
      expect(notifyArg.title).toBe('候选人已撤销投递');
    });

    it('终态不可撤销（已拒绝）', async () => {
      const db = makePrisma({ applications: [makeApplicationRow({ status: 'REJECTED' })] });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      await expect(service.withdraw(studentActor, APP_ID)).rejects.toThrow(BadRequestException);
    });

    it('他人/不存在的投递返回 404', async () => {
      const db = makePrisma({ applications: [] });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      await expect(service.withdraw(studentActor, APP_ID)).rejects.toThrow(NotFoundException);
    });
  });

  describe('getEnterpriseDetail（候选人详情 + 自动已查看）', () => {
    it('首次查看：SUBMITTED → VIEWED（时间线 + 学生通知）', async () => {
      const row = makeApplicationRow({ status: 'SUBMITTED' });
      const db = makePrisma({ applications: [row] });
      const notify = notificationMock();
      const service = makeService(db.prisma, storageMock(), notify);

      const detail = await service.getEnterpriseDetail(ENT_USER_ID, APP_ID);
      expect(detail.status).toBe('VIEWED');
      const updateArg = db.prisma.application.update.mock.calls[0][0];
      expect(updateArg.data.status).toBe('VIEWED');
      expect(updateArg.data.statusHistory).toHaveLength(3);
      expect(updateArg.data.statusHistory[2]).toMatchObject({
        status: 'VIEWED',
        byRole: 'ENTERPRISE',
        note: '查看候选人详情',
      });
      expect(notify.notify).toHaveBeenCalledTimes(1);
      const notifyArg = lastNotifyCall(notify);
      expect(notifyArg.userId).toBe(STUDENT_USER_ID);
      expect(notifyArg.title).toBe('企业已查看你的简历');
      // 候选人简历（live 数据）
      expect(detail.student.studentId).toBe(STUDENT_ID);
      expect(detail.student.skills).toEqual([{ name: 'Java', level: 'ADVANCED' }]);
      expect(detail.job.id).toBe(JOB_ID);
    });

    it('重复查看不重复记录「已查看」', async () => {
      const db = makePrisma({ applications: [makeApplicationRow({ status: 'VIEWED' })] });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      const detail = await service.getEnterpriseDetail(ENT_USER_ID, APP_ID);
      expect(detail.status).toBe('VIEWED');
      expect(db.prisma.application.update).not.toHaveBeenCalled();
      expect(detail.statusHistory).toHaveLength(2);
    });

    it('非本企业岗位的投递返回 404', async () => {
      const db = makePrisma({
        applications: [
          makeApplicationRow({ _jobEnterpriseId: '99999999-9999-4999-8999-999999999999' }),
        ],
      });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      await expect(service.getEnterpriseDetail(ENT_USER_ID, APP_ID)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('changeStatus（企业状态流转）', () => {
    it('合法流转（已查看 → 面试邀约）：时间线 + 审计 + 学生通知', async () => {
      const row = makeApplicationRow({ status: 'VIEWED' });
      const db = makePrisma({ applications: [row] });
      const notify = notificationMock();
      const service = makeService(db.prisma, storageMock(), notify);

      const res = await service.changeStatus(enterpriseActor, APP_ID, {
        status: 'INTERVIEW_INVITED',
        note: '下周三 14:00 技术面',
      });
      expect(res).toEqual({ id: APP_ID, status: 'INTERVIEW_INVITED' });
      const updateArg = db.prisma.application.update.mock.calls[0][0];
      expect(updateArg.data.status).toBe('INTERVIEW_INVITED');
      expect(updateArg.data.statusHistory).toHaveLength(3);
      expect(updateArg.data.statusHistory[2]).toMatchObject({
        status: 'INTERVIEW_INVITED',
        byRole: 'ENTERPRISE',
        note: '下周三 14:00 技术面',
      });
      const notifyArg = lastNotifyCall(notify);
      expect(notifyArg.userId).toBe(STUDENT_USER_ID);
      expect(notifyArg.title).toBe('收到面试邀约');
      expect(notifyArg.content).toContain('面试邀约');
      expect(notifyArg.metadata).toMatchObject({
        event: 'INTERVIEW_INVITED',
        previousStatus: 'VIEWED',
      });
    });

    it('非法流转（已拒绝 → 已录用）被状态机拒绝', async () => {
      const db = makePrisma({ applications: [makeApplicationRow({ status: 'REJECTED' })] });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      await expect(
        service.changeStatus(enterpriseActor, APP_ID, { status: 'OFFERED' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('状态未变化（重复推进）返回 400', async () => {
      const db = makePrisma({ applications: [makeApplicationRow({ status: 'VIEWED' })] });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      await expect(
        service.changeStatus(enterpriseActor, APP_ID, { status: 'VIEWED' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('REJECTED 通知学生结果与理由', async () => {
      const db = makePrisma({
        applications: [makeApplicationRow({ status: 'INTERVIEW_INVITED' })],
      });
      const notify = notificationMock();
      const service = makeService(db.prisma, storageMock(), notify);
      await service.changeStatus(enterpriseActor, APP_ID, {
        status: 'REJECTED',
        note: '更倾向硕士背景',
      });
      const notifyArg = lastNotifyCall(notify);
      expect(notifyArg.title).toBe('投递结果：未通过');
      expect(notifyArg.content).toContain('更倾向硕士背景');
    });
  });

  describe('updateNote（候选人备注）', () => {
    it('保存备注（去除空白）', async () => {
      const db = makePrisma({ applications: [makeApplicationRow()] });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      const res = await service.updateNote(enterpriseActor, APP_ID, '  准备下周技术面  ');
      expect(res).toEqual({ id: APP_ID, employerNote: '准备下周技术面' });
      expect(db.prisma.application.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { employerNote: '准备下周技术面' } }),
      );
    });

    it('空串清除备注', async () => {
      const db = makePrisma({
        applications: [makeApplicationRow({ employerNote: '旧备注' })],
      });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      const res = await service.updateNote(enterpriseActor, APP_ID, '   ');
      expect(res.employerNote).toBeNull();
    });
  });

  describe('listForEnterprise（候选人列表）', () => {
    it('仅返回本企业岗位的投递，附学生简要信息', async () => {
      const db = makePrisma({
        applications: [
          makeApplicationRow(),
          makeApplicationRow({
            id: 'app-other',
            _jobEnterpriseId: '99999999-9999-4999-8999-999999999999',
          }),
        ],
      });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      const list = await service.listForEnterprise(ENT_USER_ID, { page: 1, pageSize: 10 });
      expect(list.total).toBe(1);
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({
        id: APP_ID,
        jobTitle: 'Java开发工程师',
        status: 'VIEWED',
        matchScoreSnapshot: 88.5,
      });
      expect(list.items[0].student).toMatchObject({
        studentId: STUDENT_ID,
        name: '张明',
        studentNo: '2023123456',
      });
    });

    it('支持状态筛选（待处理 = 已投递+已查看）与关键字', async () => {
      const studentUser = makeStudentUserRow();
      const db = makePrisma({
        studentUser,
        applications: [
          makeApplicationRow({ status: 'SUBMITTED' }),
          makeApplicationRow({ status: 'INTERVIEW_INVITED' }),
        ],
      });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      const pending = await service.listForEnterprise(ENT_USER_ID, {
        page: 1,
        pageSize: 10,
        status: ['SUBMITTED', 'VIEWED'],
      });
      expect(pending.total).toBe(1);
      const keyword = await service.listForEnterprise(ENT_USER_ID, {
        page: 1,
        pageSize: 10,
        keyword: '不存在的人',
      });
      expect(keyword.total).toBe(0);
    });
  });

  describe('listMine（学生投递列表）', () => {
    it('投递时间倒序 + 状态筛选 + 分页字段', async () => {
      const db = makePrisma({
        applications: [
          makeApplicationRow({ createdAt: new Date('2026-01-05T00:00:00Z') }),
          makeApplicationRow({
            id: 'app-2',
            jobId: OTHER_JOB_ID,
            status: 'REJECTED',
            createdAt: new Date('2026-01-01T00:00:00Z'),
          }),
        ],
      });
      const service = makeService(db.prisma, storageMock(), notificationMock());
      const all = await service.listMine(STUDENT_USER_ID, { page: 1, pageSize: 10 });
      expect(all.total).toBe(2);
      expect(all.items[0].id).toBe(APP_ID); // 时间倒序
      const rejected = await service.listMine(STUDENT_USER_ID, {
        page: 1,
        pageSize: 10,
        status: 'REJECTED',
      });
      expect(rejected.total).toBe(1);
      expect(rejected.items[0].job.id).toBe(OTHER_JOB_ID);
    });
  });
});
