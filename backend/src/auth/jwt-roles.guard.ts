import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { UserRole } from '@prisma/client';
import type { Observable } from 'rxjs';
import { UnauthorizedWithInfo, ForbiddenWithRole } from './auth.errors';
import { IS_PUBLIC_KEY, ROLES_KEY } from './constants';

/**
 * JWT 登录守卫 + RBAC 角色校验：
 * - 配合 @Roles(...) 标注：要求登录且角色匹配；
 * - 无 @Roles 标注的受保护路由：仅要求登录（JWT 有效）；
 * - 公开路由用 @Public() 跳过。
 *
 * 注册为全局守卫后，未标注 @Public() 的接口默认都需要登录。
 */
@Injectable()
export class JwtRolesGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext): boolean | Promise<boolean> | Observable<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    return super.canActivate(context);
  }

  handleRequest<TUser = unknown>(
    err: unknown,
    user: unknown,
    info: Error | undefined,
    context: ExecutionContext,
  ): TUser {
    if (err || !user) {
      // 401：未登录 / token 无效
      throw err ?? new UnauthorizedWithInfo(info);
    }

    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredRoles && !requiredRoles.includes((user as { role: UserRole }).role)) {
      // 403：已登录但角色不符
      throw new ForbiddenWithRole(requiredRoles);
    }

    return user as TUser;
  }
}
