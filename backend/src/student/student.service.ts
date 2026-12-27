import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';
import { MatchQueueService } from '../match/queue/match-queue.service';
import { NotificationDispatchService } from '../notification/notification-dispatch.service';
import { GraduationMatchService } from './graduation-match.service';
import type { StudentRegisterDto } from './dto/student.dto';

/** 邮箱验证码有效期与发送间隔（秒） */
const CODE_TTL_SECONDS = 10 * 60;
const SEND_INTERVAL_SECONDS = 60;
const MAX_ATTEMPTS = 5;
/** bcrypt 轮数（与 T03 登录侧一致） */
const BCRYPT_ROUNDS = 10;

/** 就业办审核列表返回的学生条目 */
export interface StudentReviewItem {
  userId: string;
  studentId: string;
  studentNo: string;
  name: string;
  major: string;
  degree: string;
  enrollmentYear: number;
  graduationYear: number;
  email: string | null;
  status: string;
  rejectionReason: string | null;
  createdAt: string;
  reviewed: boolean;
}

export interface StudentReviewPage {
  total: number;
  page: number;
  pageSize: number;
  items: StudentReviewItem[];
}

/** 验证码记录（内存存储；Redis 迁移由 T13/运维任务接管，见类注释） */
interface CodeRecord {
  code: string;
  email: string;
  expiresAt: number;
  attempts: number;
  nextSendAt: number;
}

/**
 * StudentService：学生注册认证全流程（T04）。
 *
 * 职责：
 *  1. 校内邮箱验证码发送与校验（内存存储，10 分钟有效、60 秒间隔、5 次作废）；
 *  2. 学生注册：创建 PENDING_REVIEW 账号 + Student 记录（事务）；
 *  3. 就业办审核列表与通过/驳回（驳回理由落库，驳回后允许重新提交）。
 *
 * 已知取舍：验证码存进程内存，重启即失效且不支持多实例共享——
 * 演示与单机部署可用；接入 Redis 的存储适配器留待后续任务统一处理。
 */
@Injectable()
export class StudentService {
  private readonly logger = new Logger(StudentService.name);
  /** key: 学号小写 */
  private readonly codes = new Map<string, CodeRecord>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig>,
    private readonly matchQueue: MatchQueueService,
    private readonly notificationDispatch: NotificationDispatchService,
    private readonly graduationMatch: GraduationMatchService,
  ) {}

  /** 校内邮箱后缀（可配置；默认 .edu.cn） */
  private get campusEmailSuffix(): string {
    return (
      this.config.get<string>('campusEmailSuffix' as keyof AppConfig & string) ?? '.edu.cn'
    ).toLowerCase();
  }

  /**
   * 发送注册验证码：
   * - 学号未被注册、邮箱未被占用时才发送（不泄露占用详情）；
   * - 被驳回（REJECTED）的学生允许用同一学号重新走验证码流程（§8 审核驳回：允许修改后重新提交）；
   * - 同一学号 60 秒内只允许发送一次；
   * - 校内邮箱后缀由 CAMPUS_EMAIL_SUFFIX 配置（默认 .edu.cn）。
   */
  async sendRegisterCode(dto: { studentNo: string; email: string }): Promise<{ ok: true }> {
    const suffix = this.campusEmailSuffix;
    const email = dto.email.trim().toLowerCase();
    const studentNo = dto.studentNo.trim();

    if (!email.endsWith(suffix)) {
      throw new BadRequestException(`请使用校内邮箱（以 ${suffix} 结尾）`);
    }

    // REJECTED 的账号允许重新提交：占用校验放行，但邮箱必须与原账号一致
    const existingUser = await this.prisma.user.findUnique({
      where: { username: studentNo },
      include: { student: true },
    });
    if (existingUser && existingUser.role === 'STUDENT' && existingUser.status === 'REJECTED') {
      if (existingUser.email !== email) {
        throw new BadRequestException('该学号已存在认证记录，请使用注册时的校内邮箱');
      }
    } else {
      await this.assertStudentNoAndEmailFree(studentNo, email);
    }

    const key = studentNo.toLowerCase();
    const now = Date.now();
    const existing = this.codes.get(key);
    if (existing && existing.nextSendAt > now) {
      const wait = Math.ceil((existing.nextSendAt - now) / 1000);
      throw new BadRequestException(`验证码已发送，请 ${wait} 秒后再试`);
    }

    const code = this.generateCode();
    this.codes.set(key, {
      code,
      email,
      expiresAt: now + CODE_TTL_SECONDS * 1000,
      attempts: 0,
      nextSendAt: now + SEND_INTERVAL_SECONDS * 1000,
    });

    // 开发/演示环境不接真实 SMTP：验证码写入日志，由前端提示查看。
    // 生产接入校内 SMTP 网关时仅需替换 sendCode 里的实现（notify.gateway.email 配置见种子）。
    this.logger.log(`[注册验证码] 学号=${studentNo} 邮箱=${email} 验证码=${code}`);

    return { ok: true };
  }

  /** 学生注册：校验验证码后创建待审核账号与学生记录；驳回（REJECTED）学生重新提交时复用原账号 */
  async register(dto: StudentRegisterDto): Promise<{
    status: string;
    message: string;
    studentNo: string;
  }> {
    const studentNo = dto.studentNo.trim();
    const email = dto.email.trim().toLowerCase();

    const key = studentNo.toLowerCase();
    const record = this.codes.get(key);
    if (!record || record.expiresAt <= Date.now()) {
      throw new BadRequestException('验证码已过期，请重新获取');
    }
    if (record.email !== email) {
      throw new BadRequestException('验证码与邮箱不匹配，请重新获取');
    }
    if (record.attempts >= MAX_ATTEMPTS) {
      this.codes.delete(key);
      throw new BadRequestException('验证码错误次数过多，请重新获取');
    }

    if (dto.graduationYear <= dto.enrollmentYear) {
      throw new BadRequestException('毕业年份须晚于入学年份');
    }

    // REJECTED 重新提交：复用原账号回到待审核并更新资料；否则按新注册处理
    const existingUser = await this.prisma.user.findUnique({
      where: { username: studentNo },
      include: { student: true },
    });
    const isResubmit =
      !!existingUser &&
      existingUser.role === 'STUDENT' &&
      existingUser.status === 'REJECTED' &&
      existingUser.email === email;

    // 重新提交复用原账号，不做占用校验；新注册才校验学号/邮箱未被占用
    if (!isResubmit) {
      await this.assertStudentNoAndEmailFree(studentNo, email);
    }

    if (record.code !== dto.code.trim()) {
      await this.invalidate(key, record);
      throw new BadRequestException('验证码错误');
    }

    // 校验通过后立即作废，防止重放
    this.codes.delete(key);

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    if (isResubmit && existingUser) {
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.user.update({
          where: { id: existingUser.id },
          data: {
            passwordHash,
            name: dto.name.trim(),
            status: 'PENDING_REVIEW',
            rejectionReason: null,
          },
        });
        await tx.student.update({
          where: { userId: existingUser.id },
          data: {
            name: dto.name.trim(),
            major: dto.major.trim(),
            degree: dto.degree,
            gradeStage: dto.gradeStage,
            enrollmentYear: dto.enrollmentYear,
            graduationYear: dto.graduationYear,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: existingUser.id,
            actorRole: 'STUDENT',
            actorName: dto.name.trim(),
            action: 'student.register.resubmit',
            targetType: 'user',
            targetId: existingUser.id,
            result: 'SUCCESS',
            reason: '驳回后重新提交认证',
          },
        });
        return row;
      });
      this.logger.log(`[学生注册] 重新提交：学号=${studentNo}（userId=${updated.id}）已回到待审核`);
      return {
        status: 'PENDING_REVIEW',
        message: '重新提交成功，账号正在等待就业办再次审核，审核通过后即可登录',
        studentNo,
      };
    }

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          username: studentNo,
          passwordHash,
          role: 'STUDENT',
          status: 'PENDING_REVIEW',
          name: dto.name.trim(),
          email,
          emailVerifiedAt: new Date(),
        },
      });
      await tx.student.create({
        data: {
          userId: created.id,
          studentNo,
          name: dto.name.trim(),
          major: dto.major.trim(),
          degree: dto.degree,
          gradeStage: dto.gradeStage,
          enrollmentYear: dto.enrollmentYear,
          graduationYear: dto.graduationYear,
        },
      });
      return created;
    });

    this.logger.log(
      `[学生注册] 学号=${studentNo} 姓名=${dto.name} 已提交审核（userId=${user.id}）`,
    );

    return {
      status: 'PENDING_REVIEW',
      message: '注册成功，账号正在等待就业办审核，审核通过后即可登录',
      studentNo,
    };
  }

  /** 就业办审核列表：按状态筛选 + 关键字（学号/姓名/邮箱）+ 分页 */
  async listForReview(query: {
    status: string;
    keyword?: string;
    page: number;
    pageSize: number;
  }): Promise<StudentReviewPage> {
    const where = {
      role: 'STUDENT' as const,
      status: query.status as never,
      ...(query.keyword
        ? {
            OR: [
              { username: { contains: query.keyword, mode: 'insensitive' as const } },
              { name: { contains: query.keyword, mode: 'insensitive' as const } },
              { email: { contains: query.keyword, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { student: true },
      }),
    ]);

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: users.map((u) => ({
        userId: u.id,
        studentId: u.student?.id ?? '',
        studentNo: u.student?.studentNo ?? u.username,
        name: u.name,
        major: u.student?.major ?? '',
        degree: u.student?.degree ?? '',
        enrollmentYear: u.student?.enrollmentYear ?? 0,
        graduationYear: u.student?.graduationYear ?? 0,
        email: u.email,
        status: u.status,
        rejectionReason: u.rejectionReason,
        createdAt: u.createdAt.toISOString(),
        reviewed: u.status !== 'PENDING_REVIEW',
      })),
    };
  }

  /** 审核通过：PENDING_REVIEW（或驳回后重新提交）→ ACTIVE */
  async approveStudent(
    userId: string,
    reviewer: { id: string; name: string },
  ): Promise<{ id: string; status: string }> {
    const user = await this.getStudentUser(userId);

    if (user.status !== 'PENDING_REVIEW') {
      throw new BadRequestException('该学生不在待审核状态，无法审核');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: userId },
        data: { status: 'ACTIVE', rejectionReason: null },
      });
      await tx.auditLog.create({
        data: {
          actorId: reviewer.id,
          actorRole: 'EMPLOYMENT_ADMIN',
          actorName: reviewer.name,
          action: 'user.review.approve',
          targetType: 'user',
          targetId: userId,
          result: 'SUCCESS',
          reason: '学生认证审核通过',
        },
      });
      return row;
    });

    // T17 惰性兜底（SUG-3）：审核通过即时兜底毕业学年自动开启（eventKey + CAS 幂等，
    // 与下方 enqueueStudentChanged 共用稳定 jobId，即使均触发也合并为 1 个任务）
    await this.graduationMatch.ensureAutoEnabledForUser(userId).catch((err: unknown) => {
      // 兜底失败不阻断审核主流程：次日定时扫描 + 学生端 match-status 兜底补偿
      this.logger.warn(
        `审核通过后毕业学年自动开启兜底失败（userId=${userId}）：${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });

    // T13 触发钩子：审核通过即进入可参与匹配状态（若学生此前已授权企业可见，
    // 立即补算其匹配结果；未授权时处理器按参与条件清理/跳过，均幂等安全）
    if (user.student?.id) {
      this.matchQueue.enqueueStudentChanged(user.student.id, 'student.review.approve');
    }

    // 关键事件通知（F9-02/03）：审核结果叠加邮件 + 短信（按接收方偏好分发）
    await this.notificationDispatch.dispatch({
      userId,
      type: 'AUDIT',
      title: '学生认证审核通过',
      content: '你的学生认证已通过就业办审核，现在可以正常浏览岗位并投递简历。',
      link: '/student/dashboard',
      metadata: { event: 'STUDENT_REVIEW_APPROVED', reviewerId: reviewer.id },
    });

    this.logger.log(`[学生审核] 通过：userId=${userId}（审核人=${reviewer.name}）`);
    return { id: updated.id, status: updated.status };
  }

  /** 审核驳回：PENDING_REVIEW → REJECTED，理由落库（学生修改后可重新提交） */
  async rejectStudent(
    userId: string,
    reason: string,
    reviewer: { id: string; name: string },
  ): Promise<{ id: string; status: string }> {
    const user = await this.getStudentUser(userId);

    if (user.status !== 'PENDING_REVIEW') {
      throw new BadRequestException('该学生不在待审核状态，无法审核');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: userId },
        data: { status: 'REJECTED', rejectionReason: reason.trim() },
      });
      await tx.auditLog.create({
        data: {
          actorId: reviewer.id,
          actorRole: 'EMPLOYMENT_ADMIN',
          actorName: reviewer.name,
          action: 'user.review.reject',
          targetType: 'user',
          targetId: userId,
          result: 'REJECTED',
          reason: reason.trim(),
        },
      });
      return row;
    });

    // 关键事件通知（F9-02/03）：审核结果叠加邮件 + 短信（按接收方偏好分发）
    await this.notificationDispatch.dispatch({
      userId,
      type: 'AUDIT',
      title: '学生认证审核未通过',
      content: `你的学生认证未通过就业办审核：${reason.trim()}。请修改资料后重新提交。`,
      link: '/student/dashboard',
      metadata: { event: 'STUDENT_REVIEW_REJECTED', reason: reason.trim(), reviewerId: reviewer.id },
    });

    this.logger.log(`[学生审核] 驳回：userId=${userId} 理由=${reason.trim()}`);
    return { id: updated.id, status: updated.status };
  }

  // -------------------------------------------------------------------------

  /** 学号/邮箱占用校验：占用时抛 409（文案不区分哪一个被占用，防账号枚举） */
  private async assertStudentNoAndEmailFree(studentNo: string, email: string): Promise<void> {
    const [byNo, byEmail] = await Promise.all([
      this.prisma.user.findFirst({
        where: { role: 'STUDENT', student: { studentNo } },
      }),
      this.prisma.user.findUnique({ where: { email } }),
    ]);
    if (byNo || byEmail) {
      throw new ConflictException('该学号或邮箱已注册，请直接登录或联系就业办');
    }
    // username 全局唯一（学号即登录账号）：与其它角色账号冲突时同样拒绝
    const byUsername = await this.prisma.user.findUnique({ where: { username: studentNo } });
    if (byUsername) {
      throw new ConflictException('该学号或邮箱已注册，请直接登录或联系就业办');
    }
  }

  /** 取目标学生账号（角色必须为 STUDENT），不存在抛 404 */
  private async getStudentUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { student: true },
    });
    if (!user || user.role !== 'STUDENT' || !user.student) {
      throw new NotFoundException('学生账号不存在');
    }
    return user;
  }

  /** 验证码连续错误：累计 5 次后作废 */
  private async invalidate(key: string, record: CodeRecord): Promise<void> {
    record.attempts += 1;
    if (record.attempts >= MAX_ATTEMPTS) {
      this.codes.delete(key);
    }
  }

  /** 6 位数字验证码 */
  private generateCode(): string {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += Math.floor(Math.random() * 10).toString();
    }
    return code;
  }
}
