import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AccountStatus } from '@prisma/client';
import type { AppConfig } from '../config/app.config';
import { PasswordResetService } from './password-reset.service';
import type { PasswordResetMailer } from './password-reset.mailer';

jest.mock('bcryptjs', () => ({
  hash: jest.fn(async () => 'hashed:new-password'),
}));

function makeUser(overrides: Partial<{ status: AccountStatus; email: string | null }> = {}) {
  return {
    id: 'u-1',
    email: 'zhangming@university.edu.cn',
    name: '张明',
    status: 'ACTIVE' as AccountStatus,
    ...overrides,
  };
}

describe('PasswordResetService', () => {
  let service: PasswordResetService;
  let prisma: {
    user: { findUnique: jest.Mock; update: jest.Mock };
    passwordResetToken: {
      count: jest.Mock;
      updateMany: jest.Mock;
      create: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let mailer: { sendPasswordReset: jest.Mock };
  let config: { get: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      user: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({ id: 'u-1' }) },
      passwordResetToken: {
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({ id: 'token-1' }),
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({ id: 'token-1' }),
      },
      $transaction: jest.fn(async (operations: unknown[]) => operations),
    };
    mailer = { sendPasswordReset: jest.fn().mockResolvedValue(undefined) };
    config = {
      get: jest.fn((key: string) =>
        key === 'frontendBaseUrl' ? 'https://csep.example.com' : undefined,
      ),
    };
    service = new PasswordResetService(
      prisma as never,
      config as unknown as ConfigService<AppConfig>,
      mailer as unknown as PasswordResetMailer,
    );
  });

  describe('requestReset', () => {
    it('激活账号生成一次性链接：旧令牌失效、30 分钟过期并调用邮件发送', async () => {
      const before = Date.now();
      prisma.user.findUnique.mockResolvedValue(makeUser());

      const result = await service.requestReset('ZhangMing@University.edu.cn');

      expect(result).toEqual({ ok: true });
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'zhangming@university.edu.cn' },
        select: { id: true, email: true, name: true, status: true },
      });
      expect(prisma.passwordResetToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u-1', usedAt: null },
        data: { usedAt: expect.any(Date) },
      });
      expect(prisma.passwordResetToken.create).toHaveBeenCalledWith({
        data: {
          userId: 'u-1',
          tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          expiresAt: expect.any(Date),
        },
      });
      const expiresAt = prisma.passwordResetToken.create.mock.calls[0][0].data.expiresAt as Date;
      expect(expiresAt.getTime()).toBeGreaterThan(before + 29 * 60 * 1000);
      expect(mailer.sendPasswordReset).toHaveBeenCalledWith(
        'zhangming@university.edu.cn',
        '张明',
        expect.stringContaining('/forgot-password?token='),
        expiresAt,
      );
    });

    it('未激活或不存在账号返回统一成功且不生成令牌/不发邮件', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser({ status: 'PENDING_REVIEW' }));

      await expect(service.requestReset('zhangming@university.edu.cn')).resolves.toEqual({
        ok: true,
      });
      expect(prisma.passwordResetToken.create).not.toHaveBeenCalled();
      expect(mailer.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('60 秒内重复请求被限制', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser());
      prisma.passwordResetToken.count.mockResolvedValue(1);

      await expect(service.requestReset('zhangming@university.edu.cn')).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.passwordResetToken.create).not.toHaveBeenCalled();
    });
  });

  describe('confirmReset', () => {
    const validRecord = {
      id: 'token-1',
      userId: 'u-1',
      tokenHash: 'hash',
      usedAt: null,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      user: { id: 'u-1', status: 'ACTIVE' as AccountStatus },
    };

    it('有效 token 重置密码、清零登录失败状态并将令牌置为已使用', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue(validRecord);

      const result = await service.confirmReset('reset-token', 'NewPass123');

      expect(result).toEqual({ ok: true, message: '密码已重置，请使用新密码重新登录' });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: {
          passwordHash: 'hashed:new-password',
          passwordChangedAt: expect.any(Date),
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });
      expect(prisma.passwordResetToken.update).toHaveBeenCalledWith({
        where: { id: 'token-1' },
        data: { usedAt: expect.any(Date) },
      });
    });

    it('过期 token 拒绝重置', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        ...validRecord,
        expiresAt: new Date(Date.now() - 1000),
      });

      await expect(service.confirmReset('reset-token', 'NewPass123')).rejects.toThrow(
        /无效或已过期/,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('已使用 token 不可重复使用', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        ...validRecord,
        usedAt: new Date(),
      });

      await expect(service.confirmReset('reset-token', 'NewPass123')).rejects.toThrow(
        /无效或已过期/,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('未激活账号即使持有有效 token 也拒绝重置', async () => {
      prisma.passwordResetToken.findUnique.mockResolvedValue({
        ...validRecord,
        user: { id: 'u-1', status: 'PENDING_REVIEW' as AccountStatus },
      });

      await expect(service.confirmReset('reset-token', 'NewPass123')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });
});
