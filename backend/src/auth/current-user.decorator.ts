import { ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { Request } from 'express';
import type { RequestUser } from './auth.types';

/**
 * 从请求中取当前用户（由 JwtStrategy validate 注入；全局守卫保证存在）。
 *
 * 用法：
 *   @CurrentUser() user: RequestUser | undefined
 *   @CurrentUser('id') userId: string | undefined
 */
export const CurrentUser = createParamDecorator(
  (field: keyof RequestUser | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest<Request & { user?: RequestUser }>();
    const user = request.user;
    if (!user) return undefined;
    if (field) return user[field];
    return user;
  },
);
