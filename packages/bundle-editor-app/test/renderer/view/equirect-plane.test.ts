// renderer/view/equirect-plane.ts(正距円筒の表示の平面の純関数。詳細設計 §2.18・§4.38・§5.36。test-unit/app-pano-equirect.yml の UT-850〜UT-862・UT-W306)。
import { describe, expect, it } from 'vitest';
import type { Quat } from '@bundle-editor/core/geometry';
import {
  COPY_SHIFTS,
  WHEEL_ZOOM_RATE,
  cameraFrustum,
  centerXOfYaw,
  clampState,
  clampZoom,
  continuousPolylineToPlane,
  dragPlane,
  drawable,
  foldLon,
  foldedCamera,
  formatDeg,
  formatZoom,
  shiftToCenter,
  latLonPolylineToPlane,
  latLonToScreen,
  normalViewFrame,
  planeTicks,
  planeWindow,
  readLevel,
  scaleOf,
  scissorRect,
  screenToLatLon,
  screenToPlane,
  visiblePlaneRegions,
  yawOfCenterX,
  zoomAt,
  type PlaneState,
  type PlaneViewSize,
} from '../../../src/renderer/view/equirect-plane.ts';

const V = (width: number, height: number): PlaneViewSize => ({ width, height });
const S = (xc: number, yc: number, zoom: number): PlaneState => ({ xc, yc, zoom });
/** +z まわり θ° の四元数 [w, x, y, z]。 */
const qz = (deg: number): Quat => [Math.cos((deg * Math.PI) / 360), 0, 0, Math.sin((deg * Math.PI) / 360)];
/** 360 の倍数の差を除いた一致。 */
const congruent = (a: number, b: number): void => {
  const d = ((((a - b) % 360) + 540) % 360) - 180;
  expect(Math.abs(d)).toBeLessThan(1e-9);
};
const close = (a: readonly number[] | null, b: readonly number[]): void => {
  expect(a).not.toBeNull();
  a!.forEach((v, i) => expect(v).toBeCloseTo(b[i] as number, 9));
};
/** 拡大の 1 刻み(ホイールの deltaY −100)。 */
const STEP = -100;

describe('UT-850 画面の px → 平面 → 緯度経度は 1 次の式で写し、窓の外は null、経度は続けた値と畳んだ値を返す', () => {
  it('UT-850 1〜4', () => {
    const a = V(720, 480);
    const s0 = S(0, 0, 1);
    const xy = [[360, 240], [450, 150], [10, 240], [360, 50], [360, 430]].map(([x, y]) => screenToPlane(s0, a, x as number, y as number));
    close(xy[0]!, [0, 0]);
    close(xy[1]!, [45, 45]);
    close(xy[2]!, [-175, 0]);
    expect([xy[3], xy[4]]).toEqual([null, null]);
    close(screenToLatLon(s0, a, 360, 240), [0, 0]);
    close(screenToLatLon(s0, a, 450, 150), [45, -45]);
    close(screenToLatLon(s0, a, 10, 240), [0, 175]);
    // 2. b
    expect(screenToPlane(s0, V(1000, 360), 100, 180)).toBeNull();
    close(screenToPlane(s0, V(1000, 360), 150, 180), [-175, 0]);
    // 3. c は続けた経度と畳んだ経度
    const c = S(350, 0, 1);
    const c1 = screenToLatLon(c, a, 360, 240)!;
    const c2 = screenToLatLon(c, a, 700, 240)!;
    close(screenToPlane(c, a, 700, 240), [520, 0]);
    expect([c1[1], foldLon(c1[1])]).toEqual([-350, 10]);
    expect([c2[1], foldLon(c2[1])]).toEqual([-520, -160]);
    // 4. d
    close(screenToPlane(S(10, 20, 4), a, 400, 160), [15, 30]);
    close(screenToLatLon(S(10, 20, 4), a, 400, 160), [30, -15]);
  });
});

describe('UT-851 緯度経度 → 画面の px は窓の中で中心に最も近い写しを採り、窓の中に写しが無ければ null', () => {
  it('UT-851 1〜3', () => {
    const a = V(720, 480);
    const c = S(350, 0, 1);
    close(latLonToScreen(c, a, 0, 10), [360, 240]);
    close(latLonToScreen(c, a, 45, 100), [180, 150]);
    close(latLonToScreen(c, a, 0, -175), [10, 240]);
    const b = S(0, 0, 4);
    expect(latLonToScreen(b, a, 0, 90)).toBeNull();
    expect(latLonToScreen(b, a, 40, 0)).toBeNull();
    close(latLonToScreen(b, a, 10, -20), [520, 160]);
    const ll = screenToLatLon(c, a, 123, 77)!;
    close(latLonToScreen(c, a, ll[0], ll[1]), [123, 77]);
  });
});

describe('UT-852 倍率は 1〜16 に挟み、ホイールは 1 刻みの比が一定で、カーソルの下の平面の点を動かさない', () => {
  const a = V(720, 480);
  it('UT-852 1. 挟み方', () => {
    expect([0.5, 1, 16, 20].map(clampZoom)).toEqual([1, 1, 16, 16]);
  });
  it('UT-852 2. カーソルの下の点', () => {
    const b0 = S(0, 0, 1);
    const b1 = zoomAt(b0, a, 360, 240, STEP);
    close(screenToPlane(b1, a, 360, 240), [0, 0]);
    expect(b1.zoom).toBeGreaterThan(1);
    const c0 = S(10, 0, 4);
    close(screenToPlane(c0, a, 500, 300), [27.5, -7.5]);
    const c1 = zoomAt(c0, a, 500, 300, STEP);
    close(screenToPlane(c1, a, 500, 300), [27.5, -7.5]);
    const c2 = zoomAt(c1, a, 500, 300, -STEP);
    expect(c2.zoom).toBeCloseTo(4, 9);
    close([c2.xc, c2.yc], [10, 0]);
  });
  it('UT-852 3. 比は一定・上限と下限で止まる', () => {
    const ratios = [1.5, 4, 8].map((z) => zoomAt(S(0, 0, z), a, 360, 240, STEP).zoom / z);
    expect(ratios[0]).toBeGreaterThan(1);
    expect(ratios[1]).toBeCloseTo(ratios[0]!, 12);
    expect(ratios[2]).toBeCloseTo(ratios[0]!, 12);
    expect(ratios[0]).toBeCloseTo(Math.exp(-STEP * WHEEL_ZOOM_RATE), 12);
    expect(zoomAt(S(10, 20, 16), a, 500, 300, STEP)).toEqual(S(10, 20, 16));
    expect(zoomAt(S(10, 0, 1), a, 500, 300, -STEP)).toEqual(S(10, 0, 1));
    const k = ratios[0]!;
    const f0 = S(10, 5, (16 / k + 16) / 2);
    const before = screenToPlane(f0, a, 500, 300)!;
    const f1 = zoomAt(f0, a, 500, 300, STEP);
    expect(f1.zoom).toBe(16);
    close(screenToPlane(f1, a, 500, 300), before);
  });
});

describe('UT-853 Yc は平面の高さがビューの高さ以下なら 0、超えれば上端・下端がビューの内側に入らない範囲に挟み、大きさの変化と縮小で挟み直す', () => {
  it('UT-853 1・2', () => {
    expect(clampState(S(0, 30, 1), V(720, 360)).yc).toBe(0);
    expect([44.9, 45, 50, -50].map((y) => clampState(S(0, y, 2), V(720, 360)).yc)).toEqual([44.9, 45, 45, -45]);
    expect(clampState(S(0, 10, 4 / 3), V(720, 480)).yc).toBe(0);
    expect(clampState(S(0, 20, 1.5), V(720, 480)).yc).toBeCloseTo(10, 9);
    expect(clampState(S(0, 45, 2), V(720, 540)).yc).toBeCloseTo(22.5, 9);
    expect(clampState(S(0, 45, 1), V(720, 360)).yc).toBe(0);
    expect(dragPlane(S(0, 0, 1), 0, 100, V(720, 480)).yc).toBe(0);
  });
});

describe('UT-854 ドラッグは画像をつかむ向きに中心を動かし、Xc は畳まずに続け、描くカメラは R = Xc − (畳んだ Xc) を引いた位置', () => {
  it('UT-854 1〜3', () => {
    const a = V(720, 480);
    expect(dragPlane(S(0, 0, 2), 40, 0, a).xc).toBe(-10);
    expect(dragPlane(S(0, 0, 2), 0, 40, a).yc).toBe(10);
    expect(dragPlane(S(0, 0, 2), 0, 200, a).yc).toBe(30);
    const c1 = dragPlane(S(0, 0, 1), -800, 0, a);
    expect([c1.xc, foldedCamera(c1).r, foldedCamera(c1).x]).toEqual([400, 360, 40]);
    const c2 = dragPlane(S(0, 0, 1), 1100, 0, a);
    expect([c2.xc, foldedCamera(c2).r, foldedCamera(c2).x]).toEqual([-550, -720, 170]);
    expect([180, -180, 179.9, 3610].map((x) => foldedCamera(S(x, 0, 1)).r)).toEqual([360, 0, 0, 3600]);
  });
});

describe('UT-855 窓・scissor・正射影のカメラ・写しのずらし量', () => {
  it('UT-855 1〜4', () => {
    const a = V(720, 480);
    const sa = S(0, 0, 1);
    expect(planeWindow(sa, a)).toEqual({ xMin: -180, xMax: 180, yMin: -90, yMax: 90 });
    expect(scissorRect(sa, a)).toEqual({ x: 0, y: 60, width: 720, height: 360 });
    expect(cameraFrustum(a, scaleOf(sa, a))).toEqual({ left: -180, right: 180, top: 120, bottom: -120 });
    expect({ x: foldedCamera(sa).x, y: foldedCamera(sa).y }).toEqual({ x: 0, y: 0 });
    const b = V(1000, 360);
    expect(planeWindow(sa, b)).toEqual({ xMin: -180, xMax: 180, yMin: -90, yMax: 90 });
    expect(scissorRect(sa, b)).toEqual({ x: 140, y: 0, width: 720, height: 360 });
    expect(cameraFrustum(b, scaleOf(sa, b))).toEqual({ left: -250, right: 250, top: 90, bottom: -90 });
    const sc = S(370, 20, 4);
    expect(planeWindow(sc, a)).toEqual({ xMin: 325, xMax: 415, yMin: -10, yMax: 50 });
    expect(scissorRect(sc, a)).toEqual({ x: 0, y: 0, width: 720, height: 480 });
    expect({ x: foldedCamera(sc).x, y: foldedCamera(sc).y }).toEqual({ x: 10, y: 20 });
    expect(cameraFrustum(a, scaleOf(sc, a))).toEqual({ left: -45, right: 45, top: 30, bottom: -30 });
    expect(new Set(COPY_SHIFTS)).toEqual(new Set([-360, 0, 360]));
  });
});

describe('UT-856 目盛は 45° おきの値と画面の位置を返し、平面の縁がビューの外ならビューの縁へ寄せる', () => {
  it('UT-856 1・2', () => {
    const t = planeTicks(S(10, 0, 2), V(720, 480));
    expect(new Set(t.lon.map((x) => `${x.value},${x.x}`))).toEqual(new Set(['45,140', '0,320', '-45,500', '-90,680']));
    expect(t.top).toBe(0);
    expect(new Set(t.lat.map((x) => `${x.value},${x.y}`))).toEqual(new Set(['45,60', '0,240', '-45,420']));
    expect(t.left).toBe(0);
    expect(planeTicks(S(0, 0, 1), V(1000, 360)).left).toBe(140);
  });
});

describe('UT-857 読む段は段の 1° あたりの画素が s × 画素比 以上になる最も浅い段で、どの段も足りなければ最上段', () => {
  // 720 × 360 で s = 2z。
  const level = (format: 'equirect' | 'cubemap', z: number, ratio = 1): number => readLevel(format, scaleOf(S(0, 0, z), V(720, 360)), ratio, format === 'equirect' ? 128 : 256, 4);
  it('UT-857 1〜3', () => {
    const e = 1 + 1e-9;
    expect([1, 64 / 45, (64 / 45) * e, 128 / 45, (128 / 45) * e, 256 / 45, (256 / 45) * e, 16].map((z) => level('equirect', z))).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    const p = Math.PI / 180;
    expect([128 * p, 128 * p * e, 256 * p, 512 * p, 512 * p * e, 16].map((z) => level('cubemap', z))).toEqual([0, 1, 1, 2, 3, 3]);
    expect(level('equirect', 1, 2)).toBe(1);
  });
});

describe('UT-858 1 倍の正距円筒の表示は、ふつうのビューの大きさでは最上段を読まない', () => {
  it('UT-858 1・2', () => {
    const sizes: [number, number, number][] = [
      [1280, 720, 1],
      [1920, 1080, 1],
      [1920, 1080, 2],
      [2560, 1440, 1],
      [3840, 2160, 1],
    ];
    const at = (format: 'equirect' | 'cubemap') => sizes.map(([w, h, r]) => readLevel(format, scaleOf(S(0, 0, 1), V(w, h)), r, format === 'equirect' ? 128 : 256, 4));
    expect(at('equirect')).toEqual([1, 1, 2, 2, 2]);
    expect(at('cubemap')).toEqual([0, 1, 2, 1, 2]);
    expect([...at('equirect'), ...at('cubemap')]).not.toContain(3);
  });
});

describe('UT-859 見えている区画は外接(±360 の写しを含む)が窓と交わる区画を、外接の中心と窓の中心の近い順に返す', () => {
  /** 順を {} の組で比べる(組の中の順は問わない)。 */
  const groups = (list: number[], sizes: number[]): number[][] => {
    const out: number[][] = [];
    let i = 0;
    for (const n of sizes) {
      out.push(list.slice(i, i + n).sort((a, b) => a - b));
      i += n;
    }
    expect(i).toBe(list.length);
    return out;
  };
  it('UT-859 1〜3', () => {
    const v = V(720, 360);
    expect(new Set(visiblePlaneRegions('equirect', S(0, 0, 1), v))).toEqual(new Set(Array.from({ length: 32 }, (_, m) => m)));
    expect(groups(visiblePlaneRegions('equirect', S(10, 0, 4), v), [2, 2, 2])).toEqual([[12, 20], [11, 19], [13, 21]]);
    expect(groups(visiblePlaneRegions('equirect', S(170, 0, 4), v), [2, 2, 2])).toEqual([[15, 23], [8, 16], [14, 22]]);
    expect(groups(visiblePlaneRegions('cubemap', S(10, 0, 4), v), [2, 2, 2, 2, 2, 2])).toEqual([[3, 5], [1, 7], [2, 4], [0, 6], [26, 28], [24, 30]]);
  });
});

describe('UT-860 折れ線の写しは隣り合う点の経度を短い方の弧で unwrap し、外接の X の中点が [−180, 180) に入るよう寄せる', () => {
  it('UT-860 1・2', () => {
    expect(latLonPolylineToPlane([[0, 160], [0, -170], [10, -170], [10, 160]])).toEqual([[-160, 0], [-190, 0], [-190, 10], [-160, 10]]);
    expect(latLonPolylineToPlane([[0, -100], [0, 100]])).toEqual([[-260, 0], [-100, 0]]);
    expect(continuousPolylineToPlane([[0, 400], [0, 420]])).toEqual([[-40, 0], [-60, 0]]);
    expect(latLonPolylineToPlane([[0, 10], [0, 20], [0, 30]])).toEqual([[-10, 0], [-20, 0], [-30, 0]]);
  });
});

describe('UT-861 通常の表示の枠は画面の 4 辺を分けた方向を局所の緯度経度へ写した折れ線で、地点の四元数を当て、局所の極が視野にあれば平面の上端(下端)まで延ばす', () => {
  const frame = (q: Quat, yaw: number, pitch: number) => continuousPolylineToPlane(normalViewFrame({ yaw, pitch, fovY: 60, aspect: 1, quaternion: q }));
  const unit: Quat = [1, 0, 0, 0];
  const xs = (f: [number, number][]) => f.map((p) => p[0]);
  const ys = (f: [number, number][]) => f.map((p) => p[1]);
  it('UT-861 1. 4 辺の上・X ±30・4 隅', () => {
    const a = frame(unit, 0, 0);
    const t = Math.tan(Math.PI / 6);
    for (const [x, y] of a) {
      // 局所の方向をカメラ(+x 向き)の画面へ戻す: 右は −y、上は +z。
      const lat = (y * Math.PI) / 180;
      const lon = (-x * Math.PI) / 180;
      const d = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
      const u = -d[1]! / d[0]! / t;
      const v = d[2]! / d[0]! / t;
      expect(Math.max(Math.abs(u), Math.abs(v))).toBeCloseTo(1, 9);
    }
    expect(Math.min(...xs(a))).toBeCloseTo(-30, 9);
    expect(Math.max(...xs(a))).toBeCloseTo(30, 9);
    expect(Math.max(...ys(a))).toBeGreaterThanOrEqual(26.5651);
    expect(Math.max(...ys(a))).toBeLessThanOrEqual(30 + 1e-9);
    for (const [cx, cy] of [[30, 26.5651], [-30, 26.5651], [30, -26.5651], [-30, -26.5651]]) {
      expect(a.some(([x, y]) => Math.abs(x - cx!) < 5e-5 && Math.abs(y - cy!) < 5e-5)).toBe(true);
    }
  });
  it('UT-861 2. 四元数と向き', () => {
    const a = frame(unit, 0, 0);
    const b = frame(qz(30), 30, 0);
    b.forEach((p, i) => close(p, a[i]!));
    const c = frame(unit, 30, 0);
    c.forEach((p, i) => close(p, [a[i]![0] - 30, a[i]![1]]));
    const d = frame(unit, 180, 0);
    expect(Math.min(...xs(d))).toBeCloseTo(-210, 9);
    expect(Math.max(...xs(d))).toBeCloseTo(-150, 9);
  });
  it('UT-861 3. 極', () => {
    const up = frame(unit, 0, 80);
    expect(Math.max(...ys(up))).toBe(90);
    expect([up[0]![1], up[up.length - 1]![1]]).toEqual([90, 90]);
    expect(Math.max(...xs(up)) - Math.min(...xs(up))).toBeCloseTo(360, 9);
    const down = frame(unit, 0, -80);
    expect(Math.min(...ys(down))).toBe(-90);
    expect([down[0]![1], down[down.length - 1]![1]]).toEqual([-90, -90]);
    expect(Math.max(...xs(down)) - Math.min(...xs(down))).toBeCloseTo(360, 9);
    const f = frame(unit, 0, 50);
    expect(ys(f).some((y) => Math.abs(y) === 90)).toBe(false);
    expect(Math.max(...xs(f)) - Math.min(...xs(f))).toBeLessThan(360);
  });
});

describe('UT-862 中心の合わせ直しは ψ と地点の四元数から平面の中心の X を求め、その逆で地点を移っても同じ ψ に合わせる', () => {
  it('UT-862 1', () => {
    congruent(centerXOfYaw(50, qz(30)), -20);
    congruent(yawOfCenterX(-20, qz(30)), 50);
    congruent(centerXOfYaw(yawOfCenterX(-20, qz(30)), qz(-40)), -90);
    // d: pitch は水平の向きにだけ関わらない(centerXOfYaw は水平の向きだけを受ける)。
    congruent(centerXOfYaw(50, qz(30)), -20);
  });
});

describe('UT-W306 equirect-plane.ts の残りの枝: ビューの大きさ 0 は s を最小の値に挟んで描かない、窓の横は 180 で止まる', () => {
  it('UT-W306 1・2', () => {
    for (const [w, h] of [[0, 0], [0, 480], [720, 0]] as const) {
      const s = scaleOf(S(0, 0, 1), V(w, h));
      expect(s).toBeGreaterThan(0);
      expect(Number.isFinite(s)).toBe(true);
      expect(drawable(V(w, h))).toBe(false);
    }
    expect(drawable(V(720, 480))).toBe(true);
    const b = V(2000, 360);
    expect(planeWindow(S(0, 0, 2), b)).toMatchObject({ xMin: -180, xMax: 180 });
    expect(scissorRect(S(0, 0, 2), b)).toEqual({ x: 280, y: 0, width: 1440, height: 360 });
  });
});

describe('UT-W309 目盛と読み値の度・倍率の書き方: 正に +、負に −、0 は符号なし、±180 は符号なしの 180°、倍率は小数 1 桁で整数なら小数を付けない', () => {
  it('UT-W309 1・2', () => {
    expect([45, -45, 0, -0, 180, -180, 135].map((v) => formatDeg(v))).toEqual(['+45°', '−45°', '0°', '0°', '180°', '180°', '+135°']);
    expect([-112.44, 8.06, 0.04, -0.04, 179.96, -180].map((v) => formatDeg(v, 1))).toEqual(['−112.4°', '+8.1°', '0.0°', '0.0°', '180.0°', '180.0°']);
    expect([1, 4, 3.99882, 1.5, 16].map(formatZoom)).toEqual(['1', '4', '4', '1.5', '16']);
  });
});

describe('UT-W310 折れ線の写しは空の折れ線を空のまま返す', () => {
  it('UT-W310 1', () => {
    expect(shiftToCenter([])).toEqual([]);
    expect(latLonPolylineToPlane([])).toEqual([]);
    expect(continuousPolylineToPlane([])).toEqual([]);
  });
});
