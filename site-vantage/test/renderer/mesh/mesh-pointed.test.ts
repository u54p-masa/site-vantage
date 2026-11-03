// renderer/mesh/mesh-pointed.ts の指摘の印の面(詳細設計 §17.5.6)。
import { describe, expect, it } from 'vitest';
import { boxToPixels, markPointed, pointedFaces } from '../../../src/renderer/mesh/mesh-pointed.ts';

const S = 1008;
const ID_A = '00000000-0000-4000-8000-000000000001';
const ID_B = '00000000-0000-4000-8000-000000000002';

function image(): Uint32Array {
  const ids = new Uint32Array(S * S);
  for (let b = 0; b < S; b++) for (let a = 0; a < S / 2; a++) ids[b * S + a] = 6;
  ids[1007 * S + 1007] = 9;
  return ids;
}

describe('UT-2111 指摘の箱は面の画素へ ×1,008 ÷ 1,000 で写し(端を含む)、面の番号の画像の 0 でない値を面の番号 + 1 として集める', () => {
  it('a [0, 0, 500, 500] → [5]、b [600, 600, 1000, 1000] → [8]、c 全体 → [5, 8]、印にビット 8', () => {
    const ids = image();
    const got = pointedFaces(ids, [
      { id: ID_A, box: [0, 0, 500, 500] },
      { id: ID_B, box: [600, 600, 1000, 1000] },
      { id: 'c', box: [0, 0, 1000, 1000] },
    ]);
    expect(got).toEqual([
      { id: ID_A, faces: [5] },
      { id: ID_B, faces: [8] },
      { id: 'c', faces: [5, 8] },
    ]);
    const marks = Uint8Array.from([0, 0, 0, 0, 0, 1, 0, 0, 4, 0]);
    markPointed(marks, got);
    expect([...marks]).toEqual([0, 0, 0, 0, 0, 9, 0, 0, 12, 0]);
  });
});

describe('UT-W1134 mesh-pointed の分岐(箱が面の外にはみ出す・番号の画像が全部 0)', () => {
  it('a: [999, 999, 1000, 1000] は画素が 1,007 を超えない', () => {
    expect(boxToPixels([999, 999, 1000, 1000])).toEqual([1006, 1006, 1007, 1007]);
    expect(pointedFaces(image(), [{ id: ID_A, box: [999, 999, 1000, 1000] }])).toEqual([{ id: ID_A, faces: [8] }]);
  });
  it('b: 番号の画像が全部 0 なら面の列が空で、項目は残る', () => {
    expect(pointedFaces(new Uint32Array(S * S), [{ id: ID_A, box: [0, 0, 1000, 1000] }])).toEqual([{ id: ID_A, faces: [] }]);
  });
});
