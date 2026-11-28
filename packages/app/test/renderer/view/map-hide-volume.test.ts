// map-hide-volume.ts(詳細設計 §62.27・§71.3。単体試験仕様 test-unit/hide-volume-9.yml の UT-8821〜UT-8826、test-unit/map-gizmo.yml の UT-9188・UT-9189)。
// 写しは 1 m = 40 px で y を反す(地図と同じく y が下向き)素朴な写像を渡す。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type HideSession, type HideSessionShape, hideBoxCenter, hideModelOrigin, selectVertex, setMode, setSpace, startCreateSession, toPolygon, withShape } from '../../../src/renderer/view/hide-volume-session.ts';
import {
  MAP_HIDE_ROTATE_OFFSET_PX,
  convexHull,
  exceedsMapHideMove,
  isLevelHide,
  isMapHideClick,
  layoutMapHide,
  mapGizmoMovedHide,
  mapGizmoTurnedHide,
  mapHandleDrag,
  mapHideGizmoSpec,
  mapHideOutline,
  mapMovedHide,
  mapRotatedHide,
  pickMapHide,
} from '../../../src/renderer/view/map-hide-volume.ts';

const toScreen = (x: number, y: number): readonly [number, number] => [100 + x * 40, 100 - y * 40];
const rect = (): HideSession => startCreateSession('N', [0, 0, 0]);
const tilted = (s: HideSession, deg: Vec3): HideSession => withShape(s, { ...s.shape!, orientationDeg: deg });
const close = (a: readonly number[], b: readonly number[], d = 6): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, d));

describe('UT-8821 輪郭: 水平は底面の頂点を写し、垂直・傾けた形は全部の頂点の凸包', () => {
  it('a. 水平(Z の角だけ)は 4 隅、X か Y の角があれば水平でない', () => {
    const s = rect();
    expect(isLevelHide(s.shape!)).toBe(true);
    expect(isLevelHide({ orientationDeg: [0, 0, 30] })).toBe(true);
    expect(isLevelHide({ orientationDeg: [90, 0, 0] })).toBe(false);
    expect(isLevelHide({ orientationDeg: [0, -0, 0] })).toBe(true);
    const o = mapHideOutline(s.shape!);
    expect(o.level).toBe(true);
    expect(o.points).toEqual([
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]);
  });
  it('b. X の軸のまわりに 90° 立てた 2 m × 2 m・高さ 1 m は 2 m × 1 m の帯(凸包の 4 点)', () => {
    const o = mapHideOutline(tilted(rect(), [90, 0, 0]).shape!);
    expect(o.level).toBe(false);
    expect(o.points).toHaveLength(4);
    const xs = o.points.map((p) => p[0]);
    const ys = o.points.map((p) => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2, 9);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(1, 9);
  });
  it('c. 凸包は同じ点と一直線の点を除き、2 点以下はそのまま', () => {
    expect(convexHull([[0, 0], [0, 0]])).toEqual([[0, 0]]);
    expect(convexHull([[0, 0], [1, 0], [2, 0]])).toEqual([[0, 0], [2, 0]]);
    expect(convexHull([[0, 0], [2, 0], [2, 2], [0, 2], [1, 1], [1, 0]])).toEqual([[0, 0], [2, 0], [2, 2], [0, 2]]);
  });
});

describe('UT-8822 置き方: 形状編集で水平なら隅・頂点と中点、回転の取っ手は付け根から 30 px、ほかのモードは輪郭だけ', () => {
  it('a. 置く前とセッションが無いときは null', () => {
    expect(layoutMapHide(null, toScreen)).toBeNull();
    expect(layoutMapHide(startCreateSession('N', null), toScreen)).toBeNull();
  });
  it('b. 矩形は隅 4 つ、取っ手は +Y の辺の中点 (100, 60) から画面の上へ 30 px', () => {
    const l = layoutMapHide(rect(), toScreen)!;
    expect(l.handles.map((h) => [h.kind, h.index])).toEqual([['corner', 0], ['corner', 1], ['corner', 2], ['corner', 3]]);
    close(l.rotate!.base, [100, 60]);
    close(l.rotate!.grip, [100, 60 - MAP_HIDE_ROTATE_OFFSET_PX]);
    expect(l.center).toEqual([0, 0]);
  });
  it('c. 多角形は中点(先に描く)と頂点、選んだ頂点に印、Z の角 90° なら取っ手は −X の側', () => {
    const s = selectVertex(toPolygon(rect()), 2);
    const l = layoutMapHide(s, toScreen)!;
    expect(l.handles.filter((h) => h.kind === 'mid')).toHaveLength(4);
    expect(l.handles.slice(0, 4).every((h) => h.kind === 'mid')).toBe(true);
    expect(l.handles.filter((h) => h.selected).map((h) => h.index)).toEqual([2]);
    const r = layoutMapHide(tilted(rect(), [0, 0, 90]), toScreen)!;
    close(r.rotate!.base, [60, 100]);
    close(r.rotate!.grip, [30, 100]);
  });
  it('d. 移動・回転・再配置・属性編集のモードは輪郭だけ(ハンドルと取っ手なし)', () => {
    for (const m of ['move', 'rotate', 'relocate', 'attributes'] as const) {
      const l = layoutMapHide(setMode(rect(), m), toScreen)!;
      expect(l.outline).toHaveLength(4);
      expect(l.handles).toEqual([]);
      expect(l.rotate).toBeNull();
    }
  });
  it('e. 垂直・傾けた形はハンドルなしで取っ手だけ。+Y がほぼ鉛直なら +Z を上から見た向き', () => {
    const l = layoutMapHide(tilted(rect(), [90, 0, 0]), toScreen)!;
    expect(l.level).toBe(false);
    expect(l.handles).toEqual([]);
    // X まわり 90° で局所 +Y は鉛直、+Z はサイトの −Y。厚みの側(−Y)の端 = 箱の中心から 1 m。
    const c = hideBoxCenter(tilted(rect(), [90, 0, 0]).shape!).site;
    close(l.center, [c[0], c[1]]);
    expect(l.rotate!.grip[1]).toBeGreaterThan(l.rotate!.base[1]);
  });
});

describe('UT-8823 当たりの順: 回転の取っ手 → 隅・頂点 → 中点 → 内側(線の上 1 px を含む)→ null', () => {
  it('a. 矩形', () => {
    const l = layoutMapHide(rect(), toScreen)!;
    expect(pickMapHide(l, 100, 30)).toEqual({ kind: 'rotate' });
    expect(pickMapHide(l, 100, 42)).toEqual({ kind: 'rotate' });
    expect(pickMapHide(l, 151, 59)).toEqual({ kind: 'corner', index: 2 });
    expect(pickMapHide(l, 100, 100)).toEqual({ kind: 'inside' });
    expect(pickMapHide(l, 100, 140.9)).toEqual({ kind: 'inside' });
    expect(pickMapHide(l, 100, 200)).toBeNull();
    expect(pickMapHide(null, 100, 100)).toBeNull();
  });
  it('b. 多角形は頂点を中点より先に取り、中点は 12 px', () => {
    const l = layoutMapHide(toPolygon(rect()), toScreen)!;
    expect(pickMapHide(l, 100, 152)).toEqual({ kind: 'mid', index: 0 });
    expect(pickMapHide(l, 68, 140)).toEqual({ kind: 'vertex', index: 0 });
  });
  it('c. 形状編集でない(取っ手が無い)ときは内側も当たりにしない', () => {
    expect(pickMapHide(layoutMapHide(setMode(rect(), 'move'), toScreen), 100, 100)).toBeNull();
  });
});

describe('UT-8824 ドラッグの形: 隅は向かいを固定、頂点は判定、中点は足し、移動はサイトの差、回転は +Z まわり', () => {
  const shape = (): HideSessionShape => rect().shape!;
  it('a. 隅 2 を (2, 3) へ動かすと向かいの (−1, −1) を固定して 3 m × 4 m', () => {
    const r = mapHandleDrag(shape(), { kind: 'corner', index: 2 }, [2, 3]);
    if (typeof r === 'string') throw new Error(r);
    expect(r.shape.vertices).toEqual([[-1, -1], [2, -1], [2, 3], [-1, 3]]);
    expect(r.shape.top).toBe(shape().top);
  });
  it('b. 向きを持つ形は局所へ戻してから動かす', () => {
    const s = withShape(rect(), { ...shape(), origin: [10, 20, 0], orientationDeg: [0, 0, 90] });
    const r = mapHandleDrag(s.shape!, { kind: 'corner', index: 2 }, [10 - 2, 20 + 2]);
    if (typeof r === 'string') throw new Error(r);
    close(r.shape.vertices[2]!, [2, 2]);
  });
  it('c. 多角形の頂点は自己交差を拒み、中点は頂点を足して番号を返す', () => {
    const p = toPolygon(rect()).shape!;
    expect(mapHandleDrag(p, { kind: 'vertex', index: 0 }, [2, 0])).toBe('intersect');
    const r = mapHandleDrag(p, { kind: 'mid', index: 0 }, [0, -2]);
    if (typeof r === 'string') throw new Error(r);
    expect(r.inserted).toBe(1);
    expect(r.shape.vertices).toHaveLength(5);
  });
  it('d. 移動は (to − from) を 0.001 m に丸めて基準の点に足し、高さは変えない', () => {
    const m = mapMovedHide(shape(), [0, 0], [1.23456, -0.5]);
    expect(m.origin).toEqual([1.235, -0.5, 0]);
    expect([m.bottom, m.top]).toEqual([shape().bottom, shape().top]);
  });
  it('e. 回転は中心から見た方位の差を 0.1° に丸めて +Z まわり、中心から 1 mm 未満は null', () => {
    const r = mapRotatedHide(shape(), [0, 0], [1, 0], [Math.cos(0.5236), Math.sin(0.5236)])!;
    expect(r.orientationDeg[2]).toBeCloseTo(30, 6);
    expect(mapRotatedHide(shape(), [0, 0], [0.0001, 0], [1, 1])).toBeNull();
  });
});

describe('UT-8825 内側の押下: 5 px を超えて移動、超えずに 1 秒未満で離せばクリック', () => {
  it('しきい値', () => {
    expect(exceedsMapHideMove([0, 0], [3, 4])).toBe(false);
    expect(exceedsMapHideMove([0, 0], [3, 4.1])).toBe(true);
    expect(isMapHideClick([0, 0], [3, 4], 999)).toBe(true);
    expect(isMapHideClick([0, 0], [3, 4], 1000)).toBe(false);
    expect(isMapHideClick([0, 0], [6, 0], 10)).toBe(false);
  });
});

// ---- 移動・回転のモードの地図のギズモ(詳細設計 §71.3。単体試験仕様 test-unit/map-gizmo.yml の UT-9188・UT-9189)----

describe('UT-9188 ギズモの置き方: 移動はモデル原点に矢印と(設定 ON なら)円弧、回転は箱の中心に円弧だけ、軸は座標系に従う', () => {
  it('a. セッションが無い・置く前・形状編集・再配置・属性編集は null', () => {
    expect(mapHideGizmoSpec(null, true)).toBeNull();
    expect(mapHideGizmoSpec(setMode(startCreateSession('N', null), 'move'), true)).toBeNull();
    expect(mapHideGizmoSpec(rect(), true)).toBeNull();
    for (const m of ['relocate', 'attributes'] as const) expect(mapHideGizmoSpec(setMode(rect(), m), true)).toBeNull();
  });
  it('b. 移動: 原点はモデル原点の x・y、translate は真、rotate は設定のまま', () => {
    const s = withShape(setMode(rect(), 'move'), { ...rect().shape!, origin: [3, 4, 1] });
    const on = mapHideGizmoSpec(s, true)!;
    const o = hideModelOrigin(s.shape!).site;
    expect(on.origin).toEqual([o[0], o[1]]);
    expect(on.translate).toBe(true);
    expect(on.rotate).toBe(true);
    expect(mapHideGizmoSpec(s, false)!.rotate).toBe(false);
  });
  it('c. 回転: 原点は箱の中心の x・y で円弧だけ(設定 OFF でも)', () => {
    const s = setMode(tilted(rect(), [90, 0, 0]), 'rotate');
    const g = mapHideGizmoSpec(s, false)!;
    const c = hideBoxCenter(s.shape!).site;
    close(g.origin, [c[0], c[1]]);
    expect(g.translate).toBe(false);
    expect(g.rotate).toBe(true);
  });
  it('d. OBJECT 座標は向きの X・Y を上から見た向き(立てた軸は null)、サイト座標はサイトの軸', () => {
    const z30 = setMode(tilted(rect(), [0, 0, 30]), 'move');
    const a = mapHideGizmoSpec(z30, true)!.axes;
    close(a.x!, [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)]);
    close(a.y!, [-Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)]);
    expect(mapHideGizmoSpec(setSpace(z30, 'site'), true)!.axes).toEqual({ x: [1, 0], y: [0, 1] });
    const up = mapHideGizmoSpec(setMode(tilted(rect(), [90, 0, 0]), 'move'), true)!.axes;
    close(up.x!, [1, 0]);
    expect(up.y).toBeNull();
  });
});

describe('UT-9189 ギズモのドラッグの形: 矢印は軸へ射影した水平の差だけ 0.001 m に丸めて動かし、円弧はサイトの +Z まわりに 0.1° に丸めて回す', () => {
  const start = rect().shape!;
  it('a. 斜めの軸の矢印は射影した差だけ動き、高さ・向き・局所の形は変わらない', () => {
    const next = mapGizmoMovedHide(start, [Math.SQRT1_2, Math.SQRT1_2], [0, 0], [2, 0.00041]);
    close(next.origin, [1, 1, 0], 3);
    expect(next.vertices).toEqual(start.vertices);
    expect(next.orientationDeg).toEqual(start.orientationDeg);
    expect(mapGizmoMovedHide(start, [1, 0], [0, 0], [0.12345, 9]).origin).toEqual([0.123, 0, 0]);
  });
  it('b. 円弧は原点から見た方位の差を 0.1° に丸め、箱の中心のまわりに回す。中心に重なれば null', () => {
    const turned = mapGizmoTurnedHide(start, [0, 0], [1, 0], [Math.cos(0.5236), Math.sin(0.5236)])!;
    expect(turned.orientationDeg[2]).toBeCloseTo(30, 9);
    close(hideBoxCenter(turned).site, hideBoxCenter(start).site, 9);
    expect(mapGizmoTurnedHide(start, [0, 0], [0, 0], [1, 0])).toBeNull();
  });
});
