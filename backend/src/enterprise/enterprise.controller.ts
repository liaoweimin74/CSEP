import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Express } from 'express';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { Public } from '../auth/public.decorator';
import { Roles } from '../auth/roles.decorator';
import {
  EnterpriseListQueryDto,
  EnterpriseProfileDto,
  EnterpriseRegistrationDto,
  EnterpriseReviewDto,
} from './dto/enterprise.dto';
import { EnterpriseService } from './enterprise.service';
import type { RequestUser } from '../auth/auth.types';

/**
 * 企业注册认证与资料维护（T05 注册审核 + T08 资料维护）：
 * - POST /enterprise/licenses        营业执照上传（MinIO，公开——注册完成前无账号可登录）
 * - POST /enterprise/register        企业注册提交（写 users + enterprises，待审核）
 * - GET  /enterprise/me              企业端自查认证状态与资料（含执照预签名 URL）
 * - PATCH /enterprise/me             企业资料维护（T08 P21：行业/规模/联系人/电话/邮箱/简介可改，
 *                                    企业名称与统一社会信用代码只读）
 * - GET  /enterprise/admin           就业办审核列表（分页/按状态筛选）
 * - GET  /enterprise/admin/:id       企业详情（含营业执照预签名 URL）
 * - POST /enterprise/admin/:id/review 通过/驳回（驳回理由必填）
 */
@ApiTags('企业认证')
@Controller('enterprise')
@UseGuards(JwtRolesGuard)
export class EnterpriseController {
  constructor(private readonly enterpriseService: EnterpriseService) {}

  @Public()
  @Post('licenses')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
      required: ['file'],
    },
  })
  @ApiOperation({ summary: '营业执照上传（JPG/PNG/PDF，≤5MB），返回 MinIO 对象 Key' })
  async uploadLicense(@UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('请选择营业执照文件（字段名 file）');
    }
    return this.enterpriseService.uploadLicense(file);
  }

  @Public()
  @Post('register')
  @HttpCode(200)
  @ApiOperation({ summary: '企业注册（提交营业执照与企业信息，进入待审核）' })
  async register(@Body() dto: EnterpriseRegistrationDto) {
    return this.enterpriseService.register(dto);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: '当前企业账号的认证状态与资料（含营业执照预签名 URL，供 P21 预览）' })
  async getOwn(@CurrentUser() user: RequestUser | undefined) {
    if (!user) {
      throw new BadRequestException('未登录');
    }
    return this.enterpriseService.getOwn(user.id);
  }

  @Get('dashboard')
  @Roles('ENTERPRISE')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '企业工作台聚合数据（本企业岗位计数 + 收到投递统计 + 最近投递列表，P10 企业版）',
  })
  async dashboard(@CurrentUser() user: RequestUser | undefined) {
    if (!user) {
      throw new BadRequestException('未登录');
    }
    return this.enterpriseService.dashboardFor(user.id);
  }

  @Patch('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '企业资料维护（P21）：修改行业/规模/联系人/电话/邮箱/简介；企业名与信用代码不可改',
  })
  async updateOwn(@CurrentUser() user: RequestUser | undefined, @Body() dto: EnterpriseProfileDto) {
    if (!user) {
      throw new BadRequestException('未登录');
    }
    return this.enterpriseService.updateProfile(user.id, dto);
  }

  @Get('admin')
  @Roles('EMPLOYMENT_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: '企业审核列表（就业办，分页 + 状态筛选）' })
  async listForAdmin(@Query() query: EnterpriseListQueryDto) {
    return this.enterpriseService.listForAdmin(query);
  }

  @Get('admin/:id')
  @Roles('EMPLOYMENT_ADMIN')
  @ApiBearerAuth()
  @ApiOperation({ summary: '企业详情（就业办，含营业执照预签名访问 URL）' })
  async getDetailForAdmin(@Param('id', ParseUUIDPipe) id: string) {
    return this.enterpriseService.getDetailForAdmin(id);
  }

  @Post('admin/:id/review')
  @Roles('EMPLOYMENT_ADMIN')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: '企业审核：通过（激活）/ 驳回（理由必填）' })
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnterpriseReviewDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    if (!user) {
      throw new BadRequestException('未登录');
    }
    return this.enterpriseService.review(id, dto.result, dto.reason, {
      id: user.id,
      role: user.role,
      name: user.name,
    });
  }
}
