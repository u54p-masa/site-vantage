// label-paint.ts(詳細設計 §15.10.3、機能設計 §14.5.4)と、UT-W967 の pano-pick の分岐。
import { describe, expect, it } from 'vitest';
import { paintNode, type PaintLayer } from '../../../src/renderer/ai/label-paint.ts';
import { pickMarker } from '../../../src/renderer/view/pano-pick.ts';

const A: readonly [number, number, number] = [255, 0, 0];
const B: readonly [number, number, number] = [0, 0, 255];
/** 点 i の元の色は (i, i, i)。 */
const colorsOf = (n: number): Uint8Array => Uint8Array.from({ length: n * 3 }, (_, k) => Math.floor(k / 3));
const rgbAt = (c: Uint8Array, i: number): number[] => [c[i * 3]!, c[i * 3 + 1]!, c[i * 3 + 2]!];
const layer = (rgb: readonly [number, number, number], indices: number[]): PaintLayer => ({ rgb, indices: Uint32Array.from(indices) });

describe('UT-1788 色の置き換えは一覧の上のラベルを先にし、元の色の配列を変えない', () => {
  const layers = [layer(A, [1, 2]), layer(B, [2, 4])];

  it('a indices が null: 点 1・2 が A、4 が B、他は元の色', () => {
    const colors = colorsOf(6);
    const before = colors.slice();
    const out = paintNode(colors, null, layers);
    expect(rgbAt(out, 0)).toEqual([0, 0, 0]);
    expect(rgbAt(out, 1)).toEqual([...A]);
    expect(rgbAt(out, 2)).toEqual([...A]);
    expect(rgbAt(out, 3)).toEqual([3, 3, 3]);
    expect(rgbAt(out, 4)).toEqual([...B]);
    expect(rgbAt(out, 5)).toEqual([5, 5, 5]);
    expect(colors).toEqual(before);
    expect(out).not.toBe(colors);
  });

  it('b indices が [0, 2, 4](可視性で 1・3・5 を落とした 3 点): 元・A・B', () => {
    const colors = colorsOf(3);
    const before = colors.slice();
    const out = paintNode(colors, Uint32Array.from([0, 2, 4]), layers);
    expect(rgbAt(out, 0)).toEqual([0, 0, 0]);
    expect(rgbAt(out, 1)).toEqual([...A]);
    expect(rgbAt(out, 2)).toEqual([...B]);
    expect(colors).toEqual(before);
  });
});

describe('UT-W967 label-paint・pano-pick の分岐', () => {
  it('ラベル 0 件は元の色の写し', () => {
    const colors = colorsOf(2);
    const out = paintNode(colors, null, []);
    expect(out).toEqual(colors);
    expect(out).not.toBe(colors);
  });

  it('番号の列が空のラベルは何も塗らず、点 0 個のノードは空', () => {
    const colors = colorsOf(2);
    expect(paintNode(colors, null, [layer(A, [])])).toEqual(colors);
    expect(paintNode(new Uint8Array(0), null, [layer(A, [0])]).length).toBe(0);
  });

  it('ノードの点より大きな番号だけのラベルは塗らず、out を渡せばそこへ書く', () => {
    const colors = colorsOf(2);
    const out = new Uint8Array(6);
    expect(paintNode(colors, Uint32Array.from([3, 5]), [layer(A, [7])], out)).toBe(out);
    expect(out).toEqual(colors);
  });

  it('印 0 個は無し。深さの等しい 2 つの印は列の先のもの', () => {
    expect(pickMarker([], 0, 0)).toBeNull();
    expect(pickMarker([{ imageId: 1, x: 10, y: 10, depth: 2 }, { imageId: 2, x: 11, y: 10, depth: 2 }], 10, 10)).toBe(1);
  });
});
