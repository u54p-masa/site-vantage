// shared/bim-geometry.ts(詳細設計 §18.5.2・§18.5.6)。範囲と部材を直接渡し、期待値は手計算。「遠い座標」は x・y に (1e6, −1e6) を足したもの。
import { describe, expect, it } from 'vitest';
import type { BimShape, ColumnParams, PipeParams, SlabParams, Vec2Tuple, Vec3Tuple, WallParams } from '../../src/shared/bim-api.ts';
import type { AffineMatrix12 } from '../../src/shared/bridge-api.ts';
import { boxFraction, pivotOf, pointInRange, rotateMember, translateMember } from '../../src/shared/bim-geometry.ts';
import type { CropBox } from '../../src/shared/crop.ts';

const FAR: readonly [number, number] = [1e6, -1e6];
const DEG = Math.PI / 180;
const deepFreeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
};

describe('UT-2221 範囲の箱の点の内外は鉛直の軸の周りに回した直方体で、境を含む', () => {
  for (const o of [[0, 0], FAR] as const) {
    it(`近い・遠い座標 (${o[0]}, ${o[1]})`, () => {
      const yaw = 30 * DEG;
      const box: CropBox = { center: [10 + o[0], 20 + o[1], 1], size: [2, 4, 2], yaw };
      const toSite = (l: Vec3Tuple): Vec3Tuple => [box.center[0] + l[0] * Math.cos(yaw) - l[1] * Math.sin(yaw), box.center[1] + l[0] * Math.sin(yaw) + l[1] * Math.cos(yaw), box.center[2] + l[2]];
      const edges: Vec3Tuple[] = [[1, 0, 0], [-1, 0, 0], [0, 2, 0], [0, -2, 0], [0, 0, 1], [0, 0, -1]];
      for (const l of edges) expect(pointInRange(toSite(l), box)).toBe(true);
      expect(pointInRange(toSite([1.0001, 0, 0]), box)).toBe(false);
    });
  }
});

describe('UT-2222 boxFraction はノードの箱をサイトへ移した外接箱と範囲の箱の共通部分の体積の割合', () => {
  const range: CropBox = { center: [5, 5, 5], size: [10, 10, 10], yaw: 0 };
  const box = (a: Vec3Tuple, b: Vec3Tuple) => ({ min: a, max: b });
  it('a 中の箱は 1、b 半分は 0.5、c 外は 0', () => {
    expect(boxFraction(box([2, 2, 2], [4, 4, 4]), range)).toBeCloseTo(1, 12);
    expect(boxFraction(box([9, 0, 0], [11, 2, 2]), range)).toBeCloseTo(0.5, 12);
    expect(boxFraction(box([20, 20, 20], [22, 22, 22]), range)).toBe(0);
  });
  it('d z 軸の周りに 90° 回す行列で移すと b と同じになる箱は 0.5', () => {
    // (x, y) → (−y, x)。データセットの [0,2]×[−11,−9]×[0,2] は [9,11]×[0,2]×[0,2] へ移る。
    const m: AffineMatrix12 = [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
    expect(boxFraction(box([0, -11, 0], [2, -9, 2]), range, m)).toBeCloseTo(0.5, 12);
  });
  it('e yaw 45° の範囲に中心が入る小さな箱は 0 より大きく 1 以下', () => {
    const f = boxFraction(box([4.9, 4.9, 4.9], [5.1, 5.1, 5.1]), { ...range, yaw: 45 * DEG });
    expect(f).toBeGreaterThan(0);
    expect(f).toBeLessThanOrEqual(1);
  });
});

const L: Vec2Tuple[] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];

describe('UT-2223 pivotOf は壁は基準線の中点、床と天井は輪郭の重心、柱は位置、配管は折れ線の外接箱の中心', () => {
  it('a 壁', () => {
    const p = pivotOf({ kind: 'wall', params: { start: [0, 0], end: [4, 2], thickness: 0.2, bottom: 0, top: 3, openings: [] } });
    expect([p[0], p[1]]).toEqual([2, 1]);
  });
  it('b L 字の床は面積の重心(手計算)', () => {
    // [0,4]×[0,1](面積 4、重心 (2, 0.5))と [0,1]×[1,4](面積 3、重心 (0.5, 2.5))の和。
    const p = pivotOf({ kind: 'floor', params: { outline: L, height: 0, thickness: 0.2 } });
    expect(p[0]).toBeCloseTo((4 * 2 + 3 * 0.5) / 7, 12);
    expect(p[1]).toBeCloseTo((4 * 0.5 + 3 * 2.5) / 7, 12);
  });
  it('c 柱は位置', () => {
    const p = pivotOf({ kind: 'column', params: { position: [2, 3], section: { shape: 'circle', diameter: 0.3 }, bottom: 0, top: 3 } });
    expect([p[0], p[1]]).toEqual([2, 3]);
  });
  it('d 配管は折れ線の外接箱の中心(z も)', () => {
    const p = pivotOf({ kind: 'pipe', params: { axis: [[0, 0, 0], [4, 0, 0], [4, 2, 2]], diameters: [0.1, 0.1] } });
    expect(p).toEqual([2, 1, 1]);
  });
});

describe('UT-2224 translateMember・rotateMember は種類ごとに params を動かし、開口の u・v を変えない', () => {
  const opening = { id: '00000000-0000-4000-8000-000000000001', kind: 'door' as const, u: 1, v: 0, width: 0.9, height: 2.1 };
  const shapes = (o: readonly [number, number]): BimShape[] => [
    { kind: 'wall', params: { start: [o[0], o[1]], end: [o[0] + 4, o[1]], thickness: 0.2, bottom: 0, top: 3, openings: [opening] } satisfies WallParams },
    { kind: 'floor', params: { outline: [[o[0], o[1]], [o[0] + 2, o[1]], [o[0] + 2, o[1] + 2], [o[0], o[1] + 2]], height: 0.5, thickness: 0.2 } satisfies SlabParams },
    { kind: 'column', params: { position: [o[0] + 1, o[1] + 1], section: { shape: 'rect', width: 0.4, depth: 0.3, angle: 0 }, bottom: 0, top: 3 } satisfies ColumnParams },
    { kind: 'pipe', params: { axis: [[o[0], o[1], 2], [o[0] + 4, o[1], 2]], diameters: [0.1] } satisfies PipeParams },
  ];
  for (const o of [[0, 0], FAR] as const) {
    it(`a 平行移動 (1, −2, 0.5)(${o[0]}, ${o[1]})`, () => {
      const [w, f, c, p] = shapes(o).map(deepFreeze);
      const d: Vec3Tuple = [1, -2, 0.5];
      const tw = translateMember(w!, d) as WallParams;
      expect(tw.start).toEqual([o[0] + 1, o[1] - 2]);
      expect(tw.end).toEqual([o[0] + 5, o[1] - 2]);
      expect([tw.bottom, tw.top]).toEqual([0.5, 3.5]);
      expect(tw.openings).toEqual([opening]);
      const tf = translateMember(f!, d) as SlabParams;
      expect(tf.outline[2]).toEqual([o[0] + 3, o[1]]);
      expect(tf.height).toBe(1);
      const tc = translateMember(c!, d) as ColumnParams;
      expect(tc.position).toEqual([o[0] + 2, o[1] - 1]);
      expect([tc.bottom, tc.top]).toEqual([0.5, 3.5]);
      const tp = translateMember(p!, d) as PipeParams;
      expect(tp.axis).toEqual([[o[0] + 1, o[1] - 2, 2.5], [o[0] + 5, o[1] - 2, 2.5]]);
    });
    it(`b 90° と 360° の回転(${o[0]}, ${o[1]})`, () => {
      const [w, f, c, p] = shapes(o).map(deepFreeze);
      const before = JSON.stringify([w, f, c, p]);
      // 壁は中点 (o+2, o) の周りに回す。
      const rw = rotateMember(w!, Math.PI / 2) as WallParams;
      expect(rw.start[0]).toBeCloseTo(o[0] + 2, 6);
      expect(rw.start[1]).toBeCloseTo(o[1] - 2, 6);
      expect(rw.end[0]).toBeCloseTo(o[0] + 2, 6);
      expect(rw.end[1]).toBeCloseTo(o[1] + 2, 6);
      expect(rw.openings).toEqual([opening]);
      // 床は重心 (o+1, o+1) の周り。(o, o) は (o+2, o) へ。
      const rf = rotateMember(f!, Math.PI / 2) as SlabParams;
      expect(rf.outline[0]![0]).toBeCloseTo(o[0] + 2, 6);
      expect(rf.outline[0]![1]).toBeCloseTo(o[1], 6);
      const rc = rotateMember(c!, Math.PI / 2) as ColumnParams;
      expect(rc.position[0]).toBeCloseTo(o[0] + 1, 6);
      expect(rc.position[1]).toBeCloseTo(o[1] + 1, 6);
      expect(rc.section.shape === 'rect' && rc.section.angle).toBeCloseTo(Math.PI / 2, 12);
      const rp = rotateMember(p!, Math.PI / 2) as PipeParams;
      expect(rp.axis[0]![0]).toBeCloseTo(o[0] + 2, 6);
      expect(rp.axis[0]![1]).toBeCloseTo(o[1] - 2, 6);
      expect(rp.axis[0]![2]).toBe(2);
      for (const s of [w!, f!, c!, p!]) {
        const full = rotateMember(s, 2 * Math.PI);
        const flat = (v: unknown): number[] => JSON.stringify(v).match(/-?\d+(\.\d+)?(e-?\d+)?/g)!.map(Number);
        const a = flat(full);
        const b = flat(s.params);
        expect(a.length).toBe(b.length);
        a.forEach((x, i) => expect(Math.abs(x - b[i]!)).toBeLessThanOrEqual(1e-9));
      }
      expect(JSON.stringify([w, f, c, p])).toBe(before);
    });
  }
});
