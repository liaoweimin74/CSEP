import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AccountStatus, UserRole } from '@prisma/client';
import type { AppConfig } from '../config/app.config';
import { AuthService } from './auth.service';
import type { UserService } from '../user/user.service';

// bcrypt 慢哈希会拖慢单测，这里 mock 掉 compare（service 只用 compare）
jest.mock('bcryptjs', () => ({
  compare: jest.fn(async (plain: string, hash: string) => hash === `hashed:${plain}`),
}));

function makeUser(
  overrides: Partial<{
    role: UserRole;
    status: AccountStatus;
    failedLoginAttempts: number;
    lockedUntil: Date | null;
  }> = {},
) {
  return {
    id: 'u-1',
    username: '2023123456',
    passwordHash: 'hashed:Passw0rd!',
    role: 'STUDENT' as const,
    status: 'ACTIVE' as const,
    name: '张明',
    failedLoginAttempts: 0,
    lockedUntil: null as Date | null,
    ...overrides,
  };
}

describe('AuthService', () => {
  let service: AuthService;
  let userService: {
    findByUsername: jest.Mock;
    findActiveById: jest.Mock;
    getProfileBrief: jest.Mock;
    resetLoginFailures: jest.Mock;
    touchLastLogin: jest.Mock;
    recordLoginFailure: jest.Mock;
  };
  let jwtService: { signAsync: jest.Mock; verifyAsync: jest.Mock };
  let config: { get: jest.Mock };

  beforeEach(() => {
    userService = {
      findByUsername: jest.fn(),
      findActiveById: jest.fn(),
      getProfileBrief: jest.fn().mockResolvedValue({ studentNo: '2023123456' }),
      resetLoginFailures: jest.fn().mockResolvedValue(undefined),
      touchLastLogin: jest.fn().mockResolvedValue(undefined),
      recordLoginFailure: jest.fn().mockResolvedValue(undefined),
    };
    jwtService = {
      signAsync: jest
        .fn()
        .mockImplementation(async (payload: { type: string }) =>
          payload.type === 'access' ? 'access-token' : 'refresh-token',
        ),
      verifyAsync: jest.fn(),
    };
    config = {
      get: jest.fn((key: string) => {
        const map: Record<string, string> = {
          jwtSecret: 'test-secret',
          jwtExpiresIn: '12h',
          jwtRefreshExpiresIn: '7d',
        };
        return map[key];
      }),
    };
    service = new AuthService(
      userService as unknown as UserService,
      jwtService as unknown as JwtService,
      config as unknown as ConfigService<AppConfig>,
    );
  });

  describe('login', () => {
    it('正确密码时返回双 token 与用户信息', async () => {
      const user = makeUser();
      userService.findByUsername.mockResolvedValue(user);

      const result = await service.login('2023123456', 'Passw0rd!');

      expect(result.accessToken).toBe('access-token');
      expect(result.refreshToken).toBe('refresh-token');
      expect(result.user).toEqual({
        id: 'u-1',
        username: '2023123456',
        role: 'STUDENT',
        name: '张明',
      });
      expect(userService.resetLoginFailures).toHaveBeenCalledWith('u-1');
      expect(userService.touchLastLogin).toHaveBeenCalledWith('u-1');
    });

    it('用户名不存在时统一报「用户名或密码错误」', async () => {
      userService.findByUsername.mockResolvedValue(null);
      await expect(service.login('nobody', 'x')).rejects.toThrow(UnauthorizedException);
    });

    it('密码错误时记录失败并抛 401', async () => {
      const user = makeUser();
      userService.findByUsername.mockResolvedValue(user);

      await expect(service.login('2023123456', 'wrong')).rejects.toThrow(UnauthorizedException);
      expect(userService.recordLoginFailure).toHaveBeenCalledWith('u-1', null);
    });

    it('连续 5 次失败后触发 15 分钟锁定', async () => {
      const user = makeUser({ failedLoginAttempts: 4 });
      userService.findByUsername.mockResolvedValue(user);

      await expect(service.login('2023123456', 'wrong')).rejects.toThrow(UnauthorizedException);
      expect(userService.recordLoginFailure).toHaveBeenCalledWith('u-1', expect.any(Date));
      const lockedUntil = userService.recordLoginFailure.mock.calls[0][1] as Date;
      expect(lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);
    });

    it('锁定中的账号直接拒绝登录', async () => {
      const user = makeUser({ lockedUntil: new Date(Date.now() + 5 * 60 * 1000) });
      userService.findByUsername.mockResolvedValue(user);

      await expect(service.login('2023123456', 'Passw0rd!')).rejects.toThrow(/锁定/);
    });

    it('待审核账号不能登录', async () => {
      userService.findByUsername.mockResolvedValue(makeUser({ status: 'PENDING_REVIEW' }));
      await expect(service.login('2023123456', 'Passw0rd!')).rejects.toThrow(/审核/);
    });

    it('禁用账号不能登录', async () => {
      userService.findByUsername.mockResolvedValue(makeUser({ status: 'DISABLED' }));
      await expect(service.login('2023123456', 'Passw0rd!')).rejects.toThrow(/禁用/);
    });
  });

  describe('refresh', () => {
    it('有效 refresh token 换发新的双 token', async () => {
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'u-1',
        username: '2023123456',
        role: 'STUDENT',
        name: '张明',
        type: 'refresh',
      });
      userService.findActiveById.mockResolvedValue(makeUser());

      const result = await service.refresh('old-refresh');
      expect(result).toEqual({ accessToken: 'access-token', refreshToken: 'refresh-token' });
    });

    it('用 access token 调刷新接口被拒绝', async () => {
      jwtService.verifyAsync.mockResolvedValue({ sub: 'u-1', type: 'access' });
      await expect(service.refresh('access-token')).rejects.toThrow(/token 类型/);
    });

    it('过期的 refresh token 被拒绝', async () => {
      jwtService.verifyAsync.mockRejectedValue(new Error('jwt expired'));
      await expect(service.refresh('expired')).rejects.toThrow(UnauthorizedException);
    });

    it('刷新时账号已禁用则拒绝', async () => {
      jwtService.verifyAsync.mockResolvedValue({ sub: 'u-1', type: 'refresh' });
      userService.findActiveById.mockResolvedValue(null);
      await expect(service.refresh('old-refresh')).rejects.toThrow(/账号不可用/);
    });
  });

  describe('getMe', () => {
    it('返回当前用户并补充角色资料简况', async () => {
      const me = await service.getMe({
        id: 'u-1',
        username: '2023123456',
        role: 'STUDENT',
        name: '张明',
      });
      expect(me).toEqual({
        id: 'u-1',
        username: '2023123456',
        role: 'STUDENT',
        name: '张明',
        studentNo: '2023123456',
      });
    });
  });
});
