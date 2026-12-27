/**
 * T17 培养阶段/年级推断纯函数（OP-4 存量回填口径，设计 §1 定稿）。
 *
 * 按 degree + remaining = graduationYear - targetGraduationYear 推断：
 * - BACHELOR：remaining ≤ 0 → BACHELOR_4；1 → BACHELOR_3；2 → BACHELOR_2；其余 → BACHELOR_1
 * - MASTER：remaining ≤ 0 → MASTER_3；1 → MASTER_2；其余 → MASTER_1
 * - DOCTORATE → DOCTORATE
 * - ASSOCIATE（专科）无对应枚举：兜底 BACHELOR_1（RISK-8 / DECISION-5 待确认产品口径）
 *
 * 供 t17-backfill.ts 回填存量与单测共用（单一事实源）。
 */
import type { EducationLevel, TrainingStage } from '@prisma/client';

/** ASSOCIATE（专科）无对应培养阶段枚举的兜底值（DECISION-5） */
export const ASSOCIATE_FALLBACK: TrainingStage = 'BACHELOR_1';

/** 按 degree + remaining 推断培养阶段 */
export function inferGradeStage(
  degree: EducationLevel,
  graduationYear: number,
  targetGraduationYear: number,
): TrainingStage {
  const remaining = graduationYear - targetGraduationYear;
  switch (degree) {
    case 'BACHELOR':
      return remaining <= 0
        ? 'BACHELOR_4'
        : remaining === 1
          ? 'BACHELOR_3'
          : remaining === 2
            ? 'BACHELOR_2'
            : 'BACHELOR_1';
    case 'MASTER':
      return remaining <= 0 ? 'MASTER_3' : remaining === 1 ? 'MASTER_2' : 'MASTER_1';
    case 'DOCTORATE':
      return 'DOCTORATE';
    default:
      // ASSOCIATE（专科）等无对应枚举：兜底 BACHELOR_1 + 上层记日志（RISK-8 / DECISION-5）
      return ASSOCIATE_FALLBACK;
  }
}
