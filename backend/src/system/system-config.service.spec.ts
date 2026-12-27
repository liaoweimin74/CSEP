/**
 * F10-02 系统配置服务单元测试：
 * - 列表读取（非敏感明文 / 敏感掩码 / 未配置空值）；
 * - 保存：非敏感更新、敏感值加密落库、敏感项空值保持原值、首次保存校验；
 * - 保存写审计日志（不含明文/密文）。
 */
import { BadRequestException } from '@nestjs/common';
import { SystemConfigService } from './system-config.service';
import { decryptConfigValue, encryptConfigValue } from './system-config-crypto.util';

const actor = { id: 'admin-1', name: '系统管理员' };

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    key: 'mail.smtp.host',
    value: 'smtp.edu.cn',
    category: 'mail',
    description: 'SMTP 服务器地址',
    isSecret: false,
    updatedById: 'admin-1',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-27T00:00:00Z'),
    updatedBy: { name: '系统管理员' },
    ...overrides,
  };
}

describe('SystemConfigService（F10-02 系统配置）', () => {
  let service: SystemConfigService;
  let prisma: {
    systemConfig: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      upsert: jest.Mock;
    };
    auditLog: { create: jest.Mock };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      systemConfig: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        upsert: jest.fn(),
      },
      auditLog: { create: jest.fn(async () => ({})) },
    };
    service = new SystemConfigService(prisma as never);
  });

  describe('list 列表读取', () => {
    it('非敏感项返回原始值，敏感项返回掩码且不含明文', async () => {
      const secretPlain = 'smtp-password-123456';
      prisma.systemConfig.findMany.mockResolvedValue([
        makeRow(),
        makeRow({
          key: 'mail.smtp.password',
          value: encryptConfigValue(secretPlain),
          isSecret: true,
          description: 'SMTP 授权码',
        }),
        makeRow({ key: 'sms.gateway.key', value: null, isSecret: true, description: null }),
      ]);

      const { items } = await service.list({});

      expect(items).toHaveLength(3);
      expect(items[0].value).toBe('smtp.edu.cn');
      expect(items[0].hasValue).toBe(true);

      expect(items[1].isSecret).toBe(true);
      expect(items[1].value).toBe('****************3456');
      expect(JSON.stringify(items[1].value)).not.toContain(secretPlain);
      expect(items[1].hasValue).toBe(true);

      expect(items[2].value).toBeNull();
      expect(items[2].hasValue).toBe(false);
    });

    it('按分类筛选透传 where', async () => {
      prisma.systemConfig.findMany.mockResolvedValue([]);
      await service.list({ category: 'mail' });
      expect(prisma.systemConfig.findMany.mock.calls[0][0].where).toEqual({
        category: 'mail',
      });
    });
  });

  describe('upsert 保存', () => {
    it('非敏感项：更新为提交值并写审计日志', async () => {
      prisma.systemConfig.findUnique.mockResolvedValue(makeRow());
      prisma.systemConfig.upsert.mockResolvedValue(makeRow({ value: 'smtp.new.edu.cn' }));

      const item = await service.upsert('mail.smtp.host', { value: 'smtp.new.edu.cn' }, actor);

      expect(item.value).toBe('smtp.new.edu.cn');
      const upsertArg = prisma.systemConfig.upsert.mock.calls[0][0];
      expect(upsertArg.update.value).toBe('smtp.new.edu.cn');
      expect(upsertArg.update.updatedById).toBe('admin-1');

      const auditArg = prisma.auditLog.create.mock.calls[0][0];
      expect(auditArg.data.action).toBe('system.config.update');
      expect(auditArg.data.targetId).toBe('mail.smtp.host');
      expect(auditArg.data.detail.valueChanged).toBe(true);
      expect(JSON.stringify(auditArg.data)).not.toContain('smtp.new.edu.cn');
    });

    it('敏感项：新值加密落库（可解密还原），接口仅返回掩码', async () => {
      const plain = 'ai-gateway-secret-key';
      prisma.systemConfig.findUnique.mockResolvedValue(
        makeRow({
          key: 'ai.gateway.key',
          value: encryptConfigValue('old-key-0000'),
          isSecret: true,
        }),
      );
      prisma.systemConfig.upsert.mockImplementation(({ update }) =>
        Promise.resolve(makeRow({ key: 'ai.gateway.key', value: update.value, isSecret: true })),
      );

      const item = await service.upsert('ai.gateway.key', { value: plain }, actor);

      const stored = prisma.systemConfig.upsert.mock.calls[0][0].update.value as string;
      expect(stored).not.toContain(plain);
      expect(decryptConfigValue(stored)).toBe(plain);
      expect(item.value).toBe('*****************-key');
    });

    it('敏感项：未提交新值时保持原密文不变（掩码回传不误存）', async () => {
      const originalCipher = encryptConfigValue('keep-me-1234');
      prisma.systemConfig.findUnique.mockResolvedValue(
        makeRow({ key: 'sms.gateway.key', value: originalCipher, isSecret: true }),
      );
      prisma.systemConfig.upsert.mockImplementation(({ update }) =>
        Promise.resolve(makeRow({ key: 'sms.gateway.key', value: update.value, isSecret: true })),
      );

      await service.upsert('sms.gateway.key', { description: '更新说明' }, actor);

      expect(prisma.systemConfig.upsert.mock.calls[0][0].update.value).toBe(originalCipher);
    });

    it('敏感项首次保存未提供值时报错', async () => {
      prisma.systemConfig.findUnique.mockResolvedValue(null);
      await expect(service.upsert('sms.gateway.key', {}, actor)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('非敏感项首次保存未提供值时报错', async () => {
      prisma.systemConfig.findUnique.mockResolvedValue(null);
      await expect(service.upsert('mail.smtp.host', {}, actor)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('配置键格式不合法时报错且不落库', async () => {
      await expect(service.upsert('非法 键!', { value: 'x' }, actor)).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.systemConfig.upsert).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });
  });
});
