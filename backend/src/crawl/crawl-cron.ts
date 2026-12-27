/**
 * F5-05 定时抓取 · Cron 表达式解析与匹配（纯函数，无 I/O，便于单测）。
 *
 * 支持 5 字段标准 Cron：分 时 日 月 周（crawl_sources.cron_expression，默认 "0 2 * * *"）。
 * 支持 `*`、数字、列表（a,b）、区间（a-b）、步长（a/b、a-b/b）。
 * 「日」与「周」均受限时按 Vixie Cron 语义取并集（OR）。
 */

/** 单个 Cron 字段解析出的取值集合 */
export interface CronFieldValues {
  values: Set<number>;
  /** dom 与 dow 是否为受限字段（非 `*`），用于 OR 组合判断 */
  restricted: boolean;
}

/** 5 字段 Cron 表达式解析结果 */
export interface CronExpression {
  minute: CronFieldValues;
  hour: CronFieldValues;
  dayOfMonth: CronFieldValues;
  month: CronFieldValues;
  dayOfWeek: CronFieldValues;
}

/** 各字段取值范围（闭区间） */
const FIELD_RANGES: Array<[number, number]> = [
  [0, 59], // minute
  [0, 23], // hour
  [1, 31], // day of month
  [1, 12], // month
  [0, 7], // day of week（0 与 7 均为周日）
];

/** 解析单个字段（`*` / `a` / `a-b` / `a/b` / `a-b/b` / 逗号列表），非法返回 null */
function parseField(raw: string, min: number, max: number, dayOfWeek = false): Set<number> | null {
  const values = new Set<number>();
  for (const part of raw.split(',')) {
    if (!part) return null;
    const [rangePart, stepPart] = part.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1) return null;

    let lo: number;
    let hi: number;
    if (rangePart === '*') {
      lo = min;
      hi = max;
    } else {
      const m = /^(\d+)(?:-(\d+))?$/.exec(rangePart);
      if (!m) return null;
      lo = Number(m[1]);
      // 周字段允许 7=周日，归一化为 0
      if (dayOfWeek && lo === 7) lo = 0;
      hi = m[2] === undefined ? lo : Number(m[2]);
      if (dayOfWeek && hi === 7) hi = 0;
      if (m[2] !== undefined && hi < lo) return null;
    }
    if (lo < min || hi > max) return null;
    for (let v = lo; v <= hi; v += step) {
      values.add(v);
    }
  }
  return values.size > 0 ? values : null;
}

/** 解析 5 字段 Cron 表达式；非法（字段数不符/取值越界）返回 null */
export function parseCronExpression(raw: string): CronExpression | null {
  const fields = raw.trim().split(/\s+/);
  if (fields.length !== 5) return null;

  const parsed: Array<CronFieldValues | null> = [];
  for (let i = 0; i < 5; i++) {
    const [min, max] = FIELD_RANGES[i];
    const values = parseField(fields[i], min, max, i === 4);
    if (!values) return null;
    parsed.push({ values, restricted: fields[i] !== '*' });
  }
  return {
    minute: parsed[0] as CronFieldValues,
    hour: parsed[1] as CronFieldValues,
    dayOfMonth: parsed[2] as CronFieldValues,
    month: parsed[3] as CronFieldValues,
    dayOfWeek: parsed[4] as CronFieldValues,
  };
}

/**
 * 判断给定时刻是否命中 Cron 表达式（分钟级精度，秒数忽略）。
 * 表达式非法视为永不命中（调度器按「非法频率不执行」处理，来源列表可据此提示修正）。
 */
export function matchesCronExpression(raw: string, date: Date): boolean {
  const expr = parseCronExpression(raw);
  if (!expr) return false;

  if (!expr.minute.values.has(date.getMinutes())) return false;
  if (!expr.hour.values.has(date.getHours())) return false;
  if (!expr.month.values.has(date.getMonth() + 1)) return false;

  const domMatch = expr.dayOfMonth.values.has(date.getDate());
  const dowMatch = expr.dayOfWeek.values.has(date.getDay());
  // Vixie Cron：dom 与 dow 均受限时取并集，否则取交集（受限字段必须命中）
  if (expr.dayOfMonth.restricted && expr.dayOfWeek.restricted) {
    if (!domMatch && !dowMatch) return false;
  } else {
    if (expr.dayOfMonth.restricted && !domMatch) return false;
    if (expr.dayOfWeek.restricted && !dowMatch) return false;
  }
  return true;
}
