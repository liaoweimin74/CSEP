import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { RestoreBackupDto } from './dto/backup.dto';
import { BackupService } from './backup.service';

/**
 * 数据备份恢复（F10-04，P52 备份恢复 / #sys-backup，仅系统管理员）：
 * - GET    /backup                        备份列表（时间/大小/状态）+ 自动备份策略说明
 * - POST   /backup                        立即备份（生成备份文件，写审计日志）
 * - GET    /backup/download?filename=…    下载备份文件
 * - POST   /backup/:filename/restore      按备份文件恢复（confirm=true 二次确认，写审计日志）
 *
 * 每日自动备份由 BackupSchedulerService 定时执行（当天已有备份则跳过），无 HTTP 入口。
 */
@ApiTags('数据备份恢复')
@Controller('backup')
@UseGuards(JwtRolesGuard)
@Roles('SYSTEM_ADMIN')
export class BackupController {
  constructor(private readonly backupService: BackupService) {}

  @Get()
  @ApiBearerAuth()
  @ApiOperation({ summary: '备份列表（时间/大小/状态/表数/行数）+ 自动备份策略说明（F10-04）' })
  async list() {
    return this.backupService.list();
  }

  @Post()
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '立即备份（全库逻辑快照落盘，写审计日志）' })
  async create(@CurrentUser() user: RequestUser | undefined) {
    return this.backupService.create(this.requireAdmin(user));
  }

  @Get('download')
  @ApiBearerAuth()
  @ApiOperation({ summary: '下载备份文件（query: filename）' })
  download(@Query('filename') filename: string | undefined, @Res() res: Response): void {
    if (!filename) {
      throw new BadRequestException('缺少 filename 参数');
    }
    const file = this.backupService.readForDownload(filename);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    );
    res.end(file.buffer);
  }

  @Post(':filename/restore')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '按备份文件恢复（confirm=true 二次确认；事务内清库重灌，写审计日志）' })
  async restore(
    @Param('filename') filename: string,
    @Body() dto: RestoreBackupDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    if (dto.confirm !== true) {
      throw new BadRequestException(
        '恢复操作需显式确认（confirm=true），恢复会清空当前数据并重灌为所选备份',
      );
    }
    return this.backupService.restore(filename, this.requireAdmin(user));
  }

  private requireAdmin(user: RequestUser | undefined): { id: string; name: string; role: string } {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return { id: user.id, name: user.name, role: user.role };
  }
}
