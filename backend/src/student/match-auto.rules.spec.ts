import {
  currentAcademicYearStart,
  currentGraduationCohort,
  isGraduating,
} from './match-auto.rules';

describe('match-auto.rules（F12-04 毕业学年判定）', () => {
  it('学年边界：9 月起为新学年，8 月及以前归上一学年', () => {
    expect(currentAcademicYearStart(new Date('2026-09-01T00:00:00+08:00'))).toBe(2026);
    expect(currentAcademicYearStart(new Date('2026-08-31T23:59:59+08:00'))).toBe(2025);
    expect(currentAcademicYearStart(new Date('2026-06-01T00:00:00+08:00'))).toBe(2025);
    expect(currentAcademicYearStart(new Date('2026-01-01T00:00:00+08:00'))).toBe(2025);
  });

  it('当前毕业批次 = 学年起始年份 + 1（2025 学年毕业 2026 届）', () => {
    expect(currentGraduationCohort(new Date('2026-06-01T00:00:00+08:00'))).toBe(2026);
    expect(currentGraduationCohort(new Date('2026-09-01T00:00:00+08:00'))).toBe(2027);
  });

  it('毕业阶段年级（大四 / 研三 / 博士）→ 毕业学年', () => {
    const now = new Date('2026-06-01T00:00:00+08:00');
    expect(isGraduating({ gradeStage: 'BACHELOR_4', graduationYear: 2030 }, now)).toBe(true);
    expect(isGraduating({ gradeStage: 'MASTER_3', graduationYear: 2030 }, now)).toBe(true);
    expect(isGraduating({ gradeStage: 'DOCTORATE', graduationYear: 2030 }, now)).toBe(true);
  });

  it('非毕业阶段但毕业年份命中当前批次 → 毕业学年（年份口径兜底）', () => {
    const now = new Date('2026-06-01T00:00:00+08:00');
    expect(isGraduating({ gradeStage: 'BACHELOR_3', graduationYear: 2026 }, now)).toBe(true);
  });

  it('非毕业年级且毕业年份未到 → 非毕业学年', () => {
    const now = new Date('2026-06-01T00:00:00+08:00');
    expect(isGraduating({ gradeStage: 'BACHELOR_1', graduationYear: 2030 }, now)).toBe(false);
    expect(isGraduating({ gradeStage: 'BACHELOR_3', graduationYear: 2027 }, now)).toBe(false);
    expect(isGraduating({ gradeStage: 'MASTER_1', graduationYear: 2029 }, now)).toBe(false);
  });

  it('学年更替后毕业批次随之切换（9 月起毕业 2027 届）', () => {
    expect(
      isGraduating(
        { gradeStage: 'BACHELOR_1', graduationYear: 2026 },
        new Date('2026-09-01T00:00:00+08:00'),
      ),
    ).toBe(false);
    expect(
      isGraduating(
        { gradeStage: 'BACHELOR_1', graduationYear: 2027 },
        new Date('2026-09-01T00:00:00+08:00'),
      ),
    ).toBe(true);
  });
});
