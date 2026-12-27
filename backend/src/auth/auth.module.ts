import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import type { AppConfig } from '../config/app.config';
import { UserService } from '../user/user.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordResetMailer } from './password-reset.mailer';
import { PasswordResetService } from './password-reset.service';
import { JwtStrategy } from './jwt.strategy';

/**
 * AuthModule：登录 / JWT 签发与刷新 / 当前用户 / 密码找回。
 * JwtStrategy 不绑定 JwtRolesGuard——守卫按需挂在控制器或全局。
 */
@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig>) => ({
        secret: config.get<string>('jwtSecret') ?? 'dev-only-secret',
        signOptions: { expiresIn: config.get<string>('jwtExpiresIn') ?? '12h' },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    UserService,
    PrismaService,
    PasswordResetService,
    PasswordResetMailer,
  ],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
