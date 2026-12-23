import { readBarcodes, type ReadResult, type ReaderOptions } from 'zxing-wasm/reader';
import { toRetailCode, type Code } from './codes';

const FORMATS: ReaderOptions['formats'] = [
  'EAN13', 'EAN8', 'UPCA', 'ITF', 'Code128', 'Code39', 'QRCode',
];

export interface Found extends Code {
  /** 画像の中心からの距離（近いほど小さい） */
  distance: number;
}

function toCode(result: ReadResult): Code | null {
  if (!result.isValid || !result.text) return null;
  switch (result.symbology) {
    case 'EANUPC': return toRetailCode(result.text);
    case 'ITF': return { code: result.text, kind: 'ITF' };
    case 'Code128': return { code: result.text, kind: 'Code 128' };
    case 'Code39': return { code: result.text, kind: 'Code 39' };
    case 'QRCode': return { code: result.text, kind: 'QR' };
    default: return null;
  }
}

/** 画像からコードを読み取り、中心に近い順に返す。同じ値は1つにまとめる */
export async function decode(image: ImageData, source: 'camera' | 'photo'): Promise<Found[]> {
  const results = await readBarcodes(image, {
    formats: FORMATS,
    tryHarder: true,
    tryRotate: true,
    // 白黒反転の探索は時間がかかるので、カメラでは省いて速さを優先する
    tryInvert: source === 'photo',
    maxNumberOfSymbols: source === 'photo' ? 50 : 4,
  });

  const found = new Map<string, Found>();
  for (const result of results) {
    const code = toCode(result);
    if (!code) continue;
    const { topLeft, topRight, bottomLeft, bottomRight } = result.position;
    const x = (topLeft.x + topRight.x + bottomLeft.x + bottomRight.x) / 4;
    const y = (topLeft.y + topRight.y + bottomLeft.y + bottomRight.y) / 4;
    const distance = Math.hypot(x - image.width / 2, y - image.height / 2);
    const known = found.get(code.code);
    if (!known || distance < known.distance) found.set(code.code, { ...code, distance });
  }
  return [...found.values()].sort((a, b) => a.distance - b.distance);
}
