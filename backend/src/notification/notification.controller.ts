import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import type { RequestUser } from '../auth/auth.types';
import { NotificationListQueryDto } from './dto/notification.dto';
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
