import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MinioStorageService } from '../enterprise/minio-storage.service';
import type { RequestUser } from '../auth/auth.types';
import { ApplicationNotificationService } from './application-notification.service';
import {
  APPLICATION_ALLOWED_MIME_TYPES,
  APPLICATION_MAX_SIZE,
  type ApplicationAttachmentDto,
  type ApplicationStatusValue,
  type EnterpriseApplicationListQueryDto,
  type StudentApplicationListQueryDto,
} from './dto/application.dto';

// ---------------------------------------------------------------------------
// 状态机与展示常量（F2-5 六态；需求 §8：重复投递提示已投递、允许撤销后重投）
// ---------------------------------------------------------------------------

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatusValue, string> = {
  SUBMITTED: '已投递',
  VIEWED: '已查看',
  INTERVIEW_INVITED: '面试邀约',
  OFFERED: '已录用',
  REJECTED: '已拒绝',
  WITHDRAWN: '已撤销',
};

/** 进行中的状态：占据「同岗位唯一投递」，禁止重复投递 */
const ACTIVE_STATUSES: ApplicationStatusValue[] = [
  'SUBMITTED',
  'VIEWED',
  'INTERVIEW_INVITED',
  'OFFERED',
];

/**
 * 企业可推进的状态转移表（列 = 当前状态，值 = 允许的目标状态）：
 * SUBMITTED → 已查看/面试邀约/已录用/已拒绝
 * VIEWED → 面试邀约/已录用/已拒绝
 * INTERVIEW_INVITED → 已录用/已拒绝
 * OFFERED → 已拒绝（offer 被企业撤回）
 * 已拒绝 / 已撤销 为终态（已撤销/已拒绝后学生可重新投递，生成新投递记录）
 */
const ENTERPRISE_TRANSITIONS: Record<ApplicationStatusValue, ApplicationStatusValue[]> = {
  SUBMITTED: ['VIEWED', 'INTERVIEW_INVITED', 'OFFERED', 'REJECTED'],
  VIEWED: ['INTERVIEW_INVITED', 'OFFERED', 'REJECTED'],
  INTERVIEW_INVITED: ['OFFERED', 'REJECTED'],
  OFFERED: ['REJECTED'],
  REJECTED: [],
  WITHDRAWN: [],
};

/** 学生可撤销的状态：所有进行中的投递均可撤回（终态不可撤销） */
const STUDENT_WITHDRAWABLE_STATUSES: ApplicationStatusValue[] = ACTIVE_STATUSES;

// ---------------------------------------------------------------------------
// 视图类型
// ---------------------------------------------------------------------------

/** 状态时间线条目（applications.status_history JSONB，与种子数据结构一致） */
export interface ApplicationStatusEntry {
  status: ApplicationStatusValue;
  at: string;
  byUserId?: string | null;
  byRole?: string | null;
  note?: string | null;
}

/** 投递附件快照（applications.attachment_snapshot JSONB） */
export interface ApplicationAttachmentMeta {
  objectKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

/** 投递快照中的岗位简要信息 */
export interface ApplicationJobBrief {
  id: string;
  title: string;
  companyName: string;
  city: string | null;
  location: string;
  salaryMin: number | null;
  salaryMax: number | null;
  employmentType: string;
  deadline: Date | null;
  publishedAt: Date | null;
}

/** 学生投递列表条目（P16 表格行） */
export interface StudentApplicationItem {
  id: string;
  status: ApplicationStatusValue;
  createdAt: Date;
  updatedAt: Date;
  matchScoreSnapshot: number | null;
  attachment: { fileName: string; size: number } | null;
  job: ApplicationJobBrief;
}

export interface StudentApplicationList {
  total: number;
  page: number;
  pageSize: number;
  items: StudentApplicationItem[];
}

/** 学生投递详情（P16 查看抽屉：状态时间线 + 附件预签名 URL） */
export interface StudentApplicationDetail extends StudentApplicationItem {
  statusHistory: ApplicationStatusEntry[];
  attachment: (ApplicationAttachmentMeta & { url: string | null }) | null;
}

/** P14 一键投递按钮态（同岗位当前投递状态） */
export interface ApplicationByJobState {
  /** 存在进行中的投递（禁止重复投递） */
  applied: boolean;
  /** 最近一次投递的状态（撤销/拒绝后仍返回，用于前端提示可重投） */
  status: ApplicationStatusValue | null;
  applicationId: string | null;
  createdAt: string | null;
  /** 撤销/被拒绝后允许重新投递 */
  canReapply: boolean;
}

/** 企业候选人列表条目（P25 左侧列表） */
export interface EnterpriseApplicationItem {
  id: string;
  jobId: string;
  jobTitle: string;
  status: ApplicationStatusValue;
  createdAt: Date;
  updatedAt: Date;
  employerNote: string | null;
  matchScoreSnapshot: number | null;
  student: {
    studentId: string;
    name: string;
    studentNo: string;
    major: string;
    degree: string;
    graduationYear: number;
    school: string;
  };
}

export interface EnterpriseApplicationList {
  total: number;
  page: number;
  pageSize: number;
  items: EnterpriseApplicationItem[];
}

/** 企业候选人详情（P25 右侧：候选人简历 + 状态时间线 + 备注） */
export interface EnterpriseApplicationDetail {
  id: string;
  status: ApplicationStatusValue;
  createdAt: Date;
  updatedAt: Date;
  employerNote: string | null;
  matchScoreSnapshot: number | null;
  statusHistory: ApplicationStatusEntry[];
  resumeSnapshot: Record<string, unknown> | null;
  /** 投递附件快照 + 预签名下载 URL（无附件时为 null） */
  attachment: (ApplicationAttachmentMeta & { url: string | null }) | null;
  job: ApplicationJobBrief;
  /** 学生当前简历（live 数据，供候选人详情展示；展示口径见 T15 交付说明） */
  student: {
    studentId: string;
    name: string;
    studentNo: string;
    major: string;
    degree: string;
    graduationYear: number;
    school: string;
    gender: string;
    summary: string | null;
    skills: unknown[];
    projects: unknown[];
    educationExperiences: unknown[];
    portfolioLinks: unknown[];
    intention: {
      expectedJobDirection: string | null;
      expectedCities: string[];
      expectedSalaryMin: number | null;
      expectedSalaryMax: number | null;
      employmentType: string;
    };
  };
}

/** 投递时的结构化简历快照（applications.resume_snapshot JSONB） */
export interface ResumeSnapshot {
  name: string;
  studentNo: string;
  email: string | null;
  phone: string | null;
  gender: string;
  major: string;
  degree: string;
  school: string;
  graduationYear: number;
  summary: string | null;
  educationExperiences: unknown[];
  skills: unknown[];
  projects: unknown[];
  intention: {
    expectedJobDirection: string | null;
    expectedCities: string[];
    expectedSalaryMin: number | null;
    expectedSalaryMax: number | null;
    employmentType: string;
  };
  portfolioLinks: unknown[];
  profileCompleteness: number;
  snapshotAt: string;
}

/** 审计动作命名（与数据模型说明 §audit 口径一致） */
const AUDIT_SUBMIT = 'application.submit';
const AUDIT_WITHDRAW = 'application.withdraw';
const AUDIT_STATUS_CHANGE = 'application.status.change';
const AUDIT_NOTE = 'application.note';

const JOB_BRIEF_SELECT = {
  id: true,
  title: true,
  companyName: true,
  city: true,
  location: true,
  salaryMin: true,
  salaryMax: true,
  employmentType: true,
  deadline: true,
  publishedAt: true,
} as const;

/**
 * ApplicationService：投递闭环（T15 / F2-5 投递管理 + F3-4 候选人管理 / 原型 P14/P16/P25）。
 *
 * 一键投递（POST /applications）：
 * - 结构化简历快照（students 七组字段 + 完整度 → resume_snapshot JSONB）；
 * - 附件简历：显式传入上传接口返回的 applications/<uuid> 对象，或自动携带
 *   当前简历已绑定的附件（两者都没有则附件快照为空）；
 * - 匹配度快照（match_results 当前值 → match_score_snapshot）；
 * - 同岗位防重复：存在进行中的投递（已投递/已查看/面试邀约/已录用）时 409；
 *   已撤销/已拒绝为终态，允许重新投递（生成新投递记录）；
 * - 未激活学生不可投递（F1-1）；仅「已发布且未截止」岗位可投递（F3-2）。
 *
 * 状态流转：企业端（标记已查看 → 面试邀约 → 已录用 / 任一环节已拒绝）与学生端撤销，
 * 全部落 status_history 时间线并互发站内通知（企业查看详情自动触发「已查看」）。
 */
@Injectable()
export class ApplicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: MinioStorageService,
    private readonly notification: ApplicationNotificationService,
  ) {}

  // -------------------------------------------------------------------------
  // 学生端
  // -------------------------------------------------------------------------

  /** 一键投递（P14 按钮 → 确认弹窗携带当前简历 + 可选附件） */
  async apply(
    actor: RequestUser,
    dto: { jobId: string; attachment?: ApplicationAttachmentDto },
  ): Promise<{ id: string; status: ApplicationStatusValue; jobId: string; createdAt: Date }> {
    // 1. 学生身份与激活状态（F1-1：未激活学生不可投递）
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      include: { student: true },
    });
    if (!user || user.role !== 'STUDENT' || !user.student) {
      throw new ForbiddenException('当前账号没有学生资料，无法投递');
    }
    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('账号尚未激活或已禁用，暂不可投递');
    }
    const student = user.student;

    // 2. 岗位状态（F3-2：仅已发布且未截止岗位可投递）
    const job = await this.prisma.job.findUnique({
      where: { id: dto.jobId },
      include: { enterprise: { select: { userId: true } } },
    });
    if (!job) {
      throw new NotFoundException('岗位不存在');
    }
    if (job.status !== 'PUBLISHED') {
      throw new BadRequestException('该岗位当前不在招聘中，无法投递');
    }
    if (job.deadline && job.deadline.getTime() < Date.now()) {
      throw new BadRequestException('该岗位招聘已截止，无法投递');
    }

    // 3. 同岗位防重复（需求 §8：提示已投递，允许撤销后重投）
    const active = await this.prisma.application.findFirst({
      where: { studentId: student.id, jobId: job.id, status: { in: ACTIVE_STATUSES } },
      select: { id: true, status: true },
    });
    if (active) {
      throw new ConflictException(
        `您已投递该岗位（当前状态：${APPLICATION_STATUS_LABELS[active.status]}）；` +
          '可在「投递管理」撤销后再重新投递',
      );
    }

    // 4. 附件简历：显式上传的 applications/ 对象，或当前简历绑定附件
    const attachmentSnapshot = await this.resolveAttachmentSnapshot(
      student.resumeAttachment as ApplicationAttachmentMeta | null,
      dto.attachment,
    );

    // 5. 结构化简历快照 + 匹配度快照
    const resumeSnapshot = this.buildResumeSnapshot(student, user);
    const match = await this.prisma.matchResult.findUnique({
      where: { studentId_jobId: { studentId: student.id, jobId: job.id } },
      select: { matchScore: true },
    });

    // 6. 创建投递（并发重复由部分唯一索引兜底 → 捕获 P2002 转 409）
    const now = new Date();
    let created;
    try {
      created = await this.prisma.application.create({
        data: {
          studentId: student.id,
          jobId: job.id,
          status: 'SUBMITTED',
          resumeSnapshot: resumeSnapshot as unknown as Prisma.InputJsonValue,
          ...(attachmentSnapshot
            ? { attachmentSnapshot: attachmentSnapshot as unknown as Prisma.InputJsonValue }
            : {}),
          matchScoreSnapshot: match?.matchScore ?? null,
          statusHistory: [
            {
              status: 'SUBMITTED',
              at: now.toISOString(),
              byUserId: actor.id,
              byRole: 'STUDENT',
              note: '一键投递',
            },
          ] as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        throw new ConflictException('您已投递该岗位，请勿重复投递');
      }
      throw err;
    }

    await this.writeAudit(actor, AUDIT_SUBMIT, created.id, `投递岗位「${job.title}」`, {
      jobId: job.id,
    });
    // 状态通知事件：告知企业收到新投递
    if (job.enterprise?.userId) {
      await this.notification.notify({
        userId: job.enterprise.userId,
        title: '收到新的投递',
        content: `${student.name} 已投递岗位「${job.title}」，请及时查看`,
        link: '/company/applications',
        metadata: { applicationId: created.id, jobId: job.id, event: 'SUBMITTED' },
      });
    }
    return { id: created.id, status: created.status, jobId: job.id, createdAt: created.createdAt };
  }

  /** 投递附件上传（两段式第一步：写入 MinIO，返回对象 Key；未绑定到投递） */
  async uploadAttachment(file: {
    originalname: string;
    mimetype: string;
    size: number;
    buffer: Buffer;
  }): Promise<{ objectKey: string; fileName: string; mimeType: string; size: number }> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('请选择附件文件');
    }
    if (
      !APPLICATION_ALLOWED_MIME_TYPES.includes(
        file.mimetype as (typeof APPLICATION_ALLOWED_MIME_TYPES)[number],
      )
    ) {
      throw new BadRequestException('附件简历仅支持 PDF/Word 格式');
    }
    if (file.size > APPLICATION_MAX_SIZE) {
      throw new BadRequestException('附件简历不能超过 5MB');
    }
    const ext =
      file.mimetype === 'application/pdf'
        ? 'pdf'
        : file.mimetype === 'application/msword'
          ? 'doc'
          : 'docx';
    const objectKey = `applications/${crypto.randomUUID()}.${ext}`;
    await this.storage.putObject(objectKey, file.buffer, file.mimetype);
    return { objectKey, fileName: file.originalname, mimeType: file.mimetype, size: file.size };
  }

  /** 我的投递列表（P16：状态 Tab 筛选 + 分页，投递时间倒序） */
  async listMine(
    userId: string,
    query: StudentApplicationListQueryDto,
  ): Promise<StudentApplicationList> {
    const student = await this.getOwnedStudent(userId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const where: Prisma.ApplicationWhereInput = {
      studentId: student.id,
      ...(query.status ? { status: query.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.application.count({ where }),
      this.prisma.application.findMany({
        where,
        include: { job: { select: JOB_BRIEF_SELECT } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => this.toStudentItem(row)),
    };
  }

  /** 同岗位当前投递状态（P14 投递按钮态：进行中禁止重复 / 终态可重投） */
  async getMineByJob(userId: string, jobId: string): Promise<ApplicationByJobState> {
    const student = await this.getOwnedStudent(userId);
    const latest = await this.prisma.application.findFirst({
      where: { studentId: student.id, jobId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, createdAt: true },
    });
    if (!latest) {
      return {
        applied: false,
        status: null,
        applicationId: null,
        createdAt: null,
        canReapply: true,
      };
    }
    const active = ACTIVE_STATUSES.includes(latest.status as ApplicationStatusValue);
    return {
      applied: active,
      status: latest.status,
      applicationId: latest.id,
      createdAt: latest.createdAt.toISOString(),
      canReapply: !active,
    };
  }

  /** 我的投递详情（P16 查看：状态时间线 + 附件下载；企业备注不对学生暴露） */
  async getMineDetail(userId: string, id: string): Promise<StudentApplicationDetail> {
    const student = await this.getOwnedStudent(userId);
    const row = await this.prisma.application.findFirst({
      where: { id, studentId: student.id },
      include: { job: { select: JOB_BRIEF_SELECT } },
    });
    if (!row) {
      throw new NotFoundException('投递记录不存在');
    }
    const attachment = await this.withAttachmentUrl(row.attachmentSnapshot);
    return {
      ...this.toStudentItem(row),
      statusHistory: parseHistory(row.statusHistory),
      attachment,
    };
  }

  /** 撤销投递（学生；进行中的投递可撤销，终态不可撤销） */
  async withdraw(actor: RequestUser, id: string): Promise<{ id: string; status: string }> {
    const student = await this.getOwnedStudent(actor.id);
    const row = await this.prisma.application.findFirst({
      where: { id, studentId: student.id },
      include: {
        job: { select: { ...JOB_BRIEF_SELECT, enterprise: { select: { userId: true } } } },
      },
    });
    if (!row) {
      throw new NotFoundException('投递记录不存在');
    }
    const current = row.status as ApplicationStatusValue;
    if (!STUDENT_WITHDRAWABLE_STATUSES.includes(current)) {
      throw new BadRequestException(`当前状态「${APPLICATION_STATUS_LABELS[current]}」不可撤销`);
    }
    const now = new Date();
    const history = [
      ...parseHistory(row.statusHistory),
      {
        status: 'WITHDRAWN',
        at: now.toISOString(),
        byUserId: actor.id,
        byRole: 'STUDENT',
        note: null,
      },
    ];
    await this.prisma.$transaction([
      this.prisma.application.update({
        where: { id: row.id },
        data: {
          status: 'WITHDRAWN',
          statusHistory: history as unknown as Prisma.InputJsonValue,
        },
      }),
      this.writeAuditTx(actor, AUDIT_WITHDRAW, row.id, `撤销岗位「${row.job.title}」的投递`),
    ]);
    // 状态通知事件：告知企业候选人已撤销
    if (row.job.enterprise?.userId) {
      await this.notification.notify({
        userId: row.job.enterprise.userId,
        title: '候选人已撤销投递',
        content: `${student.name} 已撤销岗位「${row.job.title}」的投递`,
        link: '/company/applications',
        metadata: { applicationId: row.id, jobId: row.job.id, event: 'WITHDRAWN' },
      });
    }
    return { id: row.id, status: 'WITHDRAWN' };
  }

  // -------------------------------------------------------------------------
  // 企业端（候选人管理）
  // -------------------------------------------------------------------------

  /** 候选人列表（P25：岗位/状态/关键字筛选 + 分页，投递时间倒序） */
  async listForEnterprise(
    userId: string,
    query: EnterpriseApplicationListQueryDto,
  ): Promise<EnterpriseApplicationList> {
    const enterprise = await this.getOwnedEnterprise(userId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const where: Prisma.ApplicationWhereInput = {
      job: {
        enterpriseId: enterprise.id,
        ...(query.jobId ? { id: query.jobId } : {}),
      },
      ...(query.status?.length ? { status: { in: query.status as ApplicationStatusValue[] } } : {}),
      ...(query.keyword
        ? {
            student: {
              OR: [
                { name: { contains: query.keyword, mode: 'insensitive' } },
                { studentNo: { contains: query.keyword, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.application.count({ where }),
      this.prisma.application.findMany({
        where,
        include: {
          job: { select: { id: true, title: true } },
          student: {
            select: {
              id: true,
              name: true,
              studentNo: true,
              major: true,
              degree: true,
              graduationYear: true,
              school: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        jobId: row.job.id,
        jobTitle: row.job.title,
        status: row.status as ApplicationStatusValue,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        employerNote: row.employerNote,
        matchScoreSnapshot: toNumber(row.matchScoreSnapshot),
        student: {
          studentId: row.student.id,
          name: row.student.name,
          studentNo: row.student.studentNo,
          major: row.student.major,
          degree: row.student.degree,
          graduationYear: row.student.graduationYear,
          school: row.student.school,
        },
      })),
    };
  }

  /**
   * 候选人详情（P25 右侧）：
   * - 归属校验（仅本企业岗位的投递）；学生主动投递即知情同意展示投递内容；
   * - 首次查看自动「已查看」（SUBMITTED → VIEWED，记时间线并通知学生）；
   * - 返回学生当前简历 + 投递简历快照 + 附件预签名 URL（10 分钟有效）。
   */
  async getEnterpriseDetail(userId: string, id: string): Promise<EnterpriseApplicationDetail> {
    const enterprise = await this.getOwnedEnterprise(userId);
    const row = await this.prisma.application.findFirst({
      where: { id, job: { enterpriseId: enterprise.id } },
      include: {
        job: { select: JOB_BRIEF_SELECT },
        student: true,
      },
    });
    if (!row) {
      throw new NotFoundException('投递记录不存在');
    }

    let status = row.status as ApplicationStatusValue;
    let statusHistory = parseHistory(row.statusHistory);
    // 自动「已查看」：SUBMITTED → VIEWED（一次性，重复查看不重复记录）
    if (status === 'SUBMITTED') {
      const now = new Date();
      statusHistory = [
        ...statusHistory,
        {
          status: 'VIEWED',
          at: now.toISOString(),
          byUserId: userId,
          byRole: 'ENTERPRISE',
          note: '查看候选人详情',
        },
      ];
      await this.prisma.$transaction([
        this.prisma.application.update({
          where: { id: row.id },
          data: {
            status: 'VIEWED',
            statusHistory: statusHistory as unknown as Prisma.InputJsonValue,
          },
        }),
        this.writeAuditTx(
          { id: userId, role: 'ENTERPRISE', name: enterprise.contactName },
          AUDIT_STATUS_CHANGE,
          row.id,
          `查看候选人 ${row.student.name} 的投递（已投递 → 已查看）`,
          { from: 'SUBMITTED', to: 'VIEWED' },
        ),
      ]);
      status = 'VIEWED';
      await this.notification.notify({
        userId: row.student.userId,
        title: '企业已查看你的简历',
        content: `${row.job.companyName} 已查看你投递的「${row.job.title}」`,
        link: '/student/applications',
        metadata: { applicationId: row.id, jobId: row.job.id, event: 'VIEWED' },
      });
    }

    const attachment = await this.withAttachmentUrl(row.attachmentSnapshot);
    const student = row.student;
    return {
      id: row.id,
      status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      employerNote: row.employerNote,
      matchScoreSnapshot: toNumber(row.matchScoreSnapshot),
      statusHistory,
      resumeSnapshot: (row.resumeSnapshot ?? null) as Record<string, unknown> | null,
      attachment,
      job: this.toJobBrief(row.job),
      student: {
        studentId: student.id,
        name: student.name,
        studentNo: student.studentNo,
        major: student.major,
        degree: student.degree,
        graduationYear: student.graduationYear,
        school: student.school,
        gender: student.gender,
        summary: student.summary,
        skills: asArray(student.skills),
        projects: asArray(student.projects),
        educationExperiences: asArray(student.educationExperiences),
        portfolioLinks: asArray(student.portfolioLinks),
        intention: {
          expectedJobDirection: student.expectedJobDirection,
          expectedCities: student.expectedCities,
          expectedSalaryMin: student.expectedSalaryMin,
          expectedSalaryMax: student.expectedSalaryMax,
          employmentType: student.employmentType,
        },
      },
    };
  }

  /** 候选人备注（仅企业自己可见；学生端不返回该字段） */
  async updateNote(
    actor: RequestUser,
    id: string,
    note: string | undefined,
  ): Promise<{ id: string; employerNote: string | null }> {
    const enterprise = await this.getOwnedEnterprise(actor.id);
    const row = await this.prisma.application.findFirst({
      where: { id, job: { enterpriseId: enterprise.id } },
      select: { id: true },
    });
    if (!row) {
      throw new NotFoundException('投递记录不存在');
    }
    const employerNote = note && note.trim().length > 0 ? note.trim() : null;
    await this.prisma.$transaction([
      this.prisma.application.update({ where: { id: row.id }, data: { employerNote } }),
      this.writeAuditTx(actor, AUDIT_NOTE, row.id, '更新候选人备注'),
    ]);
    return { id: row.id, employerNote };
  }

  /** 状态变更（面试邀约/录用/拒绝/标记已查看；按状态机校验合法性并通知学生） */
  async changeStatus(
    actor: RequestUser,
    id: string,
    dto: { status: ApplicationStatusValue; note?: string },
  ): Promise<{ id: string; status: ApplicationStatusValue }> {
    const enterprise = await this.getOwnedEnterprise(actor.id);
    const row = await this.prisma.application.findFirst({
      where: { id, job: { enterpriseId: enterprise.id } },
      include: {
        job: { select: { ...JOB_BRIEF_SELECT, enterprise: { select: { userId: true } } } },
        student: { select: { userId: true, name: true } },
      },
    });
    if (!row) {
      throw new NotFoundException('投递记录不存在');
    }
    const current = row.status as ApplicationStatusValue;
    if (current === dto.status) {
      throw new BadRequestException(`当前状态已是「${APPLICATION_STATUS_LABELS[current]}」`);
    }
    if (!ENTERPRISE_TRANSITIONS[current].includes(dto.status)) {
      throw new BadRequestException(
        `当前状态「${APPLICATION_STATUS_LABELS[current]}」不可变更为「${APPLICATION_STATUS_LABELS[dto.status]}」`,
      );
    }
    const now = new Date();
    const history = [
      ...parseHistory(row.statusHistory),
      {
        status: dto.status,
        at: now.toISOString(),
        byUserId: actor.id,
        byRole: 'ENTERPRISE',
        note: dto.note?.trim() || null,
      },
    ];
    await this.prisma.$transaction([
      this.prisma.application.update({
        where: { id: row.id },
        data: {
          status: dto.status,
          statusHistory: history as unknown as Prisma.InputJsonValue,
        },
      }),
      this.writeAuditTx(
        actor,
        AUDIT_STATUS_CHANGE,
        row.id,
        `候选人 ${row.student.name} 状态变更：${APPLICATION_STATUS_LABELS[current]} → ${APPLICATION_STATUS_LABELS[dto.status]}`,
        { from: current, to: dto.status, note: dto.note ?? null },
      ),
    ]);
    // 状态通知事件：告知学生投递进度
    await this.notification.notify({
      userId: row.student.userId,
      title: STATUS_EVENT_META[dto.status].title,
      content: STATUS_EVENT_META[dto.status].content(row.job.companyName, row.job.title, dto.note),
      link: '/student/applications',
      metadata: {
        applicationId: row.id,
        jobId: row.job.id,
        event: dto.status,
        previousStatus: current,
      },
    });
    return { id: row.id, status: dto.status };
  }

  // -------------------------------------------------------------------------
  // 内部工具
  // -------------------------------------------------------------------------

  /** 取当前登录学生的 Student 记录（角色不符拒绝） */
  private async getOwnedStudent(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { student: true },
    });
    if (!user || user.role !== 'STUDENT' || !user.student) {
      throw new ForbiddenException('当前账号没有学生资料');
    }
    return user.student;
  }

  /** 取当前登录企业的 Enterprise 记录（角色不符拒绝） */
  private async getOwnedEnterprise(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { enterprise: true },
    });
    if (!user || user.role !== 'ENTERPRISE' || !user.enterprise) {
      throw new ForbiddenException('当前账号没有企业资料');
    }
    return user.enterprise;
  }

  /** 附件快照解析：显式附件校验对象存在性；否则回退当前简历绑定附件 */
  private async resolveAttachmentSnapshot(
    bound: ApplicationAttachmentMeta | null,
    explicit?: ApplicationAttachmentDto,
  ): Promise<ApplicationAttachmentMeta | null> {
    if (explicit) {
      const exists = await this.storage.objectExists(explicit.objectKey);
      if (!exists) {
        throw new BadRequestException('附件不存在或已失效，请重新上传');
      }
      return {
        objectKey: explicit.objectKey,
        fileName: explicit.fileName,
        mimeType: explicit.mimeType,
        size: explicit.size,
        uploadedAt: new Date().toISOString(),
      };
    }
    if (bound?.objectKey) {
      return { ...bound };
    }
    return null;
  }

  /** 结构化简历快照（students 行 + 账号联系方式 → JSONB） */
  private buildResumeSnapshot(
    student: {
      name: string;
      studentNo: string;
      gender: string;
      major: string;
      degree: string;
      school: string;
      graduationYear: number;
      summary: string | null;
      educationExperiences: unknown;
      skills: unknown;
      projects: unknown;
      expectedJobDirection: string | null;
      expectedCities: string[];
      expectedSalaryMin: number | null;
      expectedSalaryMax: number | null;
      employmentType: string;
      portfolioLinks: unknown;
      profileCompleteness: number;
    },
    user: { email: string | null; phone: string | null },
  ): ResumeSnapshot {
    return {
      name: student.name,
      studentNo: student.studentNo,
      email: user.email,
      phone: user.phone,
      gender: student.gender,
      major: student.major,
      degree: student.degree,
      school: student.school,
      graduationYear: student.graduationYear,
      summary: student.summary,
      educationExperiences: asArray(student.educationExperiences),
      skills: asArray(student.skills),
      projects: asArray(student.projects),
      intention: {
        expectedJobDirection: student.expectedJobDirection,
        expectedCities: student.expectedCities,
        expectedSalaryMin: student.expectedSalaryMin,
        expectedSalaryMax: student.expectedSalaryMax,
        employmentType: student.employmentType,
      },
      portfolioLinks: asArray(student.portfolioLinks),
      profileCompleteness: student.profileCompleteness,
      snapshotAt: new Date().toISOString(),
    };
  }

  private toStudentItem(row: {
    id: string;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    matchScoreSnapshot: Prisma.Decimal | null;
    attachmentSnapshot: Prisma.JsonValue | null;
    job: ApplicationJobBrief;
  }): StudentApplicationItem {
    const attachment = asObject(row.attachmentSnapshot);
    return {
      id: row.id,
      status: row.status as ApplicationStatusValue,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      matchScoreSnapshot: toNumber(row.matchScoreSnapshot),
      attachment: attachment
        ? {
            fileName: String(attachment.fileName ?? ''),
            size: Number(attachment.size ?? 0),
          }
        : null,
      job: this.toJobBrief(row.job),
    };
  }

  private toJobBrief(job: ApplicationJobBrief): ApplicationJobBrief {
    return {
      id: job.id,
      title: job.title,
      companyName: job.companyName,
      city: job.city,
      location: job.location,
      salaryMin: job.salaryMin,
      salaryMax: job.salaryMax,
      employmentType: job.employmentType,
      deadline: job.deadline,
      publishedAt: job.publishedAt,
    };
  }

  /** 附件快照 → 元信息 + 预签名下载 URL（无附件或生成失败时 url 为 null） */
  private async withAttachmentUrl(
    snapshot: Prisma.JsonValue | null,
  ): Promise<(ApplicationAttachmentMeta & { url: string | null }) | null> {
    const meta = asObject(snapshot);
    if (!meta?.objectKey) {
      return null;
    }
    const objectKey = String(meta.objectKey ?? '');
    const fileName = String(meta.fileName ?? '');
    let url: string | null = null;
    try {
      url = await this.storage.presignedGetUrlWithDisposition(objectKey, fileName);
    } catch {
      url = null;
    }
    return {
      objectKey,
      fileName,
      mimeType: String(meta.mimeType ?? ''),
      size: Number(meta.size ?? 0),
      uploadedAt: String(meta.uploadedAt ?? ''),
      url,
    };
  }

  /** 审计日志（成功操作，非事务路径） */
  private async writeAudit(
    actor: RequestUser,
    action: string,
    targetId: string,
    reason: string,
    detail?: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.role,
        actorName: actor.name,
        action,
        targetType: 'application',
        targetId,
        result: 'SUCCESS',
        reason,
        ...(detail ? { detail: detail as Prisma.InputJsonValue } : {}),
      },
    });
  }

  /** 审计日志（事务路径：返回 PrismaPromise 供 $transaction 编排） */
  private writeAuditTx(
    actor: { id: string; role: RequestUser['role']; name: string },
    action: string,
    targetId: string,
    reason: string,
    detail?: Record<string, unknown>,
  ): Prisma.PrismaPromise<unknown> {
    return this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.role,
        actorName: actor.name,
        action,
        targetType: 'application',
        targetId,
        result: 'SUCCESS',
        reason,
        ...(detail ? { detail: detail as Prisma.InputJsonValue } : {}),
      },
    });
  }
}

// ---------------------------------------------------------------------------
// 纯函数工具
// ---------------------------------------------------------------------------

/** status_history JSONB → 类型化时间线（容错：非数组/缺字段忽略） */
export function parseHistory(value: Prisma.JsonValue | null): ApplicationStatusEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((e): e is Prisma.JsonObject => typeof e === 'object' && e !== null && !Array.isArray(e))
    .map((e) => ({
      status: String(e.status ?? '') as ApplicationStatusValue,
      at: String(e.at ?? ''),
      byUserId: e.byUserId == null ? null : String(e.byUserId),
      byRole: e.byRole == null ? null : String(e.byRole),
      note: e.note == null ? null : String(e.note),
    }));
}

/** Decimal → number（快照匹配度） */
function toNumber(value: Prisma.Decimal | null): number | null {
  if (value == null) {
    return null;
  }
  return Number(value);
}

/** JSONB → 对象（非对象返回 null） */
function asObject(value: Prisma.JsonValue | null): Prisma.JsonObject | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }
  return null;
}

/** JSONB → 数组（非数组返回 []） */
function asArray(value: Prisma.JsonValue | unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** 企业端状态事件 → 学生通知文案（F2-5 状态变更触发通知） */
const STATUS_EVENT_META: Record<
  ApplicationStatusValue,
  {
    title: string;
    content: (companyName: string, jobTitle: string, note?: string) => string;
  }
> = {
  SUBMITTED: {
    title: '投递已提交',
    content: (c, j) => `你已成功投递「${c} · ${j}」`,
  },
  VIEWED: {
    title: '企业已查看你的简历',
    content: (c, j) => `${c} 已查看你投递的「${j}」`,
  },
  INTERVIEW_INVITED: {
    title: '收到面试邀约',
    content: (c, j, note) =>
      `${c} 向你发送了「${j}」的面试邀约${note ? `：${note}` : '，请留意后续安排'}`,
  },
  OFFERED: {
    title: '恭喜，你已获得录用通知',
    content: (c, j, note) => `${c} 已录用你的「${j}」投递${note ? `：${note}` : ''}`,
  },
  REJECTED: {
    title: '投递结果：未通过',
    content: (c, j, note) =>
      `很遗憾，「${c} · ${j}」的投递未能通过${note ? `：${note}` : ''}。可在平台上继续投递其他岗位`,
  },
  WITHDRAWN: {
    title: '投递已撤销',
    content: (_c, j) => `你已撤销「${j}」的投递`,
  },
};
