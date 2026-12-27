import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';
import { PasswordResetMailer } from './password-reset.mailer';

/** F1-07：重置链接 30 分钟有效；同一账号 60 秒内只允许请求一次 */
const RESET_TTL_MINUTES = 30;
const SEND_INTERVAL_MS = 60 * 1000;
/** 与 T03/T04 保持一致的 bcrypt 轮数 */
const BCRYPT_ROUNDS = 10;

export interface PasswordResetRequestResult {
  ok: true;
}

export interface PasswordResetConfirmResult {
  ok: true;
  /** 重置成功后必须重新登录 */
  message: string;
}

@Injectable()
export class PasswordResetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig>,
    private readonly mailer: PasswordResetMailer,
  ) {}

  /**
   * 请求密码重置链接：
   * - 仅 ACTIVE 账号生成可用令牌；未激活/不存在账号统一返回成功，避免账号枚举；
   * - 旧未用令牌一并失效，保证一个邮箱同时只有一个可用重置入口。
   */
  async requestReset(email: string): Promise<PasswordResetRequestResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true, name: true, status: true },
    });

    if (!user || !user.email || user.status !== 'ACTIVE') {
      return { ok: true };
    }

    const recentCount = await this.prisma.passwordResetToken.count({
      where: { userId: user.id, createdAt: { gte: new Date(Date.now() - SEND_INTERVAL_MS) } },
    });
    if (recentCount > 0) {
      throw new BadRequestException('重置链接已发送，请 1 分钟后再试');
    }

    const token = randomBytes(32).toString('base64url');
    const tokenHash = this.hashToken(token);
    const expiresAt = new Date(Date.now() + RESET_TTL_MINUTES * 60 * 1000);

    await this.prisma.$transaction([
      this.prisma.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      }),
      this.prisma.passwordResetToken.create({
        data: { userId: user.id, tokenHash, expiresAt },
      }),
    ]);

    const baseUrl = this.config.get<string>('frontendBaseUrl') ?? 'http://localhost:5173';
    const resetUrl = `${baseUrl.replace(/\/$/, '')}/forgot-password?token=${encodeURIComponent(token)}`;
    await this.mailer.sendPasswordReset(user.email, user.name, resetUrl, expiresAt);
    return { ok: true };
  }

  /** 校验一次性令牌并重置密码；服务端使旧 JWT 失效，前端随后清空登录态并跳转登录页 */
  async confirmReset(token: string, password: string): Promise<PasswordResetConfirmResult> {
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: this.hashToken(token) },
      include: { user: { select: { id: true, status: true } } },
    });

    if (!record || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('重置链接无效或已过期，请重新获取');
    }
    if (record.user.status !== 'ACTIVE') {
      throw new ForbiddenException('账号未激活，无法使用密码重置');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: record.userId },
        data: {
          passwordHash,
          passwordChangedAt: new Date(),
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      this.prisma.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
    ]);

    return { ok: true, message: '密码已重置，请使用新密码重新登录' };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }
}
