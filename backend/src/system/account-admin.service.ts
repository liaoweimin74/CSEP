import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import type { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAccountDto,
  UpdateAccountRoleDto,
  UpdateAccountStatusDto,
  AccountListQueryDto,
} from './dto/account.dto';

/** bcrypt 轮数（与 T03 登录侧、T04 学生注册侧一致） */
const BCRYPT_ROUNDS = 10;

/** 账号列表返回条目（不含密码哈希等敏感字段） */
export interface AccountItem {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  status: string;
  email: string | null;
  phone: string | null;
  rejectionReason: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  /** 关联档案提示：学生学号 / 企业名称（无档案为 null） */
  profileBrief: string | null;
}

export interface AccountPage {
  total: number;
  page: number;
  pageSize: number;
  items: AccountItem[];
}

/**
 * F10-01 / P50 账号权限管理（系统管理员专属）。
 *
 * - 账号列表：按角色/状态/关键字筛选 + 分页；
 * - 新建账号：仅管理角色（EMPLOYMENT_ADMIN/SYSTEM_ADMIN），学生/企业账号由注册流程产生；
 * - 禁用/启用：DISABLED 账号在 validate 阶段立即失效（见 UserService.findActiveById）；
 * - 角色修改：变更后 JWT 中的角色声明下次续签生效；响应实时返回新角色。
 *
 * 安全约束：不允许对自己执行禁用/改角色，避免管理员自锁；
 * 全部操作写入审计日志（F10-03 日志审计的数据源）。
 */
@Injectable()
export class AccountAdminService {
  private readonly logger = new Logger(AccountAdminService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** P50 账号列表：角色/状态/关键字筛选 + 分页，按创建时间倒序 */
  async listAccounts(query: AccountListQueryDto): Promise<AccountPage> {
    const keyword = query.keyword?.trim();
    const where: Prisma.UserWhereInput = {
      role: query.role,
      status: query.status,
      ...(keyword
        ? {
            OR: [
              { username: { contains: keyword } },
              { name: { contains: keyword } },
              { email: { contains: keyword } },
            ],
          }
        : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          username: true,
          name: true,
          role: true,
          status: true,
          email: true,
          phone: true,
          rejectionReason: true,
          lastLoginAt: true,
          createdAt: true,
          student: { select: { studentNo: true } },
          enterprise: { select: { name: true } },
        },
      }),
    ]);

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map((row) => ({
        id: row.id,
        username: row.username,
        name: row.name,
        role: row.role,
        status: row.status,
        email: row.email,
        phone: row.phone,
        rejectionReason: row.rejectionReason,
        lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        profileBrief: row.student?.studentNo ?? row.enterprise?.name ?? null,
      })),
    };
  }

  /** 新建管理账号（角色仅 EMPLOYMENT_ADMIN/SYSTEM_ADMIN），创建即启用 */
  async createAccount(
    dto: CreateAccountDto,
    actor: { id: string; name: string },
  ): Promise<AccountItem> {
    const username = dto.username.trim();
    const taken = await this.prisma.user.findUnique({ where: { username }, select: { id: true } });
    if (taken) {
      throw new ConflictException('该账号已被使用');
    }

    if (dto.email) {
      const emailTaken = await this.prisma.user.findFirst({
        where: { email: dto.email },
        select: { id: true },
      });
      if (emailTaken) {
        throw new ConflictException('该邮箱已被使用');
      }
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username,
          passwordHash,
          name: dto.name.trim(),
          role: dto.role,
          status: 'ACTIVE',
          email: dto.email ?? null,
          phone: dto.phone ?? null,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: 'SYSTEM_ADMIN',
          actorName: actor.name,
          action: 'account.create',
          targetType: 'user',
          targetId: user.id,
          result: 'SUCCESS',
          reason: '系统管理员新建账号',
          detail: {
            username: user.username,
            role: user.role,
          } as Prisma.InputJsonValue,
        },
      });
      return user;
    });

    this.logger.log(
      `[账号管理] 新建账号：${created.username}（role=${created.role}，userId=${created.id}）`,
    );
    return this.serialize(created);
  }

  /** 禁用/启用账号：禁用后该账号未过期 token 立即失效 */
  async updateStatus(
    userId: string,
    dto: UpdateAccountStatusDto,
    actor: { id: string; name: string },
  ): Promise<AccountItem> {
    if (userId === actor.id) {
      throw new ForbiddenException('不能对当前登录账号执行禁用/启用操作');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('账号不存在');
    }
    if (user.status === dto.status) {
      throw new BadRequestException(
        dto.status === 'DISABLED' ? '该账号已是禁用状态' : '该账号已是启用状态',
      );
    }
    if (dto.status === 'ACTIVE' && user.status !== 'DISABLED') {
      throw new BadRequestException('仅禁用状态的账号可以启用');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: userId },
        data: { status: dto.status },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: 'SYSTEM_ADMIN',
          actorName: actor.name,
          action: dto.status === 'DISABLED' ? 'account.disable' : 'account.enable',
          targetType: 'user',
          targetId: user.id,
          result: 'SUCCESS',
          reason: dto.reason ?? null,
          detail: {
            username: user.username,
            fromStatus: user.status,
            toStatus: dto.status,
          } as Prisma.InputJsonValue,
        },
      });
      return row;
    });

    this.logger.log(`[账号管理] 状态变更：${user.username} → ${dto.status}`);
    return this.serialize(updated);
  }

  /** 角色修改：仅管理角色间调整，变更即时生效（新请求按库内角色鉴权） */
  async updateRole(
    userId: string,
    dto: UpdateAccountRoleDto,
    actor: { id: string; name: string },
  ): Promise<AccountItem> {
    if (userId === actor.id) {
      throw new ForbiddenException('不能修改当前登录账号的角色');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('账号不存在');
    }
    if (user.role === dto.role) {
      throw new BadRequestException('该账号已是目标角色');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: userId },
        data: { role: dto.role },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: 'SYSTEM_ADMIN',
          actorName: actor.name,
          action: 'account.role.update',
          targetType: 'user',
          targetId: user.id,
          result: 'SUCCESS',
          reason: dto.reason ?? null,
          detail: {
            username: user.username,
            fromRole: user.role,
            toRole: dto.role,
          } as Prisma.InputJsonValue,
        },
      });
      return row;
    });

    this.logger.log(`[账号管理] 角色变更：${user.username} ${user.role} → ${dto.role}`);
    return this.serialize(updated);
  }

  /** 列表/操作共用的响应序列化（不返回密码哈希等敏感字段） */
  private serialize(user: {
    id: string;
    username: string;
    name: string;
    role: UserRole;
    status: string;
    email: string | null;
    phone: string | null;
    rejectionReason: string | null;
    lastLoginAt: Date | null;
    createdAt: Date;
  }): AccountItem {
    return {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      status: user.status,
      email: user.email,
      phone: user.phone,
      rejectionReason: user.rejectionReason,
      lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      createdAt: user.createdAt.toISOString(),
      profileBrief: null,
    };
  }
}
