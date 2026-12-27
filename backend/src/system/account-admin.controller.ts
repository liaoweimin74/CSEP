import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { AccountAdminService } from './account-admin.service';
import {
  AccountListQueryDto,
  CreateAccountDto,
  UpdateAccountRoleDto,
  UpdateAccountStatusDto,
} from './dto/account.dto';

/**
 * F10-01 / P50 账号权限管理（系统管理员专属）：
 * - GET  /system/accounts                账号列表（角色/状态/关键字筛选 + 分页）
 * - POST /system/accounts                新建管理账号
 * - POST /system/accounts/:id/status     禁用/启用
 * - POST /system/accounts/:id/role       角色修改（角色变更生效）
 */
@ApiTags('系统管理-账号权限')
@ApiBearerAuth()
@Controller('system/accounts')
@UseGuards(JwtRolesGuard)
@Roles('SYSTEM_ADMIN')
export class AccountAdminController {
  constructor(private readonly accountAdminService: AccountAdminService) {}

  @Get()
  @ApiOperation({ summary: '账号列表（角色/状态/关键字筛选 + 分页，系统管理员专属）' })
  async list(@Query() query: AccountListQueryDto) {
    return this.accountAdminService.listAccounts(query);
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: '新建管理账号（仅就业办管理员/系统管理员角色）' })
  async create(
    @Body() dto: CreateAccountDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.accountAdminService.createAccount(dto, this.requireUser(user));
  }

  @Post(':id/status')
  @HttpCode(200)
  @ApiOperation({ summary: '禁用/启用账号（禁用后未过期 token 立即失效）' })
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateAccountStatusDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.accountAdminService.updateStatus(id, dto, this.requireUser(user));
  }

  @Post(':id/role')
  @HttpCode(200)
  @ApiOperation({ summary: '角色修改（仅就业办管理员/系统管理员角色间调整，变更生效）' })
  async updateRole(
    @Param('id') id: string,
    @Body() dto: UpdateAccountRoleDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.accountAdminService.updateRole(id, dto, this.requireUser(user));
  }

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return user;
  }
}
