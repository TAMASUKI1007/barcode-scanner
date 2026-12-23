import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';

const row = (page: Page, code: string) => page.locator(`.row[data-code="${code}"]`);

async function addByHand(page: Page, code: string): Promise<void> {
  await page.getByRole('button', { name: '番号を入力' }).click();
  await page.getByLabel('番号', { exact: true }).fill(code);
  await page.getByRole('button', { name: '追加する' }).click();
  await expect(row(page, code)).toBeVisible();
}

/** このページが外部と通信していないことも、すべてのテストで確かめる */
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  page.on('request', (request) => {
    const url = request.url();
    if (/^(blob|data):/.test(url)) return;
    expect(new URL(url).origin, `外部への通信: ${url}`).toBe(origin);
    expect(request.method()).toBe('GET');
  });
  await page.goto('./');
  await expect(page.getByText('0品目・合計0個')).toBeVisible();
});

test('カメラで続けて読み取り、写したままでは増えず、読み直すと増える @camera', async ({ page }) => {
  await page.getByRole('button', { name: 'スキャン開始' }).click();
  const ean = row(page, '4900000000016');
  const qr = row(page, 'https://example.com/テスト?id=001');
  await expect(ean).toBeVisible({ timeout: 15_000 });
  await expect(ean).toContainText('商品名未登録');
  await expect(ean).toContainText('EAN-13');
  await expect(page.locator('#last-read')).toContainText('4900000000016');
  await expect(qr).toBeVisible({ timeout: 15_000 });
  await expect(ean.locator('.count')).toHaveText('1');
  await expect(ean.locator('.count')).toHaveText('2', { timeout: 15_000 });
  await page.getByRole('button', { name: 'スキャン停止' }).click();
  await expect(page.locator('#scanner')).toBeHidden();
});

test('カメラが拒否されたら許可のしかたを出す @camera', async ({ page }) => {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await page.getByRole('button', { name: 'スキャン開始' }).click();
  await expect(page.getByRole('heading', { name: 'カメラの使用を許可してください' })).toBeVisible();
  await expect(page.getByText('iPhone（Safari）')).toBeVisible();
});

test('写真から読み取る', async ({ page }) => {
  for (const [file, code] of [
    ['ean13', '4900000000016'], ['ean8', '49000016'], ['code128', '00012-ABC'],
    ['qr', 'https://example.com/テスト?id=001'],
  ] as const) {
    await page.locator('#photo').setInputFiles(`tests/fixtures/${file}.png`);
    await expect(row(page, code)).toBeVisible();
  }
});

test('個数・編集・削除・取り消しができ、開き直しても残る', async ({ page }) => {
  await addByHand(page, '012345678905');
  const item = row(page, '012345678905');
  await item.getByRole('button', { name: '増やす' }).click();
  await expect(item.locator('.count')).toHaveText('2');
  await item.getByRole('button', { name: '減らす' }).click();
  await expect(item.locator('.count')).toHaveText('1');

  await item.getByRole('button', { name: '編集' }).click();
  await page.getByLabel('商品名').fill('テスト商品');
  await page.getByLabel('個数', { exact: true }).fill('5');
  await page.getByLabel('メモ').fill('棚の上');
  await page.getByRole('button', { name: '保存する' }).click();
  await expect(item).toContainText('テスト商品');

  await page.reload();
  await expect(item).toContainText('棚の上');
  await expect(item.locator('.count')).toHaveText('5');

  await item.getByRole('button', { name: '削除' }).click();
  await expect(item).toHaveCount(0);
  await page.getByRole('button', { name: '直前を取り消す' }).click();
  await expect(item.locator('.count')).toHaveText('5');

  // 全部消しても商品名は残る。確認で「やめる」を選べば消えない
  await page.getByRole('button', { name: '全部消して新しく始める' }).click();
  await page.getByRole('button', { name: 'やめる' }).click();
  await expect(item).toBeVisible();
  await page.getByRole('button', { name: '全部消して新しく始める' }).click();
  await page.getByRole('button', { name: '全部消す', exact: true }).click();
  await expect(item).toHaveCount(0);
  await page.reload();
  await addByHand(page, '012345678905');
  await expect(item).toContainText('テスト商品');
});

test('商品名のCSVを読み込むと一覧に反映される', async ({ page }) => {
  await addByHand(page, '0007');
  await expect(row(page, '0007')).toContainText('商品名未登録');
  await page.locator('#names').setInputFiles({
    name: 'names.csv', mimeType: 'text/csv',
    // 「0007,商品」を Shift_JIS で表したもの
    buffer: Buffer.from([0x30, 0x30, 0x30, 0x37, 0x2c, 0x8f, 0xa4, 0x95, 0x69]),
  });
  await expect(row(page, '0007').locator('.name')).toHaveText('商品');
});

test('Excelを共有でき、使えない端末ではダウンロードになる', async ({ page }) => {
  await addByHand(page, '012345678905');
  const exportButton = page.getByRole('button', { name: '完了してExcelにする' });

  await page.evaluate(() => {
    Object.assign(navigator, {
      canShare: () => true,
      share: async (data: ShareData) => { document.title = data.files![0]!.name; },
    });
  });
  await exportButton.click();
  await page.getByRole('button', { name: '共有する' }).click();
  await expect(page).toHaveTitle(/^バーコード一覧_\d{8}_\d{4}\.xlsx$/);

  // 共有を拒否する端末
  await page.evaluate(() => {
    Object.assign(navigator, { share: () => Promise.reject(new DOMException('blocked', 'NotAllowedError')) });
  });
  await exportButton.click();
  const [blocked] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: '共有する' }).click(),
  ]);
  expect(blocked.suggestedFilename()).toMatch(/^バーコード一覧_\d{8}_\d{4}\.xlsx$/);

  // 共有機能がない端末
  await page.evaluate(() => { Object.assign(navigator, { canShare: undefined }); });
  const [download] = await Promise.all([page.waitForEvent('download'), exportButton.click()]);
  const book = new ExcelJS.Workbook();
  const bytes = readFileSync(await download.path());
  await book.xlsx.load(new Uint8Array(bytes).buffer as ArrayBuffer);
  expect(book.worksheets[0]!.getCell('A2').value).toBe('012345678905');
});
