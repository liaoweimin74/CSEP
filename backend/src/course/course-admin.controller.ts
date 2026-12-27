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
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import { CourseService } from './course.service';
import { CourseStatsService } from './course-stats.service';
import {
  CreateCourseDto,
  CourseCategoryDto,
  CourseStatusDto,
  UpdateCourseDto,
} from './dto/course.dto';

/**
 * F13 后台控制器（P49 课程管理，仅就业办管理员）：
 * - F13-01 /admin/courses：课程列表（含互动计数）、新增/编辑/上下架/删除（操作留痕）；
 * - F13-02 /admin/courses/categories：分类字典增删改/启停；
 * - F13-04 /admin/courses/interest-stats：兴趣统计看板 + Excel 导出。
 */
@ApiTags('培训课程管理（F13）')
@ApiBearerAuth()
@UseGuards(JwtRolesGuard)
@Controller('admin/courses')
@Roles('EMPLOYMENT_ADMIN')
export class CourseAdminController {
  constructor(
    private readonly courseService: CourseService,
    private readonly statsService: CourseStatsService,
  ) {}

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) {
      throw new BadRequestException('未登录');
    }
    return user;
  }

  private actor(user: RequestUser) {
    return { id: user.id, name: user.name, role: user.role };
  }

  // ---------------------------------------------------------------------------
  // F13-01 课程发布管理
  // ---------------------------------------------------------------------------

  @Get()
  @ApiOperation({ summary: 'F13-01 课程列表（状态/类型/形式/关键词筛选 + 互动计数）' })
  listCourses(
    @Query('status') status?: string,
    @Query('categoryId') categoryId?: string,
    @Query('form') form?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.courseService.listCourses({
      status,
      categoryId,
      form,
      keyword,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'F13-01 课程详情（后台）' })
  getCourse(@Param('id') id: string) {
    return this.courseService.getCourse(id);
  }

  @Post()
  @ApiOperation({ summary: 'F13-01 新增课程（草稿）' })
  createCourse(@Body() dto: CreateCourseDto, @CurrentUser() user?: RequestUser) {
    return this.courseService.createCourse(dto, this.actor(this.requireUser(user)));
  }

  @Put(':id')
  @ApiOperation({ summary: 'F13-01 编辑课程（留痕）' })
  updateCourse(
    @Param('id') id: string,
    @Body() dto: UpdateCourseDto,
    @CurrentUser() user?: RequestUser,
  ) {
    return this.courseService.updateCourse(id, dto, this.actor(this.requireUser(user)));
  }

  @Post(':id/status')
  @ApiOperation({ summary: 'F13-01 上架/下架（留痕）' })
  changeStatus(
    @Param('id') id: string,
    @Body() dto: CourseStatusDto,
    @CurrentUser() user?: RequestUser,
  ) {
    return this.courseService.changeStatus(
      id,
      dto.action,
      dto.reason ?? null,
      this.actor(this.requireUser(user)),
    );
  }

  @Delete(':id')
  @ApiOperation({ summary: 'F13-01 删除课程（留痕）' })
  deleteCourse(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.courseService.deleteCourse(id, this.actor(this.requireUser(user)));
  }

  // ---------------------------------------------------------------------------
  // F13-02 分类字典
  // ---------------------------------------------------------------------------

  @Get('categories/list')
  @ApiOperation({ summary: 'F13-02 分类列表（含关联课程数）' })
  listCategories() {
    return this.courseService.listCategories();
  }

  @Post('categories')
  @ApiOperation({ summary: 'F13-02 新增分类' })
  createCategory(@Body() dto: CourseCategoryDto, @CurrentUser() user?: RequestUser) {
    return this.courseService.createCategory(dto, this.actor(this.requireUser(user)));
  }

  @Put('categories/:id')
  @ApiOperation({ summary: 'F13-02 编辑分类（名称/说明/启停）' })
  updateCategory(
    @Param('id') id: string,
    @Body() dto: CourseCategoryDto,
    @CurrentUser() user?: RequestUser,
  ) {
    return this.courseService.updateCategory(id, dto, this.actor(this.requireUser(user)));
  }

  @Delete('categories/:id')
  @ApiOperation({ summary: 'F13-02 删除分类（仅限无关联课程）' })
  deleteCategory(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.courseService.deleteCategory(id, this.actor(this.requireUser(user)));
  }

  // ---------------------------------------------------------------------------
  // F13-04 兴趣统计
  // ---------------------------------------------------------------------------

  @Get('interest-stats/view')
  @ApiOperation({ summary: 'F13-04 兴趣统计（学院/专业/年级筛选，双口径标注）' })
  getInterestStats(
    @Query('college') college?: string,
    @Query('major') major?: string,
    @Query('grade') grade?: string,
  ) {
    return this.statsService.getInterestStats({ college, major, grade });
  }

  @Get('interest-stats/export')
  @ApiOperation({ summary: 'F13-04 兴趣统计导出 Excel' })
  async exportInterestStats(
    @Query('college') college?: string,
    @Query('major') major?: string,
    @Query('grade') grade?: string,
    @Res() res?: Response,
  ): Promise<void> {
    const file = await this.statsService.buildInterestStatsExport({ college, major, grade });
    res!.setHeader('Content-Type', file.contentType);
    res!.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    );
    res!.end(file.buffer);
  }
}
