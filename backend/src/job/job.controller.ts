import {
  BadRequestException,
  Body,
  Controller,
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
import { Roles } from '../auth/roles.decorator';
import type { RequestUser } from '../auth/auth.types';
import {
  JobAdminListQueryDto,
  JobLibraryQueryDto,
  JobOwnListQueryDto,
  JobReviewDto,
  JobSearchQueryDto,
  JobUpsertDto,
} from './dto/job.dto';
import { JobService } from './job.service';

/**
 * 岗位全流程（T09）+ 岗位搜索（T10）：
 * 岗位库/搜索（公开）：
 * - GET    /jobs                    统一岗位列表（手工+抓取，来源标注，多条件筛选）
 * - GET    /jobs/search             岗位搜索（T10：tsvector 全文 + 方向/城市/薪资/学历/专业/来源/时间筛选，
 *                                   匹配度/时间/薪资排序，分页；登录学生附匹配度与理由）
 * - GET    /jobs/:id                岗位详情（仅已发布岗位对公开可见）
 * 企业端（ENTERPRISE）：
 * - GET    /jobs/mine               本企业岗位列表（P23：状态筛选 + 投递数）
 * - GET    /jobs/mine/:id           本企业岗位详情（编辑回填/驳回理由）
 * - POST   /jobs                    发布岗位（action=DRAFT 保存草稿 / SUBMIT 提交审核，P22）
 * - PUT    /jobs/:id                编辑岗位（仅草稿/驳回可编辑，F3-03）
 * - POST   /jobs/:id/submit         提交审核（草稿/驳回/已下架 → 待审核）
 * - POST   /jobs/:id/offline        下架（已发布 → 已下架，F3-04）
 * 就业办（EMPLOYMENT_ADMIN）：
 * - GET    /jobs/admin              岗位审核列表（P43：状态/来源/关键字筛选）
 * - GET    /jobs/admin/:id          岗位详情（审核核对）
 * - POST   /jobs/admin/:id/review   审核：通过（入库参与匹配）/ 驳回（理由必填，F8-04）
 */
@ApiTags('岗位')
@Controller('jobs')
@UseGuards(JwtRolesGuard)
export class JobController {
  constructor(private readonly jobService: JobService) {}

  // 字面量路由统一声明在参数路由（/:id）之前，避免被通配捕获

  /**
   * 岗位库统一列表（P30，F4-01~04）：登录可见，仅 STUDENT / EMPLOYMENT_ADMIN /
   * SYSTEM_ADMIN（企业无岗位库浏览权限，匿名访客亦不可见——2026-12 口径）。
   */
  @Get()
  @Roles('STUDENT', 'EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '岗位库统一列表（手工+抓取，来源标注；仅已发布且未过期岗位；学生/就业办/系统管理员可见）',
  })
  async library(@Query() query: JobLibraryQueryDto) {
    return this.jobService.library(query);
  }

  /**
   * 岗位搜索（T10，P13/P14）：登录可见，角色口径与岗位库一致（企业拒绝）；
   * STUDENT 请求联查该学生的 match_results 返回匹配度与理由并支持匹配度排序，
   * 其余角色按全文相关度/发布时间排序。
   */
  @Roles('STUDENT', 'EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN')
  @Get('search')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      '岗位搜索（tsvector 全文检索 + 方向/城市/薪资/学历/专业/来源/时间筛选 + 匹配度/时间/薪资排序，分页；学生/就业办/系统管理员可见）',
  })
  async search(@Query() query: JobSearchQueryDto, @CurrentUser() user: RequestUser | undefined) {
    const studentId = user?.role === 'STUDENT' ? user.id : null;
    return this.jobService.search(query, studentId);
  }

  @Get('mine')
  @Roles('ENTERPRISE')
  @ApiBearerAuth()
  @ApiOperation({ summary: '本企业岗位列表（岗位管理 P23）' })
  async listMine(@CurrentUser() user: RequestUser | undefined, @Query() query: JobOwnListQueryDto) {
    const actor = this.requireUser(user);
    return this.jobService.listMine(actor.id, query);
  }

  @Get('mine/:id')
  @Roles('ENTERPRISE')
  @ApiBearerAuth()
  @ApiOperation({ summary: '本企业岗位详情（编辑回填 / 查看驳回理由）' })
  async getMine(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const actor = this.requireUser(user);
    return this.jobService.getMine(actor.id, id);
  }

  @Get('admin')
  @Roles('EMPLOYMENT_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: '岗位审核列表（就业办 P43，状态/来源/关键字筛选）' })
  async listForAdmin(@Query() query: JobAdminListQueryDto) {
    return this.jobService.listForAdmin(query);
  }

  @Get('admin/:id')
  @Roles('EMPLOYMENT_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: '岗位详情（就业办审核核对，含职责要求全文）' })
  async getDetailForAdmin(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobService.getDetailForAdmin(id);
  }

  @Post()
  @Roles('ENTERPRISE')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '发布岗位（action=DRAFT 保存草稿 / SUBMIT 提交审核）' })
  async create(@CurrentUser() user: RequestUser | undefined, @Body() dto: JobUpsertDto) {
    const actor = this.requireUser(user);
    return this.jobService.create(actor.id, dto);
  }

  @Put(':id')
  @Roles('ENTERPRISE')
  @ApiBearerAuth()
  @ApiOperation({ summary: '编辑岗位（仅草稿/驳回可编辑；action 决定保存或同时提交审核）' })
  async update(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: JobUpsertDto,
  ) {
    const actor = this.requireUser(user);
    return this.jobService.update(actor.id, id, dto);
  }

  @Post(':id/submit')
  @Roles('ENTERPRISE')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '提交审核（草稿/驳回/已下架 → 待审核）' })
  async submit(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const actor = this.requireUser(user);
    return this.jobService.submit(actor.id, id);
  }

  @Post(':id/offline')
  @Roles('ENTERPRISE')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '下架岗位（已发布 → 已下架，退出展示与匹配）' })
  async offline(
    @CurrentUser() user: RequestUser | undefined,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const actor = this.requireUser(user);
    return this.jobService.offline(actor.id, id);
  }

  @Post('admin/:id/review')
  @Roles('EMPLOYMENT_ADMIN')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '岗位审核：通过（入库参与匹配）/ 驳回（理由必填）' })
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: JobReviewDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    const actor = this.requireUser(user);
    return this.jobService.review(id, dto.result, dto.reason, {
      id: actor.id,
      role: actor.role,
      name: actor.name,
    });
  }

  /**
   * 岗位详情（仅已发布岗位可见；角色口径与岗位库一致——企业/匿名不可见）。
   * 放在最后声明，避免与 mine/admin 等字面量路由冲突。
   */
  @Roles('STUDENT', 'EMPLOYMENT_ADMIN', 'SYSTEM_ADMIN')
  @Get(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: '岗位详情（学生/就业办/系统管理员可见；仅已发布岗位）' })
  async detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobService.getPublicDetail(id);
  }

  private requireUser(user: RequestUser | undefined): RequestUser {
    if (!user) {
      // 全局 JWT 守卫保证受保护路由已登录；此处兜底类型收窄
      throw new BadRequestException('未登录');
    }
    return user;
  }
}
