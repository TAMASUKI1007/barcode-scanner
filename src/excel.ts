import type { Item } from './store';

export const NO_NAME = '商品名未登録';
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const pad = (n: number) => String(n).padStart(2, '0');

export function excelFileName(d: Date): string {
  const day = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  return `バーコード一覧_${day}_${pad(d.getHours())}${pad(d.getMinutes())}.xlsx`;
}

/** Excel の日時は時差を持たないので、端末の時刻がそのまま表示されるようにずらす */
function toExcelDate(ms: number): Date {
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
}

/** 全角を2、半角を1と数えた文字幅 */
function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += /[\x00-\x7e\uff61-\uff9f]/.test(ch) ? 1 : 2;
  return width;
}

export async function buildExcel(items: Item[], nameOf: (code: string) => string): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('バーコード一覧', { views: [{ state: 'frozen', ySplit: 1 }] });

  const rows = items.map((item) => ({
    code: item.code,
    kind: item.kind,
    name: nameOf(item.code) || NO_NAME,
    count: item.count,
    memo: item.memo,
    lastReadAt: toExcelDate(item.lastReadAt),
  }));
  const fit = (header: string, texts: string[], max: number) =>
    // 見出しにはフィルターの▼が重なるので、その分だけ広げる
    Math.min(max, Math.max(textWidth(header) + 4, ...texts.map((t) => textWidth(t) + 2)));

  sheet.columns = [
    { header: 'コード', key: 'code', width: fit('コード', rows.map((r) => r.code), 50), style: { numFmt: '@' } },
    { header: '種類', key: 'kind', width: fit('種類', rows.map((r) => r.kind), 20) },
    { header: '商品名', key: 'name', width: fit('商品名', rows.map((r) => r.name), 50) },
    { header: '個数', key: 'count', width: 10 },
    { header: 'メモ', key: 'memo', width: fit('メモ', rows.map((r) => r.memo), 50) },
    { header: '最終読み取り日時', key: 'lastReadAt', width: 22, style: { numFmt: 'yyyy/mm/dd hh:mm' } },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.addRows(rows);

  const lastRow = rows.length + 1;
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: lastRow, column: 6 } };

  // 1行空けて合計を入れ、並べ替えやフィルターの対象から外す
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  const summary = [
    sheet.getRow(lastRow + 2),
    sheet.getRow(lastRow + 3),
  ] as const;
  summary[0].getCell('code').value = '品目数';
  summary[0].getCell('count').value = rows.length;
  summary[1].getCell('code').value = '合計個数';
  summary[1].getCell('count').value = rows.length
    ? { formula: `SUM(D2:D${lastRow})`, result: total }
    : 0;
  for (const row of summary) row.font = { bold: true };

  return (await book.xlsx.writeBuffer()) as unknown as ArrayBuffer;
}
