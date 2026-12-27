/**
 * T17 毕业学年自动开启 · 邮件投递器（OP-3 / DECISION-3 / RISK-3）。
 *
 * 复用既有 nodemailer + SMTP_HOST 配置（未配置时仅日志，与 T01 密码找回 mailer 同取舍）：
 * - 邮件事件行（notifications channel=EMAIL, deliveryStatus=PENDING, metadata.eventKey）
 *   由 GraduationMatchService 在事务内写库（必备账本，T20 网关接线前即持久化）；
 * - 本投递器仅在「事务提交后 + notifyEmail=true + SMTP 已配置」时尝试真实发送：
 *   成功更新 SENT + sentAt；失败/超时（10s）保留 PENDING 并记 errorMessage，
 *   不回滚开关与站内通知（TC-F-T17-015/027）；发送受 studentMatchMailConcurrency
 *   并发闸门约束（S-2，默认 4，避免一批同时开启打满 SMTP 连接）。
 * - T20 接线后按 metadata.eventKey 与通知偏好补发，无需返工。
 */
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { AppConfig } from '../config/app.config';
import { PrismaService } from '../prisma/prisma.service';

/** SMTP 实际发送超时（毫秒）：超时保留 PENDING 不阻断扫描 */
export const SMTP_TIMEOUT_MS = 10_000;

/** 邮件并发上限配置键与默认值（设计 §5「邮件并发 4」，S-2 并发闸门） */
export const STUDENT_MATCH_MAIL_CONCURRENCY_KEY = 'studentMatchMailConcurrency';
export const STUDENT_MATCH_MAIL_CONCURRENCY_DEFAULT = 4;

/** 邮件投递主题/正文（与设计 §3 通知字段表口径一致） */
export const AUTO_ENABLE_EMAIL_TITLE = '毕业学年匹配已自动开启';
export const AUTO_ENABLE_EMAIL_CONTENT =
  '你已进入毕业学年，企业双向匹配已自动开启，请登录学生就业平台完善简历资料。';

@Injectable()
export class StudentMatchMailer {
  private readonly logger = new Logger(StudentMatchMailer.name);
  private transporter: Transporter | null = null;

  /** S-2 并发闸门状态：在途发送数与 FIFO 唤醒闸（避免一批同时开启上百 SMTP 连接） */
  private mailInFlight = 0;
  private mailGate: Promise<void> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  /** SMTP 是否已配置（未配置时邮件事件行保留 PENDING + errorMessage） */
  get configured(): boolean {
    return (this.config.get<string>('smtpHost') ?? '').trim().length > 0;
  }

  /**
   * 事务提交后投递一条毕业学年自动开启邮件事件行（S-2：受 studentMatchMailConcurrency
   * 并发闸门约束，超出的投递排队等待）：
   * - SMTP 未配置 / 行已 SENT：直接返回（保留 PENDING 账本或已完成）；
   * - 发送成功：deliveryStatus=SENT + sentAt；
   * - 失败/超时：保留 PENDING 并记录 errorMessage（不抛错，由调用方计 emailPending 指标）。
   */
  async deliverAutoEnableEmail(input: {
    notificationId: string;
    to: string;
    now: Date;
  }): Promise<'SENT' | 'PENDING'> {
    return this.withMailConcurrency(() => this.deliverAutoEnableEmailNow(input));
  }

  /** 实际投递（闸门内执行） */
  private async deliverAutoEnableEmailNow(input: {
    notificationId: string;
    to: string;
    now: Date;
  }): Promise<'SENT' | 'PENDING'> {
    if (!this.configured) {
      return 'PENDING';
    }
    try {
      const transporter = this.getTransporter();
      await transporter.sendMail({
        from: this.config.get<string>('smtpFrom') ?? '学生就业平台',
        to: input.to,
        subject: AUTO_ENABLE_EMAIL_TITLE,
        text: AUTO_ENABLE_EMAIL_CONTENT,
      });
      await this.prisma.notification.update({
        where: { id: input.notificationId },
        data: { deliveryStatus: 'SENT', sentAt: input.now, errorMessage: null },
      });
      return 'SENT';
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.prisma.notification
        .update({
          where: { id: input.notificationId },
          data: { errorMessage: `邮件发送失败：${message}` },
        })
        .catch(() => undefined);
      this.logger.warn(
        `毕业学年自动开启邮件发送失败（notificationId=${input.notificationId}）：${message}`,
      );
      return 'PENDING';
    }
  }

  /**
   * S-2 并发闸门：在途发送达到 studentMatchMailConcurrency（默认 4）时排队等待，
   * 完成后 FIFO 唤醒下一个等待者。单事件循环内检查+计数原子，无需额外锁。
   */
  private async withMailConcurrency<T>(fn: () => Promise<T>): Promise<T> {
    const limit = Math.max(
      1,
      this.config.get<number>(STUDENT_MATCH_MAIL_CONCURRENCY_KEY) ??
        STUDENT_MATCH_MAIL_CONCURRENCY_DEFAULT,
    );
    while (this.mailInFlight >= limit) {
      await this.mailGate;
    }
    this.mailInFlight += 1;
    let release!: () => void;
    this.mailGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      return await fn();
    } finally {
      this.mailInFlight -= 1;
      release();
    }
  }

  /** 惰性构建 transporter（SMTP 配置变化在重启后生效；连接超时与 SMTP_TIMEOUT_MS 对齐） */
  private getTransporter(): Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: this.config.get<string>('smtpHost'),
        port: this.config.get<number>('smtpPort') ?? 587,
        secure: this.config.get<boolean>('smtpSecure') === true,
        auth:
          (this.config.get<string>('smtpUser') ?? '').length > 0
            ? {
                user: this.config.get<string>('smtpUser') ?? '',
                pass: this.config.get<string>('smtpPassword') ?? '',
              }
            : undefined,
        connectionTimeout: SMTP_TIMEOUT_MS,
        greetingTimeout: SMTP_TIMEOUT_MS,
        socketTimeout: SMTP_TIMEOUT_MS,
      });
    }
    return this.transporter;
  }
}

/** Prisma 输入值类型仅作类型引用（避免 lint unused） */
export type NotificationJsonValue = Prisma.InputJsonValue;
