import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { UpdateMarketingConsentDto, UpdatePrivacyLevelDto } from './dto/privacy.dto';
import { PrivacyService } from './privacy.service';

/**
 * 学生隐私设置（T07 / F2-2 / 原型 P12）：
 *  1. GET  /students/me/privacy                  当前隐私设置（档位 + 数据授权状态）
 *  2. PUT  /students/me/privacy                  保存隐私档位（三档，保存即生效）
 *  3. POST /students/me/privacy/consent/grant    简历信息授权（明示授权 → 对企业可见）
 *     POST /students/me/privacy/consent/withdraw 撤回授权（→ 仅就业办可见，退出匹配）
 *  4. PUT  /students/me/privacy/marketing        营销类通知授权 / 撤回（需单独明示选择）
 *
 * 全部挂 JwtRolesGuard + STUDENT 角色（全局守卫 + @Roles 双保险）。
 */
@ApiTags('学生隐私')
@Controller('students/me/privacy')
@UseGuards(JwtRolesGuard)
@Roles('STUDENT')
export class PrivacyController {
  constructor(private readonly privacyService: PrivacyService) {}

  @Get()
  @ApiBearerAuth()
  @ApiOperation({ summary: '读取当前学生隐私设置（档位 / 简历信息授权 / 营销通知授权）' })
  async getMyPrivacy(@CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.privacyService.getMyPrivacy(user.id);
  }

  @Put()
  @ApiBearerAuth()
  @ApiOperation({
    summary: '保存隐私档位（对企业可见 / 仅就业办可见 / 完全隐私），保存后匹配与展示即时生效',
  })
  async updatePrivacyLevel(
    @Body() dto: UpdatePrivacyLevelDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.privacyService.updatePrivacyLevel(user.id, dto);
  }

  @Post('consent/grant')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '简历信息授权（明示授权 → 对企业可见，参与匹配并展示给企业）' })
  async grantEnterpriseConsent(@CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.privacyService.grantEnterpriseConsent(user.id);
  }

  @Post('consent/withdraw')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '撤回简历信息授权（→ 仅就业办可见，退出匹配、停止对企业展示）' })
  async withdrawEnterpriseConsent(@CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.privacyService.withdrawEnterpriseConsent(user.id);
  }

  @Put('marketing')
  @ApiBearerAuth()
  @ApiOperation({ summary: '营销类通知授权 / 撤回（marketingOptIn=false 即撤回，需单独明示选择）' })
  async updateMarketingConsent(
    @Body() dto: UpdateMarketingConsentDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.privacyService.updateMarketingConsent(user.id, dto);
  }

  /** 全局守卫保证登录，这里再收窄：@CurrentUser 在极端装配场景可能缺省 */
  private assertUser(user: RequestUser | undefined): asserts user is RequestUser & { id: string } {
    if (!user?.id) {
      throw new BadRequestException('未登录或身份信息缺失');
    }
  }
}
