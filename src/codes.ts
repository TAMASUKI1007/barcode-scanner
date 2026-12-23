/** 一覧に表示するコードの種類 */
export const KINDS = ['EAN-13', 'EAN-8', 'UPC-A', 'ITF', 'Code 128', 'Code 39', 'QR'] as const;
export type Kind = (typeof KINDS)[number] | '手入力';

export interface Code {
  code: string;
  kind: Kind;
}

/** JAN(EAN-13 / EAN-8)・UPC-A のチェックデジットを検算する */
export function hasValidCheckDigit(digits: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(digits)) return false;
  let sum = 0;
  // 右端（チェックデジット）を重み1として、左へ 3,1,3,1… と掛ける
  for (let i = digits.length - 1, weight = 1; i >= 0; i--, weight = 4 - weight) {
    sum += Number(digits[i]) * weight;
  }
  return sum % 10 === 0;
}

/**
 * JAN・UPC を検算し、種類を決める。合わないものは null。
 * 先頭が0の13桁は UPC-A と同じバーコードなので、印字どおりの12桁にそろえる。
 */
export function toRetailCode(digits: string): Code | null {
  if (!hasValidCheckDigit(digits)) return null;
  if (digits.length === 8) return { code: digits, kind: 'EAN-8' };
  if (digits.length === 12) return { code: digits, kind: 'UPC-A' };
  if (digits.startsWith('0')) return { code: digits.slice(1), kind: 'UPC-A' };
  return { code: digits, kind: 'EAN-13' };
}

/** 全角英数字で入力されたコードを半角にする（日本語を含む値は変えない） */
export function cleanTypedCode(raw: string): string {
  const trimmed = raw.trim();
  const half = trimmed.normalize('NFKC').trim();
  return /^[\x20-\x7e]*$/.test(half) ? half : trimmed;
}

/** 商品名を探すときのキー。13桁と12桁で書かれた同じ UPC を一致させる */
export function nameKey(code: string): string {
  return /^0\d{12}$/.test(code) && hasValidCheckDigit(code) ? code.slice(1) : code;
}

export type ManualResult = { ok: true; value: Code } | { ok: false; message: string };

/** 手入力された番号を確かめる。kind が 'auto' なら桁数から判断する */
export function parseManualCode(raw: string, kind: Kind | 'auto'): ManualResult {
  const code = cleanTypedCode(raw);
  if (!code) return { ok: false, message: '番号を入力してください。' };

  const isRetail = kind === 'EAN-13' || kind === 'EAN-8' || kind === 'UPC-A';
  if (isRetail || (kind === 'auto' && /^(\d{8}|\d{12}|\d{13})$/.test(code))) {
    const retail = toRetailCode(code);
    if (!retail || (isRetail && retail.kind !== kind && !(kind === 'EAN-13' && code.length === 13))) {
      return {
        ok: false,
        message:
          kind === 'auto'
            ? '番号が正しくないようです（最後の1桁の検算が合いません）。JAN以外の番号なら「種類」を選んでください。'
            : '番号が正しくないようです。桁数と数字をもう一度確認してください。',
      };
    }
    return { ok: true, value: retail };
  }
  return { ok: true, value: { code, kind: kind === 'auto' ? '手入力' : kind } };
}
