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

interface Schema extends DBSchema {
  items: { key: string; value: Item };
  names: { key: string; value: string };
  meta: { key: string; value: Undo };
}

/** 直前の操作を元に戻すための控え */
interface Undo {
  label: string;
  items: { code: string; before: Item | null }[];
  name?: { key: string; before: string | null };
}

export class Store {
  private items = new Map<string, Item>();
  private names = new Map<string, string>();
  private undoEntry: Undo | null = null;

  private constructor(private db: IDBPDatabase<Schema>) {}

  static async open(dbName = 'barcode-scanner'): Promise<Store> {
    const db = await openDB<Schema>(dbName, 1, {
      upgrade(d) {
        d.createObjectStore('items', { keyPath: 'code' });
        d.createObjectStore('names');
        d.createObjectStore('meta');
      },
    });
    const store = new Store(db);
    const tx = db.transaction(['items', 'names', 'meta']);
    const [items, keys, values, undo] = await Promise.all([
      tx.objectStore('items').getAll(),
      tx.objectStore('names').getAllKeys(),
      tx.objectStore('names').getAll(),
      tx.objectStore('meta').get('undo'),
    ]);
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

  /** 商品名をまとめて登録する。同じコードは上書きする */
  async importNames(rows: { code: string; name: string }[]): Promise<void> {
    const tx = this.db.transaction(['names', 'meta'], 'readwrite');
    const names = tx.objectStore('names');
    for (const { code, name } of rows) {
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
