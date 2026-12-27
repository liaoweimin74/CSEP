import { Module } from '@nestjs/common';
import { BackupController } from './backup.controller';
import { BackupSchedulerService } from './backup-scheduler.service';
import { BackupService } from './backup.service';

/**
 * BackupModule（F10-04 数据备份恢复，P52 备份恢复 / #sys-backup）：
 * - BackupService：备份生成（全库逻辑快照 JSON）、备份列表、下载、恢复（事务内清库重灌）
 *   与每日自动备份判定；备份/恢复操作写 audit_logs（仅系统管理员，控制器 @Roles 收口）；
 * - BackupSchedulerService：每日定时自动备份（当天已有备份则跳过，BACKUP_SCHEDULER_ENABLED=false 停用）。
 *
 * 备份文件落盘于 BACKUP_DIR（默认运行目录下 backups/，Windows 兼容：相对路径按 cwd 解析、目录自动创建），
 * 不依赖 pg_dump 等外部二进制；不新增数据表（复用 audit_logs 留痕）。
 */
@Module({
  controllers: [BackupController],
  providers: [BackupService, BackupSchedulerService],
})
export class BackupModule {}
