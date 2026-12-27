/**
 * T17 学年判定纯函数单测（OP-1 / BR-3 / SUG-4；TC-F-T17-006~008 时间边界）。
 *
 * 口径：学年 Y 为 9/1~次年 8/31；targetGraduationYear = Y + 1；
 * 时区敏感（同一 Date 在 UTC 与 UTC+8 跨日取值不同）。
 */
import {
  assertStartMonth,
  DEFAULT_ACADEMIC_YEAR_CONFIG,
  getAcademicYearParts,
  isGraduationAcademicYear,
} from './academic-year';

describe('getAcademicYearParts（学年判定）', () => {
  it('默认配置为 9 月开学 + Asia/Shanghai（OP-1 定稿）', () => {
    expect(DEFAULT_ACADEMIC_YEAR_CONFIG).toEqual({ startMonth: 9, timeZone: 'Asia/Shanghai' });
  });

  it('毕业学年上学期（9~12 月）：target = 次年（2026-09 → target 2027）', () => {
    const parts = getAcademicYearParts(new Date('2026-09-15T02:00:00Z'));
    expect(parts.startYear).toBe(2026);
    expect(parts.targetGraduationYear).toBe(2027);
  });

  it('毕业学年下学期（1~8 月）：target = 当年（2026-07 → target 2026，2026 届开启）', () => {
    const parts = getAcademicYearParts(new Date('2026-07-01T02:00:00Z'));
    expect(parts.startYear).toBe(2025);
    expect(parts.targetGraduationYear).toBe(2026);
  });

  it('8 月最后一天仍属上一学年（含 8/31 全天）', () => {
    const parts = getAcademicYearParts(new Date('2026-08-31T15:59:00Z')); // +08 = 2026-08-31 23:59
    expect(parts.startYear).toBe(2025);
    expect(parts.targetGraduationYear).toBe(2026);
  });

  it('时区敏感：UTC 2026-08-31T16:30Z 即 UTC+8 2026-09-01 → 换入新学年（TC-F-T17-006）', () => {
    const parts = getAcademicYearParts(new Date('2026-08-31T16:30:00Z'));
    expect(parts.startYear).toBe(2026);
    expect(parts.targetGraduationYear).toBe(2027);
  });

  it('9/1 00:00（+08）起进入新学年（TC-F-T17-007）', () => {
    const parts = getAcademicYearParts(new Date('2026-08-31T16:00:01Z')); // +08 = 2026-09-01 00:00:01
    expect(parts.targetGraduationYear).toBe(2027);
  });

  it('可配置学年起始月（SUG-4：非 9 月仅测试/运维配置，target 为公式派生键）', () => {
    const parts = getAcademicYearParts(new Date('2026-08-20T00:00:00Z'), { startMonth: 8 });
    expect(parts.startYear).toBe(2026);
    expect(parts.targetGraduationYear).toBe(2027);
  });

  it('isGraduationAcademicYear：graduationYear == target 判定（自动开启唯一判据）', () => {
    expect(isGraduationAcademicYear(2027, new Date('2026-10-01T00:00:00Z'))).toBe(true);
    expect(isGraduationAcademicYear(2026, new Date('2026-10-01T00:00:00Z'))).toBe(false);
    // 跨学年换键：固定毕业年份不再命中（REV-1 跨学年语义）
    expect(isGraduationAcademicYear(2027, new Date('2027-10-01T00:00:00Z'))).toBe(false);
  });

  it('assertStartMonth：非法起始月 fail-fast', () => {
    expect(() => assertStartMonth(0)).toThrow(/1~12/);
    expect(() => assertStartMonth(13)).toThrow(/1~12/);
    expect(() => assertStartMonth(9.5)).toThrow(/1~12/);
    expect(() => assertStartMonth(9)).not.toThrow();
  });
});
