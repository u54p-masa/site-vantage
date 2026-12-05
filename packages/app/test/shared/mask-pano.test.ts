// shared/mask-pano.ts の形の確かめ(詳細設計 §73.18.2。単体試験仕様 test-unit/mask-7.yml の UT-9640、mask-8.yml の UT-9994)。
import { describe, expect, it } from 'vitest';
import type { Mask2dShape, Point2 } from '../../src/shared/be-core.ts';
import { isMaskPanoPanorama, maskPanoProblem, maskPanoReadable } from '../../src/shared/mask-pano.ts';

const rect = (latMin: number, latMax: number, lonMin: number, lonMax: number): Mask2dShape => ({ type: 'rect', latMin, latMax, lonMin, lonMax });
const poly = (points: readonly Point2[]): Mask2dShape => ({ type: 'polygon', points });
/** 緯度 0 の円の上の n 点(経度 10° の幅の凸の形)。 */
const fan = (n: number): Point2[] => Array.from({ length: n }, (_, i): Point2 => [Math.sin((i / n) * 2 * Math.PI) * 5, Math.cos((i / n) * 2 * Math.PI) * 5]);

describe('UT-9640 maskPanoProblem: 矩形と多角形の問題の符号', () => {
  it('矩形は幅 0.2° から通り、継ぎ目を跨ぐ形は通る', () => {
    expect(maskPanoProblem(rect(0, 1, 0, 0.1))).toBe('tooSmall');
    expect(maskPanoProblem(rect(0, 0.1, 0, 1))).toBe('tooSmall');
    expect(maskPanoProblem(rect(0, 1, 0, 0.2))).toBeNull();
    expect(maskPanoProblem(rect(-10, 10, 170, -170))).toBeNull();
    expect(maskPanoProblem(rect(-10, 10, -180, 180))).toBe('lonSpan');
  });
  it('多角形は 3〜64 点・自己交差と極を断る', () => {
    expect(maskPanoProblem(poly([[0, 0], [1, 1]]))).toBe('tooFew');
    expect(maskPanoProblem(poly(fan(3)))).toBeNull();
    expect(maskPanoProblem(poly(fan(64)))).toBeNull();
    expect(maskPanoProblem(poly(fan(65)))).toBe('limit');
    // 蝶(辺が交わる)。
    expect(maskPanoProblem(poly([[0, 0], [10, 10], [10, 0], [0, 10]]))).toBe('selfIntersect');
    // 緯度 80° で経度を一周する形は極を囲む。
    expect(maskPanoProblem(poly([[80, 0], [80, 90], [80, 180], [80, -90]]))).toBe('pole');
  });
  it('継ぎ目を跨ぐ多角形は通る', () => {
    expect(maskPanoProblem(poly([[0, 170], [10, 170], [10, -170], [0, -170]]))).toBeNull();
  });
});

describe('UT-9640 isMaskPanoPanorama: 方式・強さ・色(secret を含む)の値の確かめ', () => {
  it('通る値と通らない値', () => {
    for (const ok of [{ method: 'gaussian' }, { method: 'mosaic', strengthDeg: 5 }, { method: 'fill', fillColor: '#A0b1C2' }, { method: 'fill', fillColor: 'average', 'x-extra': 1 }, { method: 'fill', fillColor: 'secret' }]) expect(isMaskPanoPanorama(ok), JSON.stringify(ok)).toBe(true);
    for (const bad of [null, 3, {}, { method: 'none' }, { method: 'gaussian', strengthDeg: 0 }, { method: 'gaussian', strengthDeg: 5.1 }, { method: 'gaussian', strengthDeg: NaN }, { method: 'fill', fillColor: 'red' }, { method: 'fill', fillColor: 3 }]) expect(isMaskPanoPanorama(bad), JSON.stringify(bad)).toBe(false);
  });
});

describe('UT-9994 maskPanoReadable: 書き出しが当てる形(ファイルの決まりと core の確かめ)。64 点・0.2° の決まりに外れる古い形も読める', () => {
  it('64 点・0.2° に外れる形・経度を一周する矩形は読める', () => {
    expect(maskPanoReadable(rect(0, 1, 0, 0.1))).toBe(true);
    expect(maskPanoReadable(rect(0, 0.05, 0, 1))).toBe(true);
    expect(maskPanoReadable(rect(-10, 10, -180, 180))).toBe(true);
    expect(maskPanoReadable(poly(fan(65)))).toBe(true);
    expect(maskPanoReadable(rect(-10, 10, 170, -170))).toBe(true);
  });
  it('ファイルの決まり(緯度・経度の範囲、latMin < latMax、3 点以上、有限)と core の確かめ(自己交差・極)に外れる形は読めない', () => {
    expect(maskPanoReadable(rect(1, 1, 0, 5))).toBe(false);
    expect(maskPanoReadable(rect(2, 1, 0, 5))).toBe(false);
    expect(maskPanoReadable(rect(-91, 1, 0, 5))).toBe(false);
    expect(maskPanoReadable(rect(0, 1, 0, 181))).toBe(false);
    expect(maskPanoReadable(rect(0, Number.NaN, 0, 5))).toBe(false);
    expect(maskPanoReadable(poly([[0, 0], [1, 1]]))).toBe(false);
    expect(maskPanoReadable(poly([[0, 0], [1, 1], [91, 0]]))).toBe(false);
    expect(maskPanoReadable(poly([[0, 0], [1, 1], [0, Number.POSITIVE_INFINITY]]))).toBe(false);
    expect(maskPanoReadable(poly([[0, 0], [10, 10], [10, 0], [0, 10]]))).toBe(false);
    expect(maskPanoReadable(poly([[80, 0], [80, 90], [80, 180], [80, -90]]))).toBe(false);
    expect(maskPanoReadable({ type: 'circle' } as unknown as Mask2dShape)).toBe(false);
    expect(maskPanoReadable({ type: 'polygon', points: 'x' } as unknown as Mask2dShape)).toBe(false);
  });
});
