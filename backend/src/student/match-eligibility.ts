/**
 * T17 匹配资格单一事实源（FR-7 / BR-2 / BR-3）。
 *
 * 学生参与企业双向匹配的三条件：账号 ACTIVE + 隐私「对企业可见」+ 匹配开关开启。
 * 处理器计算路径（match-processor.ts）、查询复核（match-query.service.ts）、
 * 企业侧过滤与清理判定共用本文件口径，禁止各处自行拼 WHERE 导致口径漂移。
 */
import type { Prisma } from '@prisma/client';

/** 三条件资格输入（处理器/查询行的最小形状） */
export interface StudentMatchEligibilityInput {
  privacyLevel: string;
  matchEnabled: boolean;
  user?: { status?: string | null } | null;
}

/** 学生是否可参与企业双向匹配（ACTIVE + VISIBLE_TO_ENTERPRISE + matchEnabled） */
export function isStudentMatchEligible(s: StudentMatchEligibilityInput): boolean {
  return (
    s.privacyLevel === 'VISIBLE_TO_ENTERPRISE' &&
    s.matchEnabled === true &&
    s.user?.status === 'ACTIVE'
  );
}

/**
 * T17 匹配开关关闭态提示文案（契约 v1.1 收敛：设计 §7 原文，唯一来源）。
 * match-status hint（关闭态）与 GET /match/me/jobs 未开启态 hint 共用；开启态一律 null。
 */
export const MATCH_STATUS_HINT_DISABLED = '进入毕业学年自动开启，可手动提前开启';

/** 企业侧/全量重算/清理的学生 WHERE 条件（与 isStudentMatchEligible 同口径） */
export function enterpriseMatchEligibleStudentWhere(): Prisma.StudentWhereInput {
  return {
    privacyLevel: 'VISIBLE_TO_ENTERPRISE',
    matchEnabled: true,
    user: { status: 'ACTIVE' },
  };
}
