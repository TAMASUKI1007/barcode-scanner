import type { CellValue } from 'exceljs';
import { cleanTypedCode } from './codes';
import { NO_NAME } from './excel';

export interface NameRow {
  code: string;
  name: string;
  /** 税込価格（円）。列がない、または読めないときは入らない */
  price?: number;
}

export interface NamesFile {
  rows: NameRow[];
  /** コードが指数表示（4.9E+12 など）に崩れていて読めなかった行数 */
  broken: number;
}

/** UTF-8 として正しくなければ Shift_JIS とみなす */
export function decodeText(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('shift_jis').decode(bytes);
  }
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); rows.push(row); row = []; };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && (cell === '' || cell === '=')) {
      // ="0123" は先頭の0を守るための Excel 用の書き方
      cell = '';
      quoted = true;
    } else if (ch === ',') endCell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

const CODE_HEADER = /^(商品|jan|バー)?(コード|code)$|^(jan|barcode|ean)$/i;
const PRICE_HEADER = /^(税込|販売)?(価格|単価|金額|売価|値段|price)(\(税込\)|\(円\))?$/i;
const NAME_HEADER = /^(商品名|品名|名称|名前|name)$/i;

/** 「1,280円」「￥１２８０」などを数値にする。0以上の整数でなければ null */
export function parsePrice(raw: string): number | null {
  const text = raw.normalize('NFKC').replace(/[\s,円¥\\]/g, '');
  return /^\d{1,7}$/.test(text) ? Number(text) : null;
}

/** 表から「コード、商品名、価格」を取り出す。見出しがあれば列の順番は問わない */
export function toNameRows(table: string[][]): NamesFile {
  const header = (table[0] ?? []).map((c) => c.normalize('NFKC').trim());
  let codeCol = header.findIndex((h) => CODE_HEADER.test(h));
  let nameCol = header.findIndex((h) => NAME_HEADER.test(h));
  const hasHeader = codeCol >= 0 || nameCol >= 0;
  if (codeCol < 0) codeCol = nameCol === 0 ? 1 : 0;
  if (nameCol < 0) nameCol = codeCol === 0 ? 1 : 0;

  const priceCol = hasHeader ? header.findIndex((h) => PRICE_HEADER.test(h)) : 2;

  const rows: NameRow[] = [];
  let broken = 0;
  for (const cells of hasHeader ? table.slice(1) : table) {
    const code = cleanTypedCode(cells[codeCol] ?? '');
    const name = (cells[nameCol] ?? '').trim();
    if (!code || !name || name === NO_NAME) continue;
    if (/^\d(\.\d+)?E\+\d+$/i.test(code)) broken++;
    else {
      const price = parsePrice(cells[priceCol] ?? '');
      rows.push(price === null ? { code, name } : { code, name, price });
    }
  }
  return { rows, broken };
}

function cellText(value: CellValue, numFmt: string | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    const text = Number.isInteger(value) ? BigInt(value).toString() : String(value);
    // 「0000000000000」という表示形式で先頭の0を見せているセル
    return numFmt && /^0+$/.test(numFmt) ? text.padStart(numFmt.length, '0') : text;
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((r) => r.text).join('');
    if ('text' in value) return cellText(value.text as CellValue, undefined);
    if ('result' in value) return cellText(value.result as CellValue, numFmt);
    return '';
  }
  return String(value);
}

async function readExcelTable(bytes: ArrayBuffer): Promise<string[][]> {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  const table: string[][] = [];
  book.worksheets[0]?.eachRow((row) => {
    const cells: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cells[col - 1] = cellText(cell.value, cell.numFmt);
    });
    table.push(Array.from(cells, (c) => c ?? ''));
  });
  return table;
}

/** CSV か Excel(.xlsx) かは中身で見分ける */
export async function readNamesFile(bytes: ArrayBuffer): Promise<NamesFile> {
  const head = new Uint8Array(bytes.slice(0, 4));
  if (head[0] === 0x50 && head[1] === 0x4b) return toNameRows(await readExcelTable(bytes));
  if (head[0] === 0xd0 && head[1] === 0xcf) {
    throw new Error('古い形式のExcel（.xls）は読み込めません。.xlsx か CSV で保存し直してください。');
  }
  return toNameRows(parseCsv(decodeText(bytes)));
}
