import { SetMetadata } from '@nestjs/common';
import { IS_PUBLIC_KEY } from './constants';

/**
 * 公开路由：跳过 JWT 认证与 RBAC（登录、刷新、健康检查等）。
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
