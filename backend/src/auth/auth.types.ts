import type { UserRole } from '@prisma/client';

/**
 * JWT payload（access token 与 refresh token 同构，通过 type 字段区分）。
 */
export interface JwtPayload {
  sub: string;
  username: string;
  role: UserRole;
  name: string;
  type: 'access' | 'refresh';
  /** JWT 签发时间（秒）；用于密码重置后旧 token 失效校验 */
  iat?: number;
}

/** 请求上下文中的当前用户（由 JwtStrategy 注入） */
export interface RequestUser {
  id: string;
  username: string;
  role: UserRole;
  name: string;
}
