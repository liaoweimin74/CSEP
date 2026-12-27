import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { AccountStatus, Enterprise, User } from '@prisma/client';
import { EnterpriseService } from './enterprise.service';
import type { MinioStorageService } from './minio-storage.service';

jest.mock('bcryptjs', () => ({
  hash: jest.fn(async () => 'hashed-pwd'),
  compare: jest.fn(async () => true),
}));

function makePrismaMock() {
  return {
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      delete: jest.fn().mockResolvedValue({}),
      update: jest.fn(),
    },
    enterprise: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    auditLog: {
      create: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn(),
  };
}

function makeStorageMock() {
  return {
    putObject: jest.fn().mockResolvedValue(undefined),
    presignedGetUrl: jest.fn().mockResolvedValue('https://minio.example.com/signed-url'),
  };
}

function makeEnterprise(overrides: Partial<Enterprise> = {}): Enterprise {
  return {
    id: 'e-1',
    userId: 'u-1',
    name: '星辰科技有限公司',
    unifiedSocialCreditCode: '91110108MA00XXXX1A',
    industry: '互联网/信息技术',
    scale: 'SIZE_100_500',
    contactName: '陈HR',
    contactPhone: '010-88886666',
    description: null,
    website: null,
    businessLicenseKey: 'licenses/00000000-0000-4000-8000-000000000000.png',
    businessLicenseName: 'license.png',
    businessLicenseMimeType: 'image/png',
    businessLicenseUploadedAt: new Date('2026-01-01'),
    status: 'PENDING_REVIEW',
    rejectionReason: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  } as Enterprise;
}

const admin = { id: 'a-1', role: 'EMPLOYMENT_ADMIN', name: '就业办管理员' };

describe('EnterpriseService', () => {
  let service: EnterpriseService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let storage: ReturnType<typeof makeStorageMock>;

  const validDto = {
    username: 'new-corp',
    password: 'Passw0rd!',
    name: '测试科技有限公司',
    unifiedSocialCreditCode: '91110108MA00XXXX9Z',
    industry: '互联网/信息技术',
    scale: 'SIZE_100_500' as const,
    contactName: '王经理',
    contactPhone: '010-12345678',
    email: 'hr@test-corp.example.com',
    license: {
      objectKey: 'licenses/00000000-0000-4000-8000-000000000009.pdf',
      fileName: 'license.pdf',
      mimeType: 'application/pdf',
      size: 1024,
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = makePrismaMock();
    storage = makeStorageMock();
    // F9-02/03 关键事件分发打桩：审核结果 → dispatch（邮件/短信按偏好）
    const notificationDispatch = { dispatch: jest.fn().mockResolvedValue(undefined) };
    service = new EnterpriseService(prisma as never, storage as unknown as MinioStorageService, notificationDispatch as unknown as never);
    // 注册主流程默认成功路径
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.enterprise.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(({ data }: { data: { id?: string } }) =>
      Promise.resolve({ id: 'u-new', ...data }),
    );
    prisma.enterprise.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: 'e-new', ...data } as unknown as Enterprise),
    );
  });

  describe('register（企业注册提交待审核）', () => {
    it('提交成功：创建 PENDING_REVIEW 账号与企业记录，并写审计日志', async () => {
      const result = await service.register(validDto);

      expect(result.status).toBe('PENDING_REVIEW');
      expect(prisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            username: 'new-corp',
            role: 'ENTERPRISE',
            status: 'PENDING_REVIEW',
            name: '王经理',
          }),
        }),
      );
      expect(prisma.enterprise.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: '测试科技有限公司',
            status: 'PENDING_REVIEW',
            businessLicenseKey: validDto.license.objectKey,
          }),
        }),
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'enterprise.register' }),
        }),
      );
    });

    it('账号已存在时返回 409', async () => {
      prisma.user.findUnique.mockResolvedValueOnce({ id: 'u-exist' });
      await expect(service.register(validDto)).rejects.toThrow(ConflictException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('企业名重复时返回 409', async () => {
      prisma.enterprise.findUnique.mockImplementation((args: { where: { name?: string } }) =>
        args.where.name ? Promise.resolve({ id: 'e-exist' }) : Promise.resolve(null),
      );
      await expect(service.register(validDto)).rejects.toThrow(/企业名称已注册/);
    });

    it('统一社会信用代码重复时返回 409', async () => {
      prisma.enterprise.findUnique.mockImplementation(
        (args: { where: { unifiedSocialCreditCode?: string } }) =>
          args.where.unifiedSocialCreditCode
            ? Promise.resolve({ id: 'e-exist' })
            : Promise.resolve(null),
      );
      await expect(service.register(validDto)).rejects.toThrow(/统一社会信用代码已注册/);
    });

    it('企业资料写库失败时回滚删除已创建的账号', async () => {
      prisma.enterprise.create.mockRejectedValue(new Error('db error'));
      await expect(service.register(validDto)).rejects.toThrow('db error');
      expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: 'u-new' } });
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });
  });

  describe('uploadLicense（营业执照上传 MinIO）', () => {
    const pngFile = {
      originalname: 'license.png',
      mimetype: 'image/png',
      size: 1024,
      buffer: Buffer.from('png-bytes'),
    };

    it('合法文件上传成功并返回 licenses/ 前缀的对象 Key', async () => {
      const result = await service.uploadLicense(pngFile);
      expect(result.objectKey).toMatch(/^licenses\/[0-9a-f-]{36}\.png$/);
      expect(storage.putObject).toHaveBeenCalledWith(result.objectKey, pngFile.buffer, 'image/png');
    });

    it('文件类型不允许时返回 400', async () => {
      await expect(
        service.uploadLicense({ ...pngFile, mimetype: 'application/zip' }),
      ).rejects.toThrow(/仅支持 JPG\/PNG\/PDF/);
      expect(storage.putObject).not.toHaveBeenCalled();
    });

    it('文件超过 5MB 时返回 400', async () => {
      await expect(
        service.uploadLicense({ ...pngFile, size: 5 * 1024 * 1024 + 1 }),
      ).rejects.toThrow(/5MB/);
    });

    it('空文件返回 400', async () => {
      await expect(service.uploadLicense({ ...pngFile, buffer: Buffer.alloc(0) })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('review（就业办审核）', () => {
    it('通过审核：企业与账号状态同步变为 ACTIVE，写审计', async () => {
      prisma.enterprise.findUnique.mockResolvedValue(makeEnterprise());
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          enterprise: { update: jest.fn().mockResolvedValue({ id: 'e-1', status: 'ACTIVE' }) },
          user: { update: jest.fn().mockResolvedValue({}) },
        }),
      );

      const result = await service.review('e-1', 'APPROVE', '资料齐全', admin);

      expect(result.status).toBe('ACTIVE');
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'enterprise.review.approve', result: 'SUCCESS' }),
        }),
      );
    });

    it('驳回：状态 REJECTED 且理由必填、落库', async () => {
      prisma.enterprise.findUnique.mockResolvedValue(makeEnterprise());
      const txEnterpriseUpdate = jest.fn().mockResolvedValue({ id: 'e-1', status: 'REJECTED' });
      const txUserUpdate = jest.fn().mockResolvedValue({});
      prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          enterprise: { update: txEnterpriseUpdate },
          user: { update: txUserUpdate },
        }),
      );

      const result = await service.review('e-1', 'REJECT', '执照模糊，请重新上传', admin);

      expect(result.status).toBe('REJECTED');
      expect(txEnterpriseUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'REJECTED',
            rejectionReason: '执照模糊，请重新上传',
          }),
        }),
      );
      expect(txUserUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'REJECTED',
            rejectionReason: '执照模糊，请重新上传',
          }),
        }),
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'enterprise.review.reject', result: 'REJECTED' }),
        }),
      );
    });

    it('驳回不带理由时返回 400', async () => {
      await expect(service.review('e-1', 'REJECT', '  ', admin)).rejects.toThrow(
        new BadRequestException('驳回时必须填写理由'),
      );
    });

    it('企业不存在返回 404', async () => {
      prisma.enterprise.findUnique.mockResolvedValue(null);
      await expect(service.review('e-1', 'APPROVE', undefined, admin)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('非待审核状态重复审核返回 400', async () => {
      prisma.enterprise.findUnique.mockResolvedValue(makeEnterprise({ status: 'ACTIVE' }));
      await expect(service.review('e-1', 'APPROVE', undefined, admin)).rejects.toThrow(
        /不在待审核状态/,
      );
    });
  });

  describe('listForAdmin（审核列表）', () => {
    it('分页返回并带账号信息', async () => {
      const ent = makeEnterprise();
      prisma.$transaction.mockImplementation(
        async () =>
          [
            1,
            [{ ...ent, user: { username: 'star-tech', email: null, status: 'PENDING_REVIEW' } }],
          ] as never,
      );

      const result = await service.listForAdmin({ page: 1, pageSize: 10 });

      expect(result.total).toBe(1);
      expect(result.items).toHaveLength(1);
      expect(result.items[0].account.username).toBe('star-tech');
      expect(result.items[0].license.objectKey).toContain('licenses/');
    });
  });

  describe('getDetailForAdmin（详情 + 执照预签名 URL）', () => {
    it('返回含预签名 URL 的详情', async () => {
      const ent = makeEnterprise();
      prisma.enterprise.findUnique.mockResolvedValue({
        ...ent,
        user: {
          username: 'star-tech',
          name: '陈HR',
          email: null,
          status: 'PENDING_REVIEW',
        } as User,
      });

      const detail = await service.getDetailForAdmin('e-1');

      expect(detail.license.url).toBe('https://minio.example.com/signed-url');
      expect(detail.name).toBe('星辰科技有限公司');
    });

    it('企业不存在返回 404', async () => {
      prisma.enterprise.findUnique.mockResolvedValue(null);
      await expect(service.getDetailForAdmin('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getOwn（企业端自查）', () => {
    it('返回驳回理由供企业修改后重新提交，执照带预签名 URL（P21 只读预览）', async () => {
      const ent = makeEnterprise({ status: 'REJECTED', rejectionReason: '执照模糊' });
      prisma.enterprise.findUnique.mockResolvedValue({
        ...ent,
        user: { username: 'star-tech', email: null, status: 'REJECTED' },
      });

      const own = (await service.getOwn('u-1')) as {
        status: string;
        rejectionReason: string;
        license: { url: string };
      };
      expect(own.status).toBe('REJECTED');
      expect(own.rejectionReason).toBe('执照模糊');
      expect(own.license.url).toBe('https://minio.example.com/signed-url');
      expect(storage.presignedGetUrl).toHaveBeenCalledWith(ent.businessLicenseKey);
    });
  });

  describe('updateProfile（企业资料维护 P21/F3-01）', () => {
    const profileDto = {
      industry: '数据服务',
      scale: 'OVER_500' as const,
      contactName: '刘HR',
      contactPhone: '010-88886666',
      email: 'liu-hr@star.example.com',
      description: '星辰科技专注于企业级软件服务，为应届毕业生提供完善的培养体系。',
    };

    function mockOwnEnterprise(status: AccountStatus = 'ACTIVE') {
      const ent = makeEnterprise({ status });
      prisma.enterprise.findUnique.mockResolvedValue({
        ...ent,
        user: { id: 'u-1', username: 'star-tech', email: null, status },
      });
      return ent;
    }

    it('保存成功：更新可编辑字段、同步账号展示名/电话/邮箱，并写审计日志', async () => {
      mockOwnEnterprise();
      const updatedEnt = makeEnterprise({
        industry: '数据服务',
        scale: 'OVER_500',
        contactName: '刘HR',
        contactPhone: '010-88886666',
        description: profileDto.description,
      });
      prisma.$transaction.mockResolvedValue([
        updatedEnt,
        { username: 'star-tech', email: profileDto.email, status: 'ACTIVE' },
      ]);

      const result = (await service.updateProfile('u-1', profileDto)) as {
        industry: string;
        scale: string;
        contactName: string;
        account: { email: string };
      };

      expect(result.industry).toBe('数据服务');
      expect(result.scale).toBe('OVER_500');
      expect(result.contactName).toBe('刘HR');
      expect(result.account.email).toBe(profileDto.email);
      expect(prisma.enterprise.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            industry: '数据服务',
            scale: 'OVER_500',
            contactName: '刘HR',
            contactPhone: '010-88886666',
            description: profileDto.description,
          }),
        }),
      );
      // 企业名称与统一社会信用代码不可修改：更新数据中不允许出现
      const entData = (prisma.enterprise.update as jest.Mock).mock.calls[0][0].data as Record<
        string,
        unknown
      >;
      expect(entData).not.toHaveProperty('name');
      expect(entData).not.toHaveProperty('unifiedSocialCreditCode');
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: '刘HR',
            phone: '010-88886666',
            email: profileDto.email,
          }),
        }),
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'enterprise.profile.update' }),
        }),
      );
    });

    it('未传可选字段视为清空（整体提交式更新）', async () => {
      mockOwnEnterprise();
      prisma.$transaction.mockResolvedValue([
        makeEnterprise({ industry: null, scale: null, description: null }),
        { username: 'star-tech', email: null, status: 'ACTIVE' },
      ]);

      await service.updateProfile('u-1', {
        contactName: '刘HR',
        contactPhone: '010-88886666',
      } as never);

      expect(prisma.enterprise.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ industry: null, scale: null, description: null }),
        }),
      );
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('邮箱被其他账号占用时返回 409', async () => {
      mockOwnEnterprise();
      prisma.user.findFirst.mockResolvedValue({ id: 'u-other' });

      await expect(service.updateProfile('u-1', profileDto)).rejects.toThrow(
        new ConflictException('该邮箱已被使用'),
      );
      expect(prisma.enterprise.update).not.toHaveBeenCalled();
    });

    it('账号被禁用时返回 400', async () => {
      mockOwnEnterprise('DISABLED');

      await expect(service.updateProfile('u-1', profileDto)).rejects.toThrow(
        new BadRequestException('企业账号已被禁用，无法修改资料'),
      );
    });

    it('无企业资料的账号返回 403', async () => {
      prisma.enterprise.findUnique.mockResolvedValue(null);

      await expect(service.updateProfile('u-1', profileDto)).rejects.toThrow(ForbiddenException);
    });
  });
});
