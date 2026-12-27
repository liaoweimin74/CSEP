import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '@prisma/client';
import { ROLES_KEY } from './constants';

export { ROLES_KEY };

/**
 * 标注接口允许访问的角色（与 UserRole 枚举值对应）。
 * 不标注则默认仅需登录（JWT 有效即可）。
 *
 * 用法：@Roles('EMPLOYMENT_ADMIN') 或 @Roles('STUDENT', 'ENTERPRISE')
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
