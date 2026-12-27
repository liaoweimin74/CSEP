import { Module } from '@nestjs/common';
import { AccountAdminController } from './account-admin.controller';
import { AccountAdminService } from './account-admin.service';
import { AuditLogService } from './audit-log.service';
import { SystemConfigService } from './system-config.service';
import { SystemController } from './system.controller';

/**
 * SystemModule：F10 系统管理。
 * F10-01 账号权限管理（P50，系统管理员专属）；
 * F10-02 系统配置管理（敏感值加密存储）/ F10-03 操作日志审计查询（P51，
 * 仅系统管理员可访问，控制器级 @Roles 限制）；
 * F10-04 备份恢复由后续任务扩展。
 */
@Module({
  controllers: [AccountAdminController, SystemController],
  providers: [AccountAdminService, SystemConfigService, AuditLogService],
})
export class SystemModule {}
