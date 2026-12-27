import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AccountAdminService } from './account-admin.service';

/** 模拟 prisma.user 返回的账号行 */
function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-target',
    username: 'admin02',
    name: '李管理',
    role: 'EMPLOYMENT_ADMIN',
    status: 'ACTIVE',
    email: 'admin02@university.edu.cn',
    phone: null,
    rejectionReason: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    passwordChangedAt: null,
    lastLoginAt: new Date('2026-12-01T00:00:00.000Z'),
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('AccountAdminService', () => {
  let service: AccountAdminService;
  let prisma: {
    user: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      count: jest.Mock;
      findMany: jest.Mock;
    };
    auditLog: { create: jest.Mock };
    $transaction: jest.Mock;
  };
  const actor = { id: 'actor-1', name: '系统管理员' };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
        findMany: jest.fn(),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(),
    };
    service = new AccountAdminService(prisma as never);
  });

  describe('listAccounts', () => {
    it('按条件分页查询并返回安全字段（不含密码哈希）', async () => {
      const row = makeUser();
      prisma.user.count.mockResolvedValue(1);
      prisma.user.findMany.mockResolvedValue([row]);
      prisma.$transaction.mockResolvedValue([1, [row]]);

      const result = await service.listAccounts({
        role: 'EMPLOYMENT_ADMIN',
        status: 'ACTIVE',
        keyword: ' admin02 ',
        page: 2,
        pageSize: 10,
      });

      expect(prisma.user.count).toHaveBeenCalledWith({
        where: {
          role: 'EMPLOYMENT_ADMIN',
          status: 'ACTIVE',
          OR: expect.any(Array),
        },
      });
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { role: 'EMPLOYMENT_ADMIN', status: 'ACTIVE', OR: expect.any(Array) },
          skip: 10,
          take: 10,
        }),
      );
      expect(result.total).toBe(1);
      expect(result.page).toBe(2);
      expect(result.items[0]).toMatchObject({
        id: 'user-target',
        username: 'admin02',
        role: 'EMPLOYMENT_ADMIN',
        lastLoginAt: '2026-12-01T00:00:00.000Z',
        createdAt: '2026-11-01T00:00:00.000Z',
      });
      expect(JSON.stringify(result.items[0])).not.toContain('passwordHash');
    });

    it('无关键字时不带 keyword 条件', async () => {
      prisma.$transaction.mockResolvedValue([0, []]);

      await service.listAccounts({ page: 1, pageSize: 10 });

      expect(prisma.user.count).toHaveBeenCalledWith({
        where: { role: undefined, status: undefined },
      });
    });

    it('列表项携带学生学号/企业名称档案提示', async () => {
      prisma.$transaction.mockResolvedValue([
        1,
        [
          makeUser({ student: { studentNo: '2023123456' }, enterprise: null }),
          makeUser({ id: 'u2', student: null, enterprise: { name: '星辰科技' } }),
          makeUser({ id: 'u3', student: null, enterprise: null }),
        ],
      ]);

      const result = await service.listAccounts({ page: 1, pageSize: 10 });

      expect(result.items[0].profileBrief).toBe('2023123456');
      expect(result.items[1].profileBrief).toBe('星辰科技');
      expect(result.items[2].profileBrief).toBeNull();
    });
  });

  describe('createAccount', () => {
    const dto = {
      username: 'admin02',
      name: '李管理',
      role: 'EMPLOYMENT_ADMIN' as const,
      password: 'Abcd1234',
      email: 'admin02@university.edu.cn',
    };

    it('创建即启用并写入审计日志，密码以 bcrypt 哈希存储', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      const created = makeUser({ username: 'admin02' });
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          user: { create: jest.fn().mockResolvedValue(created) },
          auditLog: prisma.auditLog,
        }),
      );

      const result = await service.createAccount(dto, actor);

      expect(result).toMatchObject({ username: 'admin02', status: 'ACTIVE' });
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actorId: 'actor-1',
          action: 'account.create',
          targetType: 'user',
          targetId: 'user-target',
        }),
      });
    });

    it('账号已存在返回 409，不创建', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'user-existing' });

      await expect(service.createAccount(dto, actor)).rejects.toThrow(ConflictException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('邮箱被占用返回 409', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.findFirst.mockResolvedValue({ id: 'user-other' });

      await expect(service.createAccount(dto, actor)).rejects.toThrow(ConflictException);
    });

    it('创建的账号密码哈希可通过 bcrypt 校验', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      let savedHash = '';
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          user: {
            create: jest.fn().mockImplementation(({ data }: { data: { passwordHash: string } }) => {
              savedHash = data.passwordHash;
              return makeUser();
            }),
          },
          auditLog: prisma.auditLog,
        }),
      );

      await service.createAccount(dto, actor);

      expect(savedHash).not.toBe('Abcd1234');
      await expect(bcrypt.compare('Abcd1234', savedHash)).resolves.toBe(true);
    });
  });

  describe('updateStatus', () => {
    it('禁用账号并写入审计日志', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser());
      const updated = makeUser({ status: 'DISABLED' });
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ user: { update: jest.fn().mockResolvedValue(updated) }, auditLog: prisma.auditLog }),
      );

      const result = await service.updateStatus('user-target', { status: 'DISABLED' }, actor);

      expect(result.status).toBe('DISABLED');
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: 'account.disable', targetId: 'user-target' }),
      });
    });

    it('启用已禁用账号', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser({ status: 'DISABLED' }));
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          user: { update: jest.fn().mockResolvedValue(makeUser({ status: 'ACTIVE' })) },
          auditLog: prisma.auditLog,
        }),
      );

      const result = await service.updateStatus('user-target', { status: 'ACTIVE' }, actor);

      expect(result.status).toBe('ACTIVE');
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ action: 'account.enable' }),
      });
    });

    it('不能对当前登录账号执行禁用/启用', async () => {
      await expect(
        service.updateStatus('actor-1', { status: 'DISABLED' }, actor),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('账号不存在返回 404', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.updateStatus('missing', { status: 'DISABLED' }, actor),
      ).rejects.toThrow(NotFoundException);
    });

    it('目标状态与当前状态一致返回 400', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser({ status: 'DISABLED' }));

      await expect(
        service.updateStatus('user-target', { status: 'DISABLED' }, actor),
      ).rejects.toThrow(BadRequestException);
    });

    it('非禁用状态的账号不能走启用分支', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser({ status: 'PENDING_REVIEW' }));

      await expect(
        service.updateStatus('user-target', { status: 'ACTIVE' }, actor),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('updateRole', () => {
    it('角色修改生效并写入审计日志（含前后角色）', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser());
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          user: { update: jest.fn().mockResolvedValue(makeUser({ role: 'SYSTEM_ADMIN' })) },
          auditLog: prisma.auditLog,
        }),
      );

      const result = await service.updateRole('user-target', { role: 'SYSTEM_ADMIN' }, actor);

      expect(result.role).toBe('SYSTEM_ADMIN');
      expect(prisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: 'account.role.update',
          detail: { username: 'admin02', fromRole: 'EMPLOYMENT_ADMIN', toRole: 'SYSTEM_ADMIN' },
        }),
      });
    });

    it('不能修改当前登录账号的角色', async () => {
      await expect(
        service.updateRole('actor-1', { role: 'SYSTEM_ADMIN' }, actor),
      ).rejects.toThrow(ForbiddenException);
    });

    it('账号不存在返回 404', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.updateRole('missing', { role: 'SYSTEM_ADMIN' }, actor),
      ).rejects.toThrow(NotFoundException);
    });

    it('目标角色与当前角色一致返回 400', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser({ role: 'SYSTEM_ADMIN' }));

      await expect(
        service.updateRole('user-target', { role: 'SYSTEM_ADMIN' }, actor),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
