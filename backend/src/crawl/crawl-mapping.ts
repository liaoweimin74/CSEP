/**
 * F5-06 结构化解析 · 规则模板映射与数据清洗（纯函数，无 I/O，便于单测）。
 *
 * 解析规则模板（crawl_sources.rule，JSONB）支持两种类型：
 *
 * 1. JSON 接口规则（type=JSON）：
 *    {
 *      "type": "JSON",
 *      "apiPath": "/api/jobs?page=1",        // 可选，相对 baseUrl 的接口路径
 *      "listPath": "data.list",              // 响应中岗位数组的取值路径
 *      "externalIdPath": "id",               // 每条记录中来源站点唯一 ID 的路径
 *      "urlPrefix": "https://x/jobs/",       // 可选，与记录 urlPath 拼出详情链接
 *      "fields": { "title": "positionName", "salaryText": "salary", ... }
 *    }
 *
 * 2. 页面正则规则（type=REGEX，单条公告整页映射）：
 *    { "type": "REGEX", "externalIdPath": "批次号", "fields": { "title": "<h1>([^<]+)</h1>", ... } }
 *
 * fields 的键为平台岗位字段（title/companyName/location/city/majorRequirement/headcount/
 * deadline/description），特殊键：salaryText（文本薪资解析）、educationText（学历归一化）、
 * employmentTypeText（工作性质归一化）、skillsText（技能标签拆分）；值为取值路径或正则。
 */
import type { EducationLevel, EmploymentType } from '@prisma/client';

/** 规则模板字段映射（键 → 取值路径/正则） */
export type RuleFieldMapping = Record<string, string>;

/** 解析规则模板（JSON 接口 / 页面正则） */
export interface CrawlRuleTemplate {
  type: 'JSON' | 'REGEX';
  apiPath?: string;
  listPath?: string;
  externalIdPath?: string;
  urlPrefix?: string;
  fields: RuleFieldMapping;
}

/** 解析并清洗后的岗位记录（入库前形态） */
export interface ParsedJobRecord {
  externalId: string | null;
  title: string | null;
  companyName: string | null;
  description: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  location: string | null;
  city: string | null;
  educationRequirement: EducationLevel;
  majorRequirement: string | null;
  skillTags: string[];
  employmentType: EmploymentType;
  headcount: number | null;
  deadline: Date | null;
  sourceUrl: string | null;
  /** 解析置信度 0-1（核心字段命中率），低于阈值转人工核对（F5-07） */
  confidence: number;
}

/** 置信度权重：核心字段（岗位名/企业/地点/薪资）为主，辅助字段（职责/城市/技能）补充 */
const CONFIDENCE_WEIGHTS = {
  title: 0.3,
  companyName: 0.2,
  location: 0.15,
  salary: 0.15,
  description: 0.1,
  city: 0.05,
  skillTags: 0.05,
} as const;

/** 按点路径取值：支持 data.list、items[0].name 等写法；缺失返回 undefined */
export function getByPath(obj: unknown, path: string): unknown {
  if (!path) return undefined;
  let current: unknown = obj;
  for (const seg of path.split('.')) {
    if (current == null) return undefined;
    const m = /^([^[\]]*)((?:\[\d+\])*)$/.exec(seg);
    if (!m) return undefined;
    current = (current as Record<string, unknown>)[m[1]];
    if (m[2]) {
      for (const index of m[2].matchAll(/\[(\d+)\]/g)) {
        if (current == null) return undefined;
        current = (current as unknown[])[Number(index[1])];
      }
    }
  }
  return current;
}

/** 把取到的原始值规整为字符串（null/对象返回 null） */
function toText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    const t = value.trim();
    return t || null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function toInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  const text = toText(value);
  if (!text) return null;
  const n = Number(text.replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * 薪资文本清洗（F5-06）：统一折算为「元/月」。
 * 支持：`15000-25000`、`15k-25k`（K 大小写）、`1.5万-2.5万`、`15-25K·14薪`（·后缀忽略）、
 * `面议` 等无法解析返回 [null, null]。
 */
export function parseSalaryRange(text: unknown): [number | null, number | null] {
  const raw = toText(text);
  if (!raw) return [null, null];
  if (/面议| Negotiable/i.test(raw) || !/\d/.test(raw)) return [null, null];

  // 主区间：取首个 数字-数字（支持 k / 万 单位），单位跟随整段文本
  const m = /(\d+(?:\.\d+)?)\s*[kK千万]?\s*[-~至到]\s*(\d+(?:\.\d+)?)\s*([kK千万])?/.exec(raw);
  if (!m) {
    // 单值：如 "8000元以上"
    const single = /(\d+(?:\.\d+)?)\s*([kK千万])?/.exec(raw);
    if (!single) return [null, null];
    const value = convertSalaryValue(Number(single[1]), single[2]);
    return [value, value];
  }
  // 区间单位以右侧标注为准，右侧缺失时按全文判断（万优先于 k）
  const unit = m[3] ?? detectUnit(raw);
  const min = convertSalaryValue(Number(m[1]), unit);
  const max = convertSalaryValue(Number(m[2]), unit);
  return [Math.round(min), Math.round(max)];
}

/** 单值按单位折算为元/月：k → ×1000，万 → ×10000 */
function detectUnit(raw: string): string | undefined {
  if (/万/.test(raw)) return '万';
  if (/k/i.test(raw)) return 'k';
  return undefined;
}

function convertSalaryValue(value: number, unit: string | undefined): number {
  if (unit === '万') return value * 10000;
  if (unit === 'k' || unit === 'K') return value * 1000;
  return value;
}

/** 学历要求归一化 → EducationLevel；无法识别视为不限（ANY） */
export function normalizeEducation(text: unknown): EducationLevel {
  const raw = toText(text);
  if (!raw) return 'ANY';
  if (/博士/.test(raw)) return 'DOCTORATE';
  if (/硕士|研究生/.test(raw)) return 'MASTER';
  if (/本科|学士|大学本科/.test(raw)) return 'BACHELOR';
  if (/大专|专科|高职|中专/.test(raw)) return 'ASSOCIATE';
  return 'ANY';
}

/** 工作性质归一化 → EmploymentType；默认全职 */
export function normalizeEmploymentType(text: unknown): EmploymentType {
  const raw = toText(text);
  if (!raw) return 'FULL_TIME';
  if (/实习/.test(raw)) return 'INTERNSHIP';
  if (/兼职/.test(raw)) return 'PART_TIME';
  return 'FULL_TIME';
}

/** 技能标签拆分：数组原样清洗；字符串按常见分隔符拆分并去重 */
export function normalizeSkillTags(value: unknown): string[] {
  const parts: string[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      const text = toText(item);
      if (text) parts.push(text);
    }
  } else if (typeof value === 'string') {
    for (const part of value.split(/[,，、;；/|]+/)) {
      const text = part.trim();
      if (text) parts.push(text);
    }
  }
  return [...new Set(parts)].slice(0, 20);
}

/** 截止时间解析：无法识别返回 null */
function parseDeadlineText(text: unknown): Date | null {
  const raw = toText(text);
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 计算解析置信度（0-1，三位小数）：核心字段（岗位名/企业/地点/薪资）为主，辅助字段补充 */
export function computeConfidence(fields: {
  title: string | null;
  companyName: string | null;
  location: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  description: string | null;
  city: string | null;
  skillTags: string[];
}): number {
  let score = 0;
  if (fields.title) score += CONFIDENCE_WEIGHTS.title;
  if (fields.companyName) score += CONFIDENCE_WEIGHTS.companyName;
  if (fields.location) score += CONFIDENCE_WEIGHTS.location;
  if (fields.salaryMin != null || fields.salaryMax != null) score += CONFIDENCE_WEIGHTS.salary;
  if (fields.description) score += CONFIDENCE_WEIGHTS.description;
  if (fields.city) score += CONFIDENCE_WEIGHTS.city;
  if (fields.skillTags.length > 0) score += CONFIDENCE_WEIGHTS.skillTags;
  return Math.round(score * 1000) / 1000;
}

/**
 * 规则模板映射单条原始记录（F5-06：自动解析 + 规则模板映射到岗位字段）。
 * @param raw 单条原始记录（JSON 接口的数组元素 / 正则提取结果）
 * @param rule 解析规则模板
 * @param baseUrl 来源站地址（REGEX urlPath / JSON urlPath 拼接详情链接用）
 */
export function mapRecord(raw: unknown, rule: CrawlRuleTemplate, baseUrl: string): ParsedJobRecord {
  const record: Record<string, unknown> = {};
  for (const [key, path] of Object.entries(rule.fields)) {
    record[key] = rule.type === 'JSON' ? getByPath(raw, path) : extractRegex(raw, path);
  }

  const title = toText(record.title);
  const companyName = toText(record.companyName);
  const location = toText(record.location);
  const city = toText(record.city);
  const salary = parseSalaryRange(record.salaryText);
  const externalId = toText(
    record.externalId ?? (rule.externalIdPath ? getByPath(raw, rule.externalIdPath) : undefined),
  );
  const urlPath = toText(record.urlPath);
  const sourceUrl = urlPath ? safeJoinUrl(baseUrl, urlPath) : null;

  return {
    externalId,
    title,
    companyName,
    description: toText(record.description),
    salaryMin: salary[0],
    salaryMax: salary[1],
    location,
    city,
    educationRequirement: normalizeEducation(record.educationText),
    majorRequirement: toText(record.majorRequirement),
    skillTags: normalizeSkillTags(record.skillsText),
    employmentType: normalizeEmploymentType(record.employmentTypeText),
    headcount: toInt(record.headcount),
    deadline: parseDeadlineText(record.deadline),
    sourceUrl,
    confidence: computeConfidence({
      title,
      companyName,
      location,
      salaryMin: salary[0],
      salaryMax: salary[1],
      description: toText(record.description),
      city,
      skillTags: normalizeSkillTags(record.skillsText),
    }),
  };
}

/** REGEX 规则取值：对原文执行正则，取第 1 个捕获组 */
function extractRegex(raw: unknown, pattern: string): unknown {
  const text = typeof raw === 'string' ? raw : String(raw ?? '');
  const re = new RegExp(pattern, 's');
  const m = re.exec(text);
  return m && m[1] !== undefined ? m[1].trim() : null;
}

/** 相对路径 → 绝对链接（非法拼接回退 null） */
function safeJoinUrl(baseUrl: string, path: string): string | null {
  try {
    return new URL(path, baseUrl).toString();
  } catch {
    return null;
  }
}
