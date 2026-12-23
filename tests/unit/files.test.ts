import ExcelJS from 'exceljs';
import { describe, expect, test } from 'vitest';
import { buildExcel, excelFileName } from '../../src/excel';
import { decodeText, parseCsv, parsePrice, readNamesFile } from '../../src/names-file';
import type { Item } from '../../src/store';

const item = (code: string, count: number, extra: Partial<Item> = {}): Item => ({
  code, kind: 'Code 128', count, memo: '', addedAt: 0, lastReadAt: new Date(2026, 0, 2, 3, 4).getTime(), ...extra,
});
const buffer = (bytes: Uint8Array) => new Uint8Array(bytes).buffer as ArrayBuffer;

test('ファイル名', () => {
  expect(excelFileName(new Date(2026, 0, 2, 3, 4))).toBe('バーコード一覧_20260102_0304.xlsx');
});

describe('Excel出力', async () => {
  const codes = ['0001234', '012345678905', '4900000000016', '00000000000000000001', '1E5', '=1+1'];
  const data = await buildExcel(codes.map((c, i) => item(c, i + 1)), (c) => (c === '0001234' ? 'りんご' : ''));
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(data);
  const sheet = book.worksheets[0]!;

  test('コードは文字列のまま（先頭の0・桁数・指数に見える値が崩れない）', () => {
    codes.forEach((code, i) => {
      const cell = sheet.getCell(i + 2, 1);
      expect(cell.type).toBe(ExcelJS.ValueType.String);
      expect(cell.value).toBe(code);
      expect(cell.numFmt).toBe('@');
    });
  });
  test('見出し・固定・フィルター', () => {
    expect((sheet.getRow(1).values as string[]).slice(1)).toEqual(['コード', '種類', '商品名', '個数', 'メモ', '最終読み取り日時']);
    expect(sheet.getCell('A1').font.bold).toBe(true);
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(sheet.autoFilter).toBe('A1:F7');
    expect(sheet.getColumn(1).width).toBeGreaterThanOrEqual(22);
  });
  test('商品名・日時・合計', () => {
    expect(sheet.getCell('C2').value).toBe('りんご');
    expect(sheet.getCell('C3').value).toBe('商品名未登録');
    expect((sheet.getCell('F2').value as Date).toISOString()).toBe('2026-01-02T03:04:00.000Z');
    expect(sheet.getCell('A9').value).toBe('品目数');
    expect(sheet.getCell('D9').value).toBe(6);
    expect(sheet.getCell('A10').value).toBe('合計個数');
    expect(sheet.getCell('D10').value).toEqual({ formula: 'SUM(D2:D7)', result: 21 });
  });
  test('出力したExcelは商品名の登録にも使える', async () => {
    expect(await readNamesFile(data)).toEqual({ rows: [{ code: '0001234', name: 'りんご' }], broken: 0 });
  });
});

describe('商品名の読み込み', () => {
  const rows = [{ code: '0123', name: '商品A' }, { code: '4900000000016', name: '商品,B' }];

  test('UTF-8（BOMあり・なし）', async () => {
    const csv = 'コード,商品名\r\n0123,商品A\r\n4900000000016,"商品,B"\r\n';
    for (const text of [csv, `\ufeff${csv}`]) {
      expect((await readNamesFile(buffer(new TextEncoder().encode(text)))).rows).toEqual(rows);
    }
  });
  test('Shift_JIS', async () => {
    // 「コード,商品名\r\n0123,商品A\r\n4900000000016,"商品,B"\r\n」を Shift_JIS で表したもの
    const name = [0x8f, 0xa4, 0x95, 0x69];
    const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
    const bytes = new Uint8Array([
      0x83, 0x52, 0x81, 0x5b, 0x83, 0x68, ...ascii(','), ...name, 0x96, 0xbc, ...ascii('\r\n0123,'),
      ...name, ...ascii('A\r\n4900000000016,"'), ...name, ...ascii(',B"\r\n'),
    ]);
    expect(decodeText(buffer(bytes))).toContain('コード,商品名');
    expect((await readNamesFile(buffer(bytes))).rows).toEqual(rows);
  });
  test('見出しなし、指数表示に崩れたコード、空の行', async () => {
    const csv = '="0123",商品A\n4.9E+12,崩れた\n\n999,\n';
    expect(await readNamesFile(buffer(new TextEncoder().encode(csv)))).toEqual({ rows: [rows[0]], broken: 1 });
  });
  test('Excel（数値のコード、表示形式で0を見せているコード）', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('a');
    sheet.addRows([['商品名', 'JANコード'], ['商品,B', 4900000000016], ['商品A', 123]]);
    sheet.getCell('B3').numFmt = '0000';
    const data = (await book.xlsx.writeBuffer()) as unknown as ArrayBuffer;
    expect((await readNamesFile(data)).rows).toEqual([rows[1], rows[0]]);
  });
  test('価格の列（見出しの順は自由、見出しなしは3列目）', async () => {
    const read = async (csv: string) => (await readNamesFile(buffer(new TextEncoder().encode(csv)))).rows;
    expect(await read('税込価格,コード,商品名\n"1,280円",0123,商品A\n未定,0124,商品B\n')).toEqual([
      { code: '0123', name: '商品A', price: 1280 }, { code: '0124', name: '商品B' },
    ]);
    expect(await read('0123,商品A,￥１２８')).toEqual([{ code: '0123', name: '商品A', price: 128 }]);
  });
  test('価格として読めないもの', () => {
    for (const bad of ['', '-1', '1.5', 'abc']) expect(parsePrice(bad)).toBeNull();
    expect(parsePrice('0')).toBe(0);
  });
  test('引用符の中の改行と二重引用符', () => {
    expect(parseCsv('1,"a\n""b"""\n2,c')).toEqual([['1', 'a\n"b"'], ['2', 'c']]);
  });
});
