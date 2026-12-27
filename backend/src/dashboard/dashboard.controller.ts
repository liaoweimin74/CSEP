/**
 * 数据看板（T16 / F8-01 / 原型 P40）：
 * - GET /admin/dashboard  指标卡 + 图表数据 + 近期动态（就业办管理员/系统管理员可见）。
 * 全部挂 JwtRolesGuard（全局守卫 + @Roles 双保险）。
 */
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import { DashboardService } from './dashboard.service';

@ApiTags('数据看板')
@ApiBearerAuth()
@Controller('admin/dashboard')
@UseGuards(JwtRolesGuard)
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get()
  @Roles('EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN')
  @ApiOperation({
    summary: '看板统计（指标卡：学生/企业/岗位/投递/匹配/抓取成功率 + 四类图表 + 近期动态）',
  })
  getStats() {
    return this.dashboardService.getStats();
  }
}
