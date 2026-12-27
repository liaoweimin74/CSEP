/**
 * T17 培养阶段/年级推断单测（OP-4 回填口径，设计 §1 定稿；RISK-8 / DECISION-5）。
 */
import { inferGradeStage } from './grade-stage';

/** 回填目标学年（targetGraduationYear = 2027，即 2027 届为当前毕业学年） */
const TARGET = 2027;

describe('inferGradeStage（存量回填年级推断）', () => {
  it('BACHELOR：按 remaining = graduationYear - target 推断大一~大四', () => {
    expect(inferGradeStage('BACHELOR', 2027, TARGET)).toBe('BACHELOR_4'); // remaining ≤ 0（应届）
    expect(inferGradeStage('BACHELOR', 2028, TARGET)).toBe('BACHELOR_3'); // remaining = 1
    expect(inferGradeStage('BACHELOR', 2029, TARGET)).toBe('BACHELOR_2'); // remaining = 2
    expect(inferGradeStage('BACHELOR', 2030, TARGET)).toBe('BACHELOR_1'); // 其余
    expect(inferGradeStage('BACHELOR', 2025, TARGET)).toBe('BACHELOR_4'); // 历史数据超龄兜底
  });

  it('MASTER：remaining ≤ 0 → 研三；1 → 研二；其余 → 研一', () => {
    expect(inferGradeStage('MASTER', 2027, TARGET)).toBe('MASTER_3');
    expect(inferGradeStage('MASTER', 2028, TARGET)).toBe('MASTER_2');
    expect(inferGradeStage('MASTER', 2029, TARGET)).toBe('MASTER_1');
    expect(inferGradeStage('MASTER', 2030, TARGET)).toBe('MASTER_1');
  });

  it('DOCTORATE：直接映射博士', () => {
    expect(inferGradeStage('DOCTORATE', 2027, TARGET)).toBe('DOCTORATE');
    expect(inferGradeStage('DOCTORATE', 2031, TARGET)).toBe('DOCTORATE');
  });

  it('ASSOCIATE（专科）无对应枚举：兜底 BACHELOR_1（RISK-8 / DECISION-5，待确认产品口径）', () => {
    expect(inferGradeStage('ASSOCIATE', 2027, TARGET)).toBe('BACHELOR_1');
    expect(inferGradeStage('ASSOCIATE', 2028, TARGET)).toBe('BACHELOR_1');
  });
});
