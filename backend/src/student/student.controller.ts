import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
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
} from './dto/student.dto';
import { StudentService } from './student.service';

@ApiTags('学生')
@Controller('students')
export class StudentController {
  constructor(private readonly studentService: StudentService) {}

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
}
