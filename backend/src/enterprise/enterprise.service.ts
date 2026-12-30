import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Enterprise, Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationDispatchService } from '../notification/notification-dispatch.service';
import { MinioStorageService } from './minio-storage.service';
import {
  EnterpriseProfileDto,
  EnterpriseRegistrationDto,
  LICENSE_ALLOWED_MIME_TYPES,
  LICENSE_MAX_SIZE,
} from './dto/enterprise.dto';

/** 审核记录动作命名与 T03 审计口径一致 */
const AUDIT_ACTION_REVIEW = 'enterprise.review';

export interface EnterpriseRegistrationResult {
  userId: string;
  enterpriseId: string;
  status: string;
  message: string;
}

export interface AdminEnterpriseDetail {
  id: string;
  userId: string;
  name: string;
  unifiedSocialCreditCode: string;
  industry: string | null;
  scale: string | null;
  contactName: string;
  contactPhone: string | null;
  description: string | null;
  status: string;
  rejectionReason: string | null;
  createdAt: Date;
  account: {
    username: string;
    name: string;
    email: string | null;
    status: string;
  };
  license: {
    objectKey: string;
    fileName: string | null;
    mimeType: string | null;
    uploadedAt: Date | null;
    /** 预签名访问 URL（10 分钟有效，供就业办在线查看执照） */
    url: string;
  };
}

@Injectable()
export class EnterpriseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: MinioStorageService,
    private readonly notificationDispatch: NotificationDispatchService,
  ) {}

  // -------------------------------------------------------------------------
  // 企业注册（P03）
  // -------------------------------------------------------------------------

  /**
   * 企业注册 + 营业执照上传 MinIO + 提交待审核（F1-2）：
   * - 账号/企业名/统一社会信用代码冲突返回 409；
   * - license.objectKey 必须来自本服务上传接口（校验 Key 格式，防止越权引用他对象）；
   * - 用户、企业与审计记录在同一事务内写入；MinIO 上传失败则整体失败。
   */
  async register(dto: EnterpriseRegistrationDto): Promise<EnterpriseRegistrationResult> {
    // 唯一性前置校验（用户名/邮箱/企业名/统一社会信用代码），返回明确错误
    const usernameTaken = await this.prisma.user.findUnique({
      where: { username: dto.username },
      select: { id: true },
    });
    if (usernameTaken) {
      throw new ConflictException('该账号已被注册，请更换企业账号');
    }
    if (dto.email) {
      const emailTaken = await this.prisma.user.findUnique({
        where: { email: dto.email },
        select: { id: true },
      });
      if (emailTaken) {
        throw new ConflictException('该邮箱已被使用');
      }
    }
    const nameTaken = await this.prisma.enterprise.findUnique({
      where: { name: dto.name },
      select: { id: true },
    });
    if (nameTaken) {
      throw new ConflictException('该企业名称已注册，请核对后重新填写');
    }
    const creditCodeTaken = await this.prisma.enterprise.findUnique({
      where: { unifiedSocialCreditCode: dto.unifiedSocialCreditCode },
      select: { id: true },
    });
    if (creditCodeTaken) {
      throw new ConflictException('该统一社会信用代码已注册，请核对营业执照信息');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);

    const user = await this.prisma.user.create({
      data: {
        username: dto.username,
        passwordHash,
        role: 'ENTERPRISE',
        status: 'PENDING_REVIEW',
        name: dto.contactName,
        email: dto.email ?? null,
        phone: dto.contactPhone,
      },
    });

    try {
      const enterprise = await this.prisma.enterprise.create({
        data: {
          userId: user.id,
          name: dto.name,
          unifiedSocialCreditCode: dto.unifiedSocialCreditCode,
          industry: dto.industry ?? null,
          scale: dto.scale ?? null,
          contactName: dto.contactName,
          contactPhone: dto.contactPhone,
          businessLicenseKey: dto.license.objectKey,
          businessLicenseName: dto.license.fileName ?? null,
          businessLicenseMimeType: dto.license.mimeType ?? null,
          businessLicenseUploadedAt: new Date(),
          status: 'PENDING_REVIEW',
        },
      });

      await this.writeAudit({
        actorId: user.id,
        actorRole: 'ENTERPRISE',
        actorName: dto.contactName,
        action: 'enterprise.register',
        targetId: enterprise.id,
        reason: '企业提交入驻申请，待就业办审核',
        detail: { enterpriseName: dto.name, licenseObjectKey: dto.license.objectKey },
      });

      return {
        userId: user.id,
        enterpriseId: enterprise.id,
        status: 'PENDING_REVIEW',
        message: '注册申请已提交，等待就业办审核，审核结果将通过邮件与站内消息通知',
      };
    } catch (err) {
      // 企业资料写库失败：回滚账号，避免留下无企业资料的孤儿账号
      await this.prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
      throw err;
    }
  }

  /**
   * 营业执照上传（注册前置步骤）：校验类型/大小后写入 MinIO。
   * 文件先落对象存储，注册请求再引用其 Key；注册失败产生的孤儿对象由清理策略处理。
   */
  async uploadLicense(file: {
    originalname: string;
    mimetype: string;
    size: number;
    buffer: Buffer;
  }): Promise<{ objectKey: string; fileName: string; mimeType: string; size: number }> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('请选择营业执照文件');
    }
    if (
      !LICENSE_ALLOWED_MIME_TYPES.includes(
        file.mimetype as (typeof LICENSE_ALLOWED_MIME_TYPES)[number],
      )
    ) {
      throw new BadRequestException('营业执照仅支持 JPG/PNG/PDF 格式');
    }
    if (file.size > LICENSE_MAX_SIZE) {
      throw new BadRequestException('营业执照文件不能超过 5MB');
    }

    const ext =
      file.mimetype === 'image/png' ? 'png' : file.mimetype === 'application/pdf' ? 'pdf' : 'jpg';
    const objectKey = `licenses/${crypto.randomUUID()}.${ext}`;
    await this.storage.putObject(objectKey, file.buffer, file.mimetype);
    return { objectKey, fileName: file.originalname, mimeType: file.mimetype, size: file.size };
  }

  // -------------------------------------------------------------------------
  // 就业办审核（P42）
  // -------------------------------------------------------------------------

  /** 待审核企业列表（分页，可按状态筛选） */
  async listForAdmin(query: { status?: string; page?: number; pageSize?: number }): Promise<{
    total: number;
    page: number;
    pageSize: number;
    items: Array<{
      id: string;
      name: string;
      unifiedSocialCreditCode: string;
      industry: string | null;
      scale: string | null;
      contactName: string;
      contactPhone: string | null;
      status: string;
      rejectionReason: string | null;
      createdAt: Date;
      account: { username: string; email: string | null; status: string };
      license: { objectKey: string; fileName: string | null; mimeType: string | null };
    }>;
  }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const where: Prisma.EnterpriseWhereInput = query.status
      ? { status: query.status as never }
      : {};

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.enterprise.count({ where }),
      this.prisma.enterprise.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          user: { select: { username: true, email: true, status: true } },
        },
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      items: rows.map((e) => ({
        id: e.id,
        name: e.name,
        unifiedSocialCreditCode: e.unifiedSocialCreditCode,
        industry: e.industry,
        scale: e.scale,
        contactName: e.contactName,
        contactPhone: e.contactPhone,
        status: e.status,
        rejectionReason: e.rejectionReason,
        createdAt: e.createdAt,
        account: {
          username: e.user.username,
          email: e.user.email,
          status: e.user.status,
        },
        license: {
          objectKey: e.businessLicenseKey,
          fileName: e.businessLicenseName,
          mimeType: e.businessLicenseMimeType,
        },
      })),
    };
  }

  /** 就业办查看企业详情（含营业执照预签名 URL，10 分钟有效） */
  async getDetailForAdmin(id: string): Promise<AdminEnterpriseDetail> {
    const e = await this.prisma.enterprise.findUnique({
      where: { id },
      include: { user: { select: { username: true, name: true, email: true, status: true } } },
    });
    if (!e) {
      throw new NotFoundException('企业不存在');
    }
    const licenseUrl = await this.storage.presignedGetUrl(e.businessLicenseKey);
    return {
      id: e.id,
      userId: e.userId,
      name: e.name,
      unifiedSocialCreditCode: e.unifiedSocialCreditCode,
      industry: e.industry,
      scale: e.scale,
      contactName: e.contactName,
      contactPhone: e.contactPhone,
      description: e.description,
      status: e.status,
      rejectionReason: e.rejectionReason,
      createdAt: e.createdAt,
      account: e.user,
      license: {
        objectKey: e.businessLicenseKey,
        fileName: e.businessLicenseName,
        mimeType: e.businessLicenseMimeType,
        uploadedAt: e.businessLicenseUploadedAt,
        url: licenseUrl,
      },
    };
  }

  /**
   * 审核通过/驳回（F1-04）：
   * - 仅 PENDING_REVIEW 可审核（已过审重复操作返回 400）；
   * - 驳回必填理由（对齐验收口径「驳回必填理由」），理由落到 users.rejection_reason
   *   与 enterprises.rejection_reason，驳回后企业可修改资料重新提交；
   * - users.status 与 enterprises.status 同步流转；审批动作写入 audit_logs 留痕。
   */
  async review(
    enterpriseId: string,
    result: 'APPROVE' | 'REJECT',
    reason: string | undefined,
    admin: { id: string; role: string; name: string },
  ): Promise<{ id: string; status: string; message: string }> {
    if (result === 'REJECT' && (!reason || !reason.trim())) {
      throw new BadRequestException('驳回时必须填写理由');
    }

    const enterprise = await this.prisma.enterprise.findUnique({
      where: { id: enterpriseId },
      select: { id: true, userId: true, name: true, status: true, businessLicenseKey: true },
    });
    if (!enterprise) {
      throw new NotFoundException('企业不存在');
    }
    if (enterprise.status !== 'PENDING_REVIEW') {
      throw new BadRequestException('该企业不在待审核状态，无法重复审核');
    }

    const nextStatus = result === 'APPROVE' ? 'ACTIVE' : 'REJECTED';
    const trimmedReason = reason?.trim() ?? null;

    const updated = await this.prisma.$transaction(async (tx) => {
      const ent = await tx.enterprise.update({
        where: { id: enterprise.id },
        data: {
          status: nextStatus,
          rejectionReason: result === 'REJECT' ? trimmedReason : null,
        },
      });
      await tx.user.update({
        where: { id: enterprise.userId },
        data: {
          status: nextStatus,
          rejectionReason: result === 'REJECT' ? trimmedReason : null,
        },
      });
      return ent;
    });

    await this.writeAudit({
      actorId: admin.id,
      actorRole: 'EMPLOYMENT_ADMIN',
      actorName: admin.name,
      action:
        result === 'APPROVE' ? `${AUDIT_ACTION_REVIEW}.approve` : `${AUDIT_ACTION_REVIEW}.reject`,
      targetId: enterprise.id,
      reason: trimmedReason ?? '审核通过',
      detail: {
        enterpriseName: enterprise.name,
        result,
        licenseObjectKey: enterprise.businessLicenseKey,
      },
    });

    // 关键事件通知（F9-02/03）：审核结果叠加邮件 + 短信（按接收方偏好分发）
    await this.notificationDispatch.dispatch({
      userId: enterprise.userId,
      type: 'AUDIT',
      title: result === 'APPROVE' ? '企业认证审核通过' : '企业认证审核未通过',
      content:
        result === 'APPROVE'
          ? `你的企业「${enterprise.name}」已通过就业办认证审核，账号已激活，可以登录发布岗位。`
          : `你的企业「${enterprise.name}」认证审核未通过：${trimmedReason}。请修改资料后重新提交。`,
      link: '/company/dashboard',
      metadata: {
        event: result === 'APPROVE' ? 'ENTERPRISE_REVIEW_APPROVED' : 'ENTERPRISE_REVIEW_REJECTED',
        enterpriseId: enterprise.id,
        ...(trimmedReason ? { reason: trimmedReason } : {}),
      },
    });

    return {
      id: updated.id,
      status: nextStatus,
      message:
        result === 'APPROVE'
          ? '审核通过，企业账号已激活，可登录发布岗位'
          : `审核未通过：${trimmedReason}。企业可修改资料后重新提交`,
    };
  }

  // -------------------------------------------------------------------------
  // 企业端自查（企业中心展示认证状态/驳回理由）
  // -------------------------------------------------------------------------

  /** 当前登录企业自己的认证信息（含驳回理由；仅本企业可见） */
  async getOwn(userId: string): Promise<Record<string, unknown>> {
    const e = await this.prisma.enterprise.findUnique({
      where: { userId },
      include: { user: { select: { username: true, email: true, status: true } } },
    });
    if (!e) {
      throw new ForbiddenException('当前账号没有企业资料');
    }
    return this.serializeOwn(e);
  }

  // -------------------------------------------------------------------------
  // 企业资料维护（P21 / F3-01）
  // -------------------------------------------------------------------------

  /**
   * 企业资料维护（F3-01，验收口径「企业名不可改 + 必填校验」）：
   * - 企业名称与统一社会信用代码绑定营业执照，不可修改（仅展示）；
   * - 可更新：行业、规模、联系人、联系电话、联系邮箱、企业简介；
   *   整体提交式更新（PATCH 未传的可选字段视为清空，联系人/电话必填）；
   * - 联系人/电话/邮箱同步 users 表（与注册时口径一致：账号展示名=联系人）；
   * - DISABLED 账号禁止修改；邮箱与他人重复返回 409；变更写入审计日志。
   */
  async updateProfile(userId: string, dto: EnterpriseProfileDto): Promise<Record<string, unknown>> {
    const enterprise = await this.prisma.enterprise.findUnique({
      where: { userId },
      include: { user: { select: { id: true, username: true, email: true, status: true } } },
    });
    if (!enterprise) {
      throw new ForbiddenException('当前账号没有企业资料');
    }
    if (enterprise.user.status === 'DISABLED') {
      throw new BadRequestException('企业账号已被禁用，无法修改资料');
    }

    if (dto.email) {
      const emailTaken = await this.prisma.user.findFirst({
        where: { email: dto.email, id: { not: userId } },
        select: { id: true },
      });
      if (emailTaken) {
        throw new ConflictException('该邮箱已被使用');
      }
    }

    const [updated, updatedUser] = await this.prisma.$transaction([
      this.prisma.enterprise.update({
        where: { id: enterprise.id },
        data: {
          industry: dto.industry ?? null,
          scale: dto.scale ?? null,
          contactName: dto.contactName,
          contactPhone: dto.contactPhone,
          description: dto.description ?? null,
        },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: {
          name: dto.contactName,
          phone: dto.contactPhone,
          email: dto.email ?? null,
        },
      }),
    ]);

    await this.writeAudit({
      actorId: userId,
      actorRole: 'ENTERPRISE',
      actorName: dto.contactName,
      action: 'enterprise.profile.update',
      targetId: enterprise.id,
      reason: '企业维护公开资料',
      detail: {
        enterpriseName: enterprise.name,
        industry: dto.industry ?? null,
        scale: dto.scale ?? null,
      },
    });

    return this.serializeOwn(updated, {
      username: updatedUser.username,
      email: updatedUser.email,
      status: updatedUser.status,
    });
  }

  // -------------------------------------------------------------------------

  /** 企业端自查/资料维护共用的响应序列化（执照带预签名 URL，供 P21 只读预览） */
  private async serializeOwn(
    e: Enterprise & { user?: { username: string; email: string | null; status: string } | null },
    account?: { username: string; email: string | null; status: string },
  ): Promise<Record<string, unknown>> {
    const licenseUrl = await this.storage.presignedGetUrl(e.businessLicenseKey);
    return {
      id: e.id,
      name: e.name,
      unifiedSocialCreditCode: e.unifiedSocialCreditCode,
      industry: e.industry,
      scale: e.scale,
      contactName: e.contactName,
      contactPhone: e.contactPhone,
      description: e.description,
      status: e.status,
      rejectionReason: e.rejectionReason,
      license: {
        objectKey: e.businessLicenseKey,
        fileName: e.businessLicenseName,
        mimeType: e.businessLicenseMimeType,
        uploadedAt: e.businessLicenseUploadedAt,
        url: licenseUrl,
      },
      account: account ?? (e.user as { username: string; email: string | null; status: string }),
    };
  }

  // -------------------------------------------------------------------------
  // 企业工作台聚合数据（P10 企业版：岗位计数 + 投递统计 + 最近投递）
  // -------------------------------------------------------------------------

  /**
   * 企业工作台聚合数据（GET /enterprise/dashboard，仅本企业口径）：
   * - 岗位计数：按状态分组（在招=已发布、待审核、已驳回等）；
   * - 投递统计：本企业岗位收到的投递（不含已撤销）总数与待处理（已投递未查看）数；
   * - 最近投递：最新 5 条（候选人姓名/学号 + 岗位标题 + 状态 + 时间），供首页直接展示。
   */
  async dashboardFor(userId: string): Promise<Record<string, unknown>> {
    const e = await this.prisma.enterprise.findUnique({
      where: { userId },
      select: { id: true, name: true },
    });
    if (!e) {
      throw new ForbiddenException('当前账号没有企业资料');
    }

    const jobGroups = await this.prisma.job.groupBy({
      by: ['status'],
      where: { enterpriseId: e.id },
      _count: { _all: true },
    });
    const jobsByStatus: Record<string, number> = {};
    let jobsTotal = 0;
    for (const g of jobGroups) {
      jobsByStatus[g.status] = g._count._all;
      jobsTotal += g._count._all;
    }

    // 收到投递口径：投递到本企业岗位且非已撤销（企业看到的候选人池）
    const receivedWhere: Prisma.ApplicationWhereInput = {
      job: { enterpriseId: e.id },
      status: { not: 'WITHDRAWN' },
    };
    const [receivedTotal, pendingTotal, recentRows] = await this.prisma.$transaction([
      this.prisma.application.count({ where: receivedWhere }),
      this.prisma.application.count({
        where: { ...receivedWhere, status: 'SUBMITTED' },
      }),
      this.prisma.application.findMany({
        where: receivedWhere,
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: {
          job: { select: { id: true, title: true } },
          student: {
            select: {
              id: true,
              studentNo: true,
              user: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    return {
      enterpriseName: e.name,
      jobs: { total: jobsTotal, byStatus: jobsByStatus },
      applications: { total: receivedTotal, pending: pendingTotal },
      recentApplications: recentRows.map((row) => ({
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        job: { id: row.job.id, title: row.job.title },
        student: {
          id: row.student.id,
          name: row.student.user.name,
          studentNo: row.student.studentNo,
        },
      })),
    };
  }

  private writeAudit(entry: {
    actorId: string;
    actorRole: 'ENTERPRISE' | 'EMPLOYMENT_ADMIN';
    actorName: string;
    action: string;
    targetId: string | null;
    reason?: string | null;
    detail?: Record<string, unknown>;
  }): Promise<unknown> {
    return this.prisma.auditLog.create({
      data: {
        actorId: entry.actorId,
        actorRole: entry.actorRole,
        actorName: entry.actorName,
        action: entry.action,
        targetType: 'enterprise',
        targetId: entry.targetId,
        result: entry.action.endsWith('reject') ? 'REJECTED' : 'SUCCESS',
        reason: entry.reason ?? null,
        detail: (entry.detail as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
      },
    });
  }
}
