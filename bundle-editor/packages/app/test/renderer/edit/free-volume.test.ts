// 自由のボリュームの置き方と編集(詳細設計 §4.71・§5.54・機能設計 §2.30。単体試験仕様 test-unit/app-free-volume.yml の UT-1810〜UT-1824)。
// 期待は frame.ts を通さず、機能設計 §2.30.2 の式を試験の中で書いた値で持つ。
import { describe, expect, it } from 'vitest';
import type { Vec3, Volume } from '@bundle-editor/core/geometry';
import { dragValueLabel } from '../../../src/renderer/edit/edit-look.ts';
import { clickFreeStep, FLAT_NORMAL, freeDraftFigure, freePlaneOf, MIN_FREE_OFFSET, type FreeDraft, type FreePlacement } from '../../../src/renderer/edit/free-volume.ts';
import { dragHeight, dragVolume, faceW, volumeHandles } from '../../../src/renderer/edit/handles.ts';
import { maskListItems } from '../../../src/renderer/edit/mask-list.ts';
import { finalizeVolume, newVolume } from '../../../src/renderer/edit/mask-ops.ts';
import { verticalPlaneOf, volumeFacing, MIN_VERTICAL_RISE } from '../../../src/renderer/edit/vertical-volume.ts';
import { convexHull, mapVolumeFigures } from '../../../src/renderer/map/map-volumes.ts';
import { cloudPaintKey } from '../../../src/renderer/services/cloud-preview.service.ts';
import { volumeShapeKey } from '../../../src/shared/edit-keys.ts';
import { C, P1, P2, V1 } from './vertical-fixtures.ts';

const near = (a: readonly number[], b: readonly number[], eps = 1e-12): void => {
  expect(a.length).toBe(b.length);
  a.forEach((x, i) => expect(Math.abs(x - (b[i] as number)), `${a.join(',')} ≠ ${b.join(',')}`).toBeLessThanOrEqual(eps));
};
const placed = (r: ReturnType<typeof freePlaneOf>): FreePlacement => {
  if (typeof r === 'string') throw new Error(r);
  return r;
};

// 面の点 (1, 2, 3)・u = X 軸・v = (0, 0.8, 0.6)・法線 (0, −0.6, 0.8) の面の上の 3 点。
const O: Vec3 = [1, 2, 3];
const Q1: Vec3 = [0, 1.6, 2.7];
const Q2: Vec3 = [2, 2.4, 3.3];
const Q3: Vec3 = [1.5, 3.6, 4.2];
const FRONT: Vec3 = [1, -1, 7];
const BACK: Vec3 = [1, 5, -1];

const F1: Volume = { ...V1, id: 'F1', name: 'F1', orientation: 'free', plane: { origin: O, u: [1, 0, 0], w: [0, -0.6, 0.8] }, shape: { type: 'rect', center: [0, 0], width: 2, depth: 1, rotationDeg: 0 }, zBottom: -0.1, zTop: 0.1 };

describe('UT-1810 freePlaneOf は 3 点の面の軸を右手系で求め、カメラの側を手前にする', () => {
  it('UT-1810 1. カメラが法線の側', () => {
    const p = placed(freePlaneOf(Q1, Q2, Q3, FRONT));
    near(p.plane.origin, O);
    near(p.plane.w, [0, -0.6, 0.8]);
    near(p.plane.u, [1, 0, 0]);
  });
  it('UT-1810 2. カメラが逆の側は符号を変え、u も z × n で決まる', () => {
    const p = placed(freePlaneOf(Q1, Q2, Q3, BACK));
    near(p.plane.w, [0, 0.6, -0.8]);
    near(p.plane.u, [-1, 0, 0]);
  });
  it('UT-1810 3. カメラがちょうど面の上なら符号を変えない', () => {
    near(placed(freePlaneOf(Q1, Q2, Q3, O)).plane.w, [0, -0.6, 0.8]);
    near(placed(freePlaneOf(Q2, Q1, Q3, O)).plane.w, [0, 0.6, -0.8]);
  });
});

describe('UT-1811 垂直の面の軸と矩形の大きさは垂直の置き方と一致する', () => {
  it('UT-1811 1', () => {
    const v = verticalPlaneOf(P1, P2, C);
    if (typeof v === 'string') throw new Error(v);
    // P1・P2 と同じ鉛直の面の上の 3 点目。
    const f = placed(freePlaneOf(P1, P2, [0, 0, 2], C));
    near(f.plane.u, [1, 0, 0]);
    near(f.plane.w, [0, -1, 0]);
    near(f.plane.origin, [v.plane.origin[0], v.plane.origin[1], (P1[2] + P2[2]) / 2]);
    expect([f.shape.width, f.shape.depth, f.shape.rotationDeg]).toEqual([v.shape.width, v.shape.depth, 0]);
    expect([f.zBottom, f.zTop]).toEqual([v.zBottom, v.zTop]);
  });
});

describe('UT-1812 ほぼ水平の面は u をサイトの X 軸の射影にする', () => {
  it('UT-1812 1・2. 水平の面のカメラの上下', () => {
    const up = placed(freePlaneOf([0, 0, 0], [2, 1, 0], [0, 1, 0], [0, 0, 5]));
    near(up.plane.w, [0, 0, 1]);
    near(up.plane.u, [1, 0, 0]);
    expect([up.shape.width, up.shape.depth]).toEqual([2, 1]);
    const down = placed(freePlaneOf([0, 0, 0], [2, 1, 0], [0, 1, 0], [0, 0, -5]));
    near(down.plane.w, [0, 0, -1]);
    near(down.plane.u, [1, 0, 0]);
  });
  it('UT-1812 3. FLAT_NORMAL の手前は射影で、u は法線と直交する単位ベクトル', () => {
    const s = FLAT_NORMAL / 2;
    // 法線が X 軸の方へわずかに傾いた面。
    const p = placed(freePlaneOf([0, 0, 0], [1, 1, 0], [1, 0, -s], [0, 0, 5]));
    const [u, w] = [p.plane.u, p.plane.w];
    expect(Math.hypot(w[0], w[1])).toBeLessThan(FLAT_NORMAL);
    near([Math.hypot(...u), u[0] * w[0] + u[1] * w[1] + u[2] * w[2]], [1, 0]);
    expect(u[0]).toBeGreaterThan(0.99);
  });
});

describe('UT-1813 矩形は P1・P2 の (u, v) の外接矩形で、P3 は範囲に影響しない', () => {
  it('UT-1813 1・2', () => {
    const a = placed(freePlaneOf(Q1, Q2, Q3, FRONT));
    near(a.shape.center as readonly number[], [0, 0]);
    near([a.shape.width, a.shape.depth], [2, 1]);
    expect([a.shape.rotationDeg, a.zBottom, a.zTop]).toEqual([0, -0.1, 0.1]);
    // 同じ面の別の 3 点目。
    const b = placed(freePlaneOf(Q1, Q2, [-4, 0.8, 2.1], FRONT));
    near([b.shape.width, b.shape.depth], [2, 1]);
    near(b.plane.origin, O);
  });
});

describe('UT-1814 受け付けない形は理由を返す', () => {
  const cases: readonly (readonly [string, Vec3, Vec3, Vec3, 'freeCollinear' | 'freeSmall'])[] = [
    ['対角が短い', [0, 0, 0], [0.04, 0, 0], [0, 1, 0], 'freeSmall'],
    ['一直線', [0, 0, 0], [1, 1, 1], [2, 2, 2], 'freeCollinear'],
    ['直線から下限未満', [0, 0, 0], [1, 0, 1], [0, MIN_FREE_OFFSET / 2, 0], 'freeCollinear'],
    ['幅が小さい(対角が v に沿う)', [0, 0, 0], [0, 0, 1], [1, 0, 0.5], 'freeSmall'],
    ['奥行きが小さい(対角が u に沿う)', [0, 0, 1], [1, 0, 1], [0, 0, 2], 'freeSmall'],
  ];
  for (const [name, p1, p2, p3, reason] of cases) {
    it(`UT-1814 ${name}`, () => {
      expect(freePlaneOf(p1, p2, p3, [0, -5, 0])).toBe(reason);
    });
  }
  it('UT-1814 下限ちょうどは受け付ける', () => {
    const r = freePlaneOf([0, 0, 0], [MIN_VERTICAL_RISE, 0, MIN_VERTICAL_RISE], [0, 0, 1], [0, -5, 0]);
    expect(typeof r).toBe('object');
  });
});

describe('UT-1815 clickFreeStep は 3 点の段階を進め、理由つきで同じ段階に留まる', () => {
  const d1: FreeDraft = { kind: 'free', points: [Q1], current: Q1 };
  const d2: FreeDraft = { kind: 'free', points: [Q1, Q2], current: Q2 };
  it('UT-1815 1. P1', () => {
    expect(clickFreeStep(null, null, FRONT)).toEqual({ kind: 'draft', draft: null, reason: 'noPoint' });
    expect(clickFreeStep(null, Q1, FRONT)).toEqual({ kind: 'draft', draft: d1, reason: null });
  });
  it('UT-1815 2. P2', () => {
    expect(clickFreeStep(d1, null, FRONT)).toEqual({ kind: 'draft', draft: d1, reason: 'noPoint' });
    expect(clickFreeStep(d1, [Q1[0] + 0.01, Q1[1], Q1[2]], FRONT)).toEqual({ kind: 'draft', draft: d1, reason: 'freeSmall' });
    expect(clickFreeStep(d1, Q2, FRONT)).toEqual({ kind: 'draft', draft: d2, reason: null });
  });
  it('UT-1815 3. P3', () => {
    expect(clickFreeStep(d2, null, FRONT)).toEqual({ kind: 'draft', draft: d2, reason: 'noPoint' });
    expect(clickFreeStep(d2, O, FRONT)).toEqual({ kind: 'draft', draft: d2, reason: 'freeCollinear' });
    expect(clickFreeStep(d2, Q3, FRONT)).toEqual({ kind: 'placed', placement: freePlaneOf(Q1, Q2, Q3, FRONT) });
  });
});

describe('UT-1816 freeDraftFigure は段階に応じた破線を返す', () => {
  const d1: FreeDraft = { kind: 'free', points: [Q1], current: null };
  const d2: FreeDraft = { kind: 'free', points: [Q1, Q2], current: null };
  it('UT-1816 1. P1 の後', () => {
    expect(freeDraftFigure(d1, null, FRONT)).toEqual({ points: [Q1], closable: null, solid: [], dashed: [], invalid: false });
    expect(freeDraftFigure(d1, Q2, FRONT)).toEqual({ points: [Q1], closable: null, solid: [], dashed: [[Q1, Q2]], invalid: false });
  });
  it('UT-1816 2. P2 の後', () => {
    expect(freeDraftFigure(d2, null, FRONT)).toEqual({ points: [Q1, Q2], closable: null, solid: [], dashed: [[Q1, Q2]], invalid: false });
    expect(freeDraftFigure(d2, O, FRONT)).toEqual({ points: [Q1, Q2], closable: null, solid: [], dashed: [[Q1, Q2, O]], invalid: true });
    const f = freeDraftFigure(d2, Q3, FRONT);
    expect(f.invalid).toBe(false);
    const ring = f.dashed[0] as readonly Vec3[];
    expect(ring).toHaveLength(5);
    near(ring[0] as Vec3, Q1, 1e-9);
    near(ring[1] as Vec3, [2, 1.6, 2.7], 1e-9);
    near(ring[2] as Vec3, Q2, 1e-9);
    near(ring[3] as Vec3, [0, 2.4, 3.3], 1e-9);
    expect(ring[4]).toEqual(ring[0]);
  });
});

describe('UT-1817 newVolume・finalizeVolume は自由の面を向きつきで書き、origin だけ丸める', () => {
  it('UT-1817 1・2', () => {
    const u: Vec3 = [1 / Math.SQRT2, 1 / Math.SQRT2, 0];
    const w: Vec3 = [0.5, -0.5, 1 / Math.SQRT2];
    const v = newVolume({ id: 'x', name: 'x', shape: F1.shape, plane: { origin: [1.23456, 2.00049, -3.00051], u, w } });
    expect(Object.keys(v).slice(0, 4)).toEqual(['id', 'name', 'orientation', 'plane']);
    expect([v.orientation, v.plane, v.zBottom, v.zTop]).toEqual(['free', { origin: [1.235, 2, -3.001], u, w }, -0.1, 0.1]);
    expect(finalizeVolume(v).plane).toEqual(v.plane);
  });
});

describe('UT-1818 ハンドルは垂直と同じ並びで回転を持たず、厚みの向きは法線', () => {
  it('UT-1818 1〜3', () => {
    const handles = volumeHandles(F1);
    expect(handles.map((h) => (h.handle.kind === 'height' ? h.handle.which : h.handle.kind))).toEqual(['corner', 'corner', 'corner', 'corner', 'edge', 'edge', 'edge', 'edge', 'top', 'bottom']);
    expect(faceW(F1)).toBe(0.1);
    expect(handles[8]?.axis).toEqual([0, -0.6, 0.8]);
    near(handles[8]?.position as Vec3, [1, 2 - 0.06, 3 + 0.08]);
    near(handles[0]?.position as Vec3, [0, 2 - 0.4 - 0.06, 3 - 0.3 + 0.08]);
    const poly = volumeHandles({ ...F1, shape: { type: 'polygon', points: [[0, 0], [1, 0], [0, 1]] } });
    expect(poly.map((h) => h.handle.kind)).toEqual(['vertex', 'vertex', 'vertex', 'midpoint', 'midpoint', 'midpoint', 'height', 'height']);
  });
});

describe('UT-1819 角・本体・厚みのドラッグは局所座標で動き、面を変えない', () => {
  it('UT-1819 1〜3', () => {
    const corner = dragVolume({ volume: F1, handle: { kind: 'corner', index: 2 }, start: [1, 0.5], current: [2, 1] });
    expect([corner.shape, corner.plane]).toEqual([{ type: 'rect', center: [0.5, 0.25], width: 3, depth: 1.5, rotationDeg: 0 }, F1.plane]);
    const body = dragVolume({ volume: F1, handle: { kind: 'body' }, start: [0, 0], current: [0.5, -0.25] });
    expect(body.shape).toEqual({ type: 'rect', center: [0.5, -0.25], width: 2, depth: 1, rotationDeg: 0 });
    const h = dragHeight(F1, 'top', [0, 0], [1, 0, 0.5], [-1, 0, 0]);
    expect([h?.zTop, h?.zBottom, h?.plane]).toEqual([0.5, -0.1, F1.plane]);
  });
});

describe('UT-1820 volumeFacing は自由で −w を返す', () => {
  it('UT-1820 1', () => {
    expect(volumeFacing(F1)).toEqual([0, 0.6, -0.8]);
    expect(volumeFacing({ ...F1, orientation: 'horizontal' })).toBeNull();
  });
});

describe('UT-1821 2D 地図は柱の頂点の水平への写しの凸包を出す', () => {
  it('UT-1821 1・2', () => {
    expect(convexHull([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2], [1, 0]])).toEqual([[0, 0], [2, 0], [2, 2], [0, 2]]);
    const [fig] = mapVolumeFigures([F1], null, 'F1');
    if (fig?.kind !== 'outline') throw new Error('outline');
    expect(fig.selected).toBe(true);
    expect(fig.points).toHaveLength(4);
    near(fig.points[0] as readonly number[], [0, 2 - 0.4 - 0.06]);
    near(fig.points[2] as readonly number[], [2, 2 + 0.4 + 0.06]);
  });
});

describe('UT-1822 値の札は厚みを出し、回転は出さない', () => {
  it('UT-1822 1', () => {
    expect(dragValueLabel({ handle: { kind: 'height', which: 'top' }, current: F1 })).toEqual({ key: 'edit.dragThickness', params: { front: '0.100', back: '0.100' } });
    expect(dragValueLabel({ handle: { kind: 'rotate' }, current: F1 })).toBeNull();
    expect(dragValueLabel({ handle: { kind: 'body' }, current: F1 })).toBeNull();
  });
});

describe('UT-1823 鍵は自由の面の値を含み、水平・垂直の鍵は変わらない', () => {
  const occ = undefined;
  it('UT-1823 1. volumeShapeKey', () => {
    const key = JSON.parse(volumeShapeKey(F1, occ)) as unknown[];
    expect(key[key.length - 1]).toEqual(['free', 1, 2, 3, 1, 0, 0, 0, -0.6, 0.8]);
    expect(volumeShapeKey({ ...F1, plane: { origin: O, u: [1, 0, 0], w: [0, -0.8, 0.6] } }, occ)).not.toBe(volumeShapeKey(F1, occ));
    const vertical = JSON.parse(volumeShapeKey(V1, occ)) as unknown[];
    expect(vertical[vertical.length - 1]).toEqual(['vertical', 2, 1, 90]);
  });
  it('UT-1823 2. cloudPaintKey', () => {
    const pc = { pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' } } as const;
    const key = JSON.parse(cloudPaintKey(F1, pc)) as unknown[];
    expect(key[3]).toBe('free');
    expect(key[4]).toEqual([1, 2, 3, 1, 0, 0, 0, -0.6, 0.8]);
    expect((JSON.parse(cloudPaintKey(V1, pc)) as unknown[])[4]).toEqual([2, 1, 90]);
  });
});

describe('UT-1824 一覧は向き free を渡す', () => {
  it('UT-1824 1', () => {
    const value = { version: 3, source: { fileName: 's', size: 1, serial: '1' }, volumes: [F1], masks2d: [], export: {} };
    const items = maskListItems(value as never, new Map(), null as never, 'unavailable' as never, (k) => k);
    expect(items.map((i) => [i.id, i.kind, i.orientation])).toEqual([['F1', 'volume', 'free']]);
  });
});
