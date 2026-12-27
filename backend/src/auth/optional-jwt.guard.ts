import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * 可选身份 JWT 守卫（T10 岗位搜索用）：
 * - 公开路由允许匿名访问，但请求携带有效 Bearer access token 时解析出用户身份；
 * - 未登录 / token 无效 / 账号不可用：一律按匿名放行（req.user 不注入），不抛 401；
 * - 与 @Public() + 全局 JwtRolesGuard 组合使用：@Public() 跳过全局强制鉴权，
 *   再由本守卫尝试注入可选身份（如 /jobs/search 中学生身份用于匹配度排序）。
 */
@Injectable()
export class OptionalJwtGuard extends AuthGuard('jwt') {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      await super.canActivate(context);
    } catch {
      // 匿名访问：忽略鉴权失败，路由继续执行
    }
    return true;
  }
}
