/**
 * T17 学年判定纯函数（OP-1 单一事实源，SUG-4 配置约束）。
 *
 * 口径（G0 人类定稿）：学年 Y 为 9/1~次年 8/31，`Y = month >= startMonth ? year : year - 1`，
 * 毕业学年目标毕业年份 `target = Y + 1`；自动开启条件为 `graduationYear == target`。
 * 例：2026-07（含 2026-08-31 23:59 +08）→ Y=2025、target=2026（2026 届开启）；
 *     2026-09（含 2026-09-01 00:00 +08）→ Y=2026、target=2027（2027 届开启）。
 *
 * 用 `Intl.DateTimeFormat` 从 Date 提取配置时区下的年/月，避免服务器 UTC 与 UTC+8 跨日偏差。
 * 可注入时钟（now 由调用方传入），便于 T1 时间边界用例（TC-F-T17-006~008）。
 *
 * SUG-4 约束：`target = Y + 1` 仅在 startMonth=9 时具备「毕业学年」业务语义；
 * 非 9 月（如 TC-F-T17-008 的 startMonth=8）仅作为可配置性测试/区域日历运维配置，
 * 其 targetGraduationYear 为公式派生键，不代表经 PM 确认的新业务口径。
 */

/** 学年判定配置（默认：9 月开学、Asia/Shanghai，与 OP-1 定稿一致） */
export interface AcademicYearConfig {
  startMonth: number;
  timeZone: string;
}

export const DEFAULT_ACADEMIC_YEAR_CONFIG: AcademicYearConfig = {
  startMonth: 9,
  timeZone: 'Asia/Shanghai',
};

/** 学年计算结果：Y（startYear）与其目标毕业年份（startYear + 1） */
export interface AcademicYearParts {
  /** 学年起始年 Y（9/1 ~ 次年 8/31 中的前者） */
  startYear: number;
  /** 毕业学年目标毕业年份 Y + 1（自动开启判据 graduationYear == 该值） */
  targetGraduationYear: number;
  startMonth: number;
  timeZone: string;
}

/** 校验 startMonth 为 1~12 整数（启动校验，非法直接抛错 fail-fast） */
export function assertStartMonth(startMonth: number): void {
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new Error(`ACADEMIC_YEAR_START_MONTH 须为 1~12 整数，当前值：${startMonth}`);
  }
}

/** 校验时区为 Intl 可解析的 IANA 名称（非法抛 RangeError 原样上抛） */
export function assertTimeZone(timeZone: string): void {
  new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit' });
}

/** 合并配置（未传项回退默认值） */
export function mergeAcademicYearConfig(cfg?: Partial<AcademicYearConfig>): AcademicYearConfig {
  const startMonth = cfg?.startMonth ?? DEFAULT_ACADEMIC_YEAR_CONFIG.startMonth;
  const timeZone = cfg?.timeZone ?? DEFAULT_ACADEMIC_YEAR_CONFIG.timeZone;
  assertStartMonth(startMonth);
  assertTimeZone(timeZone);
  return { startMonth, timeZone };
}

/**
 * 计算给定时刻所处学年：`Y = month >= startMonth ? year : year - 1`，target = Y + 1。
 * 时区敏感：同一 Date 在配置时区下取年/月（如 UTC 2026-08-31T16:30Z 即 +08 2026-09-01 00:30）。
 */
export function getAcademicYearParts(
  now: Date,
  cfg?: Partial<AcademicYearConfig>,
): AcademicYearParts {
  const { startMonth, timeZone } = mergeAcademicYearConfig(cfg);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const startYear = month >= startMonth ? year : year - 1;
  return { startYear, targetGraduationYear: startYear + 1, startMonth, timeZone };
}

/** 学生毕业年份是否命中当前毕业学年（graduationYear == Y + 1，OP-1 自动开启判据） */
export function isGraduationAcademicYear(
  graduationYear: number,
  now: Date,
  cfg?: Partial<AcademicYearConfig>,
): boolean {
  return graduationYear === getAcademicYearParts(now, cfg).targetGraduationYear;
}
