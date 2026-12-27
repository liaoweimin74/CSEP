import { buildPdf } from './analytics-pdf.util';
import { buildCsv, buildSpreadsheetXml } from './analytics-spreadsheet.util';
import {
  DESTINATION_TYPE_BY_LABEL,
  INDUSTRY_OTHER,
  groupByRegion,
  normalizeDestination,
  normalizeIndustry,
  normalizeOrgNature,
  regionOfCity,
} from './analytics-dict.util';

describe('F11 PDF 导出（analytics-pdf.util）', () => {
  it('生成合法 PDF 结构（头 / xref / EOF）并引用 CJK 字体', () => {
    const buffer = buildPdf({
      title: '学生就业分析报告',
      paragraphs: ['总人数 120，就业率 91.5%。'],
      headings: [{ text: '行业分布', lines: ['软件和信息技术服务业：45', '金融业：20'] }],
      footer: '生成时间：2026-12-27',
    });
    const text = buffer.toString('latin1');

    expect(buffer.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(text).toContain('STSong-Light');
    expect(text).toContain('/UniGB-UCS2-H');
    expect(text).toContain('xref');
    expect(text).toContain('%%EOF');
  });

  it('长文本自动换行分页（多页对象计数一致）', () => {
    const longLine = '业'.repeat(3000);
    const buffer = buildPdf({
      title: '超长内容测试',
      headings: [{ text: '明细', lines: [longLine] }],
    });
    const text = buffer.toString('latin1');
    // A4 内容宽度 ~499pt、字号 10.5 → 每行约 47 个全宽字符，600 字至少 13 行
    const pageObjects = (text.match(/\/Type \/Page /g) ?? []).length;
    expect(pageObjects).toBeGreaterThanOrEqual(2);
    expect(text).toContain('/Count');
  });
});

describe('F11 导入模板与明细导出（analytics-spreadsheet.util）', () => {
  it('SpreadsheetML 工作簿可被 Excel 识别（mso-application 头 + 数字单元格）', () => {
    const xml = buildSpreadsheetXml([
      {
        name: '明细',
        headers: ['学号', '薪资'],
        rows: [['S001', 12000], [null, null]],
      },
    ]);
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('mso-application progid="Excel.Sheet"');
    expect(xml).toContain('<Data ss:Type="Number">12000</Data>');
    expect(xml).toContain('ss:Name="明细"');
    // XML 转义
    const escaped = buildSpreadsheetXml([
      { name: 'S', headers: ['a'], rows: [['<b>&"']] },
    ]);
    expect(escaped).toContain('&lt;b&gt;&amp;&quot;');
  });

  it('CSV 带 UTF-8 BOM 且含引号字段转义', () => {
    const buffer = buildCsv(['学号', '备注'], [['S001', '含,逗号与"引号"']]);
    expect(buffer.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const text = buffer.toString('utf8');
    expect(text).toContain('"含,逗号与""引号"""');
  });
});

describe('F11 字典与地区映射（analytics-dict.util）', () => {
  const dictionary = [
    { name: '软件和信息技术服务业', aliases: ['互联网', 'IT', '软件'] },
    { name: '金融业', aliases: ['银行', '证券'] },
  ];

  it('行业归一化：字典名 / 别名 / 关键词包含 / 未命中兜底「其他」', () => {
    expect(normalizeIndustry('软件和信息技术服务业', dictionary)).toEqual({
      value: '软件和信息技术服务业',
      raw: '软件和信息技术服务业',
      matched: true,
    });
    expect(normalizeIndustry('互联网', dictionary)).toMatchObject({ value: '软件和信息技术服务业', matched: true });
    expect(normalizeIndustry('某某银行股份公司', dictionary)).toMatchObject({ value: '金融业', matched: true });
    expect(normalizeIndustry('锦鲤养殖', dictionary)).toEqual({
      value: INDUSTRY_OTHER,
      raw: '锦鲤养殖',
      matched: false,
    });
    expect(normalizeIndustry('', dictionary)).toBeNull();
    expect(normalizeIndustry(null, dictionary)).toBeNull();
  });

  it('单位性质归一化（含变体）', () => {
    expect(normalizeOrgNature('国企')).toBe('国企');
    expect(normalizeOrgNature('国有企业')).toBe('国企');
    expect(normalizeOrgNature('外资企业')).toBe('外企');
    expect(normalizeOrgNature('事业编制')).toBe('公务员事业');
    expect(normalizeOrgNature('个体户')).toBe('其他');
    expect(normalizeOrgNature(null)).toBeNull();
  });

  it('去向类型映射（模板值 → 枚举）', () => {
    expect(normalizeDestination('就业')).toBe('就业');
    expect(normalizeDestination('灵活就业')).toBe('自由职业');
    expect(normalizeDestination('读研')).toBe('升学');
    expect(DESTINATION_TYPE_BY_LABEL['就业']).toBe('EMPLOYED');
    expect(normalizeDestination('不认识的值')).toBeNull();
  });

  it('城市 → 大区映射与聚合下钻', () => {
    expect(regionOfCity('杭州')).toBe('华东');
    expect(regionOfCity('北京')).toBe('华北');
    expect(regionOfCity('成都')).toBe('西南');
    expect(regionOfCity('新加坡')).toBe('境外');
    expect(regionOfCity('未知城市')).toBe('其他');
    expect(regionOfCity(null)).toBe('其他');

    const grouped = groupByRegion([
      { city: '杭州', count: 5 },
      { city: '上海', count: 3 },
      { city: '北京', count: 2 },
    ]);
    expect(grouped[0]).toMatchObject({ region: '华东', count: 8 });
    expect(grouped[0].cities).toEqual([
      { city: '杭州', count: 5 },
      { city: '上海', count: 3 },
    ]);
    expect(grouped[1]).toMatchObject({ region: '华北', count: 2 });
  });
});
