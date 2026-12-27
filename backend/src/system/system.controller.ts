import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import {
  AuditLogListQueryDto,
  SystemConfigListQueryDto,
  SystemConfigUpsertDto,
} from './dto/system.dto';
import { AuditLogService } from './audit-log.service';
import { SystemConfigService } from './system-config.service';

/**
 * 系统管理（F10-02/F10-03，P50 系统配置区 / P51 日志审计，仅系统管理员）：
 * - GET /system/configs          系统配置列表（敏感值掩码显示，F10-02 读取）
 * - PUT /system/configs/:key     保存系统配置（敏感值加密存储，F10-02 更新）
 * - GET /system/audit-logs       操作日志查询（分页/筛选，F10-03）
 */
@ApiTags('系统管理')
@Controller('system')
@UseGuards(JwtRolesGuard)
@Roles('SYSTEM_ADMIN')
export class SystemController {
  constructor(
    private readonly configService: SystemConfigService,
    private readonly auditLogService: AuditLogService,
  ) {}

  @Get('configs')
  @ApiBearerAuth()
  @ApiOperation({ summary: '系统配置列表（邮件/短信/AI 网关等，敏感值掩码显示，F10-02）' })
  async listConfigs(@Query() query: SystemConfigListQueryDto) {
    return this.configService.list(query);
  }

  @Put('configs/:key')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '保存系统配置（新增或更新；敏感值加密存储，仅返回掩码，F10-02）',
  })
  async upsertConfig(
    @Param('key') key: string,
    @Body() dto: SystemConfigUpsertDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.configService.upsert(key, dto, this.requireAdmin(user));
  }

  @Get('audit-logs')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '操作日志查询（时间范围/操作类型/操作人/对象/结果/关键字筛选 + 分页，F10-03）',
  })
  async listAuditLogs(@Query() query: AuditLogListQueryDto) {
    return this.auditLogService.list(query);
  }

  private requireAdmin(user: RequestUser | undefined): { id: string; name: string } {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return { id: user.id, name: user.name };
  }
}
