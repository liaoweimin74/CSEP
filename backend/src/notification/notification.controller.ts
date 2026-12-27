import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import type { RequestUser } from '../auth/auth.types';
import { NotificationListQueryDto, UpdateNotificationPreferenceDto } from './dto/notification.dto';
import { NotificationService } from './notification.service';

/**
 * 站内消息中心（F9-01 / 原型 P60 #notifications）：
 *
 * 全部登录用户可用（P60 为公共页面，学生/企业/就业办/系统管理员均可见自己的通知）：
 * - GET    /notifications               我的通知列表（类型/已读状态筛选 + 分页 + 未读数）
 * - GET    /notifications/unread-count  未读数（顶栏角标）
 * - POST   /notifications/read-all      全部已读（字面量路由置于 :id 之前）
 * - POST   /notifications/:id/read      标记单条已读
 * - DELETE /notifications/:id           删除单条通知
 *
 * 通知偏好设置（F9-04 / P60 通知偏好设置区，字面量路由置于 :id 之前）：
 * - GET    /notifications/preferences   读取站内/邮件/短信开关与营销订阅
 * - PUT    /notifications/preferences   保存偏好（保存即时生效，与 F9-02/03 分发判断同源）
 *
 * 全部挂 JwtRolesGuard（全局守卫 + 双保险），查询/操作范围严格限定接收方本人。
 */
@ApiTags('通知')
@Controller('notifications')
@UseGuards(JwtRolesGuard)
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  @ApiBearerAuth()
  @ApiOperation({ summary: '我的通知列表（类型/已读状态筛选 + 分页，P60 通知中心）' })
  async list(
    @CurrentUser() user: RequestUser | undefined,
    @Query() query: NotificationListQueryDto,
  ) {
    this.assertUser(user);
    return this.notificationService.list(user.id, query);
  }

  @Get('unread-count')
  @ApiBearerAuth()
  @ApiOperation({ summary: '未读通知数（顶栏角标 / 列表 Tab 提示）' })
  async unreadCount(@CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.notificationService.unreadCount(user.id);
  }

  @Get('preferences')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '读取通知偏好（F9-04：站内/邮件/短信开关 + 营销订阅，全角色可用）',
  })
  async getPreferences(@CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.notificationService.getPreferences(user.id);
  }

  @Put('preferences')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '保存通知偏好（只更新传入字段；保存即时生效；营销订阅需单独明示授权）',
  })
  async updatePreferences(
    @Body() dto: UpdateNotificationPreferenceDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertUser(user);
    return this.notificationService.updatePreferences(user.id, dto);
  }

  /** 字面量路由置于 :id 之前，避免被参数路由捕获 */
  @Post('read-all')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '全部已读（返回本次标记的条数）' })
  async markAllRead(@CurrentUser() user: RequestUser | undefined) {
    this.assertUser(user);
    return this.notificationService.markAllRead(user.id);
  }

  @Post(':id/read')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '标记单条已读（仅接收方本人）' })
  async markRead(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.assertUser(user);
    return this.notificationService.markRead(user.id, id);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: '删除单条通知（仅接收方本人）' })
  async remove(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.assertUser(user);
    return this.notificationService.remove(user.id, id);
  }

  /** 全局守卫保证登录，这里再收窄：@CurrentUser 在极端装配场景可能缺省 */
  private assertUser(user: RequestUser | undefined): asserts user is RequestUser {
    if (!user?.id) {
      throw new BadRequestException('未登录或身份信息缺失');
    }
  }
}
