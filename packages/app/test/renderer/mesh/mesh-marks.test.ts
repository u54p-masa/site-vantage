// renderer/mesh/mesh-marks.ts の描く面と印の層(詳細設計 §17.5.4)。
import { describe, expect, it } from 'vitest';
import { markCounts, markLayers, visibleFaces } from '../../../src/renderer/mesh/mesh-marks.ts';

const faces = (m: number): Uint32Array => Uint32Array.from({ length: m * 3 }, (_, i) => i);

describe('UT-2107 visibleFaces(deleted) は描く面の添字と表示の面 → 元の面の写しを作る', () => {
  it('面 6 で面 1・4 を削る', () => {
    const v = visibleFaces(faces(6), [false, true, false, false, true, false]);
    expect([...v.index]).toEqual([0, 1, 2, 6, 7, 8, 9, 10, 11, 15, 16, 17]);
    expect([...v.map]).toEqual([0, 2, 3, 5]);
  });
});

describe('UT-2108 印の層の添字は種類ごとに、その印を持ち削っていない面だけで、ビットの小さい順に描く', () => {
  it('印 [1, 3, 4, 8, 15] で面 2 を削る', () => {
    const marks = Uint8Array.from([1, 3, 4, 8, 15]);
    const deleted = [0, 0, 1, 0, 0];
    const layers = markLayers(marks, deleted);
    expect(layers.map((l) => l.bit)).toEqual([1, 2, 4, 8]);
    expect(layers.map((l) => [...l.faces])).toEqual([[0, 1, 4], [1, 4], [4], [3, 4]]);
    expect(markCounts(marks, deleted)).toEqual({ far: 3, filled: 2, suspect: 1, pointed: 2 });
  });
});
