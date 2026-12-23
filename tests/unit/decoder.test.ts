import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { beforeAll, describe, expect, test } from 'vitest';
import { prepareZXingModule } from 'zxing-wasm/reader';
import { decode } from '../../src/decoder';

beforeAll(() => {
  const wasm = readFileSync('node_modules/zxing-wasm/dist/reader/zxing_reader.wasm');
  prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });
});

function toImage(png: PNG): ImageData {
  return {
    data: new Uint8ClampedArray(png.data), width: png.width, height: png.height, colorSpace: 'srgb',
  } as ImageData;
}
const load = (name: string) => PNG.sync.read(readFileSync(`tests/fixtures/${name}.png`));

function rotate90(src: PNG): PNG {
  const out = new PNG({ width: src.height, height: src.width });
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      src.data.copy(out.data, (x * out.width + (src.height - 1 - y)) * 4, (y * src.width + x) * 4, (y * src.width + x) * 4 + 4);
    }
  }
  return out;
}

/** 手持ち撮影に近づけるため、ぼかしてコントラストを下げ、ざらつきを足す */
function degrade(src: PNG): PNG {
  const out = new PNG({ width: src.width, height: src.height });
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 30;
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      let sum = 0;
      for (let d = -1; d <= 1; d++) {
        sum += src.data[(y * src.width + Math.min(src.width - 1, Math.max(0, x + d))) * 4]!;
      }
      const v = 60 + (sum / 3) * 0.5 + noise();
      out.data.set([v, v, v, 255], (y * src.width + x) * 4);
    }
  }
  return out;
}

const CASES = [
  ['ean13', 'EAN-13', '4900000000016'],
  ['ean8', 'EAN-8', '49000016'],
  ['code128', 'Code 128', '00012-ABC'],
  ['qr', 'QR', 'https://example.com/テスト?id=001'],
  ['upca', 'UPC-A', '012345678905'],
  ['itf', 'ITF', '04900000000013'],
  ['code39', 'Code 39', '007-TEST'],
] as const;

describe.each(CASES)('%s の画像', (file, kind, code) => {
  test.each([
    ['そのまま', (p: PNG) => p],
    ['90度回転', rotate90],
    ['ぼけ・低コントラスト', degrade],
  ])('%s', async (_name, change) => {
    for (const source of ['camera', 'photo'] as const) {
      const found = await decode(toImage(change(load(file))), source);
      expect(found.map(({ code, kind }) => ({ code, kind }))).toEqual([{ code, kind }]);
    }
  });
});

test('バーコードのない画像では何も返さない', async () => {
  const blank = new PNG({ width: 300, height: 200 });
  blank.data.fill(255);
  expect(await decode(toImage(blank), 'camera')).toEqual([]);
});
