/**
 * F11-01/07 导出文件生成（零依赖实现）：
 * - SpreadsheetML 2003 XML（.xls）：Excel/WPS 可直接打开，用于导入模板与明细导出；
 * - CSV（UTF-8 BOM）：模板备用格式，中文 Excel 直接打开不乱码。
 */

/** XML 文本转义 */
function xmlEscape(text: string): string {
  return (
    text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      // 控制字符会导致 Excel 打不开
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
  );
}

function cell(value: string | number | null | undefined, style?: string): string {
  if (value === null || value === undefined || value === '') {
    return `<Cell${style ? ` ss:StyleID="${style}"` : ''}/>`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<Cell${style ? ` ss:StyleID="${style}"` : ''}><Data ss:Type="Number">${value}</Data></Cell>`;
  }
  return `<Cell${style ? ` ss:StyleID="${style}"` : ''}><Data ss:Type="String">${xmlEscape(String(value))}</Data></Cell>`;
}

/**
 * 生成 SpreadsheetML 工作簿。
 * @param sheets 多个工作表；每表 { name, headers, rows }
 */
export function buildSpreadsheetXml(
  sheets: Array<{
    name: string;
    headers: string[];
    rows: Array<Array<string | number | null>>;
  }>,
): string {
  const sheetsXml = sheets
    .map((sheet) => {
      const headerCells = sheet.headers.map((h) => cell(h, 'Header')).join('');
      const bodyRows = sheet.rows
        .map((row) => {
          const cells = row
            .map((value, index) => cell(value, index % 2 === 1 ? 'Odd' : undefined))
            .join('');
          return `<Row>${cells}</Row>`;
        })
        .join('');
      return [
        `<Worksheet ss:Name="${xmlEscape(sheet.name)}">`,
        '<Table>',
        `<Row>${headerCells}</Row>`,
        bodyRows,
        '</Table>',
        `<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><DisplayGridlines/></WorksheetOptions>`,
        '</Worksheet>',
      ].join('');
    })
    .join('');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"',
    ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">',
    '<Styles>',
    '<Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0369A1" ss:Pattern="Solid"/></Style>',
    '<Style ss:ID="Odd"><Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/></Style>',
    '</Styles>',
    sheetsXml,
    '</Workbook>',
  ].join('');
}

/** 生成带 UTF-8 BOM 的 CSV（表头 + 行），供导入模板与文本导出 */
export function buildCsv(headers: string[], rows: Array<Array<string | number | null>>): Buffer {
  const escape = (value: string | number | null | undefined): string => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [headers, ...rows].map((row) => row.map(escape).join(','));
  return Buffer.from(`\uFEFF${lines.join('\r\n')}`, 'utf8');
}
