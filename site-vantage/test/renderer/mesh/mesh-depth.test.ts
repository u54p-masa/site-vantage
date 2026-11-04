// renderer/mesh/mesh-depth.ts の点群から作る奥行きの格子(詳細設計 §17.5.3、機能設計 §16.5.2)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GRID_PIXELS, gridIndex, gridPixel } from '../../../src/shared/mesh-grid.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { DepthGridBuilder } from '../../../src/renderer/mesh/mesh-depth.ts';
import { type MeshDepthBegin, type MeshDepthGrid, type MeshDone, handleMeshMessage, newMeshWorkerState } from '../../../src/renderer/mesh/mesh-protocol.ts';
import { begin, collector, node } from './mesh-fakes.ts';

const P: Vec3 = [100000, 200000, 1.5];
const at = (g: DepthGridBuilder, d: Vec3): { depth: number; count: number } => {
  const [i, j] = gridPixel(d);
  return { depth: g.depth[gridIndex(i, j)]!, count: g.count[gridIndex(i, j)]! };
};

function build(): DepthGridBuilder {
  const g = new DepthGridBuilder(P, 15);
  const add = (d: Vec3, r: number, n = 1): void => {
    for (let k = 0; k < n; k++) g.add(P[0] + d[0] * r, P[1] + d[1] * r, P[2] + d[2] * r);
  };
  add([1, 0, 0], 3);
  add([1, 0, 0], 4);
  add([0, 1, 0], 0.49);
  add([0, -1, 0], 0.5);
  add([0, 0, 1], 15);
  add([0, 0, -1], 15.01);
  add([-1, 0, 0], 5, 300);
  return g;
}

describe('UT-2097 奥行きの格子は 0.5 m 以上で半径以下の点の最小の距離と点の数(255 で頭打ち)を残し、パノラマの向きを使わない', () => {
  it('a〜f の点の距離と点の数', () => {
    const g = build();
    expect(gridPixel([1, 0, 0])).toEqual([512, 1024]);
    expect(at(g, [1, 0, 0])).toEqual({ depth: 3, count: 2 });
    expect(at(g, [0, 1, 0])).toEqual({ depth: 0, count: 0 });
    expect(at(g, [0, -1, 0])).toEqual({ depth: 0.5, count: 1 });
    expect(at(g, [0, 0, 1])).toEqual({ depth: 15, count: 1 });
    expect(at(g, [0, 0, -1])).toEqual({ depth: 0, count: 0 });
    expect(at(g, [-1, 0, 0])).toEqual({ depth: 5, count: 255 });
    // 点の無い画素は 0。
    let filled = 0;
    for (let k = 0; k < g.count.length; k++) if (g.count[k]! > 0) filled++;
    expect(filled).toBe(4);
  });
  it('g: depthBegin はパノラマの向きを持たず、同じ点からは同じ格子になる', () => {
    const msg: MeshDepthBegin = { type: 'depthBegin', generation: 1, index: 0, position: P, radius: 15 };
    expect(Object.keys(msg).sort()).toEqual(['generation', 'index', 'position', 'radius', 'type']);
    const a = build();
    const b = build();
    expect(Buffer.from(a.depth.buffer).equals(Buffer.from(b.depth.buffer))).toBe(true);
    expect(Buffer.from(a.count).equals(Buffer.from(b.count))).toBe(true);
  });
});

describe('UT-W1131 mesh-depth の分岐(depthBegin 無しの点・同じ距離・行き先の取り違え)', () => {
  const frame = { origin: [0, 0, 0] as Vec3, yaw: 0 };
  const range = { center: [0, 0, 0] as Vec3, half: [10, 10, 10] as Vec3 };
  it('a: depthBegin の前の node(depth) は failure invalid', () => {
    const st = newMeshWorkerState();
    const c = collector();
    handleMeshMessage(st, begin({ frame, box: range, range }), c.post);
    handleMeshMessage(st, node([0, 0, 0], [[1, 0, 0]], null, 'depth'), c.post);
    expect(c.out).toEqual([{ type: 'failure', generation: 1, reason: 'invalid' }]);
  });
  it('b: 同じ画素に同じ距離の 2 点は距離が同じで点の数 2', () => {
    const g = new DepthGridBuilder([0, 0, 0], 15);
    g.add(2, 0, 0);
    g.add(2, 0, 0);
    expect(at(g, [1, 0, 0])).toEqual({ depth: 2, count: 2 });
  });
  it('c: depth の格子がある間の node(voxel) は奥行きの格子を変えずボクセルへ足す', () => {
    const st = newMeshWorkerState();
    const c = collector();
    handleMeshMessage(st, begin({ frame, box: range, range }), c.post);
    handleMeshMessage(st, { type: 'depthBegin', generation: 1, index: 3, position: [0, 0, 0], radius: 15 }, c.post);
    handleMeshMessage(st, node([0, 0, 0], [[2, 0, 0]], [[1, 2, 3]], 'voxel'), c.post);
    handleMeshMessage(st, { type: 'depthEnd', generation: 1, index: 3 }, c.post);
    const grid = c.out.find((m): m is MeshDepthGrid => m.type === 'depth')!;
    expect(grid.index).toBe(3);
    expect(grid.count.every((n) => n === 0)).toBe(true);
    handleMeshMessage(st, { type: 'finish', generation: 1 }, c.post);
    expect(c.out.find((m): m is MeshDone => m.type === 'done')!.rangePoints).toBe(1);
  });
});

// オブジェクト化の膜の判定の奥行きの格子(詳細設計 §20.7.6・§20.11)。推論の部品の objview.py と同じ試験ベクトルを読む。ファイルが無ければ失敗する。
describe('bim-residual UT-2707 bim-object-depth.json の全例で DepthGridBuilder の奥行きの格子が期待と一致する(TS の側)', () => {
  interface DepthCase {
    readonly name: string;
    readonly position: Vec3;
    readonly radius: number;
    readonly points: readonly number[];
    readonly pixels: readonly { readonly index: number; readonly depth: number; readonly count: number }[];
  }
  it('UT-2707 全例で 2,048 × 1,024 の格子の画素ごとの最も近い距離と点の数がベクトルと一致する', () => {
    const cases = (JSON.parse(readFileSync(join(process.cwd(), 'inference/tests/vectors/bim-object-depth.json'), 'utf8')) as { cases: DepthCase[] }).cases;
    expect(cases.length).toBeGreaterThan(0);
    let saturated = false;
    for (const c of cases) {
      const g = new DepthGridBuilder(c.position, c.radius);
      for (let i = 0; i + 2 < c.points.length; i += 3) g.add(c.points[i]!, c.points[i + 1]!, c.points[i + 2]!);
      expect(g.depth.length, c.name).toBe(GRID_PIXELS);
      expect(GRID_PIXELS).toBe(2048 * 1024);
      const expected = new Map(c.pixels.map((p) => [p.index, p] as const));
      for (let k = 0; k < GRID_PIXELS; k++) {
        const e = expected.get(k);
        if (e === undefined) {
          if (g.count[k] !== 0 || g.depth[k] !== 0) expect({ name: c.name, pixel: k, depth: g.depth[k], count: g.count[k] }).toEqual({ name: c.name, pixel: k, depth: 0, count: 0 });
          continue;
        }
        expect({ name: c.name, pixel: k, depth: g.depth[k], count: g.count[k] }).toEqual({ name: c.name, pixel: k, depth: Math.fround(e.depth), count: e.count });
        if (e.count === 255) saturated = true;
      }
    }
    // ベクトルは 256 点を超える画素(数が 255)を含む。
    expect(saturated).toBe(true);
  });
});
