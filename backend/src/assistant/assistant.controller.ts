import { BadRequestException, Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { SendMessageDto } from './dto/assistant.dto';
import { AssistantService } from './assistant.service';

/**
 * F14 学生 AI 就业助手（P19 全局悬浮球，仅学生可用）：
 * - GET    /students/me/assistant/conversations            历史会话列表（超 90 天自动清理）；
 * - POST   /students/me/assistant/conversations            新建会话（新开会话清空上下文）；
 * - GET    /students/me/assistant/conversations/:id        会话历史消息（回看/继续对话）；
 * - DELETE /students/me/assistant/conversations/:id        删除会话（级联彻底删除，不可逆）；
 * - POST   /students/me/assistant/conversations/:id/messages 发送提问（追问/首问，含风控限额）；
 * - GET    /students/me/assistant/quota                    今日剩余提问次数。
 */
@ApiTags('学生 AI 就业助手')
@ApiBearerAuth()
@Controller('students/me/assistant')
@UseGuards(JwtRolesGuard)
@Roles('STUDENT')
export class AssistantController {
  constructor(private readonly assistantService: AssistantService) {}

  @Get('conversations')
  @ApiOperation({ summary: '历史会话列表（保留 90 天，超期自动清理）' })
  async listConversations(@CurrentUser() user: RequestUser | undefined) {
    return this.assistantService.listConversations(this.requireUser(user).id);
  }

  @Post('conversations')
  @ApiOperation({ summary: '新建会话' })
  async createConversation(@CurrentUser() user: RequestUser | undefined) {
    return this.assistantService.createConversation(this.requireUser(user).id);
  }

  @Get('conversations/:id')
  @ApiOperation({ summary: '会话历史消息（仅本人会话可见）' })
  async getConversation(@Param('id') id: string, @CurrentUser() user: RequestUser | undefined) {
    return this.assistantService.getConversation(this.requireUser(user).id, id);
  }

  @Delete('conversations/:id')
  @ApiOperation({ summary: '删除会话（彻底删除，不可逆）' })
  async deleteConversation(@Param('id') id: string, @CurrentUser() user: RequestUser | undefined) {
    await this.assistantService.deleteConversation(this.requireUser(user).id, id);
    return { deleted: true };
  }

  @Post('conversations/:id/messages')
  @ApiOperation({ summary: '发送提问（敏感拦截/超限提示/多轮上下文）' })
  async sendMessage(
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    return this.assistantService.sendMessage(this.requireUser(user).id, id, dto.question);
  }

  @Get('quota')
  @ApiOperation({ summary: '今日提问额度（默认 20 次/日，可配置）' })
  async getQuota(@CurrentUser() user: RequestUser | undefined) {
    return this.assistantService.getQuota(this.requireUser(user).id);
  }

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return user;
  }
}
