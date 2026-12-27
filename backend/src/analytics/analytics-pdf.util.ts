/**
 * F11-07/10/11 PDF 报告导出（零依赖最小 PDF 生成器）。
 *
 * 中文方案：引用未内嵌的 CJK 基础字体 STSong-Light（Adobe-GB1），
 * 文本以 UTF-16BE hex 写入并用 UniGB-UCS2-H 映射——主流 PDF 阅读器
 * （Chrome / Edge / Acrobat 含亚洲字体包）均可直接打开。
 *
 * 版面：A4 纵向，页眉标题 + 页脚页码，标题/小节/键值行/段落自动换行分页。
 */

import { deflateSync } from 'zlib';

const PAGE_WIDTH = 595.28; // A4 pt
const PAGE_HEIGHT = 841.89;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const LINE_HEIGHT = 16;
const FONT_SIZE = 10.5;

export type PdfFontSize = 'title' | 'heading' | 'body';

/** 估算文本显示宽度（CJK 全宽 1em，其余 0.5em），用于换行 */
function textWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    width += ch.charCodeAt(0) > 0x2e7f ? fontSize : fontSize * 0.5;
  }
  return width;
}

/** 按宽度折行（逐字贪心，够用于报告版面） */
function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const ch of text) {
    if (ch === '\n') {
      lines.push(current);
      current = '';
      continue;
    }
    if (textWidth(current + ch, fontSize) > maxWidth) {
      lines.push(current);
      current = ch;
    } else {
      current += ch;
    }
  }
  lines.push(current);
  return lines;
}

function utf16beHex(text: string): string {
  return Buffer.from(text, 'utf16le').swap16().toString('hex').toUpperCase();
}

/** 内容流：给定块列表 → PDF text 操作符序列（分页在 layout 层处理） */
function buildContentStream(
  blocks: Array<{ text: string; size: number; bold: boolean; x: number; y: number }>,
): string {
  const ops: string[] = ['BT'];
  let currentFont = '';
  for (const block of blocks) {
    const fontKey = block.bold ? '/F2' : '/F1';
    const fontCmd = `${fontKey} ${block.size} Tf`;
    if (fontCmd !== currentFont) {
      ops.push(fontCmd);
      currentFont = fontCmd;
    }
    ops.push(`1 0 0 1 ${block.x.toFixed(2)} ${block.y.toFixed(2)} Tm`);
    ops.push(`<${utf16beHex(block.text)}> Tj`);
  }
  ops.push('ET');
  return ops.join('\n');
}

export interface PdfSection {
  /** 大标题（文档首页首行） */
  title?: string;
  /** 小节标题 */
  headings?: Array<{ text: string; lines: string[] }>;
  /** 简单段落 */
  paragraphs?: string[];
  /** 页脚说明（如生成时间） */
  footer?: string;
}

/**
 * 生成多页 PDF（Buffer）。
 * 版面规则：title 占首页顶部；headings 内文本行自动换行；空间不足时换页。
 */
export function buildPdf(doc: PdfSection): Buffer {
  // 1) 版面：按块流式分页
  const pages: Array<Array<{ text: string; size: number; bold: boolean; x: number; y: number }>> =
    [];
  let current: Array<{ text: string; size: number; bold: boolean; x: number; y: number }> = [];
  let y = PAGE_HEIGHT - MARGIN;

  const pushText = (text: string, size: number, bold: boolean) => {
    const lines = wrapText(text, CONTENT_WIDTH, size);
    for (const line of lines) {
      const lineHeight = size + LINE_HEIGHT - FONT_SIZE;
      if (y - lineHeight < MARGIN + 20) {
        pages.push(current);
        current = [];
        y = PAGE_HEIGHT - MARGIN;
      }
      current.push({ text: line, size, bold, x: MARGIN, y: y - size });
      y -= lineHeight;
    }
  };

  const gap = (height: number) => {
    if (y - height < MARGIN + 20) {
      pages.push(current);
      current = [];
      y = PAGE_HEIGHT - MARGIN;
    }
    y -= height;
  };

  if (doc.title) {
    pushText(doc.title, 18, true);
    gap(10);
  }
  for (const paragraph of doc.paragraphs ?? []) {
    pushText(paragraph, FONT_SIZE, false);
  }
  for (const heading of doc.headings ?? []) {
    gap(6);
    pushText(heading.text, 13, true);
    gap(2);
    for (const line of heading.lines) {
      pushText(line, FONT_SIZE, false);
    }
  }
  if (doc.footer) {
    gap(8);
    pushText(doc.footer, 9, false);
  }
  pages.push(current);

  // 2) 对象组装
  const objects: string[] = [];
  const contentStreams = pages.map((pageBlocks) =>
    deflateSync(Buffer.from(buildContentStream(pageBlocks), 'latin1')),
  );

  const fontObj = (baseFont: string): string =>
    `<< /Type /Font /Subtype /Type0 /BaseFont /${baseFont} /Encoding /UniGB-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /${baseFont} /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> >>] >>`;

  // obj 1: Catalog, 2: Pages, 3: F1, 4: F2, 每页两个对象（Page + Contents）
  const pageObjStart = 5;
  const pageIds = pages.map((_, i) => pageObjStart + i * 2);
  const kids = pageIds.map((id) => `${id} 0 R`).join(' ');

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] >>`,
  );
  objects.push(fontObj('STSong-Light'));
  objects.push(fontObj('STSong-Light'));

  pages.forEach((_, i) => {
    const pageId = pageIds[i];
    const contentId = pageId + 1;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    objects.push(`<< /Length ${contentStreams[i].length} /Filter /FlateDecode >>\nstream\n`);
  });

  // 3) 序列化：逐对象写 xref（stream 体为二进制，手工拼 Buffer）
  const chunks: Buffer[] = [];
  let position = 0;
  const write = (data: string | Buffer) => {
    const buf = typeof data === 'string' ? Buffer.from(data, 'latin1') : data;
    chunks.push(buf);
    position += buf.length;
  };
  const offsets: number[] = [];

  write('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');
  objects.forEach((obj, index) => {
    offsets.push(position);
    const objNum = index + 1;
    // 页内容对象（pageObjStart+1 起隔一出现）：obj 串以 'stream\n' 结尾，紧跟二进制数据
    const isContentObj = objNum >= pageObjStart && (objNum - pageObjStart) % 2 === 1;
    if (isContentObj) {
      const contentIndex = Math.floor((objNum - pageObjStart) / 2);
      write(`${objNum} 0 obj\n${obj}`);
      write(contentStreams[contentIndex]);
      write('\nendstream\nendobj\n');
    } else {
      write(`${objNum} 0 obj\n${obj}\nendobj\n`);
    }
  });

  const xrefStart = position;
  const totalObjects = objects.length;
  let xref = `xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    xref += `${offset.toString().padStart(10, '0')} 00000 n \n`;
  }
  write(xref);
  write(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  return Buffer.concat(chunks);
}
