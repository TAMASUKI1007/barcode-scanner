// テスト用のバーコード画像を作る（番号はすべて架空のもの）
import { mkdirSync, writeFileSync } from 'node:fs';
import bwipjs from 'bwip-js';

const FIXTURES = [
  ['ean13', 'ean13', '4900000000016'],
  ['ean8', 'ean8', '49000016'],
  ['upca', 'upca', '012345678905'],
  ['itf', 'interleaved2of5', '04900000000013'],
  ['code128', 'code128', '00012-ABC'],
  ['code39', 'code39', '007-TEST'],
  ['qr', 'qrcode', 'https://example.com/テスト?id=001'],
];

mkdirSync('tests/fixtures', { recursive: true });
for (const [file, bcid, text] of FIXTURES) {
  const png = await bwipjs.toBuffer({
    bcid, text, scale: 4, ...(bcid === 'qrcode' ? {} : { height: 20 }),
    includetext: bcid !== 'qrcode', paddingwidth: 12, paddingheight: 12, backgroundcolor: 'FFFFFF',
  });
  writeFileSync(`tests/fixtures/${file}.png`, png);
}
