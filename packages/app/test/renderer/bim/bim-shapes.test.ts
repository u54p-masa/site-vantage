// renderer/bim/bim-shapes.ts の memberMesh(詳細設計 §18.5.4)。部材を直接渡し、三角形の組の体積・外接箱・縁の本数を手計算と比べる。
// 形の試験ベクトルは推論の部品の pytest と共有する inference/tests/vectors/bim-shapes.json(cwd は site-vantage/)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BimShape, Vec3Tuple } from '../../../src/shared/bim-api.ts';
import { type BimMesh, CYLINDER_SEGMENTS, memberMesh } from '../../../src/renderer/bim/bim-shapes.ts';
import { L_SHAPE, member, opening, wall } from './bim-members.ts';

/** 閉じた三角形の組の符号付きの体積(外向きなら正)。 */
function volume(m: Pick<BimMesh, 'positions' | 'indices'>): number {
  const p = m.positions;
  let v = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const a = m.indices[i]! * 3;
    const b = m.indices[i + 1]! * 3;
    const c = m.indices[i + 2]! * 3;
    v += p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return v / 6;
}

function bbox(m: Pick<BimMesh, 'positions'>, origin: Vec3Tuple = [0, 0, 0]): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3]!, m.positions[i]! + origin[i % 3]!);
    max[i % 3] = Math.max(max[i % 3]!, m.positions[i]! + origin[i % 3]!);
  }
  return { min, max };
}

const segments = (edges: Float32Array): number => edges.length / 6;
const close = (a: readonly number[], b: readonly number[], eps = 1e-5): void => a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, -Math.log10(eps)));

describe('UT-2301 壁の形は開口の u・v の境で切った矩形ごとの箱で、体積が壁 − 開口', () => {
  const door = opening('door', 1.2, 0, 0.9, 2.1);
  const win = opening('window', 3.0, 0.9, 1.2, 1.0);
  it('a: 開口なしは 3.36', () => {
    const m = memberMesh(wall(), [0, 0, 0]);
    expect(volume(m)).toBeCloseTo(3.36, 5);
    const b = bbox(m);
    close(b.min, [0, -0.075, 0]);
    close(b.max, [8, 0.075, 2.8]);
    expect(m.frames).toEqual([]);
  });
  it('b: ドアで 3.36 − 0.2835、枠は 8 本', () => {
    const m = memberMesh(wall([door]), [0, 0, 0]);
    expect(volume(m)).toBeCloseTo(3.36 - 0.2835, 5);
    expect(m.frames.map((f) => [f.kind, segments(f.edges)])).toEqual([['door', 8]]);
  });
  it('c: ドアと窓でさらに − 0.18、外接箱が壁の箱', () => {
    const m = memberMesh(wall([door, win]), [0, 0, 0]);
    expect(volume(m)).toBeCloseTo(3.36 - 0.2835 - 0.18, 5);
    const b = bbox(m);
    close(b.min, [0, -0.075, 0]);
    close(b.max, [8, 0.075, 2.8]);
    expect(m.frames.map((f) => segments(f.edges))).toEqual([8, 8]);
  });
  it('d: 壁の端に接する開口(u 0)も壁 − 開口', () => {
    const m = memberMesh(wall([opening('opening', 0, 0, 1, 2)]), [0, 0, 0]);
    expect(volume(m)).toBeCloseTo(3.36 - 0.3, 5);
    expect(segments(m.frames[0]!.edges)).toBe(8);
  });
});

describe('UT-2302 床は height から下へ、天井は上へ押し出し、凹の輪郭も体積が合う', () => {
  for (const [dir, outline] of [['反時計回り', L_SHAPE], ['時計回り', [...L_SHAPE].reverse()]] as const) {
    it(`${dir}の L 字の床は z [2.6, 2.8]、天井は [2.8, 3.0]、体積 1.4`, () => {
      const f = memberMesh(member('floor', { outline: outline.map((p) => [p[0], p[1]] as const), height: 2.8, thickness: 0.2 }), [0, 0, 0]);
      const c = memberMesh(member('ceiling', { outline: outline.map((p) => [p[0], p[1]] as const), height: 2.8, thickness: 0.2 }), [0, 0, 0]);
      expect(volume(f)).toBeCloseTo(1.4, 5);
      expect(volume(c)).toBeCloseTo(1.4, 5);
      expect([bbox(f).min[2], bbox(f).max[2]]).toEqual([expect.closeTo(2.6, 5), expect.closeTo(2.8, 5)]);
      expect([bbox(c).min[2], bbox(c).max[2]]).toEqual([expect.closeTo(2.8, 5), expect.closeTo(3.0, 5)]);
    });
  }
});

describe('UT-2303 柱は角柱を angle で回した箱、丸柱と配管の区間は 32 分割の円柱で、縁は上下の円と 4 本の母線', () => {
  const ngon = (r: number): number => (CYLINDER_SEGMENTS / 2) * r * r * Math.sin((2 * Math.PI) / CYLINDER_SEGMENTS);
  it('a: 0.4 × 0.4・45° の角柱は体積 0.448、外接箱の半幅 0.2√2', () => {
    const m = memberMesh(member('column', { position: [0, 0], section: { shape: 'rect', width: 0.4, depth: 0.4, angle: Math.PI / 4 }, bottom: 0, top: 2.8 }), [0, 0, 0]);
    expect(volume(m)).toBeCloseTo(0.448, 5);
    const h = 0.2 * Math.SQRT2;
    close(bbox(m).min, [-h, -h, 0]);
    close(bbox(m).max, [h, h, 2.8]);
    expect(segments(m.edges)).toBe(12);
  });
  it('b: 径 0.35 の丸柱は正 32 角形の面積 × 2.8、縁 32 × 2 + 4 本', () => {
    const m = memberMesh(member('column', { position: [0, 0], section: { shape: 'circle', diameter: 0.35 }, bottom: 0, top: 2.8 }), [0, 0, 0]);
    expect(volume(m)).toBeCloseTo(ngon(0.175) * 2.8, 5);
    expect(segments(m.edges)).toBe(32 * 2 + 4);
  });
  it('c: 外径 0.1 の 2 区間の配管は区間ごとに端の面を持つ 32 角柱で、継ぎ目を埋めない', () => {
    const m = memberMesh(member('pipe', { axis: [[0, 0, 1], [2, 0, 1], [2, 0, 3]], diameters: [0.1, 0.1] }), [0, 0, 0]);
    expect(volume(m)).toBeCloseTo(ngon(0.05) * 4, 6);
    expect(m.indices.length / 3).toBe(2 * (CYLINDER_SEGMENTS * 2 + (CYLINDER_SEGMENTS - 2) * 2));
    expect(segments(m.edges)).toBe(2 * (32 * 2 + 4));
  });
});

describe('UT-2304 頂点は origin からの相対の float32 で、遠い座標でも形が崩れない', () => {
  it('UT-2301 の c を (1e6, −1e6) 足して置いても頂点の差 1e-4 m 以内・体積の相対誤差 1e-5 以内', () => {
    const openings = [opening('door', 1.2, 0, 0.9, 2.1), opening('window', 3.0, 0.9, 1.2, 1.0)];
    const near = wall(openings);
    const p = near.params as Extract<BimShape, { kind: 'wall' }>['params'];
    const far = member('wall', { ...p, start: [p.start[0] + 1e6, p.start[1] - 1e6], end: [p.end[0] + 1e6, p.end[1] - 1e6] });
    const origin: Vec3Tuple = [1e6 + 4, -1e6, 1];
    const a = memberMesh(near, [0, 0, 0]);
    const b = memberMesh(far, origin);
    expect(b.positions).toBeInstanceOf(Float32Array);
    expect(b.positions.length).toBe(a.positions.length);
    const shift = [origin[0] - 1e6, origin[1] + 1e6, origin[2]];
    let worst = 0;
    for (let i = 0; i < a.positions.length; i++) worst = Math.max(worst, Math.abs(b.positions[i]! + shift[i % 3]! - a.positions[i]!));
    expect(worst).toBeLessThanOrEqual(1e-4);
    expect(Math.abs(volume(b) - volume(a)) / volume(a)).toBeLessThanOrEqual(1e-5);
  });
});

interface ShapeVector {
  readonly name: string;
  readonly member: BimShape;
  readonly expect: { readonly vertices: number; readonly triangles: number; readonly bbox: { readonly min: Vec3Tuple; readonly max: Vec3Tuple }; readonly volume: number };
}

describe('UT-2305 bim-shapes.json の全部の部材で頂点の数・三角形の数・外接箱・体積が期待と一致する(TS の側)', () => {
  it('ベクトルの全件が一致し、5 種類・開口のある壁・角柱と丸柱を含む', () => {
    // 無ければ失敗にする(推論の部品の側と同じファイルを読む。skip にしない)。
    const vectors = JSON.parse(readFileSync(join(process.cwd(), 'inference/tests/vectors/bim-shapes.json'), 'utf8')) as { cases: ShapeVector[] };
    const cases = vectors.cases;
    expect(new Set(cases.map((c) => c.member.kind))).toEqual(new Set(['wall', 'floor', 'ceiling', 'column', 'pipe']));
    expect(cases.some((c) => c.member.kind === 'wall' && c.member.params.openings.length > 0)).toBe(true);
    const shapes = new Set(cases.flatMap((c) => (c.member.kind === 'column' ? [c.member.params.section.shape] : [])));
    expect(shapes).toEqual(new Set(['rect', 'circle']));
    const rel = (a: number, b: number): number => Math.abs(a - b) / Math.max(1e-12, Math.abs(b));
    for (const c of cases) {
      const m = memberMesh(c.member, [0, 0, 0]);
      expect(m.positions.length / 3, c.name).toBe(c.expect.vertices);
      expect(m.indices.length / 3, c.name).toBe(c.expect.triangles);
      const b = bbox(m);
      for (let i = 0; i < 3; i++) {
        expect(Math.abs(b.min[i]! - c.expect.bbox.min[i]!), c.name).toBeLessThanOrEqual(1e-6 * Math.max(1, Math.abs(c.expect.bbox.min[i]!)));
        expect(Math.abs(b.max[i]! - c.expect.bbox.max[i]!), c.name).toBeLessThanOrEqual(1e-6 * Math.max(1, Math.abs(c.expect.bbox.max[i]!)));
      }
      // 頂点は float32 なので、断面の小さい配管で体積の相対誤差が 1e-6 を超える。
      expect(rel(volume(m), c.expect.volume), c.name).toBeLessThanOrEqual(1e-5);
    }
  });
});
