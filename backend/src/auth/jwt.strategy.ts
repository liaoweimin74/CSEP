import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { AppConfig } from '../config/app.config';
import { UserService } from '../user/user.service';
import type { JwtPayload, RequestUser } from './auth.types';

/**
 * 解析 Bearer JWT 并回查数据库校验账号状态。
 * token 类型必须是 access（refresh token 不能访问业务接口）。
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService<AppConfig>,
    private readonly userService: UserService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('jwtSecret') ?? 'dev-only-secret',
    });
  }

  async validate(payload: JwtPayload): Promise<RequestUser> {
    if (payload.type !== 'access') {
      throw new UnauthorizedException('无效的 token 类型');
    }

    const user = await this.userService.findActiveById(payload.sub);
    if (!user) {
      // 登录后被禁用 / 审核驳回 / 删除
      throw new UnauthorizedException('账号不可用');
    }

    // F1-07：密码重置后强制重新登录；早于重置时间签发的 access / refresh token 全部拒绝
    if (
      user.passwordChangedAt &&
      payload.iat &&
      payload.iat * 1000 <= user.passwordChangedAt.getTime()
    ) {
      throw new UnauthorizedException('密码已重置，请重新登录');
    }

    return {
      id: user.id,
      username: user.username,
      role: user.role,
      name: user.name,
    };
  }
}
