import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { StudentService } from './student.service';

/** 模拟 PrismaService（仅用到 user/student/auditLog/$transaction） */
function makePrismaMock(): PrismaMock {
  const prisma: PrismaMock = {
    user: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
    },
    student: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      update: jest.fn(),
    },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn(async (fn: (tx: Record<string, unknown>) => Promise<unknown>) => {
      const tx = {
        user: {
          create: jest.fn(async () => ({ id: 'u-new', status: 'PENDING_REVIEW' })),
          // 按调用参数返回对应状态（approve→ACTIVE / reject→REJECTED）
          update: jest.fn(async (args: { data?: { status?: string } }) => ({
            id: 'u-1',
            status: args?.data?.status ?? 'PENDING_REVIEW',
          })),
        },
        student: {
          create: jest.fn(async () => ({})),
          update: jest.fn(async () => ({})),
        },
        auditLog: { create: jest.fn(async () => ({})) },
      };
      // 让外层可断言事务内部调用
      prisma.lastTx = tx as PrismaMock['lastTx'];
      return fn(tx);
    }),
  };
  return prisma;
}

type PrismaMock = {
  user: {
    findFirst: jest.Mock;
    findUnique: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
  };
  student: { findUnique: jest.Mock; create: jest.Mock; update: jest.Mock };
  auditLog: { create: jest.Mock };
  $transaction: jest.Mock;
  lastTx?: {
    user: { create: jest.Mock; update: jest.Mock };
    student: { create: jest.Mock; update: jest.Mock };
    auditLog: { create: jest.Mock };
  };
};

function makeService(prisma: PrismaMock): StudentService {
  const config = {
    get: jest.fn((key: string) => (key === 'campusEmailSuffix' ? '.edu.cn' : undefined)),
  } as unknown as ConfigService<AppConfig>;
  // T13 触发钩子打桩：审核通过 → match.calculate(STUDENT)
  const matchQueue = { enqueueStudentChanged: jest.fn() };
  // F9-02/03 关键事件分发打桩：审核结果 → dispatch（邮件/短信按偏好）
  const notificationDispatch = { dispatch: jest.fn().mockResolvedValue(undefined) };
  // T17 惰性兜底打桩：审核通过 → 毕业学年自动开启兜底（幂等，默认成功）
  const graduationMatch = {
    ensureAutoEnabledForUser: jest.fn(async () => undefined),
  };
  return new StudentService(
    prisma as unknown as never,
    config,
    matchQueue as unknown as never,
    notificationDispatch as unknown as never,
    graduationMatch as unknown as never,
  );
}

/** 取出刚才发送的验证码（service 内部 Map 以学号小写为 key） */
function peekCode(service: StudentService, studentNo: string): string {
  const codes = (service as unknown as { codes: Map<string, { code: string }> }).codes;
  return codes.get(studentNo.toLowerCase())!.code;
}

const registerDto = {
  studentNo: '2023123456',
  name: '张明',
  email: 'zhangming@university.edu.cn',
  code: '',
  major: '计算机科学与技术',
  degree: 'BACHELOR' as const,
  gradeStage: 'BACHELOR_3' as const,
  enrollmentYear: 2022,
  graduationYear: 2026,
  password: 'Passw0rd!',
};

describe('StudentService（T04 学生注册认证）', () => {
  it('非校内邮箱拒绝发送验证码', async () => {
    const prisma = makePrismaMock();
    const service = makeService(prisma);

    await expect(
      service.sendRegisterCode({ studentNo: '2023123456', email: 'zhangming@gmail.com' }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('学号已被注册时拒绝发送验证码', async () => {
    const prisma = makePrismaMock();
    prisma.user.findFirst.mockResolvedValueOnce({ id: 'u-old' });
    const service = makeService(prisma);

    await expect(
      service.sendRegisterCode({
        studentNo: '2023123456',
        email: 'zhangming@university.edu.cn',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('60 秒内重复发送验证码被限流', async () => {
    const prisma = makePrismaMock();
    const service = makeService(prisma);

    await service.sendRegisterCode({
      studentNo: '2023123456',
      email: 'zhangming@university.edu.cn',
    });
    await expect(
      service.sendRegisterCode({
        studentNo: '2023123456',
        email: 'zhangming@university.edu.cn',
      }),
    ).rejects.toThrow(/秒后再试/);
  });

  it('验证码错误时注册失败，可重试（不写入数据库）', async () => {
    const prisma = makePrismaMock();
    const service = makeService(prisma);
    await service.sendRegisterCode({
      studentNo: '2023123456',
      email: 'zhangming@university.edu.cn',
    });

    await expect(service.register({ ...registerDto, code: '000000' })).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('毕业年份不晚于入学年份时拒绝注册', async () => {
    const prisma = makePrismaMock();
    const service = makeService(prisma);
    await service.sendRegisterCode({
      studentNo: '2023123456',
      email: 'zhangming@university.edu.cn',
    });

    await expect(
      service.register({ ...registerDto, code: '000000', graduationYear: 2021 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('验证码正确时注册成功：创建 PENDING_REVIEW 账号与学生记录，验证码作废', async () => {
    const prisma = makePrismaMock();
    const service = makeService(prisma);
    await service.sendRegisterCode({
      studentNo: '2023123456',
      email: 'zhangming@university.edu.cn',
    });
    const code = peekCode(service, '2023123456');

    const result = await service.register({ ...registerDto, code });

    expect(result.status).toBe('PENDING_REVIEW');
    expect(result.studentNo).toBe('2023123456');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.lastTx?.user.create).toHaveBeenCalledTimes(1);
    expect(prisma.lastTx?.student.create).toHaveBeenCalledTimes(1);
    // 验证码一次性：重放同一验证码失败
    await expect(service.register({ ...registerDto, code })).rejects.toThrow(/过期|重新获取/);
  });

  it('被驳回的学生可用同学号同邮箱重新提交，账号回到待审核且理由清空', async () => {
    const prisma = makePrismaMock();
    // 第一次 findUnique（sendRegisterCode 内）：驳回学生
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-re',
      role: 'STUDENT',
      status: 'REJECTED',
      email: 'zhangming@university.edu.cn',
      student: { id: 's-re' },
    });
    // 第二次 findUnique（register 内）：同上
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-re',
      role: 'STUDENT',
      status: 'REJECTED',
      email: 'zhangming@university.edu.cn',
      student: { id: 's-re' },
    });
    const service = makeService(prisma);

    await service.sendRegisterCode({
      studentNo: '2023123456',
      email: 'zhangming@university.edu.cn',
    });
    const code = peekCode(service, '2023123456');

    const result = await service.register({ ...registerDto, code });
    expect(result.status).toBe('PENDING_REVIEW');
    expect(result.message).toContain('重新提交');
    expect(prisma.lastTx?.user.update).toHaveBeenCalledWith({
      where: { id: 'u-re' },
      data: expect.objectContaining({ status: 'PENDING_REVIEW', rejectionReason: null }),
    });
    expect(prisma.lastTx?.student.update).toHaveBeenCalled();
    expect(prisma.lastTx?.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'student.register.resubmit' }),
    });
  });

  it('驳回学生换邮箱重新提交被拒绝', async () => {
    const prisma = makePrismaMock();
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-re',
      role: 'STUDENT',
      status: 'REJECTED',
      email: 'zhangming@university.edu.cn',
      student: { id: 's-re' },
    });
    const service = makeService(prisma);

    await expect(
      service.sendRegisterCode({
        studentNo: '2023123456',
        email: 'other@university.edu.cn',
      }),
    ).rejects.toThrow(/注册时的校内邮箱/);
  });

  it('审核非待审核状态的学生被拒绝', async () => {
    const prisma = makePrismaMock();
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      role: 'STUDENT',
      status: 'ACTIVE',
      student: { id: 's-1' },
    });
    const service = makeService(prisma);

    await expect(service.approveStudent('u-1', { id: 'admin', name: '就业办' })).rejects.toThrow(
      /待审核状态/,
    );
  });

  it('非学生角色的账号不能被学生审核接口操作', async () => {
    const prisma = makePrismaMock();
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-2',
      role: 'ENTERPRISE',
      status: 'PENDING_REVIEW',
      student: null,
    });
    const service = makeService(prisma);

    await expect(service.approveStudent('u-2', { id: 'admin', name: '就业办' })).rejects.toThrow(
      /学生账号不存在/,
    );
  });

  it('审核通过写入 ACTIVE 状态并在事务中记录审计日志', async () => {
    const prisma = makePrismaMock();
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      role: 'STUDENT',
      status: 'PENDING_REVIEW',
      student: { id: 's-1' },
    });
    const service = makeService(prisma);

    const result = await service.approveStudent('u-1', { id: 'admin', name: '就业办' });
    expect(result.status).toBe('ACTIVE');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.lastTx?.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'user.review.approve' }),
    });
  });

  it('审核驳回理由随状态落库并记录审计日志', async () => {
    const prisma = makePrismaMock();
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      role: 'STUDENT',
      status: 'PENDING_REVIEW',
      student: { id: 's-1' },
    });
    const service = makeService(prisma);

    const result = await service.rejectStudent('u-1', '学籍核验未通过', {
      id: 'admin',
      name: '就业办',
    });
    expect(result.status).toBe('REJECTED');
    expect(prisma.lastTx?.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'user.review.reject', reason: '学籍核验未通过' }),
    });
  });
});
