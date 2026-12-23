import { describe, expect, test } from 'vitest';
import { frameToVideo } from '../../src/camera';
import { hasValidCheckDigit, parseManualCode, toRetailCode } from '../../src/codes';
import { ScanTracker } from '../../src/tracker';

describe('チェックデジット', () => {
  test('正しい番号', () => {
    for (const code of ['4900000000016', '49000016', '012345678905']) expect(hasValidCheckDigit(code)).toBe(true);
  });
  test('1桁でも違えば捨てる', () => {
    const good = '4900000000016';
    for (let i = 0; i < good.length; i++) {
      const bad = good.slice(0, i) + ((Number(good[i]) + 1) % 10) + good.slice(i + 1);
      expect(toRetailCode(bad)).toBeNull();
    }
  });
  test('先頭0の13桁は UPC-A の12桁にそろえる', () => {
    expect(toRetailCode('0012345678905')).toEqual({ code: '012345678905', kind: 'UPC-A' });
  });
});

describe('手入力', () => {
  test('全角でも受け付け、先頭の0を残す', () => {
    expect(parseManualCode(' ０１２３４５６７８９０５ ', 'auto')).toEqual({ ok: true, value: { code: '012345678905', kind: 'UPC-A' } });
    expect(parseManualCode('0007', 'auto')).toEqual({ ok: true, value: { code: '0007', kind: '手入力' } });
  });
  test('検算が合わないJANは断り、種類を選べば登録できる', () => {
    expect(parseManualCode('4900000000017', 'auto').ok).toBe(false);
    expect(parseManualCode('49000016', 'EAN-13').ok).toBe(false);
    expect(parseManualCode('12345678', 'Code 128')).toEqual({ ok: true, value: { code: '12345678', kind: 'Code 128' } });
    expect(parseManualCode('  ', 'auto').ok).toBe(false);
  });
});

describe('連続読み取り', () => {
  /** 100ミリ秒ごとに1枚読んだとして、確定した値を並べる */
  const play = (frames: string[][], tracker = new ScanTracker()) =>
    frames.map((f, i) => tracker.update(f, i * 100)).filter((c) => c !== null);
  const times = (n: number, frame: string[]) => Array.from({ length: n }, () => frame);

  test('2回続けて同じ値なら確定、1回だけなら無視', () => {
    expect(play([['A'], ['A']])).toEqual(['A']);
    expect(play([['A'], ['B'], ['A'], ['B']])).toEqual([]);
  });
  test('写したままでは増えない', () => expect(play(times(100, ['A']))).toEqual(['A']));
  test('一瞬読めなくなっただけでは増えない', () => {
    expect(play([...times(5, ['A']), ...times(5, []), ...times(5, ['A'])])).toEqual(['A']);
  });
  test('枠から外して読み直すと増える', () => {
    expect(play([...times(5, ['A']), ...times(12, []), ...times(5, ['A'])])).toEqual(['A', 'A']);
  });
  test('カメラを止めずに次のコードを読める', () => {
    expect(play([...times(5, ['A']), ...times(5, ['B'])])).toEqual(['A', 'B']);
  });
  test('2つ同時に写っても、中心に近い方が入れ替わるだけでは増えない', () => {
    expect(play([...times(3, ['A', 'B']), ...times(20, ['B', 'A']), ...times(20, ['A', 'B'])])).toEqual(['A', 'B']);
  });
});

test('読み取り枠を映像の座標に直す', () => {
  // 横長 1920x1080 の映像を 400x400 に cover 表示すると、左右 420px ずつ隠れる
  expect(frameToVideo({ width: 400, height: 400 }, { x: 100, y: 100, width: 200, height: 100 }, { width: 1920, height: 1080 }))
    .toEqual({ x: 690, y: 270, width: 540, height: 270 });
});
