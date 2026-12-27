import { IsBoolean } from 'class-validator';

/**
 * F10-04 恢复请求体：强制二次确认（恢复会清空当前数据并重灌为所选备份）。
 */
export class RestoreBackupDto {
  /** 确认恢复（必须显式传 true，防误触） */
  @IsBoolean()
  confirm!: boolean;
}
