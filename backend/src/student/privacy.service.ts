import { Injectable, NotFoundException } from '@nestjs/common';
import type { PrivacyLevel } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MatchQueueService } from '../match/queue/match-queue.service';
import type { UpdateMarketingConsentDto, UpdatePrivacyLevelDto } from './dto/privacy.dto';

/** 隐私档位中文标签（与原型 P12 三档文案一致） */
export const PRIVACY_LEVEL_LABELS: Record<PrivacyLevel, string> = {
  VISIBLE_TO_ENTERPRISE: '对企业可见',
  ADMIN_ONLY: '仅就业办可见',
  PRIVATE: '完全隐私',
};

/**
 * 隐私设置视图（前端 P12 数据契约）。
 *
 * resumeInfoConsent 即"简历信息授权"状态：
 * 仅当隐私档位为 VISIBLE_TO_ENTERPRISE（明示授权）时为 true。
 * 撤回授权 = 档位切回 ADMIN_ONLY / PRIVATE，撤回后立即不参与匹配与展示。
 */
export interface PrivacyView {
  privacyLevel: PrivacyLevel;
  privacyLevelLabel: string;
  resumeInfoConsent: boolean;
  marketingOptIn: boolean;
  marketingOptInAt: string | null;
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifySms: boolean;
  updatedAt: string;
}

/**
 * PrivacyService：学生隐私设置（T07 / F2-2 / 原型 P12）。
 *
 * 三档档位保存与生效：
 *  - 档位实时落 students.privacy_level，匹配与企业展示按 privacy.visibility.ts
 *    的过滤器查询，因此修改后下一次匹配/展示即生效（无需额外同步）；
 *  - 数据授权与撤回：
 *    · 简历信息授权 = VISIBLE_TO_ENTERPRISE（grant / withdraw 显式入口，写审计）；
 *    · 营销类通知 = users.marketing_opt_in（需单独明示授权，可随时撤回，记授权时间）；
 *  - 档位变更通过 T13 触发钩子发 match.calculate 任务：授权后异步计算匹配结果，
 *    撤回/收紧后由处理器清理该学生的失配结果（立即退出匹配，F2-2）。
 */
@Injectable()
export class PrivacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matchQueue: MatchQueueService,
  ) {}

  /** 读取当前学生隐私设置（档位 + 数据授权状态 + 通知偏好） */
  async getMyPrivacy(userId: string): Promise<PrivacyView> {
    const { user, student } = await this.getOwnedStudentUser(userId);
    return this.toPrivacyView(user, student.privacyLevel, student.updatedAt);
  }

  /** 保存隐私档位（三档任一切换；每次保存写审计日志） */
  async updatePrivacyLevel(userId: string, dto: UpdatePrivacyLevelDto): Promise<PrivacyView> {
    const { user, student } = await this.getOwnedStudentUser(userId);
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.student.update({
        where: { id: student.id },
        data: { privacyLevel: dto.privacyLevel },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: 'STUDENT',
          actorName: user.name,
          action: 'privacy.level.update',
          targetType: 'student',
          targetId: student.id,
          result: 'SUCCESS',
          reason: `隐私档位调整为「${PRIVACY_LEVEL_LABELS[dto.privacyLevel]}」`,
          detail: { from: student.privacyLevel, to: dto.privacyLevel },
        },
      });
      return row;
    });
    this.matchQueue.enqueueStudentChanged(student.id, 'privacy.level.update');
    return this.toPrivacyView(user, updated.privacyLevel, updated.updatedAt);
  }

  /** 简历信息授权（明示授权）：档位 → 对企业可见，参与匹配并展示给企业 */
  async grantEnterpriseConsent(userId: string): Promise<PrivacyView> {
    const { user, student } = await this.getOwnedStudentUser(userId);
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.student.update({
        where: { id: student.id },
        data: { privacyLevel: 'VISIBLE_TO_ENTERPRISE' },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: 'STUDENT',
          actorName: user.name,
          action: 'privacy.consent.grant',
          targetType: 'student',
          targetId: student.id,
          result: 'SUCCESS',
          reason: '简历信息授权：同意向企业展示并参与匹配',
        },
      });
      return row;
    });
    this.matchQueue.enqueueStudentChanged(student.id, 'privacy.consent.grant');
    return this.toPrivacyView(user, updated.privacyLevel, updated.updatedAt);
  }

  /** 简历信息授权撤回：档位 → 仅就业办可见，立即退出匹配、停止对企业展示 */
  async withdrawEnterpriseConsent(userId: string): Promise<PrivacyView> {
    const { user, student } = await this.getOwnedStudentUser(userId);
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.student.update({
        where: { id: student.id },
        data: { privacyLevel: 'ADMIN_ONLY' },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: 'STUDENT',
          actorName: user.name,
          action: 'privacy.consent.withdraw',
          targetType: 'student',
          targetId: student.id,
          result: 'SUCCESS',
          reason: '撤回简历信息授权：退出匹配，不再向企业展示（就业办仍可查看）',
        },
      });
      return row;
    });
    // 撤回授权立即退出匹配：处理器按参与条件清理该学生的全部失配结果（F2-2）
    this.matchQueue.enqueueStudentChanged(student.id, 'privacy.consent.withdraw');
    return this.toPrivacyView(user, updated.privacyLevel, updated.updatedAt);
  }

  /** 营销类通知授权/撤回（需单独明示选择；撤回时清除授权时间） */
  async updateMarketingConsent(
    userId: string,
    dto: UpdateMarketingConsentDto,
  ): Promise<PrivacyView> {
    const { user, student } = await this.getOwnedStudentUser(userId);
    const updatedUser = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: user.id },
        data: {
          marketingOptIn: dto.marketingOptIn,
          marketingOptInAt: dto.marketingOptIn ? new Date() : null,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: 'STUDENT',
          actorName: user.name,
          action: dto.marketingOptIn ? 'privacy.marketing.grant' : 'privacy.marketing.withdraw',
          targetType: 'user',
          targetId: user.id,
          result: 'SUCCESS',
          reason: dto.marketingOptIn ? '同意营销类通知' : '撤回营销类通知授权',
        },
      });
      return row;
    });
    return this.toPrivacyView(updatedUser, student.privacyLevel, student.updatedAt);
  }

  // -------------------------------------------------------------------------

  /** 取当前登录学生的账号与隐私档位；账号非学生或无学生资料时拒绝 */
  private async getOwnedStudentUser(userId: string): Promise<{
    user: {
      id: string;
      name: string;
      marketingOptIn: boolean;
      marketingOptInAt: Date | null;
      notifyInApp: boolean;
      notifyEmail: boolean;
      notifySms: boolean;
    };
    student: { id: string; privacyLevel: PrivacyLevel; updatedAt: Date };
  }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        student: {
          select: { id: true, privacyLevel: true, updatedAt: true },
        },
      },
    });
    if (!user || user.role !== 'STUDENT' || !user.student) {
      throw new NotFoundException('当前账号没有学生隐私设置');
    }
    return { user, student: user.student };
  }

  private toPrivacyView(
    user: {
      marketingOptIn: boolean;
      marketingOptInAt: Date | null;
      notifyInApp: boolean;
      notifyEmail: boolean;
      notifySms: boolean;
    },
    privacyLevel: PrivacyLevel,
    updatedAt: Date,
  ): PrivacyView {
    return {
      privacyLevel,
      privacyLevelLabel: PRIVACY_LEVEL_LABELS[privacyLevel],
      resumeInfoConsent: privacyLevel === 'VISIBLE_TO_ENTERPRISE',
      marketingOptIn: user.marketingOptIn,
      marketingOptInAt: user.marketingOptInAt ? user.marketingOptInAt.toISOString() : null,
      notifyInApp: user.notifyInApp,
      notifyEmail: user.notifyEmail,
      notifySms: user.notifySms,
      updatedAt: updatedAt.toISOString(),
    };
  }
}
