import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@prisma/client';
import { JwtRolesGuard } from './jwt-roles.guard';
import { ROLES_KEY } from './constants';

function makeContext(handlerRoles?: UserRole[], classRoles?: UserRole[]) {
  const getAllAndOverride = jest.fn((key: string) => {
    if (key === ROLES_KEY) return handlerRoles ?? classRoles ?? undefined;
    return undefined; // IS_PUBLIC_KEY 未标注
  });
  const reflector = { getAllAndOverride } as unknown as Reflector;
  const guard = new JwtRolesGuard(reflector);

  const handler = jest.fn();
  const cls = { handler } as unknown as () => void;
  const context = {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({
      getRequest: () => ({}),
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
  } as unknown as ExecutionContext;

  return { guard, context, getAllAndOverride };
}

describe('JwtRolesGuard', () => {
  it('登录用户角色匹配时放行', () => {
    const { guard, context } = makeContext(['STUDENT' as UserRole]);
    const result = guard.handleRequest(null, { id: 'u-1', role: 'STUDENT' }, undefined, context);
    expect(result).toEqual({ id: 'u-1', role: 'STUDENT' });
  });

  it('角色不符时抛 403（ForbiddenException）', () => {
    const { guard, context } = makeContext(['EMPLOYMENT_ADMIN' as UserRole]);
    expect(() =>
      guard.handleRequest(null, { id: 'u-1', role: 'STUDENT' }, undefined, context),
    ).toThrow(/无权访问/);
  });

  it('未登录（无 user）时抛 401', () => {
    const { guard, context } = makeContext();
    expect(() => guard.handleRequest(null, null, undefined, context)).toThrow(
      UnauthorizedException,
    );
  });

  it('passport 透传的错误直接抛出', () => {
    const { guard, context } = makeContext();
    expect(() =>
      guard.handleRequest(new UnauthorizedException('jwt expired'), null, undefined, context),
    ).toThrow(/jwt expired/);
  });

  it('canActivate 对公开路由直接放行', () => {
    const { guard, context, getAllAndOverride } = makeContext();
    getAllAndOverride.mockImplementation((key: string) =>
      key === 'isPublic' ? (true as unknown as UserRole[]) : undefined,
    );
    expect(guard.canActivate(context)).toBe(true);
  });
});
