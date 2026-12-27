import { NotFoundException } from '@nestjs/common';
import type { PrivacyLevel } from '@prisma/client';
import { PrivacyService } from './privacy.service';
import {
  enterpriseVisibleStudentWhere,
  filterEnterpriseVisibleStudents,
  isEnterpriseVisible,
} from './privacy.visibility';

/** 当前登录学生账号行（users 表附带学生隐私字段） */
function makeUserRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'u-1',
    role: 'STUDENT',
    status: 'ACTIVE',
    name: '张明',
    marketingOptIn: false,
    marketingOptInAt: null as Date | null,
    notifyInApp: true,
    notifyEmail: true,
    notifySms: false,
    student: {
      id: 'st-1',
      privacyLevel: 'ADMIN_ONLY' as PrivacyLevel,
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    },
    ...overrides,
  };
}

/** 模拟 PrismaService（仅用到 user/student/auditLog/$transaction；事务与顶层共享同一批 mock） */
function makePrismaMock(initialUser: Record<string, unknown>) {
  let user = initialUser;
  const studentUpdate = jest.fn(async (args: { data: Record<string, unknown> }) => {
    user.student = { ...(user.student as Record<string, unknown>), ...args.data };
    return user.student;
  });
  const userUpdate = jest.fn(async (args: { data: Record<string, unknown> }) => {
    user = { ...user, ...args.data };
    return user;
  });
  const auditCreate = jest.fn(async () => ({}));
  const prismaMock = {
    get current() {
      return user;
    },
    user: {
      findUnique: jest.fn(async () => user),
      update: userUpdate,
    },
    student: { update: studentUpdate },
    auditLog: { create: auditCreate },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        user: { update: userUpdate },
        student: { update: studentUpdate },
        auditLog: { create: auditCreate },
      };
      return fn(tx);
    }),
  };
  return prismaMock;
}

type PrismaMock = ReturnType<typeof makePrismaMock>;

// T13 触发钩子打桩：隐私档位变更 → match.calculate(STUDENT)
const matchQueueMock = {
  enqueueStudentChanged: jest.fn(),
};

function makeService(prisma: PrismaMock): PrivacyService {
  return new PrivacyService(prisma as unknown as never, matchQueueMock as never);
}

describe('PrivacyService（T07 学生隐私设置）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getMyPrivacy（读取隐私设置）', () => {
    it('返回档位、中文标签与授权状态（默认仅就业办可见 → 未授权）', async () => {
      const prisma = makePrismaMock(makeUserRow());
      const service = makeService(prisma);

      const view = await service.getMyPrivacy('u-1');
      expect(view.privacyLevel).toBe('ADMIN_ONLY');
      expect(view.privacyLevelLabel).toBe('仅就业办可见');
      expect(view.resumeInfoConsent).toBe(false);
      expect(view.marketingOptIn).toBe(false);
      expect(view.updatedAt).toBe('2026-01-01T00:00:00.000Z');
    });

    it('非学生账号访问被拒绝（404）', async () => {
      const prisma = makePrismaMock(makeUserRow());
      prisma.user.findUnique.mockResolvedValueOnce(
        makeUserRow({ id: 'u-2', role: 'ENTERPRISE', student: null }) as unknown as Record<
          string,
          unknown
        >,
      );
      const service = makeService(prisma);

      await expect(service.getMyPrivacy('u-2')).rejects.toThrow(NotFoundException);
    });
  });

  describe('updatePrivacyLevel（三档保存）', () => {
    it.each([
      ['VISIBLE_TO_ENTERPRISE', '对企业可见', true],
      ['ADMIN_ONLY', '仅就业办可见', false],
      ['PRIVATE', '完全隐私', false],
    ])('保存档位 %s → 标签「%s」、授权状态 %j，并写审计', async (level, label, consent) => {
      const prisma = makePrismaMock(makeUserRow());
      const service = makeService(prisma);

      const view = await service.updatePrivacyLevel('u-1', { privacyLevel: level as never });
      expect(view.privacyLevel).toBe(level);
      expect(view.privacyLevelLabel).toBe(label);
      expect(view.resumeInfoConsent).toBe(consent);
      expect(prisma.student.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { privacyLevel: level } }),
      );
      expect(prisma.auditLog.create).toHaveBeenCalled();
      // T13 触发钩子：档位变更 → 重算/清理该学生匹配结果
      expect(matchQueueMock.enqueueStudentChanged).toHaveBeenCalledWith(
        'st-1',
        'privacy.level.update',
      );
    });
  });

  describe('数据授权与撤回', () => {
    it('grantEnterpriseConsent：明示授权 → 对企业可见（参与匹配）', async () => {
      const prisma = makePrismaMock(makeUserRow());
      const service = makeService(prisma);

      const view = await service.grantEnterpriseConsent('u-1');
      expect(view.privacyLevel).toBe('VISIBLE_TO_ENTERPRISE');
      expect(view.resumeInfoConsent).toBe(true);
    });

    it('withdrawEnterpriseConsent：撤回 → 仅就业办可见（退出匹配、不对企业展示）', async () => {
      const prisma = makePrismaMock(
        makeUserRow({
          student: {
            id: 'st-1',
            privacyLevel: 'VISIBLE_TO_ENTERPRISE' as PrivacyLevel,
            updatedAt: new Date('2026-01-01T00:00:00Z'),
          },
        }),
      );
      const service = makeService(prisma);

      const view = await service.withdrawEnterpriseConsent('u-1');
      expect(view.privacyLevel).toBe('ADMIN_ONLY');
      expect(view.resumeInfoConsent).toBe(false);
      // T13 触发钩子：撤回授权立即退出匹配 → 处理器清理失配结果
      expect(matchQueueMock.enqueueStudentChanged).toHaveBeenCalledWith(
        'st-1',
        'privacy.consent.withdraw',
      );
    });

    it('updateMarketingConsent：授权记录时间，撤回清除时间', async () => {
      const prisma = makePrismaMock(makeUserRow());
      const service = makeService(prisma);

      const granted = await service.updateMarketingConsent('u-1', { marketingOptIn: true });
      expect(granted.marketingOptIn).toBe(true);
      expect(granted.marketingOptInAt).not.toBeNull();

      const withdrawn = await service.updateMarketingConsent('u-1', { marketingOptIn: false });
      expect(withdrawn.marketingOptIn).toBe(false);
      expect(withdrawn.marketingOptInAt).toBeNull();
    });
  });
});

describe('隐私可见性过滤逻辑（匹配与企业展示共用）', () => {
  it('仅 VISIBLE_TO_ENTERPRISE 对企业可见', () => {
    expect(isEnterpriseVisible('VISIBLE_TO_ENTERPRISE')).toBe(true);
    expect(isEnterpriseVisible('ADMIN_ONLY')).toBe(false);
    expect(isEnterpriseVisible('PRIVATE')).toBe(false);
  });

  it('企业侧学生查询条件只包含对企业可见的档位', () => {
    expect(enterpriseVisibleStudentWhere()).toEqual({
      privacyLevel: { in: ['VISIBLE_TO_ENTERPRISE'] },
    });
  });

  it('内存列表过滤：仅保留企业可见学生', () => {
    const rows = [
      { id: 'a', privacyLevel: 'VISIBLE_TO_ENTERPRISE' },
      { id: 'b', privacyLevel: 'ADMIN_ONLY' },
      { id: 'c', privacyLevel: 'PRIVATE' },
    ];
    const visible = filterEnterpriseVisibleStudents(rows);
    expect(visible.map((r) => r.id)).toEqual(['a']);
  });
});
