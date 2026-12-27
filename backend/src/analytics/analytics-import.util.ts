/**
 * F11-02 导入文件解析：CSV（RFC 4180，兼容 BOM / 中文）与 XLSX。
 *
 * XLSX 本质是 ZIP 包：这里用 Node 内置 zlib 解压 + 手写最小 ZIP 读取器
 * （解析中央目录 → 按 entry 名取 sharedStrings.xml 与第一个工作表 XML），
 * 不引入第三方依赖即可读取常规 Excel 导出文件。
 */

import { inflateRawSync } from 'zlib';

/** 解析 CSV 文本为二维数组（双引号转义、跨行字段、\r\n 均兼容） */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  // 收尾：存在未换行的最后一行
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // 丢掉整行为空的行
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

// ---------------------------------------------------------------------------
// 最小 ZIP 读取器（仅支持 STORE / DEFLATE，够读 Excel 导出的 xlsx）
// ---------------------------------------------------------------------------

interface ZipEntry {
  name: string;
  start: number;
  compressedSize: number;
  method: number;
}

function readZipEntries(buffer: Buffer): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  // 定位 End of Central Directory（EOCD 签名 0x06054b50，注释最长 65535）
  let eocd = -1;
  const minEocd = Math.max(0, buffer.length - 22 - 65535);
  for (let i = buffer.length - 22; i >= minEocd; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是有效的 zip/xlsx 文件');

  const entryCount = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  for (let i = 0; i < entryCount; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    // 从 local file header 读取数据起点（local header 剩余长度可变）
    const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
    const start = localHeaderOffset + 30 + localNameLength + localExtraLength;
    entries.set(name, { name, start, compressedSize, method });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function inflateEntry(buffer: Buffer, entry: ZipEntry): Buffer {
  const data = buffer.subarray(entry.start, entry.start + entry.compressedSize);
  if (entry.method === 0) return Buffer.from(data);
  if (entry.method === 8) {
    // raw deflate
    return inflateRawSync(data);
  }
  throw new Error(`不支持的压缩方式：${entry.method}`);
}

function xmlDecode(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

/** 从 xlsx 工作表 XML 中按行提取单元格文本（忽略样式列引用差异） */
function parseSheetXml(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<row[^>]*>([\s\S]*?)<\/row>/g;
  for (const rowMatch of xml.matchAll(rowRegex)) {
    const cells: string[] = [];
    for (const cellMatch of rowMatch[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1];
      const body = cellMatch[2];
      const typeMatch = /t="([^"]*)"/.exec(attrs);
      const type = typeMatch?.[1] ?? 'n';
      const valueMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
      const inlineMatch = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/.exec(body);
      let text = '';
      if (type === 's' && valueMatch) {
        text = sharedStrings[Number(valueMatch[1])] ?? '';
      } else if (type === 'inlineStr' && inlineMatch) {
        text = xmlDecode(inlineMatch[1]);
      } else if (valueMatch) {
        text = xmlDecode(valueMatch[1]);
      }
      cells.push(text.trim());
    }
    rows.push(cells);
  }
  return rows;
}

/** 读取 xlsx 第一个工作表为二维数组；非 xlsx 结构时抛错 */
export function parseXlsx(buffer: Buffer): string[][] {
  const entries = readZipEntries(buffer);
  const sharedStringsEntry = entries.get('xl/sharedStrings.xml');
  let sharedStrings: string[] = [];
  if (sharedStringsEntry) {
    const xml = inflateEntry(buffer, sharedStringsEntry).toString('utf8');
    sharedStrings = [...xml.matchAll(/<si>[\s\S]*?<\/si>|<si\/>/g)].map((si) =>
      [...si[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlDecode(t[1])).join(''),
    );
  }
  const sheetEntryName = entries.has('xl/worksheets/sheet1.xml')
    ? 'xl/worksheets/sheet1.xml'
    : [...entries.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
  if (!sheetEntryName) throw new Error('xlsx 中未找到工作表');
  const sheetXml = inflateEntry(buffer, entries.get(sheetEntryName)!).toString('utf8');
  return parseSheetXml(sheetXml, sharedStrings);
}

/** 导入文件统一入口：按扩展名解析为二维数组（首行视为表头） */
export function parseImportRows(fileName: string, buffer: Buffer): string[][] {
  if (fileName.toLowerCase().endsWith('.xlsx')) {
    return parseXlsx(buffer);
  }
  if (fileName.toLowerCase().endsWith('.xls')) {
    throw new Error('暂不支持旧版 .xls 二进制格式，请另存为 .xlsx 或 .csv');
  }
  // CSV：兼容 UTF-8 与 UTF-16LE（Excel 中文 CSV 常见导出）
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return parseCsv(buffer.subarray(2).toString('utf16le'));
  }
  return parseCsv(buffer.toString('utf8'));
}
