import { parseCsv, parseImportRows, parseXlsx } from './analytics-import.util';

// ---------------------------------------------------------------------------
// 最小 xlsx 构造器（STORE 无压缩 zip，测试用）
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipEntry(name: string, content: Buffer): Buffer[] {
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 8); // method = STORE
  local.writeUInt32LE(content.length, 18);
  local.writeUInt16LE(name.length, 26);
  local.write(name, 30, 'utf8');
  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(0, 10); // method
  central.writeUInt32LE(crc32(content), 16);
  central.writeUInt32LE(content.length, 20);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42); // local header offset = 0（单文件场景按序写入）
  central.write(name, 46, 'utf8');
  return [local, content, central];
}

/** 构造包含多个 entry 的 zip（每个 entry 独立 local header，需真实偏移） */
function buildZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const chunks: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const local = Buffer.alloc(30 + entry.name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(entry.content.length, 18);
    local.writeUInt16LE(entry.name.length, 26);
    local.write(entry.name, 30, 'utf8');
    chunks.push(local, entry.content);

    const central = Buffer.alloc(46 + entry.name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc32(entry.content), 16);
    central.writeUInt32LE(entry.content.length, 20);
    central.writeUInt16LE(entry.name.length, 28);
    central.writeUInt32LE(offset, 42);
    central.write(entry.name, 46, 'utf8');
    centralParts.push(central);
    offset += local.length + entry.content.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12); // 中央目录大小
  eocd.writeUInt32LE(offset, 16); // 中央目录起始偏移
  return Buffer.concat([...chunks, centralBuf, eocd]);
}

function makeXlsx(sheetXml: string, sharedStrings: string[]): Buffer {
  const sharedXml =
    sharedStrings.length > 0
      ? `<?xml version="1.0"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sharedStrings
          .map((s) => `<si><t>${s}</t></si>`)
          .join('')}</sst>`
      : '';
  const sheet =
    `<?xml version="1.0"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
    sheetXml +
    `</sheetData></worksheet>`;
  const entries: Array<{ name: string; content: Buffer }> = [
    { name: 'xl/worksheets/sheet1.xml', content: Buffer.from(sheet, 'utf8') },
  ];
  if (sharedXml) {
    entries.unshift({ name: 'xl/sharedStrings.xml', content: Buffer.from(sharedXml, 'utf8') });
  }
  return buildZip(entries);
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

describe('F11 analytics-import.util · parseCsv', () => {
  it('解析基础 CSV（表头 + 数据行，跳过空行）', () => {
    const rows = parseCsv('毕业年份,学号,姓名\n2025,2021150001,张三\n\n');
    expect(rows).toEqual([
      ['毕业年份', '学号', '姓名'],
      ['2025', '2021150001', '张三'],
    ]);
  });

  it('支持双引号转义与字段内逗号/换行（RFC 4180）', () => {
    const rows = parseCsv('a,b\n"1,000","say ""hi""\nline2"\n');
    expect(rows).toEqual([
      ['a', 'b'],
      ['1,000', 'say "hi"\nline2'],
    ]);
  });

  it('去除 UTF-8 BOM，兼容 \r\n 行尾', () => {
    const rows = parseCsv('\uFEFF学号,姓名\r\nS001,李四\r\n');
    expect(rows).toEqual([
      ['学号', '姓名'],
      ['S001', '李四'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------

describe('F11 analytics-import.util · parseXlsx', () => {
  it('读取共享字符串表与工作表单元格', () => {
    const buffer = makeXlsx(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
        '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>2025</v></c></row>',
      ['毕业年份', '学号', '2025'],
    );
    expect(parseXlsx(buffer)).toEqual([
      ['毕业年份', '学号'],
      ['2025', '2025'],
    ]);
  });

  it('支持 inlineStr 单元格与 XML 实体转义', () => {
    const buffer = makeXlsx(
      '<row><c t="inlineStr"><is><t>A&amp;B</t></is></c><c><v>3</v></c></row>',
      [],
    );
    expect(parseXlsx(buffer)).toEqual([['A&B', '3']]);
  });

  it('非 zip 内容抛出可读错误', () => {
    expect(() => parseXlsx(Buffer.from('not a zip'))).toThrow('不是有效的 zip/xlsx 文件');
  });
});

describe('F11 analytics-import.util · parseImportRows', () => {
  it('按扩展名分发：xlsx 走 zip 解析', () => {
    const buffer = makeXlsx('<row><c t="inlineStr"><is><t>学号</t></is></c></row>', []);
    expect(parseImportRows('就业数据.xlsx', buffer)).toEqual([['学号']]);
  });

  it('UTF-16LE（带 BOM）CSV 兼容 Excel 中文导出', () => {
    const buffer = Buffer.from('\uFEFF学号,姓名\nS001,王五', 'utf16le');
    expect(parseImportRows('数据.csv', buffer)).toEqual([
      ['学号', '姓名'],
      ['S001', '王五'],
    ]);
  });

  it('旧版 .xls 二进制格式给出明确提示', () => {
    expect(() => parseImportRows('旧文件.xls', Buffer.from([0xd0, 0xcf]))).toThrow(
      /请另存为 \.xlsx 或 \.csv/,
    );
  });
});
