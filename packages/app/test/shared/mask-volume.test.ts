// マスクの区画の形の換算(詳細設計 §73.1。単体試験仕様 test-unit/mask.yml の UT-9373〜UT-9383、mask-3.yml の UT-9498)。正解の隅は core の volumeCorners。
import { describe, expect, it } from 'vitest';
import { validateProject } from '../../../core/src/project/schema.ts';
import { newVolumeProcesses, volumeCorners, type Volume } from '../../src/shared/be-core.ts';
import { isHideLocalRect } from '../../src/shared/hide-volume.ts';
import { canonicalHideOrientation, hideLocalToSite, hideOrientationMatrix } from '../../src/shared/hide-volume-pose.ts';
import { applyMaskShape, maskEditTarget, maskShapeOf, newMaskVolume, sameMaskShape, type MaskShape } from '../../src/shared/mask-volume.ts';
import type { Vec3 } from '../../src/shared/node-box.ts';
import { startEditSession, toSavedVolume } from '../../src/renderer/view/hide-volume-session.ts';

const SOURCE = { fileName: 'site.bundle', size: 1, serial: 's' };
const PROCESSES = { pointCloud: { method: 'cut' as const }, panorama: { method: 'gaussian' as const, strengthDeg: 1, 'x-keep': { keep: true } } };

/** 自由の見本の軸: 姿勢 [25, −35, 60] の行列の 1 列目と 3 列目(1e-4° の格子の上の角なので、寄せても向きが変わらない)。 */
const FREE_R = hideOrientationMatrix([25, -35, 60]);
const FREE_U: Vec3 = [FREE_R[0], FREE_R[3], FREE_R[6]];
const FREE_W: Vec3 = [FREE_R[2], FREE_R[5], FREE_R[8]];

const SAMPLES: Readonly<Record<'hRect' | 'hPolygon' | 'vertical' | 'free', Volume>> = {
  hRect: {
    id: 'h-rect',
    name: '水平の矩形',
    'x-note': { note: 1 },
    shape: { type: 'rect', center: [10.5, -3.25], width: 2, depth: 1.5, rotationDeg: 30, 'x-tag': 't' },
    zBottom: 0.25,
    zTop: 2.5,
    ...PROCESSES,
  },
  hPolygon: {
    id: 'h-poly',
    name: '水平の多角形',
    'x-note': { note: 2 },
    orientation: 'horizontal',
    shape: { type: 'polygon', points: [[0.1234567, 0], [4, 0], [5, 2], [2, 4], [-1, 2]], 'x-tag': 't' },
    zBottom: -1.0000004,
    zTop: 1.5,
    ...PROCESSES,
  },
  vertical: {
    id: 'vert',
    name: '垂直',
    'x-note': { note: 3 },
    orientation: 'vertical',
    plane: { origin: [3.0000007, 4], headingDeg: 40 },
    shape: { type: 'rect', center: [1, 1.5], width: 2, depth: 1, rotationDeg: 0, 'x-tag': 't' },
    zBottom: -0.1,
    zTop: 0.2,
    ...PROCESSES,
  },
  free: {
    id: 'free',
    name: '自由',
    'x-note': { note: 4 },
    orientation: 'free',
    plane: { origin: [1.2345678, 2, 3], u: FREE_U, w: FREE_W },
    shape: { type: 'polygon', points: [[0, 0], [2, 0], [2.5, 1], [1, 2], [-0.5, 1]], 'x-tag': 't' },
    zBottom: 0,
    zTop: 0.3,
    ...PROCESSES,
  },
};
const ALL = Object.entries(SAMPLES);

const corners = (v: Volume): Vec3[] => volumeCorners(v);
const shapeCorners = (s: MaskShape): Vec3[] => s.vertices.flatMap(([x, y]) => [hideLocalToSite(s, [x, y, s.bottom]), hideLocalToSite(s, [x, y, s.top])]);
const shapeOf = (v: Volume): MaskShape => {
  const s = maskShapeOf(v);
  if (s === null) throw new Error(`読めない: ${v.id}`);
  return s;
};
/** 2 つの点の列が同じ並びで、どの成分も tol 以内。 */
function expectClose(a: readonly Vec3[], b: readonly Vec3[], tol: number, label: string): void {
  expect(a.length, label).toBe(b.length);
  for (const [i, p] of a.entries()) for (let k = 0; k < 3; k++) expect(Math.abs(p[k]! - b[i]![k]!), `${label} ${i}.${k}`).toBeLessThanOrEqual(tol);
}
const project = (volumes: readonly Volume[]) => ({ version: 3, source: SOURCE, volumes, masks2d: [], export: {} });

describe('UT-9373 maskShapeOf: 4 つの見本で、形の隅が core の volumeCorners と同じ並びで 1e-6 m 以内', () => {
  it('見本はどれも core の validateProject を通る', () => {
    expect(() => validateProject(project(Object.values(SAMPLES)))).not.toThrow();
  });
  it.each(ALL)('%s', (label, v) => {
    expectClose(shapeCorners(shapeOf(v)), corners(v), 1e-6, label);
  });
});

describe('UT-9374 maskShapeOf: 矩形の見本は kind rect で局所の矩形。多角形の見本は kind polygon', () => {
  it('水平の矩形・垂直の矩形は rect、水平の多角形・自由の多角形は polygon', () => {
    for (const v of [SAMPLES.hRect, SAMPLES.vertical]) {
      const s = shapeOf(v);
      expect(s.kind, v.id).toBe('rect');
      expect(isHideLocalRect(s.vertices), v.id).toBe(true);
    }
    for (const v of [SAMPLES.hPolygon, SAMPLES.free]) expect(shapeOf(v).kind, v.id).toBe('polygon');
  });
});

describe('UT-9375 maskShapeOf: 姿勢は、水平 [0, 0, z]、垂直 [90, 0, headingDeg]、自由は canonicalHideOrientation を通した値', () => {
  it('水平の矩形は Z が rotationDeg、水平の多角形は 0', () => {
    expect(shapeOf(SAMPLES.hRect).orientationDeg).toEqual([0, 0, 30]);
    expect(shapeOf(SAMPLES.hPolygon).orientationDeg).toEqual([0, 0, 0]);
  });
  it('垂直は [90, 0, 40]', () => {
    expect(shapeOf(SAMPLES.vertical).orientationDeg).toEqual([90, 0, 40]);
  });
  it('自由は列が u・w × u・w の行列を canonicalHideOrientation で寄せた値', () => {
    const [u, w] = [FREE_U, FREE_W];
    const v: Vec3 = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
    expect(shapeOf(SAMPLES.free).orientationDeg).toEqual(canonicalHideOrientation([u[0], v[0], w[0], u[1], v[1], w[1], u[2], v[2], w[2]]));
    expect(shapeOf(SAMPLES.free).orientationDeg).toEqual([25, -35, 60]);
  });
  it('基準の点は 1e-6 m に丸めてある(水平は (中心か重心, zBottom)、垂直は (plane.origin, v の最小)、自由は plane.origin)', () => {
    expect(shapeOf(SAMPLES.hRect).origin).toEqual([10.5, -3.25, 0.25]);
    expect(shapeOf(SAMPLES.vertical).origin).toEqual([3.000001, 4, 1]);
    expect(shapeOf(SAMPLES.free).origin).toEqual([1.234568, 2, 3]);
    expect(shapeOf(SAMPLES.hPolygon).origin[2]).toBe(-1);
  });
});

describe('UT-9376 applyMaskShape(v, maskShapeOf(v)): 向きが元と同じで、隅が 1e-5 m 以内', () => {
  it.each(ALL)('%s', (label, v) => {
    const out = applyMaskShape(v, shapeOf(v));
    expectClose(corners(out), corners(v), 1e-5, label);
    expect(() => validateProject(project([out])), label).not.toThrow();
    if (label.startsWith('h')) {
      expect([undefined, 'horizontal']).toContain(out.orientation);
      expect(out.plane).toBeUndefined();
    } else if (label === 'vertical') {
      expect(out.orientation).toBe('vertical');
      expect(Math.abs(out.plane!.headingDeg! - 40)).toBeLessThanOrEqual(1e-4);
    } else {
      expect(out.orientation).toBe('free');
      const plane = out.plane as { u: Vec3; w: Vec3 };
      expect(Math.abs(plane.u[0] * plane.w[0] + plane.u[1] * plane.w[1] + plane.u[2] * plane.w[2])).toBeLessThan(1e-9);
      expect(Math.abs(Math.hypot(...plane.u) - 1)).toBeLessThan(1e-9);
      expect(Math.abs(Math.hypot(...plane.w) - 1)).toBeLessThan(1e-9);
    }
  });
  it('向きを省いた水平は省いたまま、horizontal を持つ水平は horizontal のまま', () => {
    expect('orientation' in applyMaskShape(SAMPLES.hRect, shapeOf(SAMPLES.hRect))).toBe(false);
    expect(applyMaskShape(SAMPLES.hPolygon, shapeOf(SAMPLES.hPolygon)).orientation).toBe('horizontal');
  });
});

describe('UT-9377 applyMaskShape: id・name・panorama・pointCloud と知らない項目は元の物のまま', () => {
  it.each(ALL)('%s', (_label, v) => {
    const out = applyMaskShape(v, shapeOf(v));
    expect(out.id).toBe(v.id);
    expect(out.name).toBe(v.name);
    expect(out.panorama).toBe(v.panorama);
    expect(out.pointCloud).toBe(v.pointCloud);
    expect(out['x-note']).toBe(v['x-note']);
    expect(out.panorama['x-keep']).toBe(v.panorama['x-keep']);
    // 形の中の知らない項目も残す。
    expect(out.shape['x-tag']).toBe('t');
  });
});

describe('UT-9378 applyMaskShape: 姿勢の角で向きを選ぶ', () => {
  const base = shapeOf(SAMPLES.hPolygon);
  it('[0, 0, z] は水平', () => {
    const out = applyMaskShape(SAMPLES.vertical, { ...base, orientationDeg: [0, 0, 15] });
    expect(out.orientation ?? 'horizontal').toBe('horizontal');
    expect(out.plane).toBeUndefined();
  });
  it('[90, 0, h] は垂直で headingDeg === h', () => {
    const out = applyMaskShape(SAMPLES.hPolygon, { ...base, orientationDeg: [90, 0, -123.4567] });
    expect(out.orientation).toBe('vertical');
    expect(out.plane!.headingDeg).toBe(-123.4567);
  });
  it('[10, 20, 30] は自由', () => {
    const out = applyMaskShape(SAMPLES.hPolygon, { ...base, orientationDeg: [10, 20, 30] });
    expect(out.orientation).toBe('free');
    expect(out.plane!.headingDeg).toBeUndefined();
    expectClose(corners(out), shapeCorners({ ...base, orientationDeg: [10, 20, 30] }), 1e-9, 'free');
  });
});

describe('UT-9379 applyMaskShape: 多角形にした矩形は polygon で書く。水平の矩形の幅・奥行は元と 1e-9 以内', () => {
  it('kind polygon は type polygon', () => {
    for (const v of [SAMPLES.hRect, SAMPLES.vertical]) {
      const out = applyMaskShape(v, { ...shapeOf(v), kind: 'polygon' });
      expect(out.shape.type, v.id).toBe('polygon');
      expectClose(corners(out), corners(v), 1e-5, v.id);
    }
  });
  it('水平の矩形は rect のまま、幅・奥行・角が元と合う', () => {
    const out = applyMaskShape(SAMPLES.hRect, shapeOf(SAMPLES.hRect));
    if (out.shape.type !== 'rect') throw new Error('rect でない');
    expect(Math.abs(out.shape.width - 2)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(out.shape.depth - 1.5)).toBeLessThanOrEqual(1e-9);
    expect(out.shape.rotationDeg).toBe(30);
  });
});

describe('UT-9380 sameMaskShape: 同じ区画から読んだ形どうしは真、頂点を 1e-9 動かすと偽', () => {
  it.each(ALL)('%s', (_label, v) => {
    const a = shapeOf(v);
    expect(sameMaskShape(a, shapeOf(v))).toBe(true);
    const moved = a.vertices.map((p, i) => (i === 1 ? ([p[0] + 1e-9, p[1]] as const) : p));
    expect(sameMaskShape(a, { ...a, vertices: moved })).toBe(false);
    expect(sameMaskShape(a, { ...a, top: a.top + 1e-9 })).toBe(false);
    expect(sameMaskShape(a, { ...a, kind: a.kind === 'rect' ? 'polygon' : 'rect' })).toBe(false);
  });
});

describe('UT-9381 newMaskVolume: 処理を省くと core の newVolumeProcesses() と同じ。validateProject を通る', () => {
  it('既定はパノラマ gaussian 1.0°、点群 cut 5 cm', () => {
    const v = newMaskVolume('n1', 'マスク 1', shapeOf(SAMPLES.vertical));
    const defaults = newVolumeProcesses();
    expect(v.panorama).toEqual(defaults.panorama);
    expect(v.pointCloud).toEqual(defaults.pointCloud);
    expect(v.panorama).toMatchObject({ method: 'gaussian', strengthDeg: 1 });
    expect(v.pointCloud).toMatchObject({ method: 'cut', strengthCm: 5 });
    expect(v).toMatchObject({ id: 'n1', name: 'マスク 1', orientation: 'vertical' });
    expect(() => validateProject(project([v]))).not.toThrow();
    expectClose(corners(v), corners(SAMPLES.vertical), 1e-5, 'n1');
  });
  it('渡した処理で上書きする', () => {
    const panorama = { method: 'fill' as const, fillColor: '#112233' };
    const v = newMaskVolume('n2', 'マスク 2', shapeOf(SAMPLES.hRect), { panorama });
    expect(v.panorama).toBe(panorama);
    expect(v.pointCloud).toEqual(newVolumeProcesses().pointCloud);
    expect(() => validateProject(project([v]))).not.toThrow();
  });
});

describe('UT-9382 maskEditTarget の値で startEditSession → toSavedVolume を通した形が、元の形と同じ', () => {
  it.each(ALL)('%s', (_label, v) => {
    const shape = shapeOf(v);
    const target = maskEditTarget(v.id, v.name, shape);
    expect(target).toMatchObject({ version: 2, enabled: false, id: v.id, name: v.name });
    const saved = toSavedVolume(startEditSession(target), v.id, false)!;
    const back: MaskShape = { kind: saved.shape, origin: saved.origin, orientationDeg: saved.orientationDeg, vertices: saved.vertices, bottom: saved.bottom, top: saved.top };
    expect(sameMaskShape(back, shape)).toBe(true);
  });
});

describe('UT-9383 向きに合う plane が無い区画は maskShapeOf が null(投げない)', () => {
  it('垂直で plane が無い・自由の形の plane、自由で plane が無い・垂直の形の plane', () => {
    const { plane: _p, ...noPlane } = SAMPLES.vertical;
    expect(maskShapeOf(noPlane as Volume)).toBeNull();
    expect(maskShapeOf({ ...SAMPLES.vertical, plane: SAMPLES.free.plane! })).toBeNull();
    expect(maskShapeOf({ ...SAMPLES.free, plane: undefined })).toBeNull();
    expect(maskShapeOf({ ...SAMPLES.free, plane: SAMPLES.vertical.plane! })).toBeNull();
  });
});

describe('UT-9417 applyMaskShape: kind rect でも頂点が局所の軸に沿わない矩形は polygon で書き、回りを落とさない', () => {
  it('水平・垂直・自由', () => {
    // 局所で 30° 回した 2 × 1 の矩形(isHideLocalRect は偽)。
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const turned = ([x, y]: readonly [number, number]): readonly [number, number] => [x * c - y * s, y * c + x * s];
    const vertices = ([[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]] as const).map(turned);
    expect(isHideLocalRect(vertices)).toBe(false);
    for (const [orientationDeg, label] of [[[0, 0, 15], 'horizontal'], [[90, 0, 40], 'vertical'], [[25, -35, 60], 'free']] as const) {
      const shape: MaskShape = { kind: 'rect', origin: [1, 2, 0.5], orientationDeg, vertices, bottom: 0, top: 1 };
      const out = applyMaskShape(SAMPLES.hRect, shape);
      expect(out.orientation ?? 'horizontal', label).toBe(label);
      expect(out.shape.type, label).toBe('polygon');
      expectClose(corners(out), shapeCorners(shape), 1e-9, label);
    }
  });
});

describe('UT-9498 換算の端の 4 つ: 格子に乗らない自由・headingDeg 270・回った垂直の矩形・傾けた垂直', () => {
  it('a. 姿勢が 1e-4° の格子に乗らない自由の区画: 寄せた姿勢で読み、隅は core と 1e-5 m 以内。書き戻しても自由のまま 1e-5 m 以内', () => {
    const r = hideOrientationMatrix([25.123456789, -35.98765432, 60.55555555]);
    const v: Volume = {
      id: 'off',
      name: '格子の外',
      orientation: 'free',
      plane: { origin: [1.23456789, 2.3456789, 3.456789], u: [r[0], r[3], r[6]], w: [r[2], r[5], r[8]] },
      shape: { type: 'polygon', points: [[0.1234567, 0], [2.7654321, 0.3333333], [1, 2.2222222]] },
      zBottom: 0.0123456,
      zTop: 0.3456789,
      ...PROCESSES,
    };
    const s = shapeOf(v);
    expect(s.kind).toBe('polygon');
    expect(s.orientationDeg).toEqual([25.1235, -35.9877, 60.5556]);
    expectClose(shapeCorners(s), corners(v), 1e-5, 'read');
    const out = applyMaskShape(v, s);
    expect(out.orientation).toBe('free');
    expectClose(corners(out), corners(v), 1e-5, 'write');
    expect(() => validateProject(project([out]))).not.toThrow();
  });
  it('b. headingDeg 270 の垂直: 姿勢は [90, 0, -90] で、隅は core と 1e-9 m 以内。書き戻すと垂直の矩形で headingDeg は −90(同じ向き)', () => {
    const v: Volume = { ...SAMPLES.vertical, plane: { origin: [3, 4], headingDeg: 270 } };
    const s = shapeOf(v);
    expect(s.kind).toBe('rect');
    expect(s.orientationDeg).toEqual([90, 0, -90]);
    expectClose(shapeCorners(s), corners(v), 1e-9, 'read');
    const out = applyMaskShape(v, s);
    expect(out.orientation).toBe('vertical');
    expect(out.plane!.headingDeg).toBe(-90);
    expect(out.shape.type).toBe('rect');
    expectClose(corners(out), corners(v), 1e-9, 'write');
  });
  it('c. rotationDeg が 0 でない垂直の矩形: 多角形で読み(回りは頂点に残る)、書き戻すと polygon で隅は 1e-9 m 以内', () => {
    const v: Volume = { ...SAMPLES.vertical, shape: { type: 'rect', center: [1, 1.5], width: 2, depth: 1, rotationDeg: 25 } };
    const s = shapeOf(v);
    expect(s.kind).toBe('polygon');
    expect(s.orientationDeg).toEqual([90, 0, 40]);
    expect(isHideLocalRect(s.vertices)).toBe(false);
    expectClose(shapeCorners(s), corners(v), 1e-9, 'read');
    const out = applyMaskShape(v, s);
    expect(out.orientation).toBe('vertical');
    expect(out.shape.type).toBe('polygon');
    expectClose(corners(out), corners(v), 1e-9, 'write');
  });
  it('d. 垂直を傾けた(X を 70°)形は自由で書き、隅は形と 1e-9 m 以内。形の外の項目は残る', () => {
    const v = SAMPLES.vertical;
    const tilted: MaskShape = { ...shapeOf(v), orientationDeg: [70, 0, 40] };
    const out = applyMaskShape(v, tilted);
    expect(out.orientation).toBe('free');
    expect(out.plane!.headingDeg).toBeUndefined();
    expect(out.shape.type).toBe('rect');
    expectClose(corners(out), shapeCorners(tilted), 1e-9, 'tilted');
    expect(out['x-note']).toBe(v['x-note']);
    expect(() => validateProject(project([out]))).not.toThrow();
  });
});
