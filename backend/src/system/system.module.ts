import { Module } from '@nestjs/common';
import { AccountAdminController } from './account-admin.controller';
import { AccountAdminService } from './account-admin.service';

/**
 * SystemModule：F10 系统管理。
 * F10-01 账号权限管理（P50，系统管理员专属）；
 * F10-02 系统配置 / F10-03 日志审计 / F10-04 备份恢复由后续任务扩展。
 */
@Module({
  controllers: [AccountAdminController],
  providers: [AccountAdminService],
})
export class SystemModule {}
