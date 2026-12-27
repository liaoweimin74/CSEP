import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { CourseService } from './course.service';
import { CourseStudentService } from './course-student.service';
import { InterestTagsDto } from './dto/course.dto';

/**
 * F13-03 学生课程中心控制器（P18，仅学生）：
 * - GET  /courses                课程列表（定向过滤 + 推荐置顶 + 类型/形式/关键词筛选 + 我的课程页签）
 * - GET  /courses/categories    课程分类列表（全部登录角色，与 /admin/courses/categories/list 同一数据口径）
 * - GET  /courses/:id            课程详情（浏览埋点）
 * - POST /courses/:id/favorite   收藏（DELETE 取消）
 * - POST /courses/:id/enroll     报名（DELETE 取消释放名额）
 * - POST /courses/:id/resource-click  资源点击埋点
 * - GET/PUT /courses/me/tags     显式兴趣标签
 */
@ApiTags('学生课程中心（F13）')
@ApiBearerAuth()
@UseGuards(JwtRolesGuard)
@Controller('courses')
@Roles('STUDENT')
export class CourseStudentController {
  constructor(
    private readonly courseStudentService: CourseStudentService,
    private readonly courseService: CourseService,
  ) {}

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) {
      throw new BadRequestException('未登录');
    }
    return user;
  }

  @Get()
  @ApiOperation({ summary: '课程列表（定向过滤 + 推荐置顶；tab=FAVORITED|ENROLLED 我的课程）' })
  listCourses(
    @Query('categoryId') categoryId?: string,
    @Query('form') form?: string,
    @Query('keyword') keyword?: string,
    @Query('tab') tab?: string,
    @CurrentUser() user?: RequestUser,
  ) {
    return this.courseStudentService.listCourses(this.requireUser(user).id, {
      categoryId,
      form,
      keyword,
      tab,
    });
  }

  /**
   * F13-03 分类列表（全部登录角色）：方法级 @Roles 覆盖类级 STUDENT 限制；
   * 复用 CourseService.listCategories，与 /admin/courses/categories/list 同一数据口径。
   */
  @Get('categories')
  @Roles('STUDENT', 'ENTERPRISE', 'EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN')
  @ApiOperation({ summary: '课程分类列表（全部登录角色；与后台分类列表同一数据口径）' })
  listCategories() {
    return this.courseService.listCategories();
  }

  @Get('me/tags')
  @ApiOperation({ summary: '我的显式兴趣标签（用于课程推荐与兴趣统计）' })
  getInterestTags(@CurrentUser() user?: RequestUser) {
    return this.courseStudentService.getInterestTags(this.requireUser(user).id);
  }

  @Put('me/tags')
  @ApiOperation({ summary: '调整显式兴趣标签（多选覆盖保存）' })
  updateInterestTags(@Body() dto: InterestTagsDto, @CurrentUser() user?: RequestUser) {
    return this.courseStudentService.updateInterestTags(this.requireUser(user).id, dto.tags);
  }

  @Get(':id')
  @ApiOperation({ summary: '课程详情（记录浏览埋点）' })
  getCourseDetail(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.courseStudentService.getCourseDetail(this.requireUser(user).id, id);
  }

  @Post(':id/favorite')
  @ApiOperation({ summary: '收藏课程（埋点）' })
  favorite(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.courseStudentService.favorite(this.requireUser(user).id, id);
  }

  @Delete(':id/favorite')
  @ApiOperation({ summary: '取消收藏' })
  unfavorite(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.courseStudentService.unfavorite(this.requireUser(user).id, id);
  }

  @Post(':id/enroll')
  @ApiOperation({ summary: '报名课程（限额/截止校验，埋点）' })
  enroll(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.courseStudentService.enroll(this.requireUser(user).id, id);
  }

  @Delete(':id/enroll')
  @ApiOperation({ summary: '取消报名（释放名额）' })
  cancelEnroll(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.courseStudentService.cancelEnroll(this.requireUser(user).id, id);
  }

  @Post(':id/resource-click')
  @ApiOperation({ summary: '资源点击埋点（外链跳转/附件下载）' })
  recordResourceClick(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.courseStudentService.recordResourceClick(this.requireUser(user).id, id);
  }
}
