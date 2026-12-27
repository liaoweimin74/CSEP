import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { UserRole } from '@prisma/client';

/**
 * 401：未登录 / token 无效或过期（携带 passport 解析原因）。
 */
export class UnauthorizedWithInfo extends UnauthorizedException {
  constructor(info?: Error) {
    super(info?.message ?? '未登录或登录已过期');
  }
}

/**
 * 403：已登录但角色不符。
 */
export class ForbiddenWithRole extends ForbiddenException {
  constructor(requiredRoles: UserRole[]) {
    super(`无权访问：需要角色 ${requiredRoles.join(' / ')}`);
  }
}
