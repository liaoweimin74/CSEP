/**
 * F12-04 毕业学年自动开启匹配 · 判定规则（纯函数，无 I/O，便于单测）。
 *
 * 「毕业学年」判定口径（v1.1 F12-04 / F2-2a）：
 *  - 年级口径：培养阶段进入毕业阶段（大四 / 研三 / 博士，博士在读即毕业阶段）；
 *  - 年份口径：毕业年份落在当前学年对应的毕业批次——学年 9 月开学，
 *    学年起始年份 + 1 即本学年内毕业的届别（2025 学年毕业 2026 届，6 月离校）。
 *  两个口径任一命中即视为毕业学年（graduationYear 采集可能滞后于年级，取并集兜底）。
 */
import type { TrainingStage } from '@prisma/client';

/** 毕业阶段年级：大四 / 研三 / 博士 */
export const GRADUATING_STAGES: readonly TrainingStage[] = [
  'BACHELOR_4',
  'MASTER_3',
  'DOCTORATE',
] as const;

/** 学年起始月份（9 月开学） */
const ACADEMIC_YEAR_START_MONTH = 8; // getMonth() 从 0 计数，8 = 九月

/**
 * 当前学年的起始年份：9 月及以后为新学年的第一年，
 * 其余月份归入上一个学年（如 2026-06 属于 2025 学年）。
 */
export function currentAcademicYearStart(now: Date): number {
  const year = now.getFullYear();
  return now.getMonth() >= ACADEMIC_YEAR_START_MONTH ? year : year - 1;
}

/** 当前学年毕业的届别（学年起始年份 + 1：2025 学年毕业 2026 届） */
export function currentGraduationCohort(now: Date): number {
  return currentAcademicYearStart(now) + 1;
}

/** 毕业判定输入（students 表相关列） */
export interface GraduatingInput {
  gradeStage: TrainingStage;
  graduationYear: number;
}

/** 是否处于毕业学年：毕业阶段年级或毕业年份命中当前批次，任一命中即为真 */
export function isGraduating(input: GraduatingInput, now: Date): boolean {
  if (GRADUATING_STAGES.includes(input.gradeStage)) {
    return true;
  }
  return input.graduationYear === currentGraduationCohort(now);
}
