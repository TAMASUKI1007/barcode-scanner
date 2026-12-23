import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { nameKey, type Code, type Kind } from './codes';

export interface Item {
  code: string;
  kind: Kind;
  count: number;
  memo: string;
  /** 最初に追加した日時（ミリ秒） */
  addedAt: number;
  /** 最後に読み取った日時（ミリ秒） */
  lastReadAt: number;
}

/** 会計中の商品1行。商品名と価格は登録内容から引く */
export interface CartLine {
  code: string;
  count: number;
  addedAt: number;
}

export interface Product {
  name: string;
  /** 税込価格（円） */
  price: number;
}

export interface SaleLine extends Product {
  code: string;
  count: number;
}

/** 支払いが終わった取引。後で価格を変えても履歴は変わらない */
export interface Sale {
  id: number;
  at: number;
  total: number;
  lines: SaleLine[];
}

interface Schema extends DBSchema {
  items: { key: string; value: Item };
  names: { key: string; value: string };
  prices: { key: string; value: number };
  cart: { key: string; value: CartLine };
  sales: { key: number; value: Sale };
  meta: { key: string; value: Undo };
}

/** 直前の操作を元に戻すための控え */
interface Undo {
  label: string;
  items: { code: string; before: Item | null }[];
  name?: { key: string; before: string | null };
}

export function totalOf(lines: { price: number; count: number }[]): number {
  return lines.reduce((sum, { price, count }) => sum + price * count, 0);
}

export class Store {
  private items = new Map<string, Item>();
  private names = new Map<string, string>();
  private prices = new Map<string, number>();
  private cart = new Map<string, CartLine>();
  private sales: Sale[] = [];
  private undoEntry: Undo | null = null;

  private constructor(private db: IDBPDatabase<Schema>) {}

  /** @param onBlocked 古い版を開いたままの別タブが、保存場所の更新を止めているとき */
  static async open(onBlocked: () => void): Promise<Store> {
    const db = await openDB<Schema>('barcode-scanner', 2, {
      upgrade(d, oldVersion) {
        if (oldVersion < 1) {
          d.createObjectStore('items', { keyPath: 'code' });
          d.createObjectStore('names');
          d.createObjectStore('meta');
        }
        d.createObjectStore('prices');
        d.createObjectStore('cart', { keyPath: 'code' });
        d.createObjectStore('sales', { keyPath: 'id' });
      },
      blocked: onBlocked,
    });
    const store = new Store(db);
    const tx = db.transaction(['items', 'names', 'meta', 'prices', 'cart', 'sales']);
    const [items, keys, values, undo, priceKeys, prices, cart, sales] = await Promise.all([
      tx.objectStore('items').getAll(),
      tx.objectStore('names').getAllKeys(),
      tx.objectStore('names').getAll(),
      tx.objectStore('meta').get('undo'),
      tx.objectStore('prices').getAllKeys(),
      tx.objectStore('prices').getAll(),
      tx.objectStore('cart').getAll(),
      tx.objectStore('sales').getAll(),
    ]);
    priceKeys.forEach((key, i) => store.prices.set(key, prices[i]!));
    for (const line of cart) store.cart.set(line.code, line);
    store.sales = sales;
    for (const item of items) store.items.set(item.code, item);
    keys.forEach((key, i) => store.names.set(key, values[i]!));
    store.undoEntry = undo ?? null;
    return store;
  }

  /** 追加した順の一覧 */
  list(): Item[] {
    return [...this.items.values()].sort((a, b) => a.addedAt - b.addedAt);
  }

  get(code: string): Item | undefined {
    return this.items.get(code);
  }

  /** 登録済みの商品名。なければ空文字 */
  nameOf(code: string): string {
    return this.names.get(nameKey(code)) ?? '';
  }

  get nameCount(): number {
    return this.names.size;
  }

  get undoLabel(): string | null {
    return this.undoEntry?.label ?? null;
  }

  /** 読み取ったコードを1つずつ数える */
  async addReads(codes: Code[], now = Date.now()): Promise<void> {
    if (codes.length === 0) return;
    const undo: Undo = {
      label: codes.length === 1 ? `${codes[0]!.code} の読み取り` : `${codes.length}件の読み取り`,
      items: codes.map(({ code }) => ({ code, before: this.items.get(code) ?? null })),
    };
    codes.forEach(({ code, kind }, i) => {
      const before = this.items.get(code);
      this.items.set(code, {
        code,
        kind: kind === '手入力' && before ? before.kind : kind,
        count: (before?.count ?? 0) + 1,
        memo: before?.memo ?? '',
        addedAt: before?.addedAt ?? now + i / 1000,
        lastReadAt: now,
      });
    });
    await this.commit(undo);
  }

  async changeCount(code: string, delta: number): Promise<void> {
    const item = this.items.get(code);
    if (!item || item.count + delta < 1) return;
    this.items.set(code, { ...item, count: item.count + delta });
    await this.commit({ label: `${code} の個数変更`, items: [{ code, before: item }] });
  }

  async edit(code: string, next: { name: string; count: number; memo: string }): Promise<void> {
    const item = this.items.get(code);
    if (!item) return;
    const key = nameKey(code);
    const nameBefore = this.names.get(key) ?? null;
    this.items.set(code, { ...item, count: next.count, memo: next.memo });
    if (next.name) this.names.set(key, next.name);
    else this.names.delete(key);
    await this.commit({
      label: `${code} の編集`,
      items: [{ code, before: item }],
      name: { key, before: nameBefore },
    });
  }

  async remove(code: string): Promise<void> {
    const item = this.items.get(code);
    if (!item) return;
    this.items.delete(code);
    await this.commit({ label: `${code} の削除`, items: [{ code, before: item }] });
  }

  async undo(): Promise<string | null> {
    const entry = this.undoEntry;
    if (!entry) return null;
    for (const { code, before } of entry.items) {
      if (before) this.items.set(code, before);
      else this.items.delete(code);
    }
    if (entry.name) {
      if (entry.name.before === null) this.names.delete(entry.name.key);
      else this.names.set(entry.name.key, entry.name.before);
    }
    await this.write(entry, null);
    return entry.label;
  }

  // ---------- レジ ----------

  /** 商品名と価格の両方が登録済みなら返す */
  productOf(code: string): Product | null {
    const name = this.nameOf(code);
    const price = this.priceOf(code);
    return name && price !== undefined ? { name, price } : null;
  }

  priceOf(code: string): number | undefined {
    return this.prices.get(nameKey(code));
  }

  async setProduct(code: string, { name, price }: Product): Promise<void> {
    const key = nameKey(code);
    this.names.set(key, name);
    this.prices.set(key, price);
    const tx = this.db.transaction(['names', 'prices', 'meta'], 'readwrite');
    void tx.objectStore('names').put(name, key);
    void tx.objectStore('prices').put(price, key);
    if (this.undoEntry?.name?.key === key) {
      // 一覧の「直前を取り消す」で、今つけた名前が古い名前に戻らないようにする
      this.undoEntry = null;
      void tx.objectStore('meta').delete('undo');
    }
    await tx.done;
  }

  /** 会計中の商品。最後に加えたものが先頭 */
  cartLines(): SaleLine[] {
    return [...this.cart.values()]
      .sort((a, b) => b.addedAt - a.addedAt)
      .map(({ code, count }) => ({ code, count, name: this.nameOf(code) || '商品名未登録', price: this.priceOf(code) ?? 0 }));
  }

  /** 個数を増減する。0になったら会計から外す */
  async changeCart(code: string, delta: number): Promise<void> {
    const before = this.cart.get(code);
    const count = (before?.count ?? 0) + delta;
    if (count > 0) {
      const line = { code, count, addedAt: before?.addedAt ?? Date.now() };
      this.cart.set(code, line);
      await this.db.put('cart', line);
    } else {
      this.cart.delete(code);
      await this.db.delete('cart', code);
    }
  }

  /** 支払いを完了し、取引履歴に残して会計を空にする */
  async completeSale(): Promise<Sale | null> {
    const lines = this.cartLines().reverse();
    if (lines.length === 0) return null;
    const sale: Sale = {
      id: (this.sales.at(-1)?.id ?? 0) + 1,
      at: Date.now(),
      total: totalOf(lines),
      lines,
    };
    // 続けて押されても二重に記録しないよう、保存を待つ前に空にする
    const cart = this.cart;
    this.cart = new Map();
    try {
      const tx = this.db.transaction(['cart', 'sales'], 'readwrite');
      void tx.objectStore('sales').add(sale).catch(() => undefined);
      void tx.objectStore('cart').clear().catch(() => undefined);
      await tx.done;
    } catch (error) {
      this.cart = cart;
      throw error;
    }
    this.sales.push(sale);
    return sale;
  }

  /** 新しい順の取引履歴 */
  history(): Sale[] {
    return [...this.sales].reverse();
  }

  /** 商品名と価格をまとめて登録する。同じコードは上書きする */
  async importProducts(rows: { code: string; name: string; price?: number }[]): Promise<void> {
    const tx = this.db.transaction(['names', 'prices', 'meta'], 'readwrite');
    const names = tx.objectStore('names');
    const prices = tx.objectStore('prices');
    for (const { code, name, price } of rows) {
      if (price !== undefined) {
        this.prices.set(nameKey(code), price);
        void prices.put(price, nameKey(code));
      }
      const key = nameKey(code);
      this.names.set(key, name);
      void names.put(name, key);
    }
    this.undoEntry = null;
    void tx.objectStore('meta').delete('undo');
    await tx.done;
  }

  /** 一覧を空にする。商品名は残す */
  async clearItems(): Promise<void> {
    this.items.clear();
    this.undoEntry = null;
    const tx = this.db.transaction(['items', 'meta'], 'readwrite');
    void tx.objectStore('items').clear();
    void tx.objectStore('meta').delete('undo');
    await tx.done;
  }

  private commit(undo: Undo): Promise<void> {
    return this.write(undo, undo);
  }

  /** touched に含まれる行を今の内容で保存し、取り消しの控えを入れ替える */
  private async write(touched: Undo, nextUndo: Undo | null): Promise<void> {
    this.undoEntry = nextUndo;
    const tx = this.db.transaction(['items', 'names', 'meta'], 'readwrite');
    const items = tx.objectStore('items');
    for (const { code } of touched.items) {
      const item = this.items.get(code);
      void (item ? items.put(item) : items.delete(code));
    }
    if (touched.name) {
      const { key } = touched.name;
      const name = this.names.get(key);
      const names = tx.objectStore('names');
      void (name === undefined ? names.delete(key) : names.put(name, key));
    }
    const meta = tx.objectStore('meta');
    void (nextUndo ? meta.put(nextUndo, 'undo') : meta.delete('undo'));
    await tx.done;
  }
}
