import { BadRequestException, Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { GuidanceService } from './guidance.service';

/**
 * F2-11 / P15 求职指导：
 * - GET /students/me/guidance/jobs            推荐岗位选择器（与企业可见学生可用性同口径）；
 * - GET /students/me/guidance/jobs/:jobId     指导内容（匹配理由/简历建议/投递话术/面试要点）。
 */
@ApiTags('学生求职指导')
@ApiBearerAuth()
@Controller('students/me/guidance')
@UseGuards(JwtRolesGuard)
@Roles('STUDENT')
export class GuidanceController {
  constructor(private readonly guidanceService: GuidanceService) {}

  @Get('jobs')
  @ApiOperation({ summary: '求职指导岗位选择器（当前学生的推荐岗位）' })
  async listGuidanceJobs(@CurrentUser() user: RequestUser | undefined) {
    return this.guidanceService.listGuidanceJobs(this.requireUser(user).id);
  }

  @Get('jobs/:jobId')
  @ApiOperation({ summary: '生成指定岗位的求职指导（P15 四个区块，AI 生成 + 规则模板兜底）' })
  async getGuidance(
    @Param('jobId') jobId: string,
    @Query('refresh') refresh: string | undefined,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.guidanceService.getGuidance(this.requireUser(user).id, jobId, {
      refresh: refresh === 'true',
    });
  }

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return user;
  }
}
