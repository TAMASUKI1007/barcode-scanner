import { prepareZXingModule } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { beep, prepareBeep } from './beep';
import { Camera } from './camera';
import { cameraHelp } from './camera-help';
import { KINDS, parseManualCode, type Code, type Kind } from './codes';
import type { Found } from './decoder';
import { NO_NAME, XLSX_TYPE, buildExcel, excelFileName } from './excel';
import { readNamesFile } from './names-file';
import { readPhoto } from './photo';
import { Store, type Item } from './store';
import { ScanTracker } from './tracker';
import { $, button, dateFormat, dialog, el, field, toast } from './ui';
import { setUpRakuten } from './rakuten-settings';
import { Register } from './register';

// 読み取り用の wasm は外部CDNではなく、このアプリに同梱したものを使う。
// 最初の1件から待たせないよう、ページを開いた時点で読み込む
prepareZXingModule({
  overrides: { locateFile: () => new URL(wasmUrl, document.baseURI).href },
  fireImmediately: true,
}).catch((error) => console.error(error));

const scanner = $('scanner');
const lastRead = $('last-read');
const scanButton = $<HTMLButtonElement>('scan');
const torchButton = $<HTMLButtonElement>('torch');
const exportButton = $<HTMLButtonElement>('export');
const undoButton = $<HTMLButtonElement>('undo');

let store: Store;
let register: Register;
const tracker = new ScanTracker();

// ---------- 画面の切り替え ----------

const TITLES = {
  home: 'ホーム', register: 'レジ', pay: '支払い', done: '支払い完了', history: '取引履歴', list: 'バーコード一覧',
};
type View = keyof typeof TITLES;
let view: View = 'home';

function go(next: View): void {
  if (location.hash === `#${next}`) showView();
  else location.hash = next;
}

/** アドレスの # 以降に合わせて画面を出す。端末の「戻る」もそのまま使える */
function showView(): void {
  const wanted = location.hash.slice(1);
  const next = wanted in TITLES ? (wanted as View) : 'home';
  if (!register.canShow(next)) {
    location.replace('#home');
    return;
  }
  if (next !== view) {
    for (const open of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) open.close();
    if (!scanner.hidden) stopScan();
    window.scrollTo({ top: 0 });
  }
  view = next;
  $('title').textContent = TITLES[view];
  $('to-home').hidden = view === 'home';
  for (const node of document.querySelectorAll<HTMLElement>('[data-on]')) {
    node.hidden = !node.dataset.on!.split(' ').includes(view);
  }
  $('bottom').hidden = view === 'home' || view === 'history';
  render();
}

/** 保存などの処理を行い、失敗したら画面で知らせる */
async function run(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    console.error(error);
    toast('保存できませんでした。端末の空き容量を確認し、ページを読み込み直してください。');
  }
  render();
}

// ---------- 一覧 ----------

function renderRow(item: Item): HTMLLIElement {
  const name = store.nameOf(item.code);
  const label = name || item.code;
  const row = el('li', 'row');
  row.dataset.code = item.code;

  const minus = button('step', '−', `${label}の個数を減らす`, () => void run(() => store.changeCount(item.code, -1)));
  minus.disabled = item.count <= 1;
  const controls = el('div', 'controls');
  controls.append(
    minus,
    el('span', 'count', String(item.count)),
    button('step', '＋', `${label}の個数を増やす`, () => void run(() => store.changeCount(item.code, 1))),
    button('edit', '編集', `${label}を編集`, () => openEdit(item.code)),
    button('danger', '削除', `${label}を削除`, () => void run(() => store.remove(item.code))),
  );

  row.append(
    el('p', name ? 'name' : 'name none', name || NO_NAME),
    el('p', 'code', item.code),
    el('p', 'meta', `${item.kind}・${dateFormat.format(item.lastReadAt)}`),
  );
  if (item.memo) row.append(el('p', 'memo', item.memo));
  row.append(controls);
  return row;
}

function render(): void {
  register.render();
  const items = store.list();
  const total = items.reduce((sum, item) => sum + item.count, 0);
  $('totals').textContent =
    view === 'list' ? `${items.length}品目・合計${total}個` : view === 'register' ? register.summary() : '';
  $('empty').hidden = items.length > 0;
  exportButton.disabled = items.length === 0;
  $<HTMLButtonElement>('clear').disabled = items.length === 0;
  undoButton.disabled = store.undoLabel === null;
  $('name-count').textContent = store.nameCount ? `現在${store.nameCount}件を登録済みです。` : '';
  // 最後に読んだものを上に出す
  items.sort((a, b) => b.lastReadAt - a.lastReadAt || b.addedAt - a.addedAt);
  $('list').replaceChildren(...items.map(renderRow));
}

undoButton.addEventListener('click', () => void run(async () => {
  const label = await store.undo();
  if (label) toast(`取り消しました：${label}`);
}));

// ---------- 読み取り ----------

let hitTimer = 0;
function notifyRead(message: string): void {
  beep();
  lastRead.textContent = message;
  scanner.classList.add('hit');
  clearTimeout(hitTimer);
  hitTimer = window.setTimeout(() => scanner.classList.remove('hit'), 450);
}

/** 今の画面に合わせて、一覧に数えるか会計に加える */
async function addCodes(codes: Code[]): Promise<void> {
  if (view === 'register') {
    await register.add(codes);
    // 商品名を入力していた間、写したままだった商品を数え直さない
    tracker.resume(performance.now());
    return;
  }
  const saved = run(() => store.addReads(codes.map(({ code, kind }) => ({ code, kind }))));
  const { code } = codes[0]!;
  notifyRead(`${store.nameOf(code) || NO_NAME}　${code}　${store.get(code)?.count ?? 1}個`);
  await saved;
}

function onFrame(found: Found[]): void {
  if (register.asking) return;
  const confirmed = tracker.update(found.map((f) => f.code), performance.now());
  const code = found.find((f) => f.code === confirmed);
  if (code) void addCodes([code]);
}

const camera = new Camera($<HTMLVideoElement>('video'), $('frame'), onFrame, (error) => {
  showStopped();
  showCameraHelp(error);
});

function showStopped(): void {
  scanner.hidden = true;
  scanButton.textContent = 'スキャン開始';
  scanButton.classList.add('primary');
  exportButton.classList.remove('primary');
  $('to-pay').classList.remove('primary');
}

function stopScan(): void {
  camera.stop();
  showStopped();
}

function showCameraHelp(error: unknown): void {
  console.warn(error);
  const help = cameraHelp(error);
  $('camera-title').textContent = help.title;
  $('camera-body').replaceChildren(...help.sections.flatMap(({ heading, steps, text }) => {
    const nodes: HTMLElement[] = [];
    if (heading) nodes.push(el('h3', '', heading));
    if (steps) {
      const ol = el('ol', '');
      ol.append(...steps.map((s) => el('li', '', s)));
      nodes.push(ol);
    }
    if (text) nodes.push(el('p', '', text));
    return nodes;
  }));
  if (!dialog('camera-dialog').open) dialog('camera-dialog').showModal();
}

async function startScan(): Promise<void> {
  scanner.hidden = false;
  scanButton.textContent = 'スキャン停止';
  scanButton.classList.remove('primary');
  exportButton.classList.add('primary');
  $('to-pay').classList.add('primary');
  torchButton.hidden = true;
  torchButton.setAttribute('aria-pressed', 'false');
  try {
    await camera.start();
    torchButton.hidden = !camera.hasTorch;
  } catch (error) {
    // 起動中に「スキャン停止」や画面の切り替えがあったときは何もしない
    if (scanner.hidden || document.hidden) return;
    camera.stop();
    showStopped();
    showCameraHelp(error);
  }
}

scanButton.addEventListener('click', () => {
  if (!scanner.hidden) {
    stopScan();
    return;
  }
  prepareBeep();
  scanner.classList.remove('hit');
  lastRead.textContent = '枠の中にバーコードを入れてください';
  window.scrollTo({ top: 0 });
  void startScan();
});

torchButton.addEventListener('click', () => {
  const on = torchButton.getAttribute('aria-pressed') !== 'true';
  camera.setTorch(on).then(
    () => torchButton.setAttribute('aria-pressed', String(on)),
    () => toast('ライトを切り替えられませんでした。'),
  );
});

// 別のアプリに移るとカメラは止まるので、戻ったときに自動で再開する
document.addEventListener('visibilitychange', () => {
  if (scanner.hidden) return;
  if (document.hidden) camera.stop();
  else {
    tracker.resume(performance.now());
    void startScan();
  }
});

// ---------- 手入力・写真 ----------

const manualForm = $<HTMLFormElement>('manual-form');

for (const kind of KINDS) field<HTMLSelectElement>(manualForm, 'kind').add(new Option(kind, kind));

$('open-manual').addEventListener('click', () => {
  prepareBeep();
  manualForm.reset();
  $('manual-error').textContent = '';
  dialog('manual-dialog').showModal();
});

manualForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const result = parseManualCode(
    field<HTMLInputElement>(manualForm, 'code').value,
    field<HTMLSelectElement>(manualForm, 'kind').value as Kind | 'auto',
  );
  if (!result.ok) {
    $('manual-error').textContent = result.message;
    return;
  }
  dialog('manual-dialog').close();
  const inList = view === 'list';
  void addCodes([result.value]).then(() => {
    if (inList) toast(`追加しました：${result.value.code}`);
  });
});

/** ファイル選択ボタンをつなぐ。同じファイルを続けて選べるよう、毎回空に戻す */
function onPick(buttonId: string, inputId: string, handle: (file: File) => Promise<void>): void {
  const input = $<HTMLInputElement>(inputId);
  $(buttonId).addEventListener('click', () => {
    prepareBeep();
    input.click();
  });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void handle(file).finally(() => { input.value = ''; });
  });
}

onPick('open-photo', 'photo', async (file) => {
  toast('写真を読み取っています…');
  let found: Found[];
  try {
    found = await readPhoto(file);
  } catch (error) {
    console.error(error);
    toast('この写真は開けませんでした。別の写真を選んでください。');
    return;
  }
  if (found.length === 0) {
    toast('バーコードが見つかりませんでした。明るい場所で、大きく写して撮り直してください。');
    return;
  }
  const inList = view === 'list';
  if (!inList) $('toast').hidden = true;
  await addCodes(found);
  if (inList) toast(`写真から${found.length}件を追加しました：${found.map((f) => f.code).join('、')}`);
});

// ---------- 編集・削除 ----------

const editForm = $<HTMLFormElement>('edit-form');
let editing = '';

function openEdit(code: string): void {
  const item = store.get(code);
  if (!item) return;
  editing = code;
  $('edit-code').textContent = `${item.code}（${item.kind}）`;
  $('edit-error').textContent = '';
  field<HTMLInputElement>(editForm, 'name').value = store.nameOf(code);
  field<HTMLInputElement>(editForm, 'count').value = String(item.count);
  field<HTMLTextAreaElement>(editForm, 'memo').value = item.memo;
  dialog('edit-dialog').showModal();
}

editForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const count = field<HTMLInputElement>(editForm, 'count').value.normalize('NFKC').trim();
  if (!/^[1-9]\d{0,6}$/.test(count)) {
    $('edit-error').textContent = '個数は1以上の数字で入力してください。';
    return;
  }
  const next = {
    name: field<HTMLInputElement>(editForm, 'name').value.trim(),
    count: Number(count),
    memo: field<HTMLTextAreaElement>(editForm, 'memo').value.trim(),
  };
  dialog('edit-dialog').close();
  void run(() => store.edit(editing, next));
});

$('edit-delete').addEventListener('click', () => {
  dialog('edit-dialog').close();
  void run(() => store.remove(editing));
});

// ---------- 商品のまとめ登録 ----------

onPick('open-names', 'names', async (file) => {
  let result;
  try {
    result = await readNamesFile(await file.arrayBuffer());
  } catch (error) {
    console.error(error);
    const known = error instanceof Error && error.message.startsWith('古い形式');
    toast(known ? (error as Error).message : 'ファイルを読み込めませんでした。CSVか.xlsxか確認してください。');
    return;
  }
  const { rows, broken } = result;
  const warning = broken
    ? `コードが「4.9E+12」のような形に崩れた${broken}行は登録していません。コードの列を文字列にして保存し直してください。`
    : '';
  if (rows.length === 0) {
    toast(warning || '登録できる行がありません。1列目にコード、2列目に商品名を入れてください。');
    return;
  }
  await run(async () => {
    await store.importProducts(rows);
    const priced = rows.filter((r) => r.price !== undefined).length;
    toast(`商品を${rows.length}件登録しました（価格あり${priced}件）。${warning}`);
  });
});

// ---------- 全部消す ----------

$('clear').addEventListener('click', () => {
  $('clear-count').textContent = `${store.list().length}品目`;
  dialog('clear-dialog').showModal();
});
$('clear-yes').addEventListener('click', () => {
  dialog('clear-dialog').close();
  void run(async () => {
    await store.clearItems();
    toast('一覧を空にしました。');
  });
});

// ---------- Excel ----------

let excelFile: File | null = null;

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

exportButton.addEventListener('click', async () => {
  exportButton.disabled = true;
  try {
    const data = await buildExcel(store.list(), (code) => store.nameOf(code));
    excelFile = new File([data], excelFileName(new Date()), { type: XLSX_TYPE });
  } catch (error) {
    console.error(error);
    toast('Excelを作れませんでした。ページを読み込み直して、もう一度お試しください。');
    return;
  } finally {
    exportButton.disabled = false;
  }
  if (!scanner.hidden) stopScan();
  const isPhone = matchMedia('(pointer: coarse)').matches;
  if (isPhone && navigator.canShare?.({ files: [excelFile] })) {
    // 共有メニューはボタンを押した直後にしか開けないので、作り終えてから押してもらう
    $('share-name').textContent = excelFile.name;
    dialog('share-dialog').showModal();
  } else {
    download(excelFile);
    toast(`ダウンロードしました：${excelFile.name}`);
  }
});

$('share').addEventListener('click', async () => {
  if (!excelFile) return;
  try {
    await navigator.share({ files: [excelFile] });
    dialog('share-dialog').close();
  } catch (error) {
    // 共有メニューを閉じただけなら、もう一度押せるようにそのまま残す
    if (error instanceof DOMException && error.name === 'AbortError') return;
    console.warn(error);
    download(excelFile);
    dialog('share-dialog').close();
    toast('この端末ではExcelを直接共有できないため、ダウンロードしました。LINEやメールの添付から「ダウンロード」フォルダのファイルを選んでください。');
  }
});

// ---------- 起動 ----------

for (const node of document.querySelectorAll('[data-close]')) {
  node.addEventListener('click', () => node.closest('dialog')!.close());
}

setUpRakuten();

Store.open(() => toast('アプリを更新しました。このアプリを開いているほかのタブを閉じてください。')).then(
  (opened) => {
    store = opened;
    register = new Register(store, { run, go, notify: notifyRead });
    window.addEventListener('hashchange', showView);
    showView();
    // 端末の空きが減ったときに自動で消されにくくする
    void navigator.storage?.persist?.().catch(() => undefined);
  },
  (error) => {
    console.error(error);
    for (const node of document.querySelectorAll<HTMLButtonElement>('main button, nav button')) node.disabled = true;
    toast('データの保存場所を開けませんでした。プライベートブラウズを終了して、開き直してください。', true);
  },
);
