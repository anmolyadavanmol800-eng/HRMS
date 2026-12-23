import ExcelJS from 'exceljs';

/** Plain text of one Excel cell value (handles links, rich text and formulas). */
function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('');
    if (v.text !== undefined) return cellText(v.text);
    if (v.result !== undefined) return cellText(v.result);
    if (v.hyperlink) return String(v.hyperlink);
    return '';
  }
  return String(v);
}

/**
 * First sheet of an .xlsx file (base64) -> rows as { header: value }, the same shape parseCsv returns.
 * The first non-empty row is the header row.
 */
export async function xlsxToRows(base64) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(String(base64 || ''), 'base64'));
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  let headers = null;
  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = row.values.slice(1).map(cellText);
    if (!headers) {
      headers = values.map((h) => h.trim());
      return;
    }
    if (!values.some((x) => x.trim())) return;
    const obj = {};
    headers.forEach((h, i) => {
      if (h) obj[h] = values[i] ?? '';
    });
    rows.push(obj);
  });
  return rows;
}
