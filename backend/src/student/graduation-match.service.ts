/**
 * T17 毕业学年自动开启与匹配开关 · GraduationMatchService（状态机单一实现）。
 *
 * 状态机（设计 §3 / §「数据与状态」，每毕业目标学年 targetGraduationYear 维度）：
 * - S0 关闭且本学年无 eventKey：定时扫描/惰性兜底/回填 → CAS 开启 + 站内/邮件事件 + 审计；
 * - S1 已开启：手动关闭 → matchEnabled=false；毕业学年内写同 eventKey
 *   MANUAL_DISABLE_OPT_OUT 标记（查重→写标记→置 false 与审计同一 $transaction，
 *   原子；写入前查重，每学年至多 1 条，SUG-6）；
 * - S2 关闭且本学年 eventKey 已存在（自动开启后关闭/毕业学年内手动开启后关闭）：
 *   不重开、不新增通知（eventKey 查重拦截）；
 * - S3 低年级/非 ACTIVE/非对企业可见：仅学生手动提前开启（privacyHint 引导）；
 * - S4 手动提前开启后进入毕业学年且尚无 eventKey：CAS 补齐 matchAutoEnabled=true
 *   并写 eventKey + 通知恰一次。
 *
 * 幂等键（零 schema 变更）：notifications.metadata.eventKey =
 * `t17.graduation_auto_enable:<targetGraduationYear>`；站内/邮件/opt-out 共用同一键。
 * 事务顺序：① eventKey 查重 → ② Student 行 CAS（PostgreSQL 行锁串行化并发）→
 * ③ 同事务写通知/邮件事件/审计；SMTP 实际发送在事务提交后（§5）。
 *
 * 惰性兜底入口（OP-5 边界内，设计定稿三入口均已接线）：GET match-status、
 * GET /match/me/jobs（MatchQueryService 列表入口，B-1）、StudentService.approveStudent；
 * 与定时扫描并发也幂等（共用 eventKey + CAS）。
 */
import { Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';
import { MatchQueueService } from '../match/queue/match-queue.service';
import {
  getAcademicYearParts,
  isGraduationAcademicYear,
  mergeAcademicYearConfig,
  type AcademicYearConfig,
} from './academic-year';
import { MATCH_STATUS_HINT_DISABLED } from './match-eligibility';
import { StudentMatchMailer } from './student-match.mailer';

/** 单学生 DB 事务超时（毫秒）：复用 M1 withTimeout 口径 */
export const DB_TX_TIMEOUT_MS = 5000;

/** 幂等账本 eventKey 前缀（站内/邮件/opt-out 标记共用同一键） */
export const AUTO_ENABLE_EVENT_KEY_PREFIX = 't17.graduation_auto_enable:';

/** 毕业学年内手动关闭写入的 opt-out 触发标记（SUG-6 查重） */
export const MANUAL_DISABLE_OPT_OUT_TRIGGER = 'MANUAL_DISABLE_OPT_OUT';

/** match-status hint（matchEnabled=false 时的提示文案；开启态一律 null，契约 v1.1 收敛） */
export { MATCH_STATUS_HINT_DISABLED } from './match-eligibility';

/** 手动开启但非「对企业可见」时的隐私引导文案（OP-2，privacyHint 仅手动开启场景） */
export const MATCH_ENABLE_PRIVACY_HINT =
  '当前隐私档位非「对企业可见」，企业暂无法看到你；参与企业双向匹配需在隐私设置中切换为「对企业可见」';

/** 站内/邮件通知标题（通知表 title/content 均 NOT NULL，SUG-1） */
export const AUTO_ENABLE_NOTIFICATION_TITLE = '毕业学年匹配已自动开启';
/** 站内正文 */
export const AUTO_ENABLE_IN_APP_CONTENT =
  '你已进入毕业学年，企业双向匹配已自动开启，请尽快完善简历资料以提升匹配效果。';
/** 邮件正文（与 mailer 常量同源） */
export const AUTO_ENABLE_EMAIL_CONTENT =
  '你已进入毕业学年，企业双向匹配已自动开启，请登录学生就业平台完善简历资料。';
/** 毕业学年内手动关闭的 opt-out 站内标记文案 */
export const MANUAL_DISABLE_OPT_OUT_TITLE = '已关闭企业双向匹配';

/** API-4 匹配开关状态视图（契约 v1.1：hint 仅 matchEnabled=false 时有值） */
export interface MatchStatusView {
  gradeStage: string;
  graduationYear: number;
  privacyLevel: string;
  matchEnabled: boolean;
  matchAutoEnabled: boolean;
  matchEnabledAt: string | null;
  /** 当前学年起始年 Y（服务端按 OP-1 计算） */
  academicYear: number;
  /** 毕业学年目标毕业年份 Y + 1 */
  targetGraduationYear: number;
  hint: string | null;
}

/** API-5 手动开关响应（privacyHint 仅在 matchEnabled=true 且非对企业可见时返回） */
export interface MatchEnabledUpdateView {
  matchEnabled: boolean;
  matchAutoEnabled: boolean;
  matchEnabledAt: string | null;
  privacyHint?: string;
}

/** autoEnableForStudent 事务结果 */
export interface AutoEnableOutcome {
  enabled: boolean;
  reason: 'ENABLED' | 'ALREADY_DECIDED_THIS_ACADEMIC_YEAR' | 'NOT_ELIGIBLE_OR_ALREADY_ENABLED';
  /** 邮件事件行是否待真实投递（notifyEmail=true 且 SMTP 已配置） */
  emailPending: boolean;
}

@Injectable()
export class GraduationMatchService implements OnModuleInit {
  private readonly logger = new Logger(GraduationMatchService.name);
  private academicYearConfig: AcademicYearConfig = mergeAcademicYearConfig();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig>,
    private readonly matchQueue: MatchQueueService,
    private readonly mailer: StudentMatchMailer,
  ) {}

  /** 启动校验学年配置（SUG-4：1~12 整数 + 合法时区；非 9 月输出 WARN） */
  onModuleInit(): void {
    const cfg = mergeAcademicYearConfig({
      startMonth: this.config.get<number>('academicYearStartMonth'),
      timeZone: this.config.get<string>('academicYearTimezone'),
    });
    this.academicYearConfig = cfg;
    if (cfg.startMonth !== 9) {
      this.logger.warn(
        `ACADEMIC_YEAR_START_MONTH=${cfg.startMonth}（非 9）：targetGraduationYear 为公式派生键，` +
          '不代表经 PM 确认的「毕业学年」业务口径（SUG-4），上线前须 PM/Leader 确认',
      );
    }
  }

  /** 幂等账本键：t17.graduation_auto_enable:<targetGraduationYear> */
  eventKeyFor(targetGraduationYear: number): string {
    return `${AUTO_ENABLE_EVENT_KEY_PREFIX}${targetGraduationYear}`;
  }

  // -------------------------------------------------------------------------
  // API-4：GET /students/me/match-status（调用即触发惰性兜底）
  // -------------------------------------------------------------------------

  async getMatchStatusForUser(userId: string, now: Date = new Date()): Promise<MatchStatusView> {
    const { student } = await this.requireStudentUser(userId);

    // 惰性兜底：未决（未开启或未补齐自动标记）且处于毕业学年时尝试自动开启（幂等）
    if (!student.matchEnabled || !student.matchAutoEnabled) {
      const parts = getAcademicYearParts(now, this.academicYearConfig);
      if (student.graduationYear === parts.targetGraduationYear) {
        await this.autoEnableForStudent({
          userId,
          studentId: student.id,
          targetGraduationYear: parts.targetGraduationYear,
          now,
        }).catch((err: unknown) => {
          this.logger.warn(
            `match-status 惰性兜底失败（userId=${userId}）：${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        });
      }
    }

    const fresh = await this.prisma.student.findUnique({
      where: { id: student.id },
      select: {
        gradeStage: true,
        graduationYear: true,
        privacyLevel: true,
        matchEnabled: true,
        matchAutoEnabled: true,
        matchEnabledAt: true,
      },
    });
    if (!fresh) {
      throw new NotFoundException('学生档案不存在，请先完善学生认证资料');
    }

    const parts = getAcademicYearParts(now, this.academicYearConfig);
    return {
      gradeStage: fresh.gradeStage,
      graduationYear: fresh.graduationYear,
      privacyLevel: fresh.privacyLevel,
      matchEnabled: fresh.matchEnabled,
      matchAutoEnabled: fresh.matchAutoEnabled,
      matchEnabledAt: fresh.matchEnabledAt ? fresh.matchEnabledAt.toISOString() : null,
      academicYear: parts.startYear,
      targetGraduationYear: parts.targetGraduationYear,
      // hint 收敛（契约 v1.1）：仅关闭态有文案；开启态（含自动开启后）一律 null
      hint: fresh.matchEnabled ? null : MATCH_STATUS_HINT_DISABLED,
    };
  }

  // -------------------------------------------------------------------------
  // API-5：PUT /students/me/match-enabled（手动开启/关闭，OP-2 可撤回）
  // -------------------------------------------------------------------------

  async updateMatchEnabledForUser(
    userId: string,
    matchEnabled: boolean,
    now: Date = new Date(),
  ): Promise<MatchEnabledUpdateView> {
    const { user, student } = await this.requireStudentUser(userId);
    const parts = getAcademicYearParts(now, this.academicYearConfig);
    const targetGraduationYear = parts.targetGraduationYear;

    if (matchEnabled) {
      // 手动开启：不改隐私档位；matchEnabled=true 且重置 matchAutoEnabled=false——
      // 契约 v1.1 API-5 明文（手动开启后自动标记来源清零，进入毕业学年时由
      // 惰性兜底/定时扫描经 CAS 补齐 matchAutoEnabled=true，S4）。
      // S-3：开关写入与 manual_enable 审计收进同一 $transaction——审计失败整体回滚，
      // 不出现「开关已开但审计缺失」的不一致状态。
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.student.update({
          where: { id: student.id },
          data: { matchEnabled: true, matchAutoEnabled: false, matchEnabledAt: now },
          select: {
            privacyLevel: true,
            matchEnabled: true,
            matchAutoEnabled: true,
            matchEnabledAt: true,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorRole: 'STUDENT',
            actorName: user.name,
            action: 'student.match.manual_enable',
            targetType: 'student',
            targetId: student.id,
            result: 'SUCCESS',
            reason: '手动开启企业双向匹配',
            detail: { trigger: 'MANUAL' },
          },
        });
        return row;
      });
      this.matchQueue.enqueueStudentChanged(student.id, 'student.match.manual_enable');
      const privacyHint =
        updated.privacyLevel !== 'VISIBLE_TO_ENTERPRISE' ? MATCH_ENABLE_PRIVACY_HINT : undefined;
      return {
        matchEnabled: true,
        matchAutoEnabled: false,
        matchEnabledAt: now.toISOString(),
        ...(privacyHint ? { privacyHint } : {}),
      };
    }

    // 手动关闭（自动开启后的撤回同此路径）：不新增通知；毕业学年内写 opt-out 标记（S1）。
    // B-2：查重→写标记→置 false→审计全部在同一 $transaction 内（设计事务顺序）——
    // 标记写入失败即整体回滚，杜绝「开关已关但 opt-out 标记缺失 → 定时扫描/惰性兜底
    // eventKey 查重落空 → 违背用户意愿重新开启」的失效窗口。
    const inGraduationYear = isGraduationAcademicYear(
      student.graduationYear,
      now,
      this.academicYearConfig,
    );
    const eventKey = this.eventKeyFor(targetGraduationYear);
    await this.prisma.$transaction(async (tx) => {
      if (inGraduationYear) {
        // ① 查重 + ② 写 opt-out 标记（事务内，SUG-6 每学年至多 1 条）
        await this.writeOptOutMarker(tx, userId, targetGraduationYear, now);
      }
      // ③ 置 false + manual_disable 审计（同一事务）
      await tx.student.update({
        where: { id: student.id },
        data: { matchEnabled: false, matchAutoEnabled: false },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: 'STUDENT',
          actorName: user.name,
          action: 'student.match.manual_disable',
          targetType: 'student',
          targetId: student.id,
          result: 'SUCCESS',
          reason: '手动关闭企业双向匹配',
          detail: {
            trigger: 'MANUAL',
            ...(inGraduationYear ? { eventKey, graduationYear: targetGraduationYear } : {}),
          },
        },
      });
    });
    this.matchQueue.enqueueStudentChanged(student.id, 'student.match.manual_disable');
    return { matchEnabled: false, matchAutoEnabled: false, matchEnabledAt: null };
  }

  // -------------------------------------------------------------------------
  // 惰性兜底入口（approveStudent / match-status / match jobs 查询调用）
  // -------------------------------------------------------------------------

  /**
   * 审核通过/页面加载时的惰性兜底：仅「毕业学年 + 尚未决」的学生尝试自动开启。
   * 非 ACTIVE（兜底发生在 approveStudent 已置 ACTIVE 后）/ 非毕业学年直接跳过；
   * 与定时扫描并发安全（eventKey + CAS 幂等）。
   */
  async ensureAutoEnabledForUser(userId: string, now: Date = new Date()): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { student: true },
    });
    const student = user?.student;
    if (!user || user.status !== 'ACTIVE' || !student) {
      return;
    }
    if (student.matchEnabled && student.matchAutoEnabled) {
      return; // 已决：已开启且已带自动标记（S2/S4 完成态）
    }
    const targetGraduationYear = getAcademicYearParts(
      now,
      this.academicYearConfig,
    ).targetGraduationYear;
    if (student.graduationYear !== targetGraduationYear) {
      return; // 非毕业学年：不自动开启（gradeStage 不参与判据，OP-1）
    }
    await this.autoEnableForStudent({ userId, studentId: student.id, targetGraduationYear, now });
  }

  // -------------------------------------------------------------------------
  // 自动开启原子事务（定时扫描 / 惰性兜底 / 回填脚本共用）
  // -------------------------------------------------------------------------

  /**
   * 单学生原子自动开启（设计 §3 事务顺序，S4 兼容）：
   * ① 学年维度 eventKey 查重（含 MANUAL_DISABLE_OPT_OUT 标记 → 永不重开）；
   * ② Student 行 CAS：where matchAutoEnabled=false（S0 关闭→开启 / S4 手动已开→补齐标记）
   *    + graduationYear==target + 对企业可见 + ACTIVE；PostgreSQL 行锁串行化并发，
   *    败者重评 WHERE 后 count=0；
   * ③ 同事务写站内通知（尊重 notifyInApp）、邮件事件行（PENDING 账本）与审计；
   * 提交后 fire-and-forget 入队重算（稳定 jobId）+ 邮件真实投递（notifyEmail 且 SMTP 已配）。
   */
  async autoEnableForStudent(input: {
    userId: string;
    studentId: string;
    targetGraduationYear: number;
    now: Date;
    /** 背压/降级时跳过重算入队（调用方转 deferred 补偿，§5） */
    skipEnqueue?: boolean;
  }): Promise<AutoEnableOutcome> {
    const { userId, studentId, targetGraduationYear, now } = input;
    const eventKey = this.eventKeyFor(targetGraduationYear);
    const academicYear = targetGraduationYear - 1;
    const metadata = {
      eventKey,
      trigger: 'GRADUATION_YEAR',
      academicYear,
      graduationYear: targetGraduationYear,
      reminder: '完善资料',
    } as const;

    const outcome = await this.prisma.$transaction(
      async (tx) => {
        // ① 学年维度查重（必须早于 CAS）：已自动开启过或已写 opt-out 标记 → 永不重开
        const exists = await tx.notification.findFirst({
          where: {
            userId,
            type: 'SYSTEM',
            metadata: { path: ['eventKey'], equals: eventKey },
          },
          select: { id: true },
        });
        if (exists) {
          return {
            enabled: false,
            reason: 'ALREADY_DECIDED_THIS_ACADEMIC_YEAR' as const,
            emailPending: false,
            emailNotificationId: null,
          };
        }

        // ② Student 行 CAS（S0 开启 / S4 补齐标记，二者均以 matchAutoEnabled=false 翻转一次）
        const cas = await tx.student.updateMany({
          where: {
            id: studentId,
            matchAutoEnabled: false,
            graduationYear: targetGraduationYear,
            privacyLevel: 'VISIBLE_TO_ENTERPRISE',
            user: { status: 'ACTIVE' },
          },
          data: { matchEnabled: true, matchAutoEnabled: true, matchEnabledAt: now },
        });
        if (cas.count === 0) {
          return {
            enabled: false,
            reason: 'NOT_ELIGIBLE_OR_ALREADY_ENABLED' as const,
            emailPending: false,
            emailNotificationId: null,
          };
        }

        // ③ 同事务写通知事件与审计（SMTP 实际发送在事务提交后，见 §5）
        const userRow = await tx.user.findUnique({
          where: { id: userId },
          select: { notifyInApp: true, notifyEmail: true, email: true },
        });
        if (userRow?.notifyInApp) {
          await tx.notification.create({
            data: {
              userId,
              type: 'SYSTEM',
              channel: 'IN_APP',
              title: AUTO_ENABLE_NOTIFICATION_TITLE,
              content: AUTO_ENABLE_IN_APP_CONTENT,
              metadata: metadata as unknown as Prisma.InputJsonValue,
              deliveryStatus: 'SENT',
              sentAt: now,
            },
          });
        }
        // 邮件事件行（必备账本）：T20 接线前按 eventKey 持久化 PENDING
        const emailRow = await tx.notification.create({
          data: {
            userId,
            type: 'SYSTEM',
            channel: 'EMAIL',
            title: AUTO_ENABLE_NOTIFICATION_TITLE,
            content: AUTO_ENABLE_EMAIL_CONTENT,
            metadata: {
              ...metadata,
              ...(userRow?.notifyEmail ? {} : { suppressedByPreference: true }),
            } as unknown as Prisma.InputJsonValue,
            deliveryStatus: 'PENDING',
            ...(this.mailer.configured ? {} : { errorMessage: 'SMTP_HOST 未配置或 T20 未接入' }),
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: null,
            actorRole: null,
            action: 'student.match.auto_enable',
            targetType: 'student',
            targetId: studentId,
            result: 'SUCCESS',
            reason: `毕业学年自动开启匹配（target=${targetGraduationYear}）`,
            detail: {
              eventKey,
              trigger: 'GRADUATION_YEAR',
              academicYear,
              graduationYear: targetGraduationYear,
            } as unknown as Prisma.InputJsonValue,
          },
        });

        return {
          enabled: true,
          reason: 'ENABLED' as const,
          emailPending: userRow?.notifyEmail === true && this.mailer.configured,
          emailNotificationId: emailRow.id,
          emailTo: userRow?.email ?? null,
        };
      },
      { timeout: DB_TX_TIMEOUT_MS },
    );

    if (outcome.enabled) {
      // 事务提交后 fire-and-forget：重算入队（背压时调用方转 deferred）+ 邮件真实投递
      if (!input.skipEnqueue) {
        this.matchQueue.enqueueStudentChanged(studentId, 'student.match.auto_enable');
      }
      if (outcome.emailPending && outcome.emailNotificationId && outcome.emailTo) {
        void this.mailer
          .deliverAutoEnableEmail({
            notificationId: outcome.emailNotificationId,
            to: outcome.emailTo,
            now,
          })
          .catch(() => undefined);
      }
    }
    return { enabled: outcome.enabled, reason: outcome.reason, emailPending: outcome.emailPending };
  }

  // -------------------------------------------------------------------------
  // 内部工具
  // -------------------------------------------------------------------------

  /** users.id → 学生档案（API-4/5 错误口径：非学生/无档案 404，沿用 M1 文案） */
  private async requireStudentUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { student: true },
    });
    if (!user || user.role !== 'STUDENT' || !user.student) {
      throw new NotFoundException('学生档案不存在，请先完善学生认证资料');
    }
    return { user, student: user.student };
  }

  /**
   * 毕业学年内手动关闭的 opt-out 站内标记：写入前按 userId+eventKey+trigger 查重
   * （SUG-6 每学年至多 1 条）。B-2：在关闭事务内调用（查重→写标记→置 false 同事务原子）。
   */
  private async writeOptOutMarker(
    tx: Prisma.TransactionClient,
    userId: string,
    targetGraduationYear: number,
    now: Date,
  ): Promise<{ written: boolean }> {
    const eventKey = this.eventKeyFor(targetGraduationYear);
    const exists = await tx.notification.findFirst({
      where: {
        userId,
        type: 'SYSTEM',
        channel: 'IN_APP',
        AND: [
          { metadata: { path: ['eventKey'], equals: eventKey } },
          { metadata: { path: ['trigger'], equals: MANUAL_DISABLE_OPT_OUT_TRIGGER } },
        ],
      },
      select: { id: true },
    });
    if (exists) {
      return { written: false };
    }
    await tx.notification.create({
      data: {
        userId,
        type: 'SYSTEM',
        channel: 'IN_APP',
        title: MANUAL_DISABLE_OPT_OUT_TITLE,
        content: `你已关闭企业双向匹配，本毕业学年（${targetGraduationYear} 届）不再自动开启；如需参与可手动重新开启。`,
        metadata: {
          eventKey,
          trigger: MANUAL_DISABLE_OPT_OUT_TRIGGER,
          graduationYear: targetGraduationYear,
        } as unknown as Prisma.InputJsonValue,
        deliveryStatus: 'SENT',
        sentAt: now,
      },
    });
    return { written: true };
  }
}
