import { hasValidCheckDigit } from './codes';

export interface RakutenKeys {
  applicationId: string;
  accessKey: string;
}

export interface Suggestion {
  name: string;
  source: '楽天市場' | 'Open Food Facts';
}

const TIMEOUT_MS = 6000;

/** 「【送料無料】」のような宣伝の言葉を外す */
export function cleanItemName(name: string): string {
  return name.replace(/【[^】]*】|≪[^≫]*≫|★[^★]*★/g, ' ').replace(/\s+/g, ' ').trim();
}

/** 楽天市場の商品検索。キーの誤りや通信の失敗は例外にする */
export async function searchRakuten(code: string, keys: RakutenKeys): Promise<string | null> {
  const query = new URLSearchParams({
    applicationId: keys.applicationId, keyword: code, hits: '10', format: 'json', formatVersion: '2',
  });
  const response = await fetch(
    `https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260401?${query}`,
    { headers: { accessKey: keys.accessKey }, signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  if (!response.ok) throw new Error(`Rakuten HTTP ${response.status}`);
  const data = (await response.json()) as { Items?: { itemName?: string }[] };
  const names = (data.Items ?? []).map((item) => cleanItemName(item.itemName ?? '')).filter(Boolean);
  // 店ごとに宣伝文が付くので、いちばん短いものが商品名に近い
  return names.sort((a, b) => a.length - b.length)[0] ?? null;
}

async function searchOpenFoodFacts(code: string): Promise<string | null> {
  const response = await fetch(
    `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_ja`,
    { signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  if (!response.ok) return null;
  const { product } = (await response.json()) as { product?: { product_name?: string; product_name_ja?: string } };
  return product?.product_name_ja?.trim() || product?.product_name?.trim() || null;
}

/** JANから商品名の候補を探す。JAN以外のコードは外部に送らない */
export async function lookUpName(code: string, keys: RakutenKeys | null): Promise<Suggestion | null> {
  if (!hasValidCheckDigit(code)) return null;
  if (keys) {
    try {
      const name = await searchRakuten(code, keys);
      if (name) return { name, source: '楽天市場' };
    } catch (error) {
      console.warn(error);
    }
  }
  try {
    const name = await searchOpenFoodFacts(code);
    return name ? { name, source: 'Open Food Facts' } : null;
  } catch (error) {
    console.warn(error);
    return null;
  }
}
