import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import type { User } from '@prisma/client';
import type { AppConfig } from '../config/app.config';
import { UserService } from '../user/user.service';
import type { JwtPayload, RequestUser } from './auth.types';

/** 连续登录失败锁定阈值与时长（需求：5 次错误锁定 15 分钟） */
const MAX_LOGIN_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  user: RequestUser;
}

export interface RefreshResult {
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly userService: UserService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  /** 登录：校验账号状态、锁定与密码，签发 access + refresh token */
  async login(username: string, password: string): Promise<LoginResult> {
    const user = await this.userService.findByUsername(username);
    // 用户名不存在与密码错误统一报错，避免账号枚举
    const invalid = new UnauthorizedException('用户名或密码错误');
    if (!user) throw invalid;

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      throw new UnauthorizedException(`登录失败次数过多，账号已锁定，请 ${minutes} 分钟后重试`);
    }

    const passwordOk = await bcrypt.compare(password, user.passwordHash);
    if (!passwordOk) {
      await this.registerFailure(user);
      throw invalid;
    }

    await this.assertLoginAllowed(user);
    await this.userService.resetLoginFailures(user.id);
    await this.userService.touchLastLogin(user.id);

    return {
      accessToken: await this.signToken(user, 'access'),
      refreshToken: await this.signToken(user, 'refresh'),
      user: this.toRequestUser(user),
    };
  }

  /** 刷新 token：校验 refresh 类型、账号仍可用后轮换新旧 token */
  async refresh(refreshToken: string): Promise<RefreshResult> {
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken);
    } catch {
      throw new UnauthorizedException('刷新令牌无效或已过期');
    }

    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('无效的 token 类型');
    }

    const user = await this.userService.findActiveById(payload.sub);
    if (!user) {
      throw new UnauthorizedException('账号不可用');
    }

    return {
      accessToken: await this.signToken(user, 'access'),
      refreshToken: await this.signToken(user, 'refresh'),
    };
  }

  /** /auth/me：当前登录用户信息 + 角色资料简况 */
  async getMe(user: RequestUser) {
    const profile = await this.userService.getProfileBrief(user.id);
    return { ...user, ...profile };
  }

  /** 校验密码（供后续 T26 账号管理使用） */
  async verifyPassword(plain: string, hash: string): Promise<boolean> {
    return bcrypt.compare(plain, hash);
  }

  // -------------------------------------------------------------------------

  private async registerFailure(user: User): Promise<void> {
    const attempts = user.failedLoginAttempts + 1;
    const lockedUntil =
      attempts >= MAX_LOGIN_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000) : null;
    await this.userService.recordLoginFailure(user.id, lockedUntil);
  }

  private assertLoginAllowed(user: User): void {
    if (user.status === 'PENDING_REVIEW') {
      throw new UnauthorizedException('账号待就业办审核，审核通过后即可登录');
    }
    if (user.status === 'REJECTED') {
      throw new UnauthorizedException('账号审核未通过，请联系就业办');
    }
    if (user.status === 'DISABLED') {
      throw new UnauthorizedException('账号已被禁用，请联系系统管理员');
    }
  }

  private async signToken(user: User, type: 'access' | 'refresh'): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      username: user.username,
      role: user.role,
      name: user.name,
      type,
    };
    const secret = this.config.get<string>('jwtSecret') ?? 'dev-only-secret';
    const expiresIn =
      type === 'access'
        ? (this.config.get<string>('jwtExpiresIn') ?? '12h')
        : (this.config.get<string>('jwtRefreshExpiresIn') ?? '7d');
    return this.jwtService.signAsync(payload, { secret, expiresIn });
  }

  private toRequestUser(user: User): RequestUser {
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      name: user.name,
    };
  }
}
