/**
 * T17 匹配资格单一事实源单测（FR-7 / BR-2 / BR-3）。
 *
 * 三条件：账号 ACTIVE + 隐私「对企业可见」+ 匹配开关开启（matchEnabled）。
 * 处理器计算路径、查询复核与企业侧过滤共用本文件口径。
 */
import { enterpriseMatchEligibleStudentWhere, isStudentMatchEligible } from './match-eligibility';

describe('isStudentMatchEligible（三条件资格判定）', () => {
  it('三条件全满足 → 可参与匹配', () => {
    expect(
      isStudentMatchEligible({
        privacyLevel: 'VISIBLE_TO_ENTERPRISE',
        matchEnabled: true,
        user: { status: 'ACTIVE' },
      }),
    ).toBe(true);
  });

  it('匹配开关关闭（低年级默认）→ 不参与匹配（F2-08）', () => {
    expect(
      isStudentMatchEligible({
        privacyLevel: 'VISIBLE_TO_ENTERPRISE',
        matchEnabled: false,
        user: { status: 'ACTIVE' },
      }),
    ).toBe(false);
  });

  it('隐私非「对企业可见」→ 不参与匹配（F2-2）', () => {
    expect(
      isStudentMatchEligible({
        privacyLevel: 'ADMIN_ONLY',
        matchEnabled: true,
        user: { status: 'ACTIVE' },
      }),
    ).toBe(false);
    expect(
      isStudentMatchEligible({
        privacyLevel: 'PRIVATE',
        matchEnabled: true,
        user: { status: 'ACTIVE' },
      }),
    ).toBe(false);
  });

  it('账号非 ACTIVE → 不参与匹配', () => {
    expect(
      isStudentMatchEligible({
        privacyLevel: 'VISIBLE_TO_ENTERPRISE',
        matchEnabled: true,
        user: { status: 'PENDING_REVIEW' },
      }),
    ).toBe(false);
    expect(
      isStudentMatchEligible({
        privacyLevel: 'VISIBLE_TO_ENTERPRISE',
        matchEnabled: true,
        user: null,
      }),
    ).toBe(false);
  });
});

describe('enterpriseMatchEligibleStudentWhere（WHERE 同口径）', () => {
  it('与 isStudentMatchEligible 三条件一致（企业侧过滤 + 全量重算共用）', () => {
    expect(enterpriseMatchEligibleStudentWhere()).toEqual({
      privacyLevel: 'VISIBLE_TO_ENTERPRISE',
      matchEnabled: true,
      user: { status: 'ACTIVE' },
    });
  });
});
