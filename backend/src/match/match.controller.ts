import { BadRequestException, Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { UpdateMatchWeightsDto } from './dto/match.dto';
import { MatchService } from './match.service';
import { MatchQueueService } from './queue/match-queue.service';

/**
 * 匹配引擎（T11 规则 + T12 语义 + T13 异步流水线，F6/F8）：
 * - GET /match/weights  读取匹配权重配置（P44：6 维权重 + 合计 + 系统预设清单）
 * - PUT /match/weights  保存权重配置（F6-03/F8-05：总和须=100%，就业办可改），
 *                       保存成功后触发 match.recalculateAll 全量重算（F6-08，异步）
 *
 * 匹配结果查询/展示（P10/P13/P14/P24）在 T14 接入；队列观测见 queue/match-queue.controller.ts
 * （GET /match/queue/metrics、POST /match/recalculate）。
 * 仅就业办管理员（EMPLOYMENT_ADMIN）可访问（需求规格说明书 §3 权限矩阵）。
 */
@ApiTags('匹配引擎')
@ApiBearerAuth()
@Controller('match')
@UseGuards(JwtRolesGuard)
export class MatchController {
  constructor(
    private readonly matchService: MatchService,
    private readonly matchQueue: MatchQueueService,
  ) {}

  @Get('weights')
  @Roles('EMPLOYMENT_ADMIN')
  @ApiOperation({ summary: '匹配权重配置（P44：6 维权重 + 合计 + 系统预设）' })
  async getWeights(): Promise<ReturnType<MatchService['getWeightConfig']>> {
    return this.matchService.getWeightConfig();
  }

  @Put('weights')
  @Roles('EMPLOYMENT_ADMIN')
  @ApiOperation({ summary: '保存匹配权重（总和须=100%；保存后异步全量重算）' })
  async updateWeights(
    @Body() dto: UpdateMatchWeightsDto,
    @CurrentUser() user: RequestUser | undefined,
  ): Promise<ReturnType<MatchService['updateWeights']>> {
    const actor = this.requireUser(user);
    const response = await this.matchService.updateWeights(
      dto as unknown as Record<string, unknown>,
      {
        id: actor.id,
        role: actor.role,
        name: actor.name,
      },
    );
    // T13 触发钩子：权重变更 → 全量重算（F6-08）。入队为 fire-and-forget：
    // Redis 不可用时降级跳过（计入 enqueueSkipped 指标），权重保存本身不受影响；
    // 丢失的触发可通过 POST /match/recalculate 手动补齐。
    this.matchQueue.enqueueFullRecalculation('权重配置变更', `weights:${actor.username}`);
    return response;
  }

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return user;
  }
}
