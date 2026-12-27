import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 用户基础查询服务（T03 仅认证所需的最小集合；
 * 学生/企业资料维护归 T04/T05/T08）。
 */
@Injectable()
export class UserService {
  constructor(private readonly prisma: PrismaService) {}

  /** 按登录名查询（含密码哈希，仅供登录/改密使用） */
  findByUsername(username: string) {
    return this.prisma.user.findUnique({ where: { username } });
  }

  /** 按主键查询 */
  findById(id: string) {
    return this.prisma.user.findUnique({ where: { id } });
  }

  /**
   * 按主键查询且账号状态可用（ACTIVE）。
   * 登录签发 token 后、以及每个受保护请求的 validate 阶段都会用到，
   * 保证被禁用/驳回的账号即使持有未过期 token 也立即失效。
   */
  async findActiveById(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user || user.status !== 'ACTIVE') {
      return null;
    }
    return user;
  }

  /** 更新最后登录时间 */
  async touchLastLogin(id: string): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: { lastLoginAt: new Date() },
    });
  }

  /** 记录一次登录失败（5 次锁定 15 分钟，锁定截止时间由调用方计算） */
  async recordLoginFailure(id: string, lockedUntil: Date | null): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: {
        failedLoginAttempts: { increment: 1 },
        lockedUntil,
      },
    });
  }

  /** 登录成功后清零失败计数与锁定时间 */
  async resetLoginFailures(id: string): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });
  }

  /** 供 /auth/me 展示的角色资料补充信息（学生学号 / 企业名称） */
  async getProfileBrief(userId: string): Promise<{ studentNo?: string; enterpriseName?: string }> {
    const student = await this.prisma.student.findUnique({
      where: { userId },
      select: { studentNo: true },
    });
    if (student) return { studentNo: student.studentNo };

    const enterprise = await this.prisma.enterprise.findUnique({
      where: { userId },
      select: { name: true },
    });
    if (enterprise) return { enterpriseName: enterprise.name };

    return {};
  }
}

/** /auth/me 的 404 提示复用 */
export const USER_NOT_FOUND = new NotFoundException('用户不存在');
