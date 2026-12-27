import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { CareerCenterService } from './career-center.service';

/**
 * F12-01 / F12-02 就业指导中心控制器（P17，仅学生）：
 * - GET /students/me/career-center                指导中心聚合（阶段感知 + 指导文章/资料清单 + 报告/课程入口）；
 * - GET /students/me/career-center/recommendations F12-02 课程/资料推荐（规则排序，limit 1~20）。
 */
@ApiTags('就业指导中心（F12-01/F12-02）')
@ApiBearerAuth()
@UseGuards(JwtRolesGuard)
@Roles('STUDENT')
@Controller('students/me/career-center')
export class CareerCenterController {
  constructor(private readonly careerCenterService: CareerCenterService) {}

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return user;
  }

  @Get()
  @ApiOperation({ summary: 'F12-01 就业指导中心聚合（分年级指导 + 推荐课程 + 报告/课程入口）' })
  async getOverview(@CurrentUser() user?: RequestUser) {
    return this.careerCenterService.getOverview(this.requireUser(user).id);
  }

  @Get('recommendations')
  @ApiOperation({ summary: 'F12-02 课程/资料推荐（按专业/学院/年级/兴趣标签规则排序）' })
  async getRecommendations(@Query('limit') limit?: string, @CurrentUser() user?: RequestUser) {
    const parsed = limit ? Number.parseInt(limit, 10) : undefined;
    if (parsed !== undefined && Number.isNaN(parsed)) {
      throw new BadRequestException('limit 必须为整数');
    }
    return this.careerCenterService.getRecommendations(this.requireUser(user).id, parsed);
  }
}
