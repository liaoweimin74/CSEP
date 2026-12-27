import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
import { CurrentUser } from './current-user.decorator';
import {
  ConfirmPasswordResetDto,
  LoginDto,
  RefreshTokenDto,
  RequestPasswordResetDto,
} from './dto/auth.dto';
import { JwtRolesGuard } from './jwt-roles.guard';
import { Public } from './public.decorator';
import type { RequestUser } from './auth.types';

@ApiTags('认证')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordResetService: PasswordResetService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: '登录（学生/企业/就业办/系统管理员统一入口，按账号角色返回）' })
  async login(@Body() dto: LoginDto) {
    return this.authService.login(dto.username, dto.password);
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: '刷新 token（旋转旧 refreshToken）' })
  async refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Public()
  @Post('password-reset/request')
  @HttpCode(200)
  @ApiOperation({ summary: '请求密码重置链接（校内邮箱，30 分钟有效，仅激活账号可使用）' })
  async requestPasswordReset(@Body() dto: RequestPasswordResetDto) {
    return this.passwordResetService.requestReset(dto.email);
  }

  @Public()
  @Post('password-reset/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: '使用一次性 token 重置密码（成功后必须重新登录）' })
  async confirmPasswordReset(@Body() dto: ConfirmPasswordResetDto) {
    return this.passwordResetService.confirmReset(dto.token, dto.password);
  }

  @UseGuards(JwtRolesGuard)
  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: '当前登录用户信息（含角色资料简况）' })
  async me(@CurrentUser() user: RequestUser | undefined) {
    if (!user) {
      // 全局守卫已保证登录；此分支仅为类型安全兜底
      throw new UnauthorizedException('未登录');
    }
    return this.authService.getMe(user);
  }
}
