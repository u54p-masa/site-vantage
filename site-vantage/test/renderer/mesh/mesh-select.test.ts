// renderer/mesh/mesh-select.ts の面の隣接とつながった面の選び(詳細設計 §17.5.5、機能設計 §16.8.6)。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { buildAdjacency, faceCentroid, selectConnected } from '../../../src/renderer/mesh/mesh-select.ts';

const neighborsOf = (faces: number[], f: number): number[] => {
  const a = buildAdjacency(Uint32Array.from(faces));
  return [...a.neighbors.subarray(a.offsets[f]!, a.offsets[f + 1]!)];
};

describe('UT-2109 面の隣接は辺を共有する面で、3 つ以上の面が共有する辺も隣とする', () => {
  it('a: 辺 1 本を共有する 2 面は互いに隣', () => {
    const f = [0, 1, 2, 2, 1, 3];
    expect(neighborsOf(f, 0)).toEqual([1]);
    expect(neighborsOf(f, 1)).toEqual([0]);
  });
  it('b: 同じ辺を共有する 3 面は互いに隣', () => {
    const f = [0, 1, 2, 1, 0, 3, 0, 1, 4];
    expect(neighborsOf(f, 0)).toEqual([1, 2]);
    expect(neighborsOf(f, 1)).toEqual([0, 2]);
    expect(neighborsOf(f, 2)).toEqual([0, 1]);
  });
  it('c: 頂点だけを共有する面は隣でない', () => {
    const f = [0, 1, 2, 0, 3, 4];
    expect(neighborsOf(f, 0)).toEqual([]);
  });
});

/** 幅 0.2 m の帯(x の方向に 0.1 m ごとの四角を 2 つの三角に分ける)。fold の位置で角 deg だけ上へ折る。 */
function strip(length: number, foldAt: number | null, deg: number): { vertices: Float32Array; faces: Uint32Array } {
  const n = Math.round(length / 0.1);
  const t = (deg * Math.PI) / 180;
  const v: number[] = [];
  for (let k = 0; k <= n; k++) {
    const s = k * 0.1;
    const p: Vec3 = foldAt === null || s <= foldAt ? [s, 0, 0] : [foldAt + (s - foldAt) * Math.cos(t), 0, (s - foldAt) * Math.sin(t)];
    v.push(p[0], 0, p[2], p[0], 0.2, p[2]);
  }
  const f: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = 2 * k;
    f.push(a, a + 2, a + 3, a, a + 3, a + 1);
  }
  return { vertices: Float32Array.from(v), faces: Uint32Array.from(f) };
}

const select = (m: { vertices: Float32Array; faces: Uint32Array }, start: number, hit: Vec3, deleted?: number[]): number[] => {
  const del = new Uint8Array(m.faces.length / 3);
  for (const d of deleted ?? []) del[d] = 1;
  return selectConnected({ vertices: m.vertices, faces: m.faces, adjacency: buildAdjacency(m.faces), deleted: del, start, hit });
};

describe('UT-2110 クリックの選択は当たった面から法線の差 20° 以内・重心が 2 m 以内の面を幅優先で集め、削った面をたどらない', () => {
  it('a: 0.5 m 先で 19.9° 折れても先まで集める', () => {
    const m = strip(1, 0.5, 19.9);
    expect(select(m, 0, [0.05, 0.1, 0])).toHaveLength(20);
  });
  it('b: 20.1° の折れの手前で止まる', () => {
    const m = strip(1, 0.5, 20.1);
    expect(select(m, 0, [0.05, 0.1, 0])).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
  it('c: 平らな 5 m の帯の端に当たると、重心が 2 m 以内の面だけ', () => {
    const m = strip(5, null, 0);
    const hit: Vec3 = [0.02, 0.1, 0];
    const got = select(m, 0, hit);
    const want: number[] = [];
    for (let f = 0; f < m.faces.length / 3; f++) {
      const c = faceCentroid(m.vertices, m.faces, f);
      if (Math.hypot(c[0] - hit[0], c[1] - hit[1], c[2] - hit[2]) <= 2) want.push(f);
    }
    expect(got).toEqual(want);
    expect(got.length).toBeLessThan(m.faces.length / 3);
  });
  it('d: 途中の面を削ると、その先を集めない', () => {
    const m = strip(1, null, 0);
    expect(select(m, 0, [0.05, 0.1, 0], [4, 5])).toEqual([0, 1, 2, 3]);
  });
});

describe('UT-W1133 mesh-select の分岐(孤立した面・削った面に当たった)', () => {
  it('a: 隣の無い面からはその面 1 つ', () => {
    const m = { vertices: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 5, 6, 5, 5, 5, 6, 5]), faces: Uint32Array.from([0, 1, 2, 3, 4, 5]) };
    expect(select(m, 1, [5.2, 5.2, 5])).toEqual([1]);
  });
  it('b: 当たった面が削った面なら空', () => {
    const m = strip(1, null, 0);
    expect(select(m, 3, [0.15, 0.1, 0], [3])).toEqual([]);
  });
});
