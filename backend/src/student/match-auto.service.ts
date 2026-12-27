import { Injectable, Logger } from '@nestjs/common';
import type { TrainingStage } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MatchQueueService } from '../match/queue/match-queue.service';
import { MatchAutoNotificationService } from './match-auto-notification.service';
import { isGraduating } from './match-auto.rules';

/** 自动开启通知文案（F9 通知中心，站内） */
export const MATCH_AUTO_ENABLED_TITLE = '双向匹配已自动开启';

/** 单次自动开启的扫描分页大小（导出供测试构造跨页用例） */
export const SCAN_PAGE_SIZE = 500;

/** 自动开启扫描过滤条件：仅未开启匹配且非系统自动开启过的学生（重复触发幂等的关键） */
const AUTO_ENABLE_PENDING_WHERE = { matchEnabled: false, matchAutoEnabled: false } as const;

/** 单个学生的自动开启结果 */
export interface MatchAutoStudentOutcome {
  studentId: string;
  userId: string;
  /** true=本轮开启；false=已开启（并发下另一请求先完成） */
  enabled: boolean;
}

/** 一轮自动开启的执行摘要 */
export interface MatchAutoEnableResult {
  /** 扫描到的候选学生数（match_enabled=false 且 match_auto_enabled=false） */
  scanned: number;
  /** 本轮实际开启并通知的学生数 */
  enabled: number;
  /** 跳过的学生数（并发下已被开启 / 本轮开启失败，均不重复通知） */
  skipped: number;
}

/**
 * MatchAutoService（F12-04 毕业学年自动开启匹配）：
 *
 * 规则（v1.1 F12-04 / F2-2a）：培养阶段未到毕业学年的学生默认不参与企业双向匹配；
 * 进入毕业学年（毕业阶段年级或毕业年份到达，见 match-auto.rules.ts）由系统自动
 * 开启匹配开关并发站内通知（提醒完善资料），低年级学生可手动提前开启（F2-08）。
 *
 * 触发时机：MatchAutoSchedulerService 每日心跳调用（覆盖「毕业年份到达/学年更新」）；
 * runAutoEnable 亦可被管理侧手动触发或未来年级变更事件复用。
 *
 * 幂等：扫描仅取 match_enabled=false 且 match_auto_enabled=false 的学生；
 * 开启用 updateMany 带 match_enabled=false 条件防止并发重复开启（count=0 即跳过），
 * match_auto_enabled=true 落库后同一学生不会被再次自动开启（重复触发零副作用）。
 */
@Injectable()
export class MatchAutoService {
  private readonly logger = new Logger(MatchAutoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly matchQueue: MatchQueueService,
    private readonly notification: MatchAutoNotificationService,
  ) {}

  /**
   * 一轮毕业学年自动开启：扫描候选 → 逐个事务开启（开关 + 审计）→
   * 站内通知 + 触发该学生的匹配计算（复用 T13 队列钩子）。
   * 任何单学生的失败不中断本轮（记 warn，下轮心跳按幂等条件自动补）。
   */
  async autoEnableGraduatingStudents(now: Date = new Date()): Promise<MatchAutoEnableResult> {
    const result: MatchAutoEnableResult = { scanned: 0, enabled: 0, skipped: 0 };
    let cursor: string | undefined;

    // 分页扫描候选（未开启匹配且未被系统自动开启过的学生），逐页处理
    for (;;) {
      const candidates = await this.prisma.student.findMany({
        where: AUTO_ENABLE_PENDING_WHERE,
        select: { id: true, userId: true, gradeStage: true, graduationYear: true },
        orderBy: { id: 'asc' },
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        take: SCAN_PAGE_SIZE,
      });
      if (candidates.length === 0) break;
      result.scanned += candidates.length;
      cursor = candidates[candidates.length - 1].id;

      for (const student of candidates) {
        if (!isGraduating(student, now)) continue;
        const outcome = await this.autoEnableOne(student.id, now);
        if (outcome.enabled) {
          result.enabled += 1;
          this.notification
            .notifyMatchAutoEnabled({
              userId: outcome.userId,
              studentId: student.id,
              title: MATCH_AUTO_ENABLED_TITLE,
              content:
                '你已进入毕业学年，企业双向匹配已自动开启。建议尽快完善求职意向与简历，' +
                '以便获得更精准的岗位推荐。',
            })
            .catch(() => undefined); // 通知服务内部已静默告警
          // 开启后立即触发该学生的匹配计算（fire-and-forget，队列降级安全）
          this.matchQueue.enqueueStudentChanged(student.id, 'match.auto.enabled');
        } else {
          result.skipped += 1;
        }
      }
      if (candidates.length < SCAN_PAGE_SIZE) break;
    }

    if (result.enabled > 0) {
      this.logger.log(
        `[F12-04] 毕业学年自动开启匹配：本轮开启 ${result.enabled} 人` +
          `（扫描 ${result.scanned}，跳过 ${result.skipped}）`,
      );
    }
    return result;
  }

  /** 管理侧/测试入口：立即执行一轮（now 可注入） */
  async runAutoEnable(now: Date = new Date()): Promise<MatchAutoEnableResult> {
    return this.autoEnableGraduatingStudents(now);
  }

  /**
   * 单学生自动开启：条件更新（仍为 match_enabled=false 才生效，防并发重复）+
   * 审计留痕；开启后由调用方发通知与匹配触发。
   */
  private async autoEnableOne(studentId: string, now: Date): Promise<MatchAutoStudentOutcome> {
    try {
      const outcome = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.student.updateMany({
          where: { id: studentId, matchEnabled: false },
          data: {
            matchEnabled: true,
            matchAutoEnabled: true,
            matchEnabledAt: now,
          },
        });
        if (updated.count === 0) {
          return null; // 并发下已被开启：幂等跳过
        }
        const student = await tx.student.findUniqueOrThrow({
          where: { id: studentId },
          select: { id: true, userId: true, name: true, gradeStage: true, graduationYear: true },
        });
        await tx.auditLog.create({
          data: {
            // 系统自动任务：操作人为空（audit_logs.actor_id 语义，见 schema 注释）
            actorId: null,
            actorRole: null,
            actorName: '系统',
            action: 'match.auto.enable',
            targetType: 'student',
            targetId: student.id,
            result: 'SUCCESS',
            reason: '进入毕业学年，系统自动开启双向匹配（F12-04）',
            detail: {
              gradeStage: student.gradeStage as TrainingStage,
              graduationYear: student.graduationYear,
            },
          },
        });
        return student;
      });
      return outcome
        ? { studentId: outcome.id, userId: outcome.userId, enabled: true }
        : { studentId, userId: '', enabled: false };
    } catch (err) {
      this.logger.warn(
        `[F12-04] 自动开启匹配失败（studentId=${studentId}）：` +
          `${err instanceof Error ? err.message : String(err)}`,
      );
      return { studentId, userId: '', enabled: false };
    }
  }
}
