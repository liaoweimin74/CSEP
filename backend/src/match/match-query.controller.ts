/**
 * T14 匹配结果查询接口（F6-3 双向匹配展示 / F6-4 可解释性 / F6-5 排序）：
 *
 * 学生端（STUDENT）：
 * - GET /match/me/jobs            推荐岗位列表（默认匹配度降序，可切换发布时间/薪资排序；
 *                                  方向/城市/薪资/学历/工作性质/来源筛选，分页）
 * - GET /match/me/jobs/:jobId     单对匹配明细（P14 匹配分析面板：6 维得分 + 理由 + 权重快照）
 *
 * 企业端（ENTERPRISE）：
 * - GET /match/jobs/:jobId/students           推荐学生列表（默认匹配度降序，可切换最近更新；
 *                                             专业/学历/城市筛选；仅「对企业可见」学生，F2-2）
 * - GET /match/jobs/:jobId/students/:studentId 单对匹配明细（P24 查看匹配明细抽屉）
 *
 * 数据来源为 T13 异步流水线落库的 match_results；权重配置接口见 match.controller.ts，
 * 队列观测接口见 queue/match-queue.controller.ts。
 */
import { BadRequestException, Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { RequestUser } from '../auth/auth.types';
import {
  EnterpriseMatchStudentsQueryDto,
  MatchJobIdParamDto,
  StudentMatchJobsQueryDto,
} from './dto/match-query.dto';
import { MatchQueryService } from './match-query.service';

@ApiTags('匹配引擎 · 匹配结果')
@ApiBearerAuth()
@Controller('match')
@UseGuards(JwtRolesGuard)
export class MatchQueryController {
  constructor(private readonly matchQuery: MatchQueryService) {}

  @Get('me/jobs')
  @Roles('STUDENT')
  @ApiOperation({
    summary: '学生端推荐岗位列表（匹配度/发布时间/薪资排序 + 筛选，P13/P10 数据源）',
  })
  async listMyMatchedJobs(
    @Query() dto: StudentMatchJobsQueryDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.matchQuery.listStudentMatchedJobs(this.requireUser(user).id, dto);
  }

  @Get('me/jobs/:jobId')
  @Roles('STUDENT')
  @ApiOperation({ summary: '学生端单对匹配明细（P14 匹配分析：6 维得分与可解释理由）' })
  async getMyJobMatch(
    @Param() params: MatchJobIdParamDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.matchQuery.getStudentJobMatch(this.requireUser(user).id, params.jobId);
  }

  @Get('jobs/:jobId/students')
  @Roles('ENTERPRISE')
  @ApiOperation({
    summary: '企业端推荐学生列表（本企业在招岗位，匹配度/最近更新排序，P24 数据源）',
  })
  async listJobMatchedStudents(
    @Param() params: MatchJobIdParamDto,
    @Query() dto: EnterpriseMatchStudentsQueryDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.matchQuery.listJobMatchedStudents(this.requireUser(user).id, params.jobId, dto);
  }

  @Get('jobs/:jobId/students/:studentId')
  @Roles('ENTERPRISE')
  @ApiOperation({ summary: '企业端单对匹配明细（P24 查看匹配明细：6 维得分与可解释理由）' })
  async getJobStudentMatch(
    // D-02（TC-I-033）：原 `@Param() params: MatchJobIdParamDto & MatchStudentIdParamDto`
    // 交叉类型在运行期不是 class（metatype 退化为 Object），ValidationPipe 无法实例化校验，
    // `@IsUUID` 形同虚设 → 非法串直穿 Prisma 抛 Inconsistent column data 500。
    // 改为逐值 @Param 提取，UUID 格式由 service 入口守卫统一 404（API-9 错误码无 400，
    // 与「不存在 / 不合规」同口径不泄露存在性，RISK-2）。
    @Param('jobId') jobId: string,
    @Param('studentId') studentId: string,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.matchQuery.getJobStudentMatch(this.requireUser(user).id, jobId, studentId);
  }

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return user;
  }
}
