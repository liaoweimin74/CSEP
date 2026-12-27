import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/roles.decorator';
import { Public } from '../auth/public.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { RequestUser } from '../auth/auth.types';
import { JwtRolesGuard } from '../auth/jwt-roles.guard';
import { UseGuards } from '@nestjs/common';
import {
  RejectStudentDto,
  SendRegisterCodeDto,
  StudentRegisterDto,
  StudentReviewQueryDto,
  UpdateMatchEnabledDto,
} from './dto/student.dto';
import { StudentService } from './student.service';
import { GraduationMatchService } from './graduation-match.service';

@ApiTags('学生')
@Controller('students')
export class StudentController {
  constructor(
    private readonly studentService: StudentService,
    private readonly graduationMatch: GraduationMatchService,
  ) {}

  /** P02 第一步：发送校内邮箱验证码（公开接口，注册流程内调用） */
  @Public()
  @Post('register/code')
  @HttpCode(200)
  @ApiOperation({ summary: '发送学生注册邮箱验证码（校内邮箱，10 分钟有效，60 秒内不可重复发送）' })
  async sendRegisterCode(@Body() dto: SendRegisterCodeDto) {
    return this.studentService.sendRegisterCode(dto);
  }

  /** P02 第二步：提交注册 → 账号进入 PENDING_REVIEW 待就业办审核 */
  @Public()
  @Post('register')
  @HttpCode(201)
  @ApiOperation({
    summary: '学生注册认证（学号+校内邮箱验证码），提交后状态为待审核，就业办审核通过后方可登录',
  })
  async register(@Body() dto: StudentRegisterDto) {
    return this.studentService.register(dto);
  }

  /** P41：就业办学生审核列表（按状态筛选 + 关键字 + 分页） */
  @UseGuards(JwtRolesGuard)
  @Get('review/list')
  @ApiBearerAuth()
  @Roles('EMPLOYMENT_ADMIN')
  @ApiOperation({ summary: '就业办学生审核列表（按状态/关键字分页查询）' })
  async listForReview(@Query() query: StudentReviewQueryDto) {
    return this.studentService.listForReview(query);
  }

  /** P41：审核通过（PENDING_REVIEW → ACTIVE，账号激活可登录） */
  @UseGuards(JwtRolesGuard)
  @Post('review/:userId/approve')
  @HttpCode(200)
  @ApiBearerAuth()
  @Roles('EMPLOYMENT_ADMIN')
  @ApiOperation({ summary: '就业办审核通过学生认证（状态：待审核 → 正常）' })
  async approve(@Param('userId') userId: string, @CurrentUser() user: RequestUser | undefined) {
    if (!user) {
      return this.studentService.approveStudent(userId, { id: '', name: '系统' });
    }
    return this.studentService.approveStudent(userId, { id: user.id, name: user.name });
  }

  /** P41：审核驳回（PENDING_REVIEW → REJECTED，理由必填） */
  @UseGuards(JwtRolesGuard)
  @Post('review/:userId/reject')
  @HttpCode(200)
  @ApiBearerAuth()
  @Roles('EMPLOYMENT_ADMIN')
  @ApiOperation({ summary: '就业办驳回学生认证（需填写理由，学生修改后可重新提交）' })
  async reject(
    @Param('userId') userId: string,
    @Body() dto: RejectStudentDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    if (!user) {
      return this.studentService.rejectStudent(userId, dto.reason, { id: '', name: '系统' });
    }
    return this.studentService.rejectStudent(userId, dto.reason, { id: user.id, name: user.name });
  }

  // -------------------------------------------------------------------------
  // T17 企业双向匹配开关（API-4 / API-5 · F2-08 v1.1）
  // -------------------------------------------------------------------------

  /** P12：匹配开关状态（调用即触发毕业学年惰性兜底，SUG-3） */
  @UseGuards(JwtRolesGuard)
  @Get('me/match-status')
  @ApiBearerAuth()
  @Roles('STUDENT')
  @ApiOperation({
    summary: '读取当前学生企业双向匹配开关状态（毕业学年学生触发惰性自动开启；hint 仅关闭态返回）',
  })
  async getMatchStatus(@CurrentUser() user: RequestUser | undefined) {
    this.assertStudent(user);
    return this.graduationMatch.getMatchStatusForUser(user.id);
  }

  /** P12：手动开启/关闭匹配开关（可撤回；不改隐私档位，OP-2） */
  @UseGuards(JwtRolesGuard)
  @Put('me/match-enabled')
  @ApiBearerAuth()
  @Roles('STUDENT')
  @HttpCode(200)
  @ApiOperation({
    summary:
      '手动开启/关闭企业双向匹配（可随时撤回；不修改隐私档位；毕业学年内关闭会写本学年 opt-out 标记，不再自动重开）',
  })
  async updateMatchEnabled(
    @Body() dto: UpdateMatchEnabledDto,
    @CurrentUser() user: RequestUser | undefined,
  ) {
    this.assertStudent(user);
    return this.graduationMatch.updateMatchEnabledForUser(user.id, dto.matchEnabled);
  }

  /** 学生端点守卫共用：与 M1 assertUser 同口径（角色收窄由 @Roles + JwtRolesGuard 承担） */
  private assertStudent(user: RequestUser | undefined): asserts user is RequestUser & {
    id: string;
  } {
    if (!user?.id) {
      throw new BadRequestException('未登录或身份信息缺失');
    }
  }
}
