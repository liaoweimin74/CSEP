import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  EmploymentType,
  Gender,
  Student,
  EducationLevel,
  TrainingStage,
} from '@prisma/client';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MinioStorageService } from '../enterprise/minio-storage.service';
import { MatchQueueService } from '../match/queue/match-queue.service';
import {
  RESUME_ALLOWED_MIME_TYPES,
  RESUME_MAX_SIZE,
  type ReplaceEducationDto,
  type ReplacePortfolioDto,
  type ReplaceProjectsDto,
  type ReplaceSkillsDto,
  type ResumeAttachmentMetaDto,
  type UpdateBasicInfoDto,
  type UpdateIntentionDto,
} from './dto/resume.dto';

/** 资料完整度各部分权重（合计 100） */
const COMPLETENESS_WEIGHTS = {
  basic: 20,
  education: 15,
  skills: 20,
  projects: 15,
  intention: 20,
  portfolio: 5,
  attachment: 5,
} as const;

/** 教育经历条目（students.education_experiences JSONB） */
export interface EducationExperience {
  school: string;
  major: string;
  degree: string;
  startDate: string;
  endDate: string;
  gpa?: number;
}

/** 技能条目（students.skills JSONB） */
export interface Skill {
  name: string;
  level?: string;
}

/** 项目/实习条目（students.projects JSONB） */
export interface ProjectExperience {
  name: string;
  role: string;
  type?: string;
  startDate: string;
  endDate: string;
  description: string;
  link?: string;
}

/** 作品链接条目（students.portfolio_links JSONB） */
export interface PortfolioLink {
  name: string;
  url: string;
}

/** 附件简历元信息（students.resume_attachment JSONB，与数据模型说明 §3.3 一致） */
export interface ResumeAttachmentMeta {
  objectKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

/** YYYY-MM 字符串比较用数值（2026-06 → 202606） */
function monthValue(period: string): number {
  const [y, m] = period.split('-');
  return Number(y) * 100 + Number(m ?? 1);
}

/**
 * ResumeService：学生结构化简历维护（T06 / F2-01~07 / 原型 P11）。
 *
 * 七组字段全部归属 students 表（基本信息列 + 四个 JSONB 列 + 求职意向结构化列）：
 *  1. 基本信息：gender/phone/summary（姓名、学号、校内邮箱、学历、年份注册后锁定）；
 *  2. 教育经历：education_experiences JSONB 全量替换（增删改在列表维度完成）；
 *  3. 技能：skills JSONB 全量替换；
 *  4. 项目/实习：projects JSONB 全量替换；
 *  5. 求职意向：结构化列（匹配打分直接读取，期望薪资须 min ≤ max）；
 *  6. 作品链接：portfolio_links JSONB 全量替换（URL 校验）；
 *  7. 附件简历：先上传 MinIO 拿 objectKey，再绑定元信息；旧附件在绑定成功后覆盖删除。
 *
 * 每次写操作后重算资料完整度 profile_completeness（0-100），并写审计日志；
 * 简历信息变更（基本信息/教育经历/技能/项目/求职意向/作品链接）通过 T13 触发钩子
 * 发 match.calculate 任务，异步重算该学生 × 全部在招岗位的匹配结果（F6-2）。
 */
@Injectable()
export class ResumeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: MinioStorageService,
    private readonly matchQueue: MatchQueueService,
  ) {}

  // -------------------------------------------------------------------------
  // 查询
  // -------------------------------------------------------------------------

  /** 读取当前学生完整简历（七组字段一次返回；附件仅元信息，不生成签名 URL） */
  async getMyResume(userId: string): Promise<ResumeView> {
    const student = await this.getOwnedStudent(userId);
    return this.toResumeView(student);
  }

  /**
   * 读取当前学生基本信息块（T17 API-2 新增轻量回显）：
   * 返回 ResumeView.basicInfo 同构视图（P11 数据源口径：GET /students/me/resume 为主，
   * 本端点供基本信息块轻量读取 / 编辑回显，两者 basicInfo 结构一致）。
   */
  async getMyBasicInfo(userId: string): Promise<ResumeView['basicInfo']> {
    const student = await this.getOwnedStudent(userId);
    return this.toResumeView(student).basicInfo;
  }

  /** 附件预览/下载：校验归属后返回 MinIO 预签名 URL（10 分钟有效） */
  async getAttachmentUrl(
    userId: string,
    mode: 'preview' | 'download',
  ): Promise<{ url: string; fileName: string; mimeType: string | null; expiresIn: number }> {
    const student = await this.getOwnedStudent(userId);
    const meta = student.resumeAttachment as ResumeAttachmentMeta | null;
    if (!meta?.objectKey) {
      throw new NotFoundException('尚未上传附件简历');
    }
    // 预览：内联展示；下载：URL 中带 response-content-disposition 触发浏览器下载
    const expiresIn = 600;
    let url: string;
    if (mode === 'download') {
      url = await this.storage.presignedGetUrlWithDisposition(meta.objectKey, meta.fileName);
    } else {
      url = await this.storage.presignedGetUrl(meta.objectKey);
    }
    return { url, fileName: meta.fileName, mimeType: meta.mimeType ?? null, expiresIn };
  }

  // -------------------------------------------------------------------------
  // 1. 基本信息
  // -------------------------------------------------------------------------

  async updateBasicInfo(userId: string, dto: UpdateBasicInfoDto): Promise<ResumeView> {
    const student = await this.getOwnedStudent(userId);
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.student.update({
        where: { id: student.id },
        data: {
          gender: (dto.gender ?? student.gender) as Gender,
          summary: dto.summary ?? null,
          ...(dto.gradeStage !== undefined ? { gradeStage: dto.gradeStage } : {}),
        },
      });
      if (dto.phone !== undefined) {
        await tx.user.update({ where: { id: userId }, data: { phone: dto.phone } });
      }
      return row;
    });
    await this.writeAudit(userId, 'resume.basic.update', student.id, '更新基本信息');
    this.enqueueMatchRecalc(student.id, 'basic.update');
    return this.toResumeView({
      ...updated,
      userPhone: dto.phone ?? student.userPhone,
      userEmail: student.userEmail,
    });
  }

  // -------------------------------------------------------------------------
  // 2. 教育经历（列表全量替换 = 增删改）
  // -------------------------------------------------------------------------

  async replaceEducation(userId: string, dto: ReplaceEducationDto): Promise<ResumeView> {
    const student = await this.getOwnedStudent(userId);
    this.assertPeriodOrder(dto.items.map((i) => ({ s: i.startDate, e: i.endDate })));
    const items: EducationExperience[] = dto.items.map((i) => ({
      school: i.school.trim(),
      major: i.major.trim(),
      degree: i.degree,
      startDate: i.startDate,
      endDate: i.endDate,
      ...(i.gpa !== undefined ? { gpa: i.gpa } : {}),
    }));
    const updated = await this.prisma.student.update({
      where: { id: student.id },
      data: { educationExperiences: items as unknown as Prisma.InputJsonValue },
    });
    await this.writeAudit(
      userId,
      'resume.education.replace',
      student.id,
      `保存教育经历 ${items.length} 段`,
    );
    this.enqueueMatchRecalc(student.id, 'education.replace');
    return this.toResumeView({
      ...updated,
      userPhone: student.userPhone,
      userEmail: student.userEmail,
    });
  }

  // -------------------------------------------------------------------------
  // 3. 技能
  // -------------------------------------------------------------------------

  async replaceSkills(userId: string, dto: ReplaceSkillsDto): Promise<ResumeView> {
    const student = await this.getOwnedStudent(userId);
    const items: Skill[] = dto.items.map((i) => ({
      name: i.name.trim(),
      ...(i.level !== undefined ? { level: i.level } : {}),
    }));
    const updated = await this.prisma.student.update({
      where: { id: student.id },
      data: { skills: items as unknown as Prisma.InputJsonValue },
    });
    await this.writeAudit(
      userId,
      'resume.skills.replace',
      student.id,
      `保存技能 ${items.length} 项`,
    );
    this.enqueueMatchRecalc(student.id, 'skills.replace');
    return this.toResumeView({
      ...updated,
      userPhone: student.userPhone,
      userEmail: student.userEmail,
    });
  }

  // -------------------------------------------------------------------------
  // 4. 项目/实习
  // -------------------------------------------------------------------------

  async replaceProjects(userId: string, dto: ReplaceProjectsDto): Promise<ResumeView> {
    const student = await this.getOwnedStudent(userId);
    this.assertPeriodOrder(dto.items.map((i) => ({ s: i.startDate, e: i.endDate })));
    const items: ProjectExperience[] = dto.items.map((i) => ({
      name: i.name.trim(),
      role: i.role.trim(),
      ...(i.type !== undefined ? { type: i.type } : {}),
      startDate: i.startDate,
      endDate: i.endDate,
      description: i.description,
      ...(i.link !== undefined ? { link: i.link } : {}),
    }));
    const updated = await this.prisma.student.update({
      where: { id: student.id },
      data: { projects: items as unknown as Prisma.InputJsonValue },
    });
    await this.writeAudit(
      userId,
      'resume.projects.replace',
      student.id,
      `保存项目/实习 ${items.length} 段`,
    );
    this.enqueueMatchRecalc(student.id, 'projects.replace');
    return this.toResumeView({
      ...updated,
      userPhone: student.userPhone,
      userEmail: student.userEmail,
    });
  }

  // -------------------------------------------------------------------------
  // 5. 求职意向（匹配关键字段）
  // -------------------------------------------------------------------------

  async updateIntention(userId: string, dto: UpdateIntentionDto): Promise<ResumeView> {
    const student = await this.getOwnedStudent(userId);
    if (dto.expectedSalaryMax < dto.expectedSalaryMin) {
      throw new BadRequestException('期望薪资上限不能低于下限');
    }
    const updated = await this.prisma.student.update({
      where: { id: student.id },
      data: {
        expectedJobDirection: dto.expectedJobDirection.trim(),
        expectedCities: dto.expectedCities.map((c) => c.trim()),
        expectedSalaryMin: dto.expectedSalaryMin,
        expectedSalaryMax: dto.expectedSalaryMax,
        employmentType: dto.employmentType,
      },
    });
    await this.writeAudit(userId, 'resume.intention.update', student.id, '更新求职意向');
    this.enqueueMatchRecalc(student.id, 'intention.update');
    return this.toResumeView({
      ...updated,
      userPhone: student.userPhone,
      userEmail: student.userEmail,
    });
  }

  // -------------------------------------------------------------------------
  // 6. 作品链接
  // -------------------------------------------------------------------------

  async replacePortfolio(userId: string, dto: ReplacePortfolioDto): Promise<ResumeView> {
    const student = await this.getOwnedStudent(userId);
    const items: PortfolioLink[] = dto.items.map((i) => ({
      name: i.name.trim(),
      url: i.url.trim(),
    }));
    const updated = await this.prisma.student.update({
      where: { id: student.id },
      data: { portfolioLinks: items as unknown as Prisma.InputJsonValue },
    });
    await this.writeAudit(
      userId,
      'resume.portfolio.replace',
      student.id,
      `保存作品链接 ${items.length} 条`,
    );
    this.enqueueMatchRecalc(student.id, 'portfolio.replace');
    return this.toResumeView({
      ...updated,
      userPhone: student.userPhone,
      userEmail: student.userEmail,
    });
  }

  // -------------------------------------------------------------------------
  // 7. 附件简历（上传 → 绑定；预览/下载）
  // -------------------------------------------------------------------------

  /**
   * 附件上传（注册前置步骤同款两段式）：校验类型/大小后写入 MinIO，
   * 返回对象 Key 与元信息；此时尚未绑定到简历，重复上传产生的孤儿对象由清理策略处理。
   */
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
      !RESUME_ALLOWED_MIME_TYPES.includes(
        file.mimetype as (typeof RESUME_ALLOWED_MIME_TYPES)[number],
      )
    ) {
      throw new BadRequestException('附件简历仅支持 PDF/Word 格式');
    }
    if (file.size > RESUME_MAX_SIZE) {
      throw new BadRequestException('附件简历不能超过 5MB');
    }
    const ext =
      file.mimetype === 'application/pdf'
        ? 'pdf'
        : file.mimetype === 'application/msword'
          ? 'doc'
          : 'docx';
    const objectKey = `resumes/${crypto.randomUUID()}.${ext}`;
    await this.storage.putObject(objectKey, file.buffer, file.mimetype);
    return { objectKey, fileName: file.originalname, mimeType: file.mimetype, size: file.size };
  }

  /** 绑定附件元信息（覆盖旧附件）；旧对象在新对象写库成功后删除 */
  async bindAttachment(userId: string, meta: ResumeAttachmentMetaDto): Promise<ResumeView> {
    const student = await this.getOwnedStudent(userId);
    const previous = student.resumeAttachment as ResumeAttachmentMeta | null;
    const next: ResumeAttachmentMeta = {
      objectKey: meta.objectKey,
      fileName: meta.fileName,
      mimeType: meta.mimeType,
      size: meta.size,
      uploadedAt: new Date().toISOString(),
    };
    const updated = await this.prisma.student.update({
      where: { id: student.id },
      data: { resumeAttachment: next as unknown as Prisma.InputJsonValue },
    });
    if (previous && previous.objectKey && previous.objectKey !== next.objectKey) {
      await this.storage.removeObject(previous.objectKey).catch(() => undefined);
    }
    await this.writeAudit(
      userId,
      'resume.attachment.bind',
      student.id,
      `上传附件简历 ${meta.fileName}`,
    );
    return this.toResumeView({
      ...updated,
      userPhone: student.userPhone,
      userEmail: student.userEmail,
    });
  }

  /** 删除附件（对象与元信息一并清除；可选，作为补充材料） */
  async removeAttachment(userId: string): Promise<ResumeView> {
    const student = await this.getOwnedStudent(userId);
    const previous = student.resumeAttachment as ResumeAttachmentMeta | null;
    const updated = await this.prisma.student.update({
      where: { id: student.id },
      data: { resumeAttachment: Prisma.DbNull },
    });
    if (previous?.objectKey) {
      await this.storage.removeObject(previous.objectKey).catch(() => undefined);
    }
    await this.writeAudit(userId, 'resume.attachment.remove', student.id, '删除附件简历');
    return this.toResumeView({
      ...updated,
      userPhone: student.userPhone,
      userEmail: student.userEmail,
    });
  }

  // -------------------------------------------------------------------------

  /** 取当前登录学生的 Student 记录（附带账号手机号/邮箱）；账号非学生或无学生资料时拒绝 */
  private async getOwnedStudent(
    userId: string,
  ): Promise<Student & { userPhone: string | null; userEmail: string | null }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { student: true },
    });
    if (!user || user.role !== 'STUDENT' || !user.student) {
      throw new ForbiddenException('当前账号没有学生简历');
    }
    return { ...user.student, userPhone: user.phone, userEmail: user.email };
  }

  /** 起止时间顺序校验：结束须晚于开始 */
  private assertPeriodOrder(pairs: Array<{ s: string; e: string }>): void {
    for (const { s, e } of pairs) {
      if (monthValue(e) <= monthValue(s)) {
        throw new BadRequestException(`结束时间（${e}）须晚于开始时间（${s}）`);
      }
    }
  }

  /** 资料完整度：七组字段加权（需求 F2-1/验收「资料完整度」口径） */
  private computeCompleteness(view: {
    summary: string | null;
    phone: string | null;
    education: unknown[];
    skills: unknown[];
    projects: unknown[];
    intention: boolean;
    portfolio: unknown[];
    attachment: boolean;
  }): number {
    let score = 0;
    if (view.phone) score += COMPLETENESS_WEIGHTS.basic;
    else if (view.summary) score += COMPLETENESS_WEIGHTS.basic / 2;
    if (view.education.length > 0) score += COMPLETENESS_WEIGHTS.education;
    if (view.skills.length > 0) score += COMPLETENESS_WEIGHTS.skills;
    if (view.projects.length > 0) score += COMPLETENESS_WEIGHTS.projects;
    if (view.intention) score += COMPLETENESS_WEIGHTS.intention;
    if (view.portfolio.length > 0) score += COMPLETENESS_WEIGHTS.portfolio;
    if (view.attachment) score += COMPLETENESS_WEIGHTS.attachment;
    return Math.min(100, Math.round(score));
  }

  /** Student 行 → 前端视图（含完整度重算；不落库持久化，实时计算即可） */
  private toResumeView(
    student: Student & { userPhone: string | null; userEmail: string | null },
  ): ResumeView {
    const education = (student.educationExperiences as EducationExperience[] | null) ?? [];
    const skills = (student.skills as Skill[] | null) ?? [];
    const projects = (student.projects as ProjectExperience[] | null) ?? [];
    const portfolio = (student.portfolioLinks as PortfolioLink[] | null) ?? [];
    const attachment = (student.resumeAttachment as ResumeAttachmentMeta | null) ?? null;
    const intention = Boolean(
      student.expectedJobDirection &&
      student.expectedCities.length > 0 &&
      student.expectedSalaryMin !== null,
    );
    const view: ResumeView = {
      basicInfo: {
        name: student.name,
        gender: student.gender,
        studentNo: student.studentNo,
        email: student.userEmail,
        phone: student.userPhone,
        major: student.major,
        degree: student.degree as EducationLevel,
        gradeStage: student.gradeStage,
        enrollmentYear: student.enrollmentYear,
        graduationYear: student.graduationYear,
        summary: student.summary,
      },
      educationExperiences: education,
      skills,
      projects,
      intention: {
        expectedJobDirection: student.expectedJobDirection,
        expectedCities: student.expectedCities,
        expectedSalaryMin: student.expectedSalaryMin,
        expectedSalaryMax: student.expectedSalaryMax,
        employmentType: student.employmentType,
      },
      portfolioLinks: portfolio,
      resumeAttachment: attachment,
      profileCompleteness: this.computeCompleteness({
        summary: student.summary,
        phone: student.userPhone,
        education,
        skills,
        projects,
        intention,
        portfolio,
        attachment: Boolean(attachment),
      }),
    };
    return view;
  }

  /**
   * T13 触发钩子：简历信息变更 → match.calculate(STUDENT)。
   * 入队为 fire-and-forget（内部去重合并 + 失败仅计指标），不阻塞写接口；
   * 附件上传/删除不影响任何打分输入（语义文本不含附件），故不触发重算。
   */
  private enqueueMatchRecalc(studentId: string, action: string): void {
    this.matchQueue.enqueueStudentChanged(studentId, `resume.${action}`);
  }

  private writeAudit(
    userId: string,
    action: string,
    studentId: string,
    reason: string,
  ): Promise<unknown> {
    return this.prisma.auditLog.create({
      data: {
        actorId: userId,
        actorRole: 'STUDENT',
        action,
        targetType: 'student',
        targetId: studentId,
        result: 'SUCCESS',
        reason,
      },
    });
  }
}

// ---------------------------------------------------------------------------
// 视图类型
// ---------------------------------------------------------------------------

/** 简历视图：七组字段 + 完整度（前端 P11 数据契约） */
export interface ResumeView {
  basicInfo: {
    name: string;
    gender: Gender;
    studentNo: string;
    email: string | null;
    phone: string | null;
    major: string;
    degree: EducationLevel;
    /** 培养阶段/年级（T17 新增：8 值枚举，仅作 F12 展示、不作匹配开关判据） */
    gradeStage: TrainingStage;
    enrollmentYear: number;
    graduationYear: number;
    summary: string | null;
  };
  educationExperiences: EducationExperience[];
  skills: Skill[];
  projects: ProjectExperience[];
  intention: {
    expectedJobDirection: string | null;
    expectedCities: string[];
    expectedSalaryMin: number | null;
    expectedSalaryMax: number | null;
    employmentType: EmploymentType;
  };
  portfolioLinks: PortfolioLink[];
  resumeAttachment: ResumeAttachmentMeta | null;
  profileCompleteness: number;
}
