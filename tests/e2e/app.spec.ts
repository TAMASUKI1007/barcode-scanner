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

/** 商品名の検索先。テストでは本物につながず、決めた答えを返す */
const LOOKUP = /^https:\/\/(world\.openfoodfacts\.org|openapi\.rakuten\.co\.jp)\//;

/** 商品名の検索以外で外部と通信していないことも、すべてのテストで確かめる */
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  page.on('request', (request) => {
    const url = request.url();
    if (/^(blob|data):/.test(url)) return;
    if (LOOKUP.test(url) && page.url().endsWith('#register')) return;
    expect(new URL(url).origin, `外部への通信: ${url}`).toBe(origin);
    expect(request.method()).toBe('GET');
  });
  await page.route(LOOKUP, (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: route.request().url().includes('4900000000016') ? { product: { product_name_ja: '見つかった商品' } } : {},
  }));
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'ホーム' })).toBeVisible();
});

const openList = async (page: Page) => {
  await page.getByRole('link', { name: 'バーコード一覧' }).click();
  await expect(page.getByText('0品目・合計0個')).toBeVisible();
};

test('カメラで続けて読み取り、写したままでは増えず、読み直すと増える @camera', async ({ page }) => {
  await openList(page);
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
  await openList(page);
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await page.getByRole('button', { name: 'スキャン開始' }).click();
  await expect(page.getByRole('heading', { name: 'カメラの使用を許可してください' })).toBeVisible();
  await expect(page.getByText('iPhone（Safari）')).toBeVisible();
});

test('写真から読み取る', async ({ page }) => {
  await openList(page);
  for (const [file, code] of [
    ['ean13', '4900000000016'], ['ean8', '49000016'], ['code128', '00012-ABC'],
    ['qr', 'https://example.com/テスト?id=001'],
  ] as const) {
    await page.locator('#photo').setInputFiles(`tests/fixtures/${file}.png`);
    await expect(row(page, code)).toBeVisible();
  }
});

test('個数・編集・削除・取り消しができ、開き直しても残る', async ({ page }) => {
  await openList(page);
  await addByHand(page, '012345678905');
  const item = row(page, '012345678905');
  await item.getByRole('button', { name: '増やす' }).click();
  await expect(item.locator('.count')).toHaveText('2');
  await item.getByRole('button', { name: '減らす' }).click();
  await expect(item.locator('.count')).toHaveText('1');

  await item.getByRole('button', { name: '編集' }).click();
  await page.getByRole('textbox', { name: '商品名' }).fill('テスト商品');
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
  await openList(page);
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
  await openList(page);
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

test('レジ：会計して支払いを完了し、取引履歴に残る', async ({ page }) => {
  // コード,商品名,価格
  await page.locator('#names').setInputFiles({
    name: 'p.csv', mimeType: 'text/csv', buffer: Buffer.from('0007,お茶,120\n012345678905,パン,180\n'),
  });
  await expect(page.getByText('商品を2件登録しました（価格あり2件）')).toBeVisible();
  await page.getByRole('link', { name: 'レジ' }).click();
  await expect(page.getByRole('button', { name: '支払いへ' })).toBeDisabled();
  await addByHand(page, '0007');
  await addByHand(page, '012345678905');
  await expect(row(page, '0007')).toContainText('お茶');
  await row(page, '0007').getByRole('button', { name: '増やす' }).click();
  await expect(page.getByText('3点　420円')).toBeVisible();

  // 途中で閉じても会計は残る
  await page.reload();
  await expect(page.getByText('3点　420円')).toBeVisible();

  await page.getByRole('button', { name: '支払いへ' }).click();
  await expect(page.locator('#pay-total')).toHaveText('420円');
  await page.getByRole('button', { name: '支払い完了' }).dblclick();
  await expect(page.getByText('支払いが完了しました')).toBeVisible();
  await expect(page.locator('#done-total')).toHaveText('420円');

  // 完了後に「戻る」を押しても、同じ会計をもう一度支払えない
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'ホーム' })).toBeVisible();
  await page.getByRole('link', { name: '取引履歴' }).click();
  await page.reload();
  await expect(page.locator('.sale')).toHaveCount(1);
  await page.locator('.sale summary').click();
  await expect(page.locator('.sale')).toContainText('お茶');
  await expect(page.locator('.sale')).toContainText('120円×2');
  // バーコード一覧には混ざらない
  await page.goto('./#list');
  await expect(page.getByText('0品目・合計0個')).toBeVisible();
});

test('レジ：未登録の商品は候補の名前が出て、価格を入れると次から自動になる', async ({ page }) => {
  await page.getByRole('link', { name: 'レジ' }).click();
  const enter = async (code: string) => {
    await page.getByRole('button', { name: '番号を入力' }).click();
    await page.getByLabel('番号', { exact: true }).fill(code);
    await page.getByRole('button', { name: '追加する' }).click();
  };
  await enter('4900000000016');
  await expect(page.getByRole('textbox', { name: '商品名' })).toHaveValue('見つかった商品');
  await page.getByRole('button', { name: '会計に加える' }).click();
  await expect(page.getByText('税込価格を0以上の数字で入力してください。')).toBeVisible();
  await page.getByLabel('税込価格').fill('１５０');
  await page.getByRole('button', { name: '会計に加える' }).click();
  await expect(row(page, '4900000000016')).toContainText('見つかった商品');
  await enter('4900000000016');
  await expect(row(page, '4900000000016').locator('.count')).toHaveText('2');
  await expect(page.getByText('2点　300円')).toBeVisible();

  // やめたら会計に入らない
  await enter('49000016');
  await expect(page.getByText('商品名が見つかりませんでした')).toBeVisible();
  await page.getByRole('button', { name: 'やめる' }).click();
  await expect(row(page, '49000016')).toHaveCount(0);
});

test('レジ：楽天のキーがあれば楽天の名前を使う', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('rakuten-keys', JSON.stringify({ applicationId: 'dummy', accessKey: 'dummy' })));
  await page.route(/openapi\.rakuten/, (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'accesskey' },
    json: { Items: [{ itemName: '【送料無料】 楽天の商品 500ml ケース販売 24本' }, { itemName: '【P10倍】楽天の商品 500ml' }] },
  }));
  await page.getByRole('link', { name: 'レジ' }).click();
  await page.getByRole('button', { name: '番号を入力' }).click();
  await page.getByLabel('番号', { exact: true }).fill('4900000000016');
  await page.getByRole('button', { name: '追加する' }).click();
  await expect(page.getByRole('textbox', { name: '商品名' })).toHaveValue('楽天の商品 500ml');
  await expect(page.getByText('楽天市場で見つけた名前です')).toBeVisible();
});

test('レジ：カメラで読んだ未登録の商品を登録し、読み直すと増える @camera', async ({ page }) => {
  await page.getByRole('link', { name: 'レジ' }).click();
  await page.getByRole('button', { name: 'スキャン開始' }).click();
  await expect(page.locator('#product-code')).toHaveText('4900000000016', { timeout: 20_000 });
  await page.getByRole('textbox', { name: '商品名' }).fill('カメラの商品');
  await page.getByLabel('税込価格').fill('100');
  await page.getByRole('button', { name: '会計に加える' }).click();
  const line = row(page, '4900000000016');
  await expect(line.locator('.count')).toHaveText('1');
  // 次に写る QR も未登録なので、入力画面が出る
  await expect(page.locator('#product-code')).toHaveText('https://example.com/テスト?id=001', { timeout: 15_000 });
  await page.getByRole('button', { name: 'やめる' }).click();
  await expect(line.locator('.count')).toHaveText('2', { timeout: 15_000 });
  await expect(page.locator('#last-read')).toContainText('カメラの商品');
});

test('前の版で保存したデータを引き継ぐ', async ({ page }) => {
  await page.goto('about:blank');
  // アプリを動かさずに、同じ場所へ前の版（1）の形で保存する
  await page.route('**/old-version', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto('./old-version');
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const remove = indexedDB.deleteDatabase('barcode-scanner');
    remove.onsuccess = () => {
      const open = indexedDB.open('barcode-scanner', 1);
      open.onupgradeneeded = () => {
        const db = open.result;
        db.createObjectStore('items', { keyPath: 'code' })
          .put({ code: '0007', kind: '手入力', count: 3, memo: '', addedAt: 1, lastReadAt: 1 });
        db.createObjectStore('names').put('前からの商品', '0007');
        db.createObjectStore('meta');
      };
      open.onsuccess = () => { open.result.close(); resolve(); };
      open.onerror = () => reject(open.error);
    };
  }));
  await page.goto('./#list');
  await expect(row(page, '0007')).toContainText('前からの商品');
  await expect(row(page, '0007').locator('.count')).toHaveText('3');
});
