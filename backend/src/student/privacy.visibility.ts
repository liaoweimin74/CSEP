import type { Prisma, PrivacyLevel } from '@prisma/client';

// ---------------------------------------------------------------------------
// 隐私可见性过滤逻辑（T07 / F2-2）
//
// 语义（需求规格说明书 F2-2 与 §6 异常分支口径一致）：
//  - VISIBLE_TO_ENTERPRISE：参与匹配并展示给企业；
//  - ADMIN_ONLY / PRIVATE：不参与匹配，不向企业展示（就业办仍可查看）。
//
// 匹配（T08 起）与企业侧学生展示一律通过本文件的过滤器取学生集合，
// 隐私档位实时读取 students.privacy_level，修改后下一次查询即生效（"实时重算"）。
// ---------------------------------------------------------------------------

/** 对企业可见（参与匹配与展示）的唯一档位 */
export const ENTERPRISE_VISIBLE_PRIVACY_LEVELS = ['VISIBLE_TO_ENTERPRISE'] as const;

/** 判定某隐私档位是否对企业可见（参与匹配 / 对企业展示） */
export function isEnterpriseVisible(level: PrivacyLevel | string): boolean {
  return (ENTERPRISE_VISIBLE_PRIVACY_LEVELS as readonly string[]).includes(level);
}

/** 学生侧可见性过滤条件：匹配与企业展示只取对企业可见的学生 */
export function enterpriseVisibleStudentWhere(): Prisma.StudentWhereInput {
  return { privacyLevel: { in: [...ENTERPRISE_VISIBLE_PRIVACY_LEVELS] } };
}

/** 从内存学生行列表中过滤出对企业可见的学生（如候选集已加载时的二次过滤） */
export function filterEnterpriseVisibleStudents<T extends { privacyLevel: PrivacyLevel | string }>(
  students: T[],
): T[] {
  return students.filter((s) => isEnterpriseVisible(s.privacyLevel));
}
