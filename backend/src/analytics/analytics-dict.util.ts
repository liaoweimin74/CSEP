/**
 * F11 行业归一化与地区大区映射（纯函数，供统计与导入复用）。
 */

/** 单位性质字典（模板口径：国企/民企/外企/公务员事业/其他） */
export const ORG_NATURE_OPTIONS = ['国企', '民企', '外企', '公务员事业', '其他'] as const;

export function normalizeOrgNature(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (ORG_NATURE_OPTIONS.includes(value as (typeof ORG_NATURE_OPTIONS)[number])) {
    return value;
  }
  // 常见变体归一化
  if (/公务员|事业|体制|编制/.test(value)) return '公务员事业';
  if (/国企|国有|央企|国企控股/.test(value)) return '国企';
  if (/外企|外资|外商|合资/.test(value)) return '外企';
  if (/民营|民企|私营|私有/.test(value)) return '民企';
  return '其他';
}

/** 就业去向类型映射（模板值：就业/升学/出国/自由职业/待就业） */
export const DESTINATION_OPTIONS = ['就业', '升学', '出国', '自由职业', '待就业'] as const;

export function normalizeDestination(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (DESTINATION_OPTIONS.includes(value as (typeof DESTINATION_OPTIONS)[number])) {
    return value;
  }
  if (/升学|读研|考研|读博|深造/.test(value)) return '升学';
  if (/出国|出境|留学/.test(value)) return '出国';
  if (/自由职业|灵活就业|创业/.test(value)) return '自由职业';
  if (/就业|入职|签约|工作/.test(value)) return '就业';
  if (/待就业|待业|未就业|求职中/.test(value)) return '待就业';
  return null;
}

export const DESTINATION_TYPE_BY_LABEL: Record<
  string,
  'EMPLOYED' | 'FURTHER_STUDY' | 'ABROAD' | 'FREELANCE' | 'UNEMPLOYED'
> = {
  就业: 'EMPLOYED',
  升学: 'FURTHER_STUDY',
  出国: 'ABROAD',
  自由职业: 'FREELANCE',
  待就业: 'UNEMPLOYED',
};

export const DESTINATION_LABELS: Record<string, string> = {
  EMPLOYED: '就业',
  FURTHER_STUDY: '升学',
  ABROAD: '出国',
  FREELANCE: '自由职业',
  UNEMPLOYED: '待就业',
};

export const DEGREE_LABELS: Record<string, string> = {
  ASSOCIATE: '专科',
  BACHELOR: '本科',
  MASTER: '硕士',
  DOCTORATE: '博士',
};

/** 行业归一化结果：归一化值 + 是否命中字典 */
export interface IndustryNormalizeResult {
  /** 归一化后的行业名（未命中字典时为「其他」） */
  value: string;
  /** 原始导入值 */
  raw: string;
  /** 是否命中统一行业字典（false 时列入导入报告，供就业办补充字典） */
  matched: boolean;
}

/** 统一行业字典未命中时的兜底行业 */
export const INDUSTRY_OTHER = '其他';

/**
 * 行业归一化：先按字典名称精确匹配，再按别名匹配，最后关键词包含匹配。
 * 字典由调用方传入（employment_terms 表 + 内置兜底词表）。
 */
export function normalizeIndustry(
  raw: string | null | undefined,
  dictionary: Array<{ name: string; aliases: string[] }>,
): IndustryNormalizeResult | null {
  const value = raw?.trim();
  if (!value) return null;

  for (const term of dictionary) {
    if (term.name === value || term.aliases.includes(value)) {
      return { value: term.name, raw: value, matched: true };
    }
  }
  for (const term of dictionary) {
    if (term.aliases.some((alias) => alias && value.includes(alias))) {
      return { value: term.name, raw: value, matched: true };
    }
  }
  return { value: INDUSTRY_OTHER, raw: value, matched: false };
}

// ---------------------------------------------------------------------------
// 地区大区映射（F11-05/06 地区分布：大区聚合，可下钻城市）
// ---------------------------------------------------------------------------

export const REGIONS = [
  '华北',
  '华东',
  '华南',
  '华中',
  '西南',
  '西北',
  '东北',
  '境外',
  '其他',
] as const;
export type RegionName = (typeof REGIONS)[number];

const REGION_CITIES: Record<string, string[]> = {
  华北: ['北京', '天津', '石家庄', '太原', '呼和浩特', '保定', '唐山', '廊坊'],
  华东: [
    '上海',
    '南京',
    '杭州',
    '苏州',
    '合肥',
    '无锡',
    '宁波',
    '济南',
    '青岛',
    '福州',
    '厦门',
    '南昌',
    '常州',
    '昆山',
    '嘉兴',
    '烟台',
  ],
  华南: ['广州', '深圳', '珠海', '佛山', '东莞', '中山', '南宁', '海口', '惠州'],
  华中: ['武汉', '长沙', '郑州', '洛阳', '株洲', '襄阳', '宜昌', '南昌东'],
  西南: ['重庆', '成都', '昆明', '贵阳', '拉萨', '绵阳'],
  西北: ['西安', '兰州', '西宁', '银川', '乌鲁木齐', '咸阳'],
  东北: ['沈阳', '大连', '长春', '哈尔滨', '鞍山', '吉林'],
};

export function regionOfCity(city: string | null | undefined): RegionName {
  const value = city?.trim();
  if (!value) return '其他';
  if (/香港|澳门|台湾|国外|海外|境外|硅谷|新加坡|东京|伦敦|纽约/.test(value)) return '境外';
  for (const [region, cities] of Object.entries(REGION_CITIES)) {
    if (cities.some((c) => value.includes(c) || c.includes(value))) return region as RegionName;
  }
  return '其他';
}

/** 城市 → 大区 视图模型：分布聚合 + 下钻列表共用 */
export function groupByRegion(
  items: Array<{ city: string | null; count: number }>,
): Array<{ region: string; count: number; cities: Array<{ city: string; count: number }> }> {
  const regionMap = new Map<string, Map<string, number>>();
  for (const item of items) {
    const region = regionOfCity(item.city);
    const city = item.city?.trim() || '未知';
    if (!regionMap.has(region)) regionMap.set(region, new Map());
    const cities = regionMap.get(region)!;
    cities.set(city, (cities.get(city) ?? 0) + item.count);
  }
  return [...regionMap.entries()]
    .map(([region, cities]) => ({
      region,
      count: [...cities.values()].reduce((a, b) => a + b, 0),
      cities: [...cities.entries()]
        .map(([city, count]) => ({ city, count }))
        .sort((a, b) => b.count - a.count),
    }))
    .sort((a, b) => b.count - a.count);
}
