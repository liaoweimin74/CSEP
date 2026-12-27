import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { encryptField, hashStudentNo, decryptField } from './analytics-crypto.util';
import {
  DEGREE_LABELS,
  DESTINATION_LABELS,
  DESTINATION_TYPE_BY_LABEL,
  normalizeDestination,
  normalizeIndustry,
  normalizeOrgNature,
} from './analytics-dict.util';
import { buildCsv, buildSpreadsheetXml } from './analytics-spreadsheet.util';
import { parseImportRows } from './analytics-import.util';
import type { UpsertEmploymentRecordDto } from './dto/analytics.dto';
import type { UserRole } from '@prisma/client';

/**
 * F11-01 ~ F11-04 历届就业数据导入与管理（P46）：
 * - 模板下载（CSV/Excel）；批量导入（行级校验报告 → 确认入库）；
 * - 手工补录；记录筛选/编辑/删除；
 * - 姓名/学号 AES-256-GCM 加密存储，学号 SHA-256 摘要参与唯一键；
 * - 「毕业年份+学号」重复导入覆盖更新留痕（overwriteCount / lastOverwriteAt / 审计日志）。
 */

/** 导入模板列（与规格 §6A P46 字段口径一致） */
export const TEMPLATE_HEADERS = [
  '毕业年份',
  '学号',
  '姓名',
  '专业',
  '学院',
  '学历',
  '培养阶段',
  '去向类型',
  '就业单位',
  '岗位名称',
  '城市',
  '行业',
  '单位性质',
  '薪资下限(元/月)',
  '薪资上限(元/月)',
] as const;

const DEGREE_BY_LABEL: Record<string, string> = {
  专科: 'ASSOCIATE',
  本科: 'BACHELOR',
  硕士: 'MASTER',
  博士: 'DOCTORATE',
};

const TRAINING_STAGE_BY_LABEL: Record<string, string> = {
  大一: 'BACHELOR_1',
  大二: 'BACHELOR_2',
  大三: 'BACHELOR_3',
  大四: 'BACHELOR_4',
  研一: 'MASTER_1',
  研二: 'MASTER_2',
  研三: 'MASTER_3',
  博士: 'DOCTORATE',
};

const COLUMN_INDEX: Record<string, number> = {
  graduationYear: 0,
  studentNo: 1,
  name: 2,
  major: 3,
  college: 4,
  degree: 5,
  trainingStage: 6,
  destination: 7,
  employer: 8,
  jobTitle: 9,
  city: 10,
  industry: 11,
  orgNature: 12,
  salaryMin: 13,
  salaryMax: 14,
};

export interface ImportRowError {
  row: number;
  field: string;
  message: string;
}

export interface ImportRowRecord extends UpsertEmploymentRecordDto {
  /** 行号（1-based，不含表头） */
  row: number;
  /** 行业归一化：未命中字典（已归入「其他」，列入报告供补充字典） */
  industryMatched: boolean;
  industryRaw: string | null;
  /** 学院由专业字典回填 */
  collegeBackfilled: boolean;
  /** 学号重复但姓名不一致（覆盖前需人工确认，前端弹窗提示） */
  nameConflict: boolean;
}

export interface ImportPreviewReport {
  fileName: string;
  totalRows: number;
  validCount: number;
  errorCount: number;
  errors: ImportRowError[];
  /** 归一化到「其他」的行业原始值（去重） */
  unknownIndustries: string[];
  /** 回填学院的专业（去重） */
  backfilledColleges: Array<{ major: string; college: string }>;
  /** 姓名/学号与既有记录不一致的覆盖行 */
  nameConflicts: Array<{
    row: number;
    graduationYear: number;
    studentNo: string;
    existingName: string;
    importName: string;
  }>;
  /** 确认入库使用（前端原样回传 confirm 接口） */
  rows: ImportRowRecord[];
}

export interface ConfirmImportResult {
  batchNo: string;
  imported: number;
  overwritten: number;
  failed: number;
}

export interface RecordListQuery {
  graduationYear?: number;
  college?: string;
  major?: string;
  destinationType?: string;
  page: number;
  pageSize: number;
}

export interface RecordListItem {
  id: string;
  graduationYear: number;
  studentNo: string;
  name: string;
  major: string;
  college: string | null;
  degree: string;
  trainingStage: string | null;
  destinationType: string;
  employer: string | null;
  jobTitle: string | null;
  city: string | null;
  industry: string | null;
  orgNature: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  source: string;
  importBatchNo: string | null;
  overwriteCount: number;
  lastOverwriteAt: string | null;
  lastUpdatedByName: string | null;
  updatedAt: string;
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------------------
  // F11-01 模板下载
  // ---------------------------------------------------------------------------

  /** 行业字典示例行（模板第二行示例数据，便于就业办理解口径） */
  buildTemplate(format: 'csv' | 'xls'): { filename: string; buffer: Buffer; contentType: string } {
    const sampleRow: Array<string | number | null> = [
      2025,
      '2021150001',
      '张三',
      '计算机科学与技术',
      '计算机学院',
      '本科',
      '大四',
      '就业',
      '星辰科技有限公司',
      'Java 开发工程师',
      '杭州',
      '软件和信息技术服务业',
      '民企',
      12000,
      18000,
    ];
    if (format === 'csv') {
      return {
        filename: 'CSEP历届就业数据导入模板.csv',
        buffer: buildCsv([...TEMPLATE_HEADERS], [sampleRow]),
        contentType: 'text/csv; charset=utf-8',
      };
    }
    return {
      filename: 'CSEP历届就业数据导入模板.xls',
      buffer: Buffer.from(
        buildSpreadsheetXml([
          { name: '就业数据导入模板', headers: [...TEMPLATE_HEADERS], rows: [sampleRow] },
        ]),
        'utf8',
      ),
      contentType: 'application/vnd.ms-excel',
    };
  }

  // ---------------------------------------------------------------------------
  // F11-02 批量导入
  // ---------------------------------------------------------------------------

  /** 解析 + 校验 + 归一化，产出预览报告（不落库；合法行确认后入库） */
  async previewImport(fileName: string, buffer: Buffer): Promise<ImportPreviewReport> {
    let parsed: string[][];
    try {
      parsed = parseImportRows(fileName, buffer);
    } catch (err) {
      throw new BadRequestException(`导入文件解析失败：${(err as Error).message}`);
    }
    if (parsed.length < 2) {
      throw new BadRequestException('文件为空或缺少数据行');
    }

    const [dictionary, majorMaps] = await Promise.all([
      this.prisma.industryTerm.findMany({
        where: { enabled: true },
        select: { name: true, aliases: true },
      }),
      this.prisma.majorCollegeMap.findMany({ select: { major: true, college: true } }),
    ]);
    const collegeByMajor = new Map(majorMaps.map((m) => [m.major, m.college]));

    const errors: ImportRowError[] = [];
    const rows: ImportRowRecord[] = [];
    const unknownIndustries = new Set<string>();
    const backfilledColleges = new Map<string, string>();
    const totalRows = parsed.length - 1;

    parsed.slice(1).forEach((cells, index) => {
      const rowNo = index + 1;
      const get = (key: keyof typeof COLUMN_INDEX): string =>
        (cells[COLUMN_INDEX[key]] ?? '').trim();

      const year = Number(get('graduationYear'));
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        errors.push({
          row: rowNo,
          field: '毕业年份',
          message: `「${get('graduationYear')}」不是合法年份`,
        });
        return;
      }
      const studentNo = get('studentNo');
      if (!studentNo || studentNo.length < 2 || studentNo.length > 32) {
        errors.push({ row: rowNo, field: '学号', message: '学号必填（唯一键），2-32 字符' });
        return;
      }
      const name = get('name');
      if (!name) {
        errors.push({ row: rowNo, field: '姓名', message: '姓名必填' });
        return;
      }
      const major = get('major');
      if (!major) {
        errors.push({ row: rowNo, field: '专业', message: '专业必填' });
        return;
      }
      const degreeLabel = get('degree');
      const degree =
        DEGREE_BY_LABEL[degreeLabel] ?? (degreeLabel in DEGREE_LABELS ? degreeLabel : null);
      if (!degree) {
        errors.push({
          row: rowNo,
          field: '学历',
          message: `「${degreeLabel}」需为 专科/本科/硕士/博士`,
        });
        return;
      }
      const destination = normalizeDestination(get('destination'));
      if (!destination) {
        errors.push({
          row: rowNo,
          field: '去向类型',
          message: `「${get('destination')}」需为 就业/升学/出国/自由职业/待就业`,
        });
        return;
      }
      const destinationType = DESTINATION_TYPE_BY_LABEL[destination];
      if (!destinationType) {
        errors.push({ row: rowNo, field: '去向类型', message: `去向类型映射失败：${destination}` });
        return;
      }

      const stageLabel = get('trainingStage');
      const trainingStage = stageLabel ? (TRAINING_STAGE_BY_LABEL[stageLabel] ?? null) : null;

      // 学院缺失 → 专业字典回填；无法回填的行报错待人工补录
      let college = get('college') || null;
      let collegeBackfilled = false;
      if (!college) {
        const mapped = collegeByMajor.get(major);
        if (mapped) {
          college = mapped;
          collegeBackfilled = true;
          backfilledColleges.set(major, mapped);
        } else {
          errors.push({
            row: rowNo,
            field: '学院',
            message: `专业「${major}」缺失学院且无法按专业字典回填，请人工补录`,
          });
          return;
        }
      }

      const industry = normalizeIndustry(get('industry'), dictionary);
      if (industry && !industry.matched) {
        unknownIndustries.add(industry.raw);
      }

      const salaryMin = this.parseSalary(get('salaryMin'));
      const salaryMax = this.parseSalary(get('salaryMax'));
      for (const [field, value, raw] of [
        ['薪资下限(元/月)', salaryMin, get('salaryMin')],
        ['薪资上限(元/月)', salaryMax, get('salaryMax')],
      ] as const) {
        if (raw && value === null) {
          errors.push({ row: rowNo, field, message: `「${raw}」无法解析为数字` });
          return;
        }
      }

      rows.push({
        row: rowNo,
        graduationYear: year,
        studentNo,
        name,
        major,
        college,
        degree: degree as UpsertEmploymentRecordDto['degree'],
        trainingStage,
        destinationType,
        employer: get('employer') || null,
        jobTitle: get('jobTitle') || null,
        city: get('city') || null,
        industry: industry?.value ?? null,
        industryRaw: industry?.raw ?? null,
        industryMatched: industry?.matched ?? false,
        collegeBackfilled,
        nameConflict: false,
        orgNature: normalizeOrgNature(get('orgNature')),
        salaryMin,
        salaryMax,
      });
    });

    // 学号重复但姓名不一致：覆盖前提示人工确认
    const uniqueKeys = [...new Set(rows.map((r) => `${r.graduationYear}:${r.studentNo}`))];
    const existing = await this.prisma.employmentRecord.findMany({
      where: {
        OR: uniqueKeys.map((key) => {
          const [year, studentNo] = key.split(':');
          return {
            graduationYear: Number(year),
            studentNoHash: hashStudentNo(Number(year), studentNo),
          };
        }),
      },
      select: { graduationYear: true, studentNoHash: true, nameCipher: true },
    });
    const existingByKey = new Map(
      existing.map((e) => [`${e.graduationYear}:${e.studentNoHash}`, e] as const),
    );

    const nameConflicts: ImportPreviewReport['nameConflicts'] = [];
    for (const row of rows) {
      const existingRow = existingByKey.get(
        `${row.graduationYear}:${hashStudentNo(row.graduationYear, row.studentNo)}`,
      );
      if (existingRow) {
        row.nameConflict = true;
        try {
          nameConflicts.push({
            row: row.row,
            graduationYear: row.graduationYear,
            studentNo: row.studentNo,
            existingName: decryptName(existingRow.nameCipher),
            importName: row.name,
          });
        } catch {
          nameConflicts.push({
            row: row.row,
            graduationYear: row.graduationYear,
            studentNo: row.studentNo,
            existingName: '（解密失败）',
            importName: row.name,
          });
        }
      }
    }

    return {
      fileName,
      totalRows,
      validCount: rows.length,
      errorCount: errors.length,
      errors: errors.slice(0, 200),
      unknownIndustries: [...unknownIndustries],
      backfilledColleges: [...backfilledColleges.entries()].map(([major, college]) => ({
        major,
        college,
      })),
      nameConflicts,
      rows,
    };
  }

  /** 确认入库：对合法行做「毕业年份+学号」upsert，覆盖更新留痕 */
  async confirmImport(
    batchNo: string,
    rows: UpsertEmploymentRecordDto[],
    actor: { id: string; name: string; role: UserRole },
  ): Promise<ConfirmImportResult> {
    if (!rows.length) {
      throw new BadRequestException('无可入库的合法行');
    }
    let imported = 0;
    let overwritten = 0;
    let failed = 0;

    for (const row of rows) {
      try {
        const result = await this.upsertRecord(row, {
          source: 'IMPORT',
          importBatchNo: batchNo,
          actor,
        });
        if (result) overwritten += 1;
        else imported += 1;
      } catch (err) {
        failed += 1;
        console.warn(`[analytics] 导入行入库失败（batch=${batchNo}）：`, (err as Error).message);
      }
    }
    return { batchNo, imported, overwritten, failed };
  }

  // ---------------------------------------------------------------------------
  // F11-03 手工补录
  // ---------------------------------------------------------------------------

  async createRecord(
    dto: UpsertEmploymentRecordDto,
    actor: { id: string; name: string; role: UserRole },
  ): Promise<{ id: string }> {
    const studentNoHash = hashStudentNo(dto.graduationYear, dto.studentNo);
    const existing = await this.prisma.employmentRecord.findUnique({
      where: {
        graduationYear_studentNoHash: { graduationYear: dto.graduationYear, studentNoHash },
      },
      select: { id: true },
    });
    if (existing) {
      // 手工补录命中既有唯一键：不做静默覆盖，提示走编辑
      throw new ConflictException(
        `记录已存在（毕业年份 ${dto.graduationYear} + 学号 ${dto.studentNo}），请使用编辑功能修改`,
      );
    }
    const created = await this.prisma.employmentRecord.create({
      data: this.recordData(dto, { source: 'MANUAL', importBatchNo: null, actor }),
    });
    return { id: created.id };
  }

  // ---------------------------------------------------------------------------
  // F11-04 记录管理
  // ---------------------------------------------------------------------------

  async listRecords(query: RecordListQuery): Promise<{
    total: number;
    page: number;
    pageSize: number;
    items: RecordListItem[];
  }> {
    const where: Prisma.EmploymentRecordWhereInput = {
      ...(query.graduationYear ? { graduationYear: query.graduationYear } : {}),
      ...(query.college ? { college: { contains: query.college } } : {}),
      ...(query.major ? { major: { contains: query.major } } : {}),
      ...(query.destinationType
        ? { destinationType: query.destinationType as Prisma.EnumDestinationTypeFilter['equals'] }
        : {}),
    };
    const [total, records] = await Promise.all([
      this.prisma.employmentRecord.count({ where }),
      this.prisma.employmentRecord.findMany({
        where,
        orderBy: [{ graduationYear: 'desc' }, { updatedAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: records.map((record) => this.toListItem(record)),
    };
  }

  async getRecord(id: string): Promise<RecordListItem> {
    const record = await this.prisma.employmentRecord.findUnique({ where: { id } });
    if (!record) throw new BadRequestException('记录不存在');
    return this.toListItem(record);
  }

  async updateRecord(
    id: string,
    dto: UpsertEmploymentRecordDto,
    actor: { id: string; name: string; role: UserRole },
  ): Promise<RecordListItem> {
    const existing = await this.prisma.employmentRecord.findUnique({ where: { id } });
    if (!existing) throw new BadRequestException('记录不存在');

    const studentNoHash = hashStudentNo(dto.graduationYear, dto.studentNo);
    const duplicate = await this.prisma.employmentRecord.findUnique({
      where: {
        graduationYear_studentNoHash: {
          graduationYear: dto.graduationYear,
          studentNoHash,
        },
      },
      select: { id: true },
    });
    if (duplicate && duplicate.id !== id) {
      throw new ConflictException('同一「毕业年份+学号」已存在其他记录');
    }

    const updated = await this.prisma.employmentRecord.update({
      where: { id },
      data: this.recordData(dto, {
        source: existing.source,
        importBatchNo: existing.importBatchNo,
        actor,
      }),
    });
    return this.toListItem(updated);
  }

  async deleteRecord(
    id: string,
    actor: { id: string; name: string; role: UserRole },
  ): Promise<void> {
    const existing = await this.prisma.employmentRecord.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) throw new BadRequestException('记录不存在');
    await this.prisma.employmentRecord.delete({ where: { id } });
    void actor;
  }

  // ---------------------------------------------------------------------------
  // 内部：upsert 与展示模型
  // ---------------------------------------------------------------------------

  /** upsert 一条记录；返回值 true=覆盖既有记录（留痕），false=新建 */
  async upsertRecord(
    dto: UpsertEmploymentRecordDto,
    ctx: {
      source: 'IMPORT' | 'MANUAL';
      importBatchNo?: string | null;
      actor: { id: string; name: string; role: UserRole };
    },
  ): Promise<boolean> {
    const studentNoHash = hashStudentNo(dto.graduationYear, dto.studentNo);
    const existing = await this.prisma.employmentRecord.findUnique({
      where: {
        graduationYear_studentNoHash: { graduationYear: dto.graduationYear, studentNoHash },
      },
      select: { id: true },
    });

    const data = this.recordData(dto, {
      source: ctx.source,
      importBatchNo: ctx.importBatchNo ?? null,
      actor: ctx.actor,
    });

    if (existing) {
      await this.prisma.employmentRecord.update({
        where: { id: existing.id },
        data: {
          ...data,
          overwriteCount: { increment: 1 },
          lastOverwriteAt: new Date(),
        },
      });
      return true;
    }
    await this.prisma.employmentRecord.create({ data });
    return false;
  }

  private recordData(
    dto: UpsertEmploymentRecordDto,
    ctx: {
      source: string;
      importBatchNo: string | null;
      actor: { id: string; name: string; role: UserRole };
    },
  ): Prisma.EmploymentRecordCreateInput {
    return {
      graduationYear: dto.graduationYear,
      studentNoCipher: encryptField(dto.studentNo),
      studentNoHash: hashStudentNo(dto.graduationYear, dto.studentNo),
      nameCipher: encryptField(dto.name),
      major: dto.major,
      college: dto.college ?? null,
      degree: dto.degree,
      trainingStage: (dto.trainingStage ??
        null) as Prisma.EmploymentRecordCreateInput['trainingStage'],
      destinationType: dto.destinationType,
      employer: dto.employer ?? null,
      jobTitle: dto.jobTitle ?? null,
      city: dto.city ?? null,
      industry: dto.industry ?? null,
      industryRaw: dto.industry ?? null,
      orgNature: dto.orgNature ?? null,
      salaryMin: dto.salaryMin ?? null,
      salaryMax: dto.salaryMax ?? null,
      source: ctx.source,
      importBatchNo: ctx.importBatchNo,
      lastUpdatedById: ctx.actor.id,
      lastUpdatedByName: ctx.actor.name,
    };
  }

  /** 解密后的展示模型（仅就业办/系统管理员接口可达） */
  private toListItem(record: {
    id: string;
    graduationYear: number;
    studentNoCipher: string;
    nameCipher: string;
    major: string;
    college: string | null;
    degree: string;
    trainingStage: string | null;
    destinationType: string;
    employer: string | null;
    jobTitle: string | null;
    city: string | null;
    industry: string | null;
    orgNature: string | null;
    salaryMin: number | null;
    salaryMax: number | null;
    source: string;
    importBatchNo: string | null;
    overwriteCount: number;
    lastOverwriteAt: Date | null;
    lastUpdatedByName: string | null;
    updatedAt: Date;
  }): RecordListItem {
    let studentNo = '';
    let name = '';
    try {
      studentNo = decryptName(record.studentNoCipher);
      name = decryptName(record.nameCipher);
    } catch {
      studentNo = '（解密失败）';
      name = '（解密失败）';
    }
    return {
      id: record.id,
      graduationYear: record.graduationYear,
      studentNo,
      name,
      major: record.major,
      college: record.college,
      degree: record.degree,
      trainingStage: record.trainingStage,
      destinationType: record.destinationType,
      employer: record.employer,
      jobTitle: record.jobTitle,
      city: record.city,
      industry: record.industry,
      orgNature: record.orgNature,
      salaryMin: record.salaryMin,
      salaryMax: record.salaryMax,
      source: record.source,
      importBatchNo: record.importBatchNo,
      overwriteCount: record.overwriteCount,
      lastOverwriteAt: record.lastOverwriteAt?.toISOString() ?? null,
      lastUpdatedByName: record.lastUpdatedByName,
      updatedAt: record.updatedAt.toISOString(),
    };
  }

  /** 薪资解析：支持 15000 / 15k / 15k-20k 等写法（单值列） */
  private parseSalary(raw: string): number | null {
    const value = raw.trim();
    if (!value) return null;
    const match = /^(\d+(?:\.\d+)?)\s*(k|K|千|万)?$/.exec(value);
    if (!match) return null;
    let num = Number(match[1]);
    const unit = match[2];
    if (unit === 'k' || unit === 'K' || unit === '千') num *= 1000;
    if (unit === '万') num *= 10000;
    return Math.round(num);
  }
}

/** 解密文本（密文不合法时抛错，由调用方兜底展示） */
function decryptName(cipher: string): string {
  return decryptField(cipher);
}

/** 去向类型展示口径（统计/导出复用） */
export function destinationLabel(type: string): string {
  return DESTINATION_LABELS[type] ?? type;
}
