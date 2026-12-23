import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';

export const FAKE_CAMERA = resolve('.tmp/camera.y4m');
const WIDTH = 640;
const HEIGHT = 480;
const FPS = 10;

/** EAN-13 → 何もなし → QR → 何もなし を繰り返す映像を作る */
export default function makeFakeCamera(): void {
  const paint = (name: string | null): Buffer => {
    const luma = Buffer.alloc(WIDTH * HEIGHT, 200);
    if (name) {
      const png = PNG.sync.read(readFileSync(`tests/fixtures/${name}.png`));
      const scale = Math.min(1, 260 / png.width, 180 / png.height);
      const w = Math.floor(png.width * scale);
      const h = Math.floor(png.height * scale);
      const left = (WIDTH - w) >> 1;
      const top = ((HEIGHT - h) >> 1) - 35;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const at = Math.floor(y / scale) * png.width + Math.floor(x / scale);
          luma[(top + y) * WIDTH + left + x] = 16 + (png.data[at * 4]! * 219) / 255;
        }
      }
    }
    return Buffer.concat([Buffer.from('FRAME\n'), luma, Buffer.alloc((WIDTH * HEIGHT) / 2, 128)]);
  };
  mkdirSync('.tmp', { recursive: true });
  const file = openSync(FAKE_CAMERA, 'w');
  writeSync(file, `YUV4MPEG2 W${WIDTH} H${HEIGHT} F${FPS}:1 Ip A1:1 C420jpeg\n`);
  for (const [name, seconds] of [['ean13', 3], [null, 2], ['qr', 3], [null, 2]] as const) {
    const frame = paint(name);
    for (let i = 0; i < seconds * FPS; i++) writeSync(file, frame);
  }
  closeSync(file);
}
