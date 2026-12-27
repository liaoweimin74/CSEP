import { Module } from '@nestjs/common';
import { AuditLogService } from './audit-log.service';
import { SystemConfigService } from './system-config.service';
import { SystemController } from './system.controller';

/**
 * F10-02/F10-03：系统配置管理（敏感值加密存储）+ 操作日志审计查询。
 * 仅系统管理员（SYSTEM_ADMIN）可访问（控制器级 @Roles 限制）。
 */
@Module({
  controllers: [SystemController],
  providers: [SystemConfigService, AuditLogService],
})
export class SystemModule {}
