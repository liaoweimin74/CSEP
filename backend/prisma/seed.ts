/**
 * 学生就业平台（CSEP）· 种子数据脚本
 *
 * 用法（backend/ 目录下）：
 *   npx prisma db seed              # 幂等种子（upsert，可重复执行）
 *   npm run db:seed                 # 同上
 *   npm run db:reset                # 危险：清空业务数据后重新执行迁移与种子
 *
 * 说明：
 *   - 全部写入使用 upsert（按唯一键定位），重复执行不产生重复数据；
 *   - 密码统一为 `Passw0rd!`（bcrypt 10 轮哈希），仅供开发/演示环境使用；
 *   - embedding 列（vector(1536)）不在种子中写入真实向量——语义向量由
 *     T12（AI 语义匹配）任务在运行期生成；种子通过 $executeRawUnsafe 写入
 *     零向量仅用于让 HNSW 索引有样例数据可查（零向量余弦相似度恒为 0，
 *     不会干扰真实匹配结果）；
 *   - match_results 中的维度得分由种子内置的规则打分函数（与 F6-1 权重
 *     一致）计算生成，保证演示数据可复算、可解释。
 */

import { PrismaClient, Prisma, type UserRole, type AccountStatus } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

/** 统一演示密码 */
const DEMO_PASSWORD = 'Passw0rd!';

/** F6-1 默认匹配权重（技能 30 / 学历专业 20 / 地点 15 / 薪资 15 / 方向语义 12 / 经历语义 8） */
const DEFAULT_WEIGHTS = {
  skill: 0.3,
  educationMajor: 0.2,
  location: 0.15,
  salary: 0.15,
  directionSemantic: 0.12,
  experienceSemantic: 0.08,
} as const;

type Weights = typeof DEFAULT_WEIGHTS;

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function daysLater(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

/** 0-100 的维度得分，clamp 到两位小数 */
function score(n: number): number {
  return Math.round(Math.min(100, Math.max(0, n)) * 100) / 100;
}

/**
 * 种子内置的简化规则打分（与 T11 匹配引擎口径一致，仅用于生成演示数据）。
 * 语义维度（directionSemantic / experienceSemantic）在种子数据中按给定值填充。
 */
function computeMatch(
  student: {
    skills: Array<{ name: string }>;
    major: string;
    degree: string;
    expectedCities: string[];
    expectedSalaryMin: number | null;
    expectedSalaryMax: number | null;
  },
  job: {
    skillTags: string[];
    majorRequirement: string | null;
    educationRequirement: string;
    city: string | null;
    salaryMin: number | null;
    salaryMax: number | null;
    directionSemantic: number;
    experienceSemantic: number;
  },
  weights: Weights = DEFAULT_WEIGHTS,
): {
  matchScore: number;
  skillScore: number;
  educationMajorScore: number;
  locationScore: number;
  salaryScore: number;
  reason: string;
} {
  // 技能匹配：岗位技能标签被学生命中的比例
  const studentSkills = student.skills.map((s) => s.name.toLowerCase());
  const hit = job.skillTags.filter((t) => studentSkills.includes(t.toLowerCase()));
  const skillScore = job.skillTags.length === 0 ? 60 : (hit.length / job.skillTags.length) * 100;

  // 学历/专业：学历达标即满分，专业包含即满分
  const degreeOrder = ['ASSOCIATE', 'BACHELOR', 'MASTER', 'DOCTORATE'];
  const requirementOk =
    job.educationRequirement === 'ANY' ||
    degreeOrder.indexOf(student.degree) >= degreeOrder.indexOf(job.educationRequirement);
  const majorOk =
    !job.majorRequirement ||
    job.majorRequirement.includes(student.major) ||
    student.major.includes(job.majorRequirement);
  const educationMajorScore = (requirementOk ? 60 : 0) + (majorOk ? 40 : 0);

  // 地点：期望城市命中
  const locationScore =
    student.expectedCities.length === 0
      ? 50
      : job.city && student.expectedCities.includes(job.city)
        ? 100
        : 0;

  // 薪资：岗位区间与期望区间的重叠度
  let salaryScore = 60;
  if (student.expectedSalaryMin != null && job.salaryMax != null) {
    salaryScore = job.salaryMax >= student.expectedSalaryMin ? 100 : 40;
  } else if (student.expectedSalaryMax != null && job.salaryMin != null) {
    salaryScore = job.salaryMin <= student.expectedSalaryMax ? 100 : 40;
  }

  const matchScore =
    skillScore * weights.skill +
    educationMajorScore * weights.educationMajor +
    locationScore * weights.location +
    salaryScore * weights.salary +
    job.directionSemantic * weights.directionSemantic +
    job.experienceSemantic * weights.experienceSemantic;

  const reason =
    `技能命中 ${hit.length}/${job.skillTags.length || '-'} 项（${hit.join('、') || '无命中'}）；` +
    `学历/专业${requirementOk ? '符合' : '不符'}且专业${majorOk ? '对口' : '不对口'}；` +
    `期望城市${locationScore === 100 ? '命中' : locationScore === 0 ? '未命中' : '未填写'}${job.city ?? ''}；` +
    `薪资区间${salaryScore === 100 ? '覆盖期望' : '部分重叠'}。`;

  return {
    matchScore: score(matchScore),
    skillScore: score(skillScore),
    educationMajorScore: score(educationMajorScore),
    locationScore: score(locationScore),
    salaryScore: score(salaryScore),
    reason,
  };
}

/** 1536 维零向量文本（pgvector 字面量） */
function zeroVector(dim = 1536): string {
  return `[${new Array(dim).fill(0).join(',')}]`;
}

// ---------------------------------------------------------------------------
// 1. 用户 / 学生 / 企业
// ---------------------------------------------------------------------------

async function seedUsers(): Promise<{
  admin: { id: string };
  sysAdmin: { id: string };
  students: Array<{ userId: string; studentId: string; name: string }>;
  enterpriseUserIds: Record<string, string>;
}> {
  // 管理员（就业办 + 系统管理员）：直接 ACTIVE
  const admin = await prisma.user.upsert({
    where: { username: 'admin01' },
    update: {},
    create: {
      username: 'admin01',
      passwordHash: hashPassword(DEMO_PASSWORD),
      role: 'EMPLOYMENT_ADMIN' satisfies UserRole,
      status: 'ACTIVE' satisfies AccountStatus,
      name: '就业办管理员',
      email: 'admin01@university.edu.cn',
      emailVerifiedAt: new Date(),
      lastLoginAt: daysAgo(1),
    },
  });

  const sysAdmin = await prisma.user.upsert({
    where: { username: 'sysadmin' },
    update: {},
    create: {
      username: 'sysadmin',
      passwordHash: hashPassword(DEMO_PASSWORD),
      role: 'SYSTEM_ADMIN' satisfies UserRole,
      status: 'ACTIVE' satisfies AccountStatus,
      name: '系统管理员',
      email: 'sysadmin@university.edu.cn',
      emailVerifiedAt: new Date(),
    },
  });

  // 学生（与原型 P10~P16 演示数据对齐）
  const studentSeeds = [
    {
      username: '2023123456',
      name: '张明',
      major: '计算机科学与技术',
      degree: 'BACHELOR' as const,
      enrollmentYear: 2022,
      graduationYear: 2026,
      summary: '热爱后端开发，熟悉 Java 与 Spring Boot 生态，有校园项目落地经验。',
      skills: [
        { name: 'Java', level: '熟练' },
        { name: 'Spring Boot', level: '熟练' },
        { name: 'MySQL', level: '掌握' },
        { name: 'Python', level: '了解' },
      ],
      projects: [
        {
          name: '校园二手交易平台',
          role: '后端负责人',
          type: '项目',
          startDate: '2025-03',
          endDate: '2025-06',
          description: '基于 Spring Boot 实现商品发布与订单模块，设计消息通知模块。',
          link: 'https://github.com/zhangming/campus-market',
        },
      ],
      expectedJobDirection: '后端开发',
      expectedCities: ['北京'],
      expectedSalaryMin: 15000,
      expectedSalaryMax: 25000,
      employmentType: 'FULL_TIME' as const,
      portfolioLinks: [{ name: 'GitHub', url: 'https://github.com/zhangming' }],
      privacyLevel: 'VISIBLE_TO_ENTERPRISE' as const,
      profileCompleteness: 80,
    },
    {
      username: '2023123478',
      name: '李婷',
      major: '软件工程',
      degree: 'BACHELOR' as const,
      enrollmentYear: 2022,
      graduationYear: 2026,
      summary: '前端方向，熟悉 React 与 TypeScript，关注交互与可访问性。',
      skills: [
        { name: 'React', level: '熟练' },
        { name: 'TypeScript', level: '熟练' },
        { name: 'Node.js', level: '掌握' },
      ],
      projects: [
        {
          name: '实验室管理系统',
          role: '前端开发',
          type: '项目',
          startDate: '2025-09',
          endDate: '2025-12',
          description: '独立完成前端页面与组件库封装，覆盖设备预约全流程。',
        },
      ],
      expectedJobDirection: '前端开发',
      expectedCities: ['上海'],
      expectedSalaryMin: 12000,
      expectedSalaryMax: 20000,
      employmentType: 'FULL_TIME' as const,
      portfolioLinks: [],
      privacyLevel: 'VISIBLE_TO_ENTERPRISE' as const,
      profileCompleteness: 75,
    },
    {
      username: '2023123490',
      name: '王强',
      major: '电子信息工程',
      degree: 'BACHELOR' as const,
      enrollmentYear: 2022,
      graduationYear: 2026,
      summary: '嵌入式方向，熟悉 C++ 与 Linux 平台开发。',
      skills: [
        { name: 'C++', level: '熟练' },
        { name: '嵌入式', level: '掌握' },
        { name: 'Linux', level: '掌握' },
      ],
      projects: [],
      expectedJobDirection: '嵌入式开发',
      expectedCities: ['合肥'],
      expectedSalaryMin: 10000,
      expectedSalaryMax: 18000,
      employmentType: 'FULL_TIME' as const,
      portfolioLinks: [],
      privacyLevel: 'ADMIN_ONLY' as const,
      profileCompleteness: 55,
    },
  ];

  const students: Array<{ userId: string; studentId: string; name: string }> = [];
  for (const s of studentSeeds) {
    const user = await prisma.user.upsert({
      where: { username: s.username },
      update: {},
      create: {
        username: s.username,
        passwordHash: hashPassword(DEMO_PASSWORD),
        role: 'STUDENT' satisfies UserRole,
        status: 'ACTIVE' satisfies AccountStatus,
        name: s.name,
        email: `${s.username.toLowerCase()}@university.edu.cn`,
        emailVerifiedAt: daysAgo(30),
        phone: '138****0000',
        lastLoginAt: daysAgo(2),
      },
    });
    const student = await prisma.student.upsert({
      where: { studentNo: s.username },
      update: {},
      create: {
        userId: user.id,
        studentNo: s.username,
        name: s.name,
        major: s.major,
        degree: s.degree,
        enrollmentYear: s.enrollmentYear,
        graduationYear: s.graduationYear,
        summary: s.summary,
        educationExperiences: [
          {
            school: '本校',
            major: s.major,
            degree: s.degree,
            startDate: `${s.enrollmentYear}-09`,
            endDate: `${s.graduationYear}-06`,
          },
        ],
        skills: s.skills,
        projects: s.projects,
        expectedJobDirection: s.expectedJobDirection,
        expectedCities: s.expectedCities,
        expectedSalaryMin: s.expectedSalaryMin,
        expectedSalaryMax: s.expectedSalaryMax,
        employmentType: s.employmentType,
        portfolioLinks: s.portfolioLinks,
        privacyLevel: s.privacyLevel,
        profileCompleteness: s.profileCompleteness,
        embeddingModel: 'seed-placeholder',
        embeddingUpdatedAt: new Date(),
      },
    });
    // 写入占位零向量，保证向量列与 HNSW 索引有样例数据（真实向量由 T12 生成）
    await prisma.$executeRawUnsafe(
      `UPDATE "students" SET "intention_embedding" = $1::vector, "experience_embedding" = $1::vector WHERE "id" = $2::uuid`,
      zeroVector(),
      student.id,
    );
    students.push({ userId: user.id, studentId: student.id, name: s.name });
  }

  // 企业（与原型 P20~P25 演示数据对齐）
  const enterpriseSeeds = [
    {
      username: 'star-tech',
      name: '星辰科技',
      fullName: '星辰科技有限公司',
      creditCode: '91110108MA00XXXX1A',
      industry: '互联网/信息技术',
      scale: 'SIZE_100_500' as const,
      contactName: '陈HR',
      contactPhone: '010-88886666',
      description: '星辰科技专注企业级软件开发，为应届毕业生提供完善的导师培养体系。',
    },
    {
      username: 'yuanxin-info',
      name: '远信信息',
      fullName: '远信信息技术有限公司',
      creditCode: '91310000MA00XXXX2B',
      industry: '互联网/信息技术',
      scale: 'SIZE_20_100' as const,
      contactName: '刘经理',
      contactPhone: '021-66668888',
      description: '远信信息聚焦数据服务与智能分析平台。',
    },
    {
      username: 'zhitu-data',
      name: '智图数据',
      fullName: '智图数据科技有限公司',
      creditCode: '91110100MA00XXXX3C',
      industry: '数据服务',
      scale: 'OVER_500' as const,
      contactName: '赵HR',
      contactPhone: '010-66669999',
      description: '智图数据提供地理信息与大数据分析服务。',
    },
    {
      username: 'hefei-iot',
      name: '合肥智能装备',
      fullName: '合肥智能装备股份有限公司',
      creditCode: '91340100MA00XXXX4D',
      industry: '智能制造',
      scale: 'SIZE_100_500' as const,
      contactName: '孙工',
      contactPhone: '0551-66886688',
      description: '合肥智能装备从事工业自动化与嵌入式设备研发。',
    },
  ];

  const enterpriseUserIds: Record<string, string> = {};
  for (const e of enterpriseSeeds) {
    const user = await prisma.user.upsert({
      where: { username: e.username },
      update: {},
      create: {
        username: e.username,
        passwordHash: hashPassword(DEMO_PASSWORD),
        role: 'ENTERPRISE' satisfies UserRole,
        status: 'ACTIVE' satisfies AccountStatus,
        name: e.contactName,
        email: `${e.username}@company.example.com`,
        emailVerifiedAt: daysAgo(20),
        phone: e.contactPhone,
      },
    });
    await prisma.enterprise.upsert({
      where: { unifiedSocialCreditCode: e.creditCode },
      update: {},
      create: {
        userId: user.id,
        name: e.fullName,
        unifiedSocialCreditCode: e.creditCode,
        industry: e.industry,
        scale: e.scale,
        contactName: e.contactName,
        contactPhone: e.contactPhone,
        description: e.description,
        website: `https://www.${e.username}.example.com`,
        businessLicenseKey: `licenses/${e.username}/business-license.png`,
        businessLicenseName: '营业执照扫描件.png',
        businessLicenseMimeType: 'image/png',
        businessLicenseUploadedAt: daysAgo(20),
        status: 'ACTIVE' satisfies AccountStatus,
      },
    });
    enterpriseUserIds[e.name] = user.id;
  }

  return { admin, sysAdmin, students, enterpriseUserIds };
}

// ---------------------------------------------------------------------------
// 2. 抓取源（M2 使用，先落基础配置）
// ---------------------------------------------------------------------------

async function seedCrawlSources(adminId: string): Promise<Record<string, string>> {
  const sources = [
    {
      name: '国家大学生就业服务平台',
      baseUrl: 'https://www.ncss.cn',
      sourceType: 'GOVERNMENT' as const,
      rule: {
        type: 'api',
        listPath: '/student/jobs/api',
        fields: { title: 'jobName', company: 'corpName', city: 'city', salary: 'salary' },
      },
    },
    {
      name: '省人才事业单位招聘',
      baseUrl: 'https://rc.gov.example.cn',
      sourceType: 'PUBLIC_SERVICE' as const,
      rule: {
        type: 'html',
        listSelector: '.job-list .item',
        fields: { title: '.job-title', company: '.corp', city: '.city' },
      },
    },
    {
      name: '大厂公开校招公告',
      baseUrl: 'https://campus.example.com/jobs',
      sourceType: 'COMPANY_CAREER' as const,
      rule: {
        type: 'html',
        listSelector: '.campus-job',
        fields: { title: 'h3', company: '.company', location: '.addr' },
      },
    },
  ];

  const map: Record<string, string> = {};
  for (const s of sources) {
    const row = await prisma.crawlSource.upsert({
      where: { name: s.name },
      update: {},
      create: {
        name: s.name,
        baseUrl: s.baseUrl,
        sourceType: s.sourceType,
        rule: s.rule,
        enabled: true,
        cronExpression: '0 2 * * *',
        rateLimitMs: 1000,
        complianceStatus: 'PASSED',
        complianceCheckedAt: daysAgo(3),
        complianceNote: '已核验 robots.txt 允许抓取与官方接口授权（演示数据）',
        createdById: adminId,
      },
    });
    map[s.name] = row.id;
  }
  return map;
}

// ---------------------------------------------------------------------------
// 3. 岗位（手工 + 抓取，与原型 P13/P30 演示数据对齐）
// ---------------------------------------------------------------------------

interface JobSeed {
  companyName: string;
  title: string;
  description: string;
  salaryMin: number;
  salaryMax: number;
  location: string;
  city: string;
  educationRequirement: 'BACHELOR' | 'MASTER' | 'ANY';
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: 'FULL_TIME' | 'INTERNSHIP';
  status: 'PUBLISHED' | 'PENDING_REVIEW' | 'DRAFT' | 'EXPIRED';
  sourceType: 'MANUAL' | 'CRAWLED';
  crawlSourceName?: string;
  sourceExternalId?: string;
  crawlConfidence?: number;
  needsManualReview?: boolean;
  publishedDaysAgo?: number;
  deadlineInDays?: number;
}

async function seedJobs(
  enterpriseNameToUserId: Record<string, string>,
  crawlSources: Record<string, string>,
): Promise<Array<{ id: string; title: string; companyName: string }>> {
  const jobs: JobSeed[] = [
    {
      companyName: '星辰科技',
      title: 'Java开发工程师',
      description:
        '参与服务端开发与维护，负责核心系统模块设计与实现；要求熟悉 Java、Spring Boot、MySQL 等主流技术栈，具备良好的沟通与团队协作能力。',
      salaryMin: 15000,
      salaryMax: 25000,
      location: '北京',
      city: '北京',
      educationRequirement: 'BACHELOR',
      majorRequirement: '计算机',
      skillTags: ['Java', 'Spring Boot', 'MySQL'],
      employmentType: 'FULL_TIME',
      status: 'PUBLISHED',
      sourceType: 'MANUAL',
      publishedDaysAgo: 3,
      deadlineInDays: 190,
    },
    {
      companyName: '远信信息',
      title: '前端开发工程师',
      description:
        '参与 Web 前端架构设计与页面开发，负责组件库建设与性能优化；要求熟悉 React、TypeScript，具备良好的工程化意识。',
      salaryMin: 12000,
      salaryMax: 20000,
      location: '上海',
      city: '上海',
      educationRequirement: 'BACHELOR',
      majorRequirement: null,
      skillTags: ['React', 'TypeScript', 'Node.js'],
      employmentType: 'FULL_TIME',
      status: 'PUBLISHED',
      sourceType: 'CRAWLED',
      crawlSourceName: '大厂公开校招公告',
      sourceExternalId: 'campus-2026-fe-001',
      crawlConfidence: 0.92,
      publishedDaysAgo: 4,
      deadlineInDays: 205,
    },
    {
      companyName: '智图数据',
      title: '数据分析师',
      description:
        '负责业务数据分析与报表搭建，参与数据仓库建模；要求熟悉 Python、SQL，具备良好的数据敏感度与表达沟通能力。',
      salaryMin: 18000,
      salaryMax: 30000,
      location: '北京',
      city: '北京',
      educationRequirement: 'MASTER',
      majorRequirement: null,
      skillTags: ['Python', 'SQL'],
      employmentType: 'FULL_TIME',
      status: 'PUBLISHED',
      sourceType: 'MANUAL',
      publishedDaysAgo: 6,
      deadlineInDays: 222,
    },
    {
      companyName: '合肥智能装备',
      title: '嵌入式软件工程师',
      description:
        '负责嵌入式设备的软件开发与调试，参与驱动与应用层开发；要求熟悉 C++、Linux、串口通信，有硬件联调经验优先。',
      salaryMin: 10000,
      salaryMax: 18000,
      location: '合肥',
      city: '合肥',
      educationRequirement: 'BACHELOR',
      majorRequirement: '电子信息',
      skillTags: ['C++', '嵌入式', 'Linux'],
      employmentType: 'FULL_TIME',
      status: 'PUBLISHED',
      sourceType: 'CRAWLED',
      crawlSourceName: '国家大学生就业服务平台',
      sourceExternalId: 'ncss-2026-emb-017',
      crawlConfidence: 0.86,
      publishedDaysAgo: 5,
      deadlineInDays: 198,
    },
    {
      companyName: '星辰科技',
      title: '运维实习生',
      description:
        '协助运维团队完成日常巡检、监控告警处理与脚本编写；要求了解 Linux 与 Shell，能保证每周 4 天实习时间。',
      salaryMin: 4000,
      salaryMax: 6000,
      location: '北京',
      city: '北京',
      educationRequirement: 'ANY',
      majorRequirement: null,
      skillTags: ['Linux', 'Shell'],
      employmentType: 'INTERNSHIP',
      status: 'PUBLISHED',
      sourceType: 'MANUAL',
      publishedDaysAgo: 32,
      deadlineInDays: -20,
    },
    {
      companyName: '远信信息',
      title: '测试工程师',
      description: '负责产品功能测试与自动化用例维护；要求熟悉测试流程与常用用例管理工具。',
      salaryMin: 9000,
      salaryMax: 15000,
      location: '上海',
      city: '上海',
      educationRequirement: 'BACHELOR',
      majorRequirement: null,
      skillTags: ['软件测试'],
      employmentType: 'FULL_TIME',
      status: 'PENDING_REVIEW',
      sourceType: 'MANUAL',
    },
    {
      companyName: '智图数据',
      title: '算法实习生',
      description: '参与推荐与 NLP 方向算法调研与实验；要求熟悉 Python 与常用深度学习框架。',
      salaryMin: 5000,
      salaryMax: 8000,
      location: '北京',
      city: '北京',
      educationRequirement: 'MASTER',
      majorRequirement: null,
      skillTags: ['Python', '深度学习'],
      employmentType: 'INTERNSHIP',
      status: 'DRAFT',
      sourceType: 'MANUAL',
    },
    {
      companyName: '大厂公开校招公告',
      title: '市场运营专员',
      description: '负责校招活动运营与内容策划；薪资字段缺失，置信度低，需人工核对。',
      salaryMin: 8000,
      salaryMax: 12000,
      location: '上海',
      city: '上海',
      educationRequirement: 'ANY',
      majorRequirement: null,
      skillTags: [],
      employmentType: 'FULL_TIME',
      status: 'PENDING_REVIEW',
      sourceType: 'CRAWLED',
      crawlSourceName: '省人才事业单位招聘',
      sourceExternalId: 'rc-2026-mkt-203',
      crawlConfidence: 0.62,
      needsManualReview: true,
    },
  ];

  const rows: Array<{ id: string; title: string; companyName: string }> = [];
  for (const j of jobs) {
    const enterpriseUserId = enterpriseNameToUserId[j.companyName];
    let enterpriseId: string | null = null;
    if (enterpriseUserId) {
      const ent = await prisma.enterprise.findUnique({ where: { userId: enterpriseUserId } });
      enterpriseId = ent?.id ?? null;
    }
    const crawlSourceId = j.crawlSourceName ? (crawlSources[j.crawlSourceName] ?? null) : null;

    const publishedAt = j.status === 'PUBLISHED' ? daysAgo(j.publishedDaysAgo ?? 3) : null;
    const deadline =
      j.deadlineInDays != null
        ? daysLater(j.deadlineInDays)
        : j.status === 'PUBLISHED'
          ? daysLater(180)
          : null;

    const existing = await prisma.job.findFirst({
      where:
        j.sourceExternalId && crawlSourceId
          ? { crawlSourceId, sourceExternalId: j.sourceExternalId }
          : {
              companyName: j.companyName,
              title: j.title,
              location: j.location,
              sourceType: j.sourceType,
            },
    });
    const job = existing
      ? existing
      : await prisma.job.create({
          data: {
            enterpriseId,
            companyName: j.companyName,
            sourceType: j.sourceType,
            crawlSourceId,
            sourceExternalId: j.sourceExternalId,
            sourceUrl: j.sourceExternalId
              ? `https://campus.example.com/jobs/${j.sourceExternalId}`
              : null,
            title: j.title,
            description: j.description,
            salaryMin: j.salaryMin,
            salaryMax: j.salaryMax,
            location: j.location,
            city: j.city,
            educationRequirement: j.educationRequirement,
            majorRequirement: j.majorRequirement,
            skillTags: j.skillTags,
            employmentType: j.employmentType,
            headcount: j.employmentType === 'INTERNSHIP' ? 2 : 5,
            deadline,
            status: j.status,
            rejectionReason: null,
            publishedAt,
            crawlConfidence: j.crawlConfidence ?? null,
            needsManualReview: j.needsManualReview ?? false,
            crawlRaw:
              j.sourceType === 'CRAWLED'
                ? { crawledFields: ['title', 'company', 'city'], parser: 'rule-v1' }
                : Prisma.DbNull,
            crawledAt: j.sourceType === 'CRAWLED' ? daysAgo(j.publishedDaysAgo ?? 5) : null,
            embeddingModel: j.status === 'PUBLISHED' ? 'seed-placeholder' : null,
            embeddingUpdatedAt: j.status === 'PUBLISHED' ? new Date() : null,
          },
        });
    if (j.status === 'PUBLISHED') {
      await prisma.$executeRawUnsafe(
        `UPDATE "jobs" SET "embedding" = $1::vector WHERE "id" = $2::uuid`,
        zeroVector(),
        job.id,
      );
    }
    rows.push({ id: job.id, title: j.title, companyName: j.companyName });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// 4. 匹配结果 / 投递 / 通知 / 审计日志 / 系统配置
// ---------------------------------------------------------------------------

async function seedBusinessData(
  admin: { id: string },
  sysAdminId: string,
  students: Array<{ userId: string; studentId: string; name: string }>,
  jobs: Array<{ id: string; title: string; companyName: string }>,
): Promise<void> {
  // 4.1 匹配结果：只为「对企业可见」的学生 × 已发布岗位计算（F2-2 口径）
  const visibleStudents = await prisma.student.findMany({
    where: { id: { in: students.map((s) => s.studentId) }, privacyLevel: 'VISIBLE_TO_ENTERPRISE' },
  });
  const publishedJobs = await prisma.job.findMany({
    where: { id: { in: jobs.map((j) => j.id) }, status: 'PUBLISHED' },
  });

  const semanticMap: Record<string, { directionSemantic: number; experienceSemantic: number }> = {
    Java开发工程师: { directionSemantic: 92, experienceSemantic: 86 },
    前端开发工程师: { directionSemantic: 88, experienceSemantic: 90 },
    数据分析师: { directionSemantic: 72, experienceSemantic: 64 },
    嵌入式软件工程师: { directionSemantic: 85, experienceSemantic: 70 },
    运维实习生: { directionSemantic: 60, experienceSemantic: 55 },
  };

  for (const student of visibleStudents) {
    for (const job of publishedJobs) {
      const semantic = semanticMap[job.title] ?? { directionSemantic: 65, experienceSemantic: 60 };
      const computed = computeMatch(
        {
          skills: (student.skills as Array<{ name: string }>) ?? [],
          major: student.major,
          degree: student.degree,
          expectedCities: student.expectedCities,
          expectedSalaryMin: student.expectedSalaryMin,
          expectedSalaryMax: student.expectedSalaryMax,
        },
        {
          skillTags: job.skillTags,
          majorRequirement: job.majorRequirement,
          educationRequirement: job.educationRequirement,
          city: job.city,
          salaryMin: job.salaryMin,
          salaryMax: job.salaryMax,
          directionSemantic: semantic.directionSemantic,
          experienceSemantic: semantic.experienceSemantic,
        },
      );
      const dimensionReasons = {
        skill: {
          score: computed.skillScore,
          matched: job.skillTags.filter((t) =>
            ((student.skills as Array<{ name: string }>) ?? []).some(
              (s) => s.name.toLowerCase() === t.toLowerCase(),
            ),
          ),
          summary: '按技能标签重合度打分',
        },
        educationMajor: { score: computed.educationMajorScore, summary: '学历达标 + 专业对口判定' },
        location: { score: computed.locationScore, summary: '期望城市与岗位地点比对' },
        salary: { score: computed.salaryScore, summary: '期望薪资与岗位区间重叠判定' },
        directionSemantic: {
          score: semantic.directionSemantic,
          summary: 'AI 语义：求职方向与岗位职责相似度（种子占位）',
        },
        experienceSemantic: {
          score: semantic.experienceSemantic,
          summary: 'AI 语义：项目经历与岗位相关度（种子占位）',
        },
      };
      await prisma.matchResult.upsert({
        where: { studentId_jobId: { studentId: student.id, jobId: job.id } },
        update: {
          matchScore: computed.matchScore,
          skillScore: computed.skillScore,
          educationMajorScore: computed.educationMajorScore,
          locationScore: computed.locationScore,
          salaryScore: computed.salaryScore,
          directionSemanticScore: semantic.directionSemantic,
          experienceSemanticScore: semantic.experienceSemantic,
          reason: computed.reason,
          dimensionReasons,
          weightsSnapshot: DEFAULT_WEIGHTS,
          algorithmVersion: 'seed-v1',
          computedAt: new Date(),
        },
        create: {
          studentId: student.id,
          jobId: job.id,
          matchScore: computed.matchScore,
          skillScore: computed.skillScore,
          educationMajorScore: computed.educationMajorScore,
          locationScore: computed.locationScore,
          salaryScore: computed.salaryScore,
          directionSemanticScore: semantic.directionSemantic,
          experienceSemanticScore: semantic.experienceSemantic,
          reason: computed.reason,
          dimensionReasons,
          weightsSnapshot: DEFAULT_WEIGHTS,
          algorithmVersion: 'seed-v1',
        },
      });
    }
  }

  // 4.2 投递（演示状态机：已投递 / 已查看 / 面试邀约 / 已拒绝）
  const zhang = students[0];
  const javaJob = jobs.find((j) => j.title === 'Java开发工程师');
  const feJob = jobs.find((j) => j.title === '前端开发工程师');
  const dataJob = jobs.find((j) => j.title === '数据分析师');
  if (zhang && javaJob && feJob && dataJob) {
    const javaMatch = await prisma.matchResult.findUnique({
      where: { studentId_jobId: { studentId: zhang.studentId, jobId: javaJob.id } },
    });
    const existing = await prisma.application.findFirst({
      where: { studentId: zhang.studentId, jobId: javaJob.id },
    });
    const app1 = existing
      ? await prisma.application.update({
          where: { id: existing.id },
          data: {
            status: 'INTERVIEW_INVITED',
            employerNote: '准备下周技术面，重点考察 Spring 事务与缓存设计。',
            statusHistory:
              existing.statusHistory === null ? Prisma.JsonNull : existing.statusHistory,
          },
        })
      : await prisma.application.create({
          data: {
            studentId: zhang.studentId,
            jobId: javaJob.id,
            status: 'INTERVIEW_INVITED',
            resumeSnapshot: {
              name: zhang.name,
              major: '计算机科学与技术',
              degree: 'BACHELOR',
              skills: ['Java', 'Spring Boot', 'MySQL', 'Python'],
              projects: ['校园二手交易平台（后端负责人）'],
              summary: '热爱后端开发，熟悉 Java 与 Spring Boot 生态。',
            },
            matchScoreSnapshot: javaMatch ? javaMatch.matchScore : null,
            statusHistory: [
              {
                status: 'SUBMITTED',
                at: daysAgo(3).toISOString(),
                byRole: 'STUDENT',
                note: '一键投递',
              },
              { status: 'VIEWED', at: daysAgo(2).toISOString(), byRole: 'ENTERPRISE' },
              {
                status: 'INTERVIEW_INVITED',
                at: daysAgo(1).toISOString(),
                byRole: 'ENTERPRISE',
                note: '下周三技术面',
              },
            ],
          },
        });

    const feExisting = await prisma.application.findFirst({
      where: { studentId: zhang.studentId, jobId: feJob.id },
    });
    if (!feExisting) {
      await prisma.application.create({
        data: {
          studentId: zhang.studentId,
          jobId: feJob.id,
          status: 'VIEWED',
          resumeSnapshot: { name: zhang.name, major: '计算机科学与技术', degree: 'BACHELOR' },
          statusHistory: [
            {
              status: 'SUBMITTED',
              at: daysAgo(5).toISOString(),
              byRole: 'STUDENT',
              note: '一键投递',
            },
            { status: 'VIEWED', at: daysAgo(4).toISOString(), byRole: 'ENTERPRISE' },
          ],
        },
      });
    }

    const dataExisting = await prisma.application.findFirst({
      where: { studentId: zhang.studentId, jobId: dataJob.id },
    });
    if (!dataExisting) {
      await prisma.application.create({
        data: {
          studentId: zhang.studentId,
          jobId: dataJob.id,
          status: 'REJECTED',
          resumeSnapshot: { name: zhang.name, major: '计算机科学与技术', degree: 'BACHELOR' },
          employerNote: '更倾向硕士背景候选人，感谢投递。',
          statusHistory: [
            {
              status: 'SUBMITTED',
              at: daysAgo(9).toISOString(),
              byRole: 'STUDENT',
              note: '一键投递',
            },
            {
              status: 'REJECTED',
              at: daysAgo(7).toISOString(),
              byRole: 'ENTERPRISE',
              note: '更倾向硕士背景',
            },
          ],
        },
      });
    }
    void app1;
  }

  // 4.3 通知（站内）
  for (const s of students) {
    const existingCount = await prisma.notification.count({ where: { userId: s.userId } });
    if (existingCount === 0) {
      await prisma.notification.createMany({
        data: [
          {
            userId: s.userId,
            type: 'MATCH',
            channel: 'IN_APP',
            title: '新岗位推荐',
            content: '为你推荐「Java开发工程师 @ 星辰科技」，匹配度较高，快去看看吧。',
            link: '/student/jobs',
            deliveryStatus: 'SENT',
            sentAt: daysAgo(1),
          },
          {
            userId: s.userId,
            type: 'APPLICATION',
            channel: 'IN_APP',
            title: '投递状态更新',
            content: '你投递的岗位有新的状态变化，请到投递管理查看。',
            link: '/student/applications',
            deliveryStatus: 'SENT',
            sentAt: daysAgo(1),
          },
        ],
      });
    }
  }

  // 4.4 审核日志（含审核动作与系统动作）
  const auditCount = await prisma.auditLog.count();
  if (auditCount === 0) {
    await prisma.auditLog.createMany({
      data: [
        {
          actorId: admin.id,
          actorRole: 'EMPLOYMENT_ADMIN',
          actorName: '就业办管理员',
          action: 'user.review.approve',
          targetType: 'user',
          targetId: students[0]?.userId,
          result: 'SUCCESS',
          reason: '学籍信息核验通过',
          ipAddress: '192.168.1.10',
          createdAt: daysAgo(30),
        },
        {
          actorId: admin.id,
          actorRole: 'EMPLOYMENT_ADMIN',
          actorName: '就业办管理员',
          action: 'job.review.approve',
          targetType: 'job',
          targetId: jobs[0]?.id,
          result: 'SUCCESS',
          reason: '岗位信息完整，审核通过',
          ipAddress: '192.168.1.10',
          createdAt: daysAgo(3),
        },
        {
          actorId: sysAdminId,
          actorRole: 'SYSTEM_ADMIN',
          actorName: '系统管理员',
          action: 'crawl.schedule.run',
          targetType: 'crawl_source',
          targetId: null,
          result: 'SUCCESS',
          detail: { trigger: 'SCHEDULED', note: '每日 02:00 定时抓取（演示记录）' },
          createdAt: daysAgo(1),
        },
      ],
    });
  }

  // 4.5 系统配置（匹配权重 + 网关占位）
  await prisma.systemConfig.upsert({
    where: { key: 'match.weights' },
    update: { value: DEFAULT_WEIGHTS, updatedById: admin.id },
    create: {
      key: 'match.weights',
      value: DEFAULT_WEIGHTS,
      category: 'match',
      description: '匹配引擎 6 维默认权重（F6-1），就业办后台可调整，调整后触发全量重算',
      updatedById: admin.id,
    },
  });
  await prisma.systemConfig.upsert({
    where: { key: 'match.algorithm.version' },
    update: {},
    create: {
      key: 'match.algorithm.version',
      value: { version: 'v1', ruleRatio: 0.8, semanticRatio: 0.2 },
      category: 'match',
      description: '匹配算法版本与规则/AI 配比',
      updatedById: admin.id,
    },
  });
  await prisma.systemConfig.upsert({
    where: { key: 'crawl.low_confidence_threshold' },
    update: {},
    create: {
      key: 'crawl.low_confidence_threshold',
      value: { threshold: 0.7 },
      category: 'crawl',
      description: '抓取解析置信度低于该值时转人工核对',
      updatedById: admin.id,
    },
  });
  await prisma.systemConfig.upsert({
    where: { key: 'notify.gateway.email' },
    update: {},
    create: {
      key: 'notify.gateway.email',
      value: { host: 'smtp.university.edu.cn', port: 465, from: 'career@university.edu.cn' },
      category: 'notify',
      description: '邮件网关（校内 SMTP，密码为敏感配置不入库）',
      updatedById: sysAdminId,
    },
  });
  await prisma.systemConfig.upsert({
    where: { key: 'ai.provider' },
    update: {},
    create: {
      key: 'ai.provider',
      value: {
        endpoint: 'https://ai.internal/v1',
        embeddingModel: 'text-embedding-v3',
        embeddingDim: 1536,
        guidanceModel: 'qwen-max',
      },
      category: 'ai',
      description: 'AI 服务配置（API Key 为敏感配置，由系统管理员在后台配置）',
      isSecret: false,
      updatedById: sysAdminId,
    },
  });
}

// ---------------------------------------------------------------------------
// F13 课程分类字典种子（求职技巧/简历面试/行业认知/技能提升/心理调适）
// ---------------------------------------------------------------------------

async function seedCourseCategories(adminId: string): Promise<void> {
  const defaults: Array<{ name: string; description: string }> = [
    { name: '求职技巧', description: '求职流程、信息渠道与话术类课程' },
    { name: '简历面试', description: '简历撰写与面试实战类课程' },
    { name: '行业认知', description: '行业趋势与职业方向认知类课程' },
    { name: '技能提升', description: '岗位技能与证书备考类课程' },
    { name: '心理调适', description: '求职心理与压力调适类课程' },
  ];
  for (const item of defaults) {
    await prisma.courseCategory.upsert({
      where: { name: item.name },
      update: {},
      create: { ...item, enabled: true, createdById: adminId, createdByName: '系统种子' },
    });
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log('[seed] 开始写入种子数据…');
  const { admin, sysAdmin, students, enterpriseUserIds } = await seedUsers();
  console.log(
    `[seed] users/students/enterprises 完成（学生 ${students.length} 名，企业 ${Object.keys(enterpriseUserIds).length} 家）`,
  );

  const crawlSources = await seedCrawlSources(admin.id);
  console.log(`[seed] crawl_sources 完成（${Object.keys(crawlSources).length} 个源）`);

  const jobs = await seedJobs(enterpriseUserIds, crawlSources);
  console.log(`[seed] jobs 完成（${jobs.length} 个岗位）`);

  await seedBusinessData(admin, sysAdmin.id, students, jobs);
  console.log(
    '[seed] match_results / applications / notifications / audit_logs / system_configs 完成',
  );

  await seedCourseCategories(admin.id);
  console.log('[seed] course_categories 完成（F13 五个默认分类）');

  console.log('[seed] 种子数据写入完成。演示账号密码均为 Passw0rd!（仅开发/演示环境）');
}

main()
  .catch((e) => {
    console.error('[seed] 执行失败：', e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
