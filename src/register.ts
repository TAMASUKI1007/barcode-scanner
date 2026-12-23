import type { Code } from './codes';
import { lookUpName } from './lookup';
import { parsePrice } from './names-file';
import { loadRakutenKeys } from './rakuten-settings';
import { totalOf, type Product, type Sale, type SaleLine, type Store } from './store';
import { $, button, dateFormat, dialog, el, field, toast, yen } from './ui';

interface App {
  /** 保存して画面を描き直す。失敗したら知らせる */
  run(action: () => Promise<void>): Promise<void>;
  go(view: 'home' | 'register' | 'pay' | 'done'): void;
  /** 音と色で知らせる */
  notify(message: string): void;
}

const countOf = (lines: SaleLine[]) => lines.reduce((sum, line) => sum + line.count, 0);

function lineList(target: HTMLElement, lines: SaleLine[]): void {
  target.replaceChildren(...lines.map((line) => {
    const li = el('li', '');
    li.append(
      el('span', '', line.name),
      el('span', '', `${yen(line.price)}×${line.count}`),
      el('span', '', yen(line.price * line.count)),
    );
    return li;
  }));
}

/** レジ・支払い・取引履歴 */
export class Register {
  /** 商品名と価格を入力してもらっている間は true */
  asking = false;
  private lastSale: Sale | null = null;
  private form = $<HTMLFormElement>('product-form');
  private nameInput = field<HTMLInputElement>(this.form, 'name');
  private priceInput = field<HTMLInputElement>(this.form, 'price');

  constructor(private store: Store, private app: App) {
    $('to-pay').addEventListener('click', () => app.go('pay'));
    $('to-cart').addEventListener('click', () => app.go('register'));
    $('done-home').addEventListener('click', () => app.go('home'));
    $('next-sale').addEventListener('click', () => app.go('register'));
    $('complete').addEventListener('click', () => void app.run(async () => {
      const sale = await store.completeSale();
      if (!sale) return;
      this.lastSale = sale;
      app.go('done');
    }));
  }

  /** 会計が空のときの支払い画面など、出すものがない画面は開かない */
  canShow(view: string): boolean {
    if (view === 'pay') return this.store.cartLines().length > 0;
    if (view === 'done') return this.lastSale !== null;
    return true;
  }

  summary(): string {
    const lines = this.store.cartLines();
    return `${countOf(lines)}点　${yen(totalOf(lines))}`;
  }

  /** 読み取った商品を会計に加える。未登録なら商品名と価格を聞く */
  async add(codes: Code[]): Promise<void> {
    if (this.asking) return;
    for (const { code } of codes) {
      if (!this.store.productOf(code) && !(await this.ask(code, '会計に加える'))) continue;
      await this.app.run(() => this.store.changeCart(code, 1));
      const line = this.store.cartLines().find((l) => l.code === code);
      if (line) this.app.notify(`${line.name}　${yen(line.price)}　${line.count}個`);
    }
  }

  /** @returns 保存したら true、やめたら false */
  private async ask(code: string, saveLabel: string): Promise<boolean> {
    const box = dialog('product-dialog');
    const lookup = $('product-lookup');
    const error = $('product-error');
    const known = this.store.nameOf(code);
    this.asking = true;
    $('product-title').textContent = known ? '商品名と価格' : 'はじめての商品です';
    $('product-code').textContent = code;
    $('product-save').textContent = saveLabel;
    this.nameInput.value = known;
    this.priceInput.value = String(this.store.priceOf(code) ?? '');
    lookup.textContent = '';
    error.textContent = '';
    box.showModal();
    (known ? this.priceInput : this.nameInput).focus();

    const result = await new Promise<Product | null>((resolve) => {
      let product: Product | null = null;
      box.addEventListener('close', () => {
        this.form.onsubmit = null;
        resolve(product);
      }, { once: true });
      this.form.onsubmit = (event) => {
        event.preventDefault();
        const name = this.nameInput.value.trim();
        const price = parsePrice(this.priceInput.value);
        if (!name) error.textContent = '商品名を入力してください。';
        else if (price === null) error.textContent = '税込価格を0以上の数字で入力してください。';
        else {
          product = { name, price };
          box.close();
        }
      };
      if (!known) void this.suggest(code, () => box.open && $('product-code').textContent === code);
    });
    this.asking = false;
    if (!result) return false;
    await this.app.run(() => this.store.setProduct(code, result));
    return true;
  }

  /** ネットで見つけた名前を候補として入れる。先に入力された名前は変えない */
  private async suggest(code: string, stillOpen: () => boolean): Promise<void> {
    const lookup = $('product-lookup');
    lookup.textContent = '商品名を探しています…';
    const found = await lookUpName(code, loadRakutenKeys());
    if (!stillOpen()) return;
    if (!found) {
      lookup.textContent = '商品名が見つかりませんでした。入力すると、次回から自動で出ます。';
    } else if (this.nameInput.value.trim()) {
      lookup.textContent = `候補：${found.name}（${found.source}）`;
    } else {
      this.nameInput.value = found.name;
      lookup.textContent = `${found.source}で見つけた名前です。違うときは直してください。`;
      this.priceInput.focus();
    }
  }

  render(): void {
    const lines = this.store.cartLines();
    $('cart-empty').hidden = lines.length > 0;
    $<HTMLButtonElement>('to-pay').disabled = lines.length === 0;
    $('cart').replaceChildren(...lines.map((line) => this.cartRow(line)));
    $('pay-total').textContent = yen(totalOf(lines));
    lineList($('pay-lines'), [...lines].reverse());
    if (this.lastSale) $('done-total').textContent = yen(this.lastSale.total);

    const history = this.store.history();
    $('history-count').textContent = history.length ? `${history.length}件` : 'まだ取引がありません';
    $('history-empty').hidden = history.length > 0;
    $('history').replaceChildren(...history.map((sale) => {
      const details = el('details', '');
      const summary = el('summary', '');
      summary.append(
        el('span', '', dateFormat.format(sale.at)),
        el('span', 'note', `${countOf(sale.lines)}点`),
        el('b', '', yen(sale.total)),
      );
      const list = el('ul', 'lines');
      lineList(list, sale.lines);
      details.append(summary, list);
      const li = el('li', 'sale');
      li.append(details);
      return li;
    }));
  }

  private cartRow(line: SaleLine): HTMLLIElement {
    const { code, name, price, count } = line;
    const change = (delta: number) => void this.app.run(() => this.store.changeCart(code, delta));
    const row = el('li', 'row');
    row.dataset.code = code;
    const controls = el('div', 'controls');
    const minus = button('step', '−', `${name}の個数を減らす`, () => change(-1));
    minus.disabled = count <= 1;
    controls.append(
      minus,
      el('span', 'count', String(count)),
      button('step', '＋', `${name}の個数を増やす`, () => change(1)),
      button('edit', '編集', `${name}を編集`, () => {
        void this.ask(code, '保存する').then((saved) => { if (saved) toast('商品名と価格を保存しました。'); });
      }),
      button('danger', '削除', `${name}を削除`, () => change(-count)),
    );
    const head = el('div', 'controls');
    head.append(el('p', 'name', name), el('p', 'line-total', yen(price * count)));
    row.append(head, el('p', 'meta', `${yen(price)}・${code}`), controls);
    return row;
  }
}
