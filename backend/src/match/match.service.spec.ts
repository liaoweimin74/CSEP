/**
 * T11 MatchService 单元测试（Prisma 打桩，无真实数据库）：
 * - 权重读取：库中配置 / 未配置回退预设 / 配置损坏回退预设；
 * - 权重保存：总和=100% 校验（非法拒绝并拒绝落库）、小数换算落库、审计留痕；
 * - getActiveWeights：供 T13 匹配任务读取当前生效权重。
 */
import { BadRequestException } from '@nestjs/common';
import { MatchService, MATCH_WEIGHTS_CONFIG_KEY } from './match.service';
import { DEFAULT_WEIGHTS } from './match-engine';

function makePrismaMock() {
  return {
    systemConfig: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockImplementation(({ update }: { update: Record<string, unknown> }) =>
        Promise.resolve({
          key: MATCH_WEIGHTS_CONFIG_KEY,
          value: update.value,
          updatedAt: new Date('2026-12-22T10:00:00Z'),
        }),
      ),
    },
    auditLog: {
      create: jest.fn().mockResolvedValue({}),
    },
  };
}

const ADMIN = { id: 'u-admin', role: 'EMPLOYMENT_ADMIN', name: '王就业' };

const VALID_PERCENT = {
  skill: 30,
  educationMajor: 20,
  location: 15,
  salary: 15,
  directionSemantic: 12,
  experienceSemantic: 8,
};

describe('MatchService · 权重读取', () => {
  it('未配置时回退系统预设（source=default，presetKey=default）', async () => {
    const prisma = makePrismaMock();
    const service = new MatchService(prisma as never);
    const config = await service.getWeightConfig();

    expect(config.source).toBe('default');
    expect(config.weights).toEqual({
      skill: 30,
      educationMajor: 20,
      location: 15,
      salary: 15,
      directionSemantic: 12,
      experienceSemantic: 8,
    });
    expect(config.sums).toEqual({ rules: 80, semantic: 20, total: 100 });
    expect(config.presetKey).toBe('default');
    expect(config.updatedAt).toBeNull();
    expect(config.presets.length).toBeGreaterThanOrEqual(1);
  });

  it('库中配置存在时返回百分比口径与保存人信息', async () => {
    const prisma = makePrismaMock();
    prisma.systemConfig.findUnique.mockResolvedValue({
      key: MATCH_WEIGHTS_CONFIG_KEY,
      value: {
        skill: 0.4,
        educationMajor: 0.2,
        location: 0.15,
        salary: 0.15,
        directionSemantic: 0.07,
        experienceSemantic: 0.03,
      },
      updatedAt: new Date('2026-12-22T09:30:00Z'),
      updatedBy: { name: '王就业' },
    });
    const service = new MatchService(prisma as never);
    const config = await service.getWeightConfig();

    expect(config.source).toBe('stored');
    expect(config.weights.skill).toBe(40);
    expect(config.weights.directionSemantic).toBe(7);
    expect(config.sums).toEqual({ rules: 90, semantic: 10, total: 100 });
    expect(config.presetKey).toBe('skill_first');
    expect(config.updatedByName).toBe('王就业');
    expect(config.updatedAt).toBe('2026-12-22T09:30:00.000Z');
  });

  it('库中配置损坏（总和≠100%）时回退系统预设', async () => {
    const prisma = makePrismaMock();
    prisma.systemConfig.findUnique.mockResolvedValue({
      key: MATCH_WEIGHTS_CONFIG_KEY,
      // 总和 0.9 ≠ 1，视为损坏配置
      value: {
        skill: 0.8,
        educationMajor: 0.02,
        location: 0.02,
        salary: 0.02,
        directionSemantic: 0.02,
        experienceSemantic: 0.02,
      },
      updatedAt: new Date('2026-12-22T09:30:00Z'),
      updatedBy: { name: '王就业' },
    });
    const service = new MatchService(prisma as never);
    const config = await service.getWeightConfig();

    expect(config.source).toBe('default');
    expect(config.weights).toEqual({
      skill: 30,
      educationMajor: 20,
      location: 15,
      salary: 15,
      directionSemantic: 12,
      experienceSemantic: 8,
    });
  });
});

describe('MatchService · 权重保存', () => {
  it('合法权重：换算为小数落库并写审计（变更前后快照）', async () => {
    const prisma = makePrismaMock();
    // findUnique 动态读取 upsert 后的最新值（模拟真实库行为）
    let stored: { value: unknown } | null = { value: DEFAULT_WEIGHTS };
    prisma.systemConfig.findUnique.mockImplementation(() =>
      Promise.resolve({
        key: MATCH_WEIGHTS_CONFIG_KEY,
        ...(stored ?? { value: DEFAULT_WEIGHTS }),
        updatedAt: new Date('2026-12-22T10:00:00Z'),
        updatedBy: { name: '王就业' },
      }),
    );
    prisma.systemConfig.upsert.mockImplementation(({ update }: { update: { value: unknown } }) => {
      stored = { value: update.value };
      return Promise.resolve({ key: MATCH_WEIGHTS_CONFIG_KEY, value: update.value });
    });
    const service = new MatchService(prisma as never);
    const config = await service.updateWeights(
      {
        ...VALID_PERCENT,
        skill: 40,
        educationMajor: 20,
        location: 15,
        salary: 15,
        directionSemantic: 7,
        experienceSemantic: 3,
      },
      ADMIN,
    );

    expect(prisma.systemConfig.upsert).toHaveBeenCalledTimes(1);
    const upsertArg = prisma.systemConfig.upsert.mock.calls[0][0] as {
      where: { key: string };
      update: { value: Record<string, number>; updatedById: string };
      create: Record<string, unknown>;
    };
    expect(upsertArg.where.key).toBe(MATCH_WEIGHTS_CONFIG_KEY);
    expect(upsertArg.update.value).toEqual({
      skill: 0.4,
      educationMajor: 0.2,
      location: 0.15,
      salary: 0.15,
      directionSemantic: 0.07,
      experienceSemantic: 0.03,
    });
    expect(upsertArg.update.updatedById).toBe(ADMIN.id);

    expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
    const auditArg = prisma.auditLog.create.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(auditArg.data.action).toBe('match.weights.update');
    expect(auditArg.data.targetType).toBe('config');
    expect(auditArg.data.targetId).toBe(MATCH_WEIGHTS_CONFIG_KEY);
    expect(auditArg.data.actorName).toBe(ADMIN.name);

    expect(config.message).toContain('权重已保存');
    expect(config.weights.skill).toBe(40);
    expect(config.sums.total).toBe(100);
  });

  it('总和≠100% 时拒绝保存（400，不落库不写审计）', async () => {
    const prisma = makePrismaMock();
    const service = new MatchService(prisma as never);

    await expect(
      service.updateWeights({ ...VALID_PERCENT, skill: 20 }, ADMIN), // 总和 90
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.updateWeights({ ...VALID_PERCENT, skill: 105 } as never, ADMIN),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.systemConfig.upsert).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('错误信息包含当前总和便于页面提示', async () => {
    const prisma = makePrismaMock();
    const service = new MatchService(prisma as never);

    await expect(
      service.updateWeights({ ...VALID_PERCENT, experienceSemantic: 0 }, ADMIN), // 总和 92
    ).rejects.toThrow(/92%/);
  });
});

describe('MatchService · 当前生效权重（T13 预留）', () => {
  it('未配置时返回系统默认权重', async () => {
    const prisma = makePrismaMock();
    const service = new MatchService(prisma as never);
    await expect(service.getActiveWeights()).resolves.toEqual(DEFAULT_WEIGHTS);
  });

  it('已配置时返回库中小数权重', async () => {
    const prisma = makePrismaMock();
    prisma.systemConfig.findUnique.mockResolvedValue({
      key: MATCH_WEIGHTS_CONFIG_KEY,
      value: {
        skill: 0.5,
        educationMajor: 0.1,
        location: 0.1,
        salary: 0.1,
        directionSemantic: 0.15,
        experienceSemantic: 0.05,
      },
      updatedAt: new Date(),
      updatedBy: { name: '王就业' },
    });
    const service = new MatchService(prisma as never);
    await expect(service.getActiveWeights()).resolves.toEqual({
      skill: 0.5,
      educationMajor: 0.1,
      location: 0.1,
      salary: 0.1,
      directionSemantic: 0.15,
      experienceSemantic: 0.05,
    });
  });
});
