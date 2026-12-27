import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { JwtStrategy } from './jwt.strategy';
import type { JwtPayload } from './auth.types';
import type { UserService } from '../user/user.service';

type TestJwtPayload = JwtPayload & { iat: number };

describe('JwtStrategy password reset invalidation', () => {
  let strategy: JwtStrategy;
  let userService: { findActiveById: jest.Mock };

  beforeEach(() => {
    userService = {
      findActiveById: jest.fn().mockResolvedValue({
        id: 'u-1',
        username: '2023123456',
        role: 'STUDENT',
        name: '张明',
        passwordChangedAt: new Date('2026-12-27T01:00:00.000Z'),
      }),
    };
    const config = { get: jest.fn().mockReturnValue('test-secret') };
    strategy = new JwtStrategy(
      config as unknown as ConfigService<AppConfig>,
      userService as unknown as UserService,
    );
  });

  it('重置后签发的 access token 仍然有效', async () => {
    const payload: TestJwtPayload = {
      sub: 'u-1',
      username: '2023123456',
      role: 'STUDENT',
      name: '张明',
      type: 'access',
      iat: Math.floor(new Date('2026-12-27T01:00:01.000Z').getTime() / 1000),
    };
    const user = await strategy.validate(payload);

    expect(user.id).toBe('u-1');
  });

  it('重置前签发的 access token 被拒绝', async () => {
    const expiredPayload: TestJwtPayload = {
      sub: 'u-1',
      username: '2023123456',
      role: 'STUDENT',
      name: '张明',
      type: 'access',
      iat: Math.floor(new Date('2026-12-27T00:59:59.000Z').getTime() / 1000),
    };
    await expect(strategy.validate(expiredPayload)).rejects.toThrow(UnauthorizedException);
  });
});
