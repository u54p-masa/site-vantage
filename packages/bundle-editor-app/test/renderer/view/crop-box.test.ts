// renderer/view/crop-box.ts(詳細設計 §2.16・§4.34。test-unit/app-cloud-crop.yml の UT-812〜UT-820・UT-1252・UT-W280・UT-W281)。
// 箱は「中心・大きさ・回転」、回転は軸と角(Rz(θ) など)。ハンドルの試験の写像は、別に書かなければ上から −z を見るオルソ(1 px = 0.01 m、右が +x・上が +y)で、
// 光線はその画素を通る鉛直の直線。
import { describe, expect, it } from 'vitest';
import type { Quat, Vec3 } from '../../../src/shared/pano-geometry.ts';
import { cross, dot, length, scale, sub, type CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import {
  applyCropInverse,
  boxesIntersect,
  cropContains,
  cropHandles,
  cropInverse,
  cropOriented,
  cropOutline,
  dragCropBox,
  initialCropBox,
  pickCropHandle,
  projectCropHandles,
  type CropBox,
  type CropDragInput,
  type CropHandle,
  type OrientedBox,
  type ScreenCropHandle,
} from '../../../src/renderer/view/crop-box.ts';
import { controllerHarness } from './view-harness.ts';

const near = (a: number, b: number, eps = 1e-6): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(eps);
const nearV = (a: readonly number[], b: readonly number[], eps = 1e-6): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => near(v, b[i]!, eps));
};
const ID: Quat = [1, 0, 0, 0];
const rot = (axis: Vec3, deg: number): Quat => {
  const a = (deg * Math.PI) / 360;
  return [Math.cos(a), axis[0] * Math.sin(a), axis[1] * Math.sin(a), axis[2] * Math.sin(a)];
};
const mul = (a: Quat, b: Quat): Quat => {
  const [aw, ax, ay, az] = a;
  const [bw, bx, by, bz] = b;
  return [aw * bw - ax * bx - ay * by - az * bz, aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw];
};
const Rz = (d: number): Quat => rot([0, 0, 1], d);
const Rx = (d: number): Quat => rot([1, 0, 0], d);
const box = (center: Vec3, size: Vec3, rotation: Quat = ID): CropBox => ({ center, size, rotation });
/** 四元数の比較(符号を問わない)。 */
const nearQ = (a: Quat, b: Quat): void => {
  const s = Math.sign(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) || 1;
  nearV(a, b.map((v) => v * s));
};

function cam(over: Partial<CloudCamera> = {}): CloudCamera {
  return { position: [0, 0, 1.5], yaw: 90, pitch: 0, fov: 75, control: 'firstPerson', target: [0, 5, 1.5], projection: 'perspective', orthoHeight: 10, ...over };
}

describe('UT-812 クロップを出すと視線の 2 m 先を中心に 10 × 10 × 3 m・回転なしの箱を作ってオービットにし、位置と向きは変えず、消すとオルソでなければ一人称へ戻す', () => {
  it('UT-812 1・2. a・b 初期の箱', () => {
    const a = initialCropBox(cam());
    nearV(a.center, [0, 2, 1.5]);
    expect([a.size, a.rotation]).toEqual([[10, 10, 3], ID]);
    nearV(initialCropBox(cam({ yaw: 0, pitch: -30 })).center, [1.7320508, 0, 0.5]);
  });

  it('UT-812 1・3・4. a・c・d・e ViewController の出し入れ', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 1.5], yaw: 90, pitch: 0 });
    h.controller.toggleCrop();
    const a = h.camera();
    expect([a.control, a.yaw, a.pitch]).toEqual(['orbit', 90, 0]);
    nearV(a.position, [0, 0, 1.5]);
    nearV(a.target, [0, 2, 1.5]);
    // d. 箱を動かしても注視点は寄せない。
    h.cloudView.crop.set({ ...h.cloudView.crop()!, center: [5, 5, 0] });
    nearV(h.camera().target, [0, 2, 1.5]);
    // c. 左で回ってから消すと一人称・位置と向きは消す直前のまま。
    h.drag(0, [100, 100], [160, 120]);
    const before = h.camera();
    h.controller.toggleCrop();
    const c = h.camera();
    expect([c.control, c.position, c.yaw, c.pitch]).toEqual(['firstPerson', before.position, before.yaw, before.pitch]);
    // e. オルソで出して消すとオービット・オルソのまま。
    h.controller.setProjection('ortho');
    h.controller.toggleCrop();
    h.controller.toggleCrop();
    expect([h.camera().control, h.camera().projection]).toEqual(['orbit', 'ortho']);
    h.dispose();
  });
});

describe('UT-813 箱の逆の変換は中心を原点・箱の軸を座標軸・半分の辺を 1 にし、内外は 3 軸とも絶対値 1 以下を内側とする', () => {
  it('UT-813 1・2', () => {
    const inv = cropInverse(box([1, 2, 3], [4, 6, 2], Rz(90)));
    const pts: Vec3[] = [[1, 2, 3], [1, 4, 3], [-2, 2, 3], [1, 2, 4], [1, 4.001, 3], [1, 2, 4.0001], [-2.001, 2, 3]];
    const local = pts.map((p) => applyCropInverse(inv, p));
    [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1.0005, 0, 0]].forEach((want, i) => nearV(local[i]!, want, 1e-9));
    expect(pts.map((p) => cropContains(inv, p))).toEqual([true, true, true, true, false, false, false]);
  });
});

/** 素朴な分離軸(面の 6 軸だけ)で重なるか。 */
function faceAxesOverlap(a: OrientedBox, b: OrientedBox): boolean {
  const t = sub(b.center, a.center);
  const r = (o: OrientedBox, l: Vec3): number => o.axes.reduce((s, ax, i) => s + Math.abs(dot(ax, l)) * o.half[i]!, 0);
  return [...a.axes, ...b.axes].every((l) => Math.abs(dot(t, l)) <= r(a, l) + r(b, l));
}

describe('UT-814 箱どうしの交わりは両方の 3 軸と外積の 9 軸の分離軸で判定する', () => {
  const A = cropOriented(box([0, 0, 0], [2, 2, 2]));
  it('UT-814 1・2', () => {
    const B = (c: Vec3, q: Quat = ID): OrientedBox => cropOriented(box(c, [2, 2, 2], q));
    const rows = [B([1, 0, 0]), B([2.01, 0, 0]), B([2.4, 2.4, 0], Rz(45))];
    // d: 面の 6 軸ではどれも重なり、辺の外積の軸でだけ 0.01 m 分かれる配置を作る。
    const q = mul(Rx(45), Rz(45));
    const probe = cropOriented(box([0, 0, 0], [2, 2, 2], q));
    let made: { d: OrientedBox; e: OrientedBox } | null = null;
    for (const u of A.axes) {
      for (const v of probe.axes) {
        const c = cross(u, v);
        if (length(c) < 1e-6) continue;
        const l = scale(c, 1 / length(c));
        const rad = (o: OrientedBox): number => o.axes.reduce((s, ax, i) => s + Math.abs(dot(ax, l)) * o.half[i]!, 0);
        const d = cropOriented(box(scale(l, rad(A) + rad(probe) + 0.01), [2, 2, 2], q));
        const e = cropOriented(box(scale(l, rad(A) + rad(probe) - 0.01), [2, 2, 2], q));
        if (faceAxesOverlap(A, d)) made = { d, e };
      }
    }
    expect(made).not.toBeNull();
    rows.push(made!.d, made!.e);
    expect(rows.map((b) => boxesIntersect(A, b))).toEqual([true, false, false, false, true]);
    expect(rows.map((b) => boxesIntersect(b, A))).toEqual([true, false, false, false, true]);
  });
});

/** 巡回の並びとして一致するか(始点は問わない)。 */
function sameCycle(actual: readonly (readonly [number, number])[], expected: readonly (readonly [number, number])[]): void {
  expect(actual.length).toBe(expected.length);
  const start = actual.findIndex((p) => Math.hypot(p[0] - expected[0]![0], p[1] - expected[0]![1]) < 1e-6);
  expect(start).toBeGreaterThanOrEqual(0);
  expected.forEach((p, i) => nearV(actual[(start + i) % actual.length]!, p));
}
const area = (poly: readonly (readonly [number, number])[]): number => poly.reduce((s, p, i) => s + (p[0] * poly[(i + 1) % poly.length]![1] - poly[(i + 1) % poly.length]![0] * p[1]), 0) / 2;

describe('UT-815 地図の外形は 8 頂点の xy の凸包を反時計回りに並べたもので、内側の頂点を含まない', () => {
  it('UT-815 1〜3', () => {
    const b = (q: Quat): CropBox => box([0, 0, 0], [4, 2, 3], q);
    const a = cropOutline(b(ID));
    sameCycle(a, [[-2, -1], [2, -1], [2, 1], [-2, 1]]);
    const bb = cropOutline(b(Rx(30)));
    sameCycle(bb, [[-2, -1.6160254], [2, -1.6160254], [2, 1.6160254], [-2, 1.6160254]]);
    const c = cropOutline(b(Rz(45)));
    sameCycle(c, [[2.1213203, 0.7071068], [0.7071068, 2.1213203], [-2.1213203, -0.7071068], [-0.7071068, -2.1213203]].sort(() => 0) as [number, number][]);
    // d: 素朴な凸包(全頂点から、他のどの頂点も左にある辺を巡る)。
    const d = cropOutline(b(mul(Rx(30), Rz(45))));
    expect(d.length).toBe(6);
    for (const poly of [a, bb, c, d]) expect(area(poly)).toBeGreaterThan(0);
    for (let i = 0; i < d.length; i++) {
      const p = d[i]!;
      const q = d[(i + 1) % d.length]!;
      for (const r of d) expect((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])).toBeGreaterThanOrEqual(-1e-9);
    }
  });
});

/** 上から −z を見るオルソ(1 px = 0.01 m)の写像。画面の中心 (500, 500) が原点。 */
const top = (p: Vec3): readonly [number, number] => [500 + p[0] * 100, 500 - p[1] * 100];
const handleOf = (handles: ReturnType<typeof cropHandles>, h: CropHandle) => handles.find((x) => JSON.stringify(x.handle) === JSON.stringify(h))!;

describe('UT-816 ハンドルは面の丸を 6 面の中心に、軸の線を向かいの面の中心どうしに、回転の円弧を半径 70 px・カメラ側の象限の 90° に置く', () => {
  const b = box([0, 0, 0], [4, 2, 6]);
  it('UT-816 1・2', () => {
    const a = cropHandles(b, [10, 10, 10], 0.7);
    const faces = a.filter((h) => h.handle.kind === 'face').map((h) => h.points[0]);
    expect(faces).toEqual([[2, 0, 0], [-2, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 3], [0, 0, -3]]);
    expect(a.filter((h) => h.handle.kind === 'axis').map((h) => h.points)).toEqual([[[-2, 0, 0], [2, 0, 0]], [[0, -1, 0], [0, 1, 0]], [[0, 0, -3], [0, 0, 3]]]);
    const ends = (hs: ReturnType<typeof cropHandles>, axis: 0 | 1 | 2): Vec3[] => {
      const pts = handleOf(hs, { kind: 'arc', axis }).points;
      for (const p of pts) near(length(p), 0.7);
      return [pts[0]!, pts[pts.length - 1]!];
    };
    ends(a, 2).forEach((p, i) => nearV(p, [[0.7, 0, 0], [0, 0.7, 0]][i]!));
    ends(a, 0).forEach((p, i) => nearV(p, [[0, 0.7, 0], [0, 0, 0.7]][i]!));
    ends(a, 1).forEach((p, i) => nearV(p, [[0, 0, 0.7], [0.7, 0, 0]][i]!));
    const bb = cropHandles(b, [-10, 10, 10], 0.7);
    ends(bb, 2).forEach((p, i) => nearV(p, [[-0.7, 0, 0], [0, 0.7, 0]][i]!));
    ends(bb, 0).forEach((p, i) => nearV(p, [[0, 0.7, 0], [0, 0, 0.7]][i]!));
    ends(bb, 1).forEach((p, i) => nearV(p, [[0, 0, 0.7], [-0.7, 0, 0]][i]!));
  });
});

describe('UT-817 ハンドルの当たりは面の丸 10 px・円弧 6 px・軸の線 6 px 以内で、面の丸 > 円弧 > 軸の線、同じ種類なら画面で近い方', () => {
  const face = (x: number, y: number, sign: 1 | -1 = 1): ScreenCropHandle => ({ handle: { kind: 'face', axis: 0, sign }, points: [[x, y]] });
  const arc: ScreenCropHandle = { handle: { kind: 'arc', axis: 2 }, points: [[0, 100], [100, 100]] };
  const axis: ScreenCropHandle = { handle: { kind: 'axis', axis: 1 }, points: [[0, 200], [100, 200]] };
  it('UT-817 1・2', () => {
    expect(pickCropHandle([face(0, 0)], [10, 0])).toEqual(face(0, 0).handle);
    expect(pickCropHandle([face(0, 0)], [10.1, 0])).toBeNull();
    expect(pickCropHandle([arc], [50, 106])).toEqual(arc.handle);
    expect(pickCropHandle([arc], [50, 106.1])).toBeNull();
    expect(pickCropHandle([axis], [50, 206])).toEqual(axis.handle);
    expect(pickCropHandle([axis], [50, 206.1])).toBeNull();
    // d. 面の丸 8 px・軸の線 2 px は面の丸。e. 円弧 5 px・軸の線 1 px は円弧。
    expect(pickCropHandle([{ ...axis, points: [[0, 2], [100, 2]] }, face(50, -8)], [50, 0])?.kind).toBe('face');
    expect(pickCropHandle([{ ...axis, points: [[0, 1], [100, 1]] }, { ...arc, points: [[0, -5], [100, -5]] }], [50, 0])?.kind).toBe('arc');
    expect(pickCropHandle([face(7, 0, 1), face(-3, 0, -1)], [0, 0])).toEqual({ kind: 'face', axis: 0, sign: -1 });
    expect(pickCropHandle([face(20, 0), arc, axis], [0, 0])).toBeNull();
    // 長さ 0 の線(写すと 1 点に潰れた軸の線)も点からの距離で当たる。
    expect(pickCropHandle([{ ...axis, points: [[0, 0], [0, 0]] }], [3, 4])).toEqual(axis.handle);
  });
});

/** 上から見る光線(画面の px → 鉛直の直線)。 */
const downRay = (x: number, y: number) => ({ origin: [x, y, 100] as Vec3, dir: [0, 0, -1] as Vec3 });
const input = (from: [number, number], to: [number, number], extra: Partial<CropDragInput> = {}): CropDragInput => ({
  startRay: downRay(...from),
  ray: downRay(...to),
  startPx: top([from[0], from[1], 0]),
  px: top([to[0], to[1], 0]),
  centerPx: top([0, 0, 0]),
  eye: [0, 0, 1],
  ...extra,
});

describe('UT-818 面の丸のドラッグはその面だけを法線の向きに動かし、辺の長さを 0.1 m で止め、向かいの面を動かさない', () => {
  const start = box([0, 0, 0], [10, 10, 3]);
  const plusX: CropHandle = { kind: 'face', axis: 0, sign: 1 };
  it('UT-818 1〜3', () => {
    const a = dragCropBox(start, plusX, input([5, 0], [7, 0.5]));
    nearV(a.size, [12, 10, 3]);
    nearV(a.center, [1, 0, 0]);
    const b = dragCropBox(start, plusX, input([5, 0], [-4.95, 0]));
    nearV(b.size, [0.1, 10, 3]);
    nearV(b.center, [-4.95, 0, 0]);
    for (const r of [a, b]) near(r.center[0] - r.size[0] / 2, -5);
    expect(dragCropBox(start, plusX, input([5, 0], [5, 0]))).toEqual(start);
    const rotated = { ...start, rotation: Rz(90) };
    const d = dragCropBox(rotated, plusX, input([0, 5], [0.3, 6]));
    nearV(d.size, [11, 10, 3]);
    nearV(d.center, [0, 0.5, 0]);
    expect(d.rotation).toEqual(Rz(90));
  });
});

describe('UT-819 軸の線のドラッグは箱をその軸に沿って動かし、視線とのなす角の余弦の絶対値が 0.995 を超える軸の線と面の丸は箱を変えない', () => {
  const start = box([0, 0, 0], [10, 10, 3]);
  it('UT-819 1・2', () => {
    const a = dragCropBox(start, { kind: 'axis', axis: 0 }, input([0, 0], [3, 0.2]));
    nearV(a.center, [3, 0, 0]);
    expect([a.size, a.rotation]).toEqual([start.size, start.rotation]);
    nearV(dragCropBox({ ...start, rotation: Rz(90) }, { kind: 'axis', axis: 0 }, input([0, 0], [0.2, 3])).center, [0, 3, 0]);
    expect(dragCropBox(start, { kind: 'axis', axis: 2 }, input([0, 0], [1, 1]))).toEqual(start);
    expect(dragCropBox(start, { kind: 'face', axis: 2, sign: 1 }, input([0, 0], [1, 1]))).toEqual(start);
    const slanted = (cos: number): CropDragInput => {
      const sin = Math.sqrt(1 - cos * cos);
      const dir: Vec3 = [sin, 0, -cos];
      return { ...input([0, 0], [0, 0]), startRay: { origin: [-10 * sin, 0, 10 * cos], dir }, ray: { origin: [-10 * sin + 0.5, 0, 10 * cos], dir } };
    };
    expect(dragCropBox(start, { kind: 'axis', axis: 2 }, slanted(0.995)).center[2]).not.toBe(0);
    expect(dragCropBox(start, { kind: 'axis', axis: 2 }, slanted(0.9951))).toEqual(start);
  });
});

describe('UT-820 回転の円弧のドラッグは画面で回った角だけ押した時の軸の周りに中心を保って回し、軸がカメラを向いているかで符号を決める', () => {
  const start = box([0, 0, 0], [10, 10, 3]);
  const z: CropHandle = { kind: 'arc', axis: 2 };
  /** 画面の中心 (500, 500) の周りに、見た目で反時計回りに deg 度回したカーソル。 */
  const turn = (deg: number): [number, number] => [500 + 100 * Math.cos((deg * Math.PI) / 180), 500 - 100 * Math.sin((deg * Math.PI) / 180)];
  const arcInput = (deg: number, eye: Vec3): CropDragInput => ({ ...input([0, 0], [0, 0]), startPx: turn(0), px: turn(deg), centerPx: [500, 500], eye });
  it('UT-820 1〜3', () => {
    const a = dragCropBox(start, z, arcInput(30, [0, 0, 1]));
    nearQ(a.rotation, Rz(30));
    expect([a.center, a.size]).toEqual([start.center, start.size]);
    nearQ(dragCropBox(start, z, arcInput(30, [0, 0, -1])).rotation, Rz(-30));
    const xr = { ...start, rotation: Rx(90) };
    nearQ(dragCropBox(xr, z, arcInput(30, [0, -1, 0])).rotation, mul(rot([0, -1, 0], 30), Rx(90)));
    nearQ(dragCropBox(start, z, arcInput(0, [0, 0, 1])).rotation, start.rotation);
  });
});

describe('UT-W280 boxesIntersect は辺が平行で外積が 0 になる軸を分離軸に使わない', () => {
  it('UT-W280 1', () => {
    const A = cropOriented(box([0, 0, 0], [2, 2, 2]));
    expect(boxesIntersect(A, cropOriented(box([0.5, 0.5, 0.5], [2, 2, 2])))).toBe(true);
    expect(boxesIntersect(A, cropOriented(box([0, 0, 0.5], [2, 2, 2], Rz(30))))).toBe(true);
  });
});

describe('UT-W281 ハンドルの置き方と当たりの残りの枝', () => {
  it('UT-W281 a 8 通りの象限', () => {
    const b = box([0, 0, 0], [4, 2, 6]);
    for (const sx of [1, -1]) {
      for (const sy of [1, -1]) {
        for (const sz of [1, -1]) {
          const eye: Vec3 = [10 * sx, 10 * sy, 10 * sz];
          for (const h of cropHandles(b, eye, 0.7).filter((x) => x.handle.kind === 'arc')) {
            for (const p of h.points) for (let i = 0; i < 3; i++) expect(p[i]! * eye[i]!).toBeGreaterThanOrEqual(-1e-12);
          }
        }
      }
    }
  });

  it('UT-W281 b 回した箱の円弧は局所の軸で決める', () => {
    const pts = handleOf(cropHandles(box([0, 0, 0], [4, 2, 6], Rz(45)), [10, 1, 10], 0.7), { kind: 'arc', axis: 2 }).points;
    nearV(pts[0]!, [0.4949747, 0.4949747, 0]);
    nearV(pts[pts.length - 1]!, [0.4949747, -0.4949747, 0]);
  });

  it('UT-W281 c 同じ距離の当たりは毎回同じ 1 つ', () => {
    const hs: ScreenCropHandle[] = [{ handle: { kind: 'axis', axis: 0 }, points: [[0, -4], [10, -4]] }, { handle: { kind: 'axis', axis: 1 }, points: [[0, 4], [10, 4]] }];
    const first = pickCropHandle(hs, [5, 0]);
    expect(first).not.toBeNull();
    expect(pickCropHandle(hs, [5, 0])).toEqual(first);
    expect(projectCropHandles(cropHandles(box([0, 0, 0], [1, 1, 1]), [1, 1, 1], 0.7), (p) => (p[2] > 0.4 ? null : top(p))).some((h) => h.handle.kind === 'face' && h.handle.axis === 2 && h.handle.sign === 1)).toBe(false);
  });
});

describe('UT-1252 真横から見る円弧(回す軸と視線がほぼ垂直)は置かず、その上に重なる軸の線を中心の上側からも掴める', () => {
  const b = box([0, 0, 0], [4, 2, 6]);
  /** −x の側から +x を見る写像(1 px = 0.01 m、右が −y・上が +z)。 */
  const side = (p: Vec3): readonly [number, number] => [500 - p[1] * 100, 500 - p[2] * 100];
  const arcs = (eye: Vec3): number[] => cropHandles(b, eye, 0.7).filter((h) => h.handle.kind === 'arc').map((h) => h.handle.axis);
  it('UT-1252 1. 置く円弧の集合', () => {
    expect(arcs([-10, 0, 0])).toEqual([0]);
    expect(arcs([0, 0, 10])).toEqual([2]);
    // 余弦 0.05(垂直から 2.9°)は置かず、0.148(8.5°)は置く。境は sqrt(1 − 0.995²) = 0.0999。
    expect(arcs([-10, 0.5, 0])).toEqual([0]);
    expect(arcs([-10, 1.5, 0])).toEqual([0, 1]);
    expect(arcs([10, 10, 10])).toEqual([0, 1, 2]);
    // 長さ 0 の向き(中心にカメラ)は判定できないので 3 本とも置く。
    expect(arcs([0, 0, 0])).toEqual([0, 1, 2]);
    // 面の丸と軸の線は向きによらず 6 個と 3 本。
    expect(cropHandles(b, [-10, 0, 0], 0.7).filter((h) => h.handle.kind !== 'arc').length).toBe(9);
  });
  it('UT-1252 2. サイドで z の軸の線を中心の上下から掴む', () => {
    const hs = projectCropHandles(cropHandles(b, [-10, 0, 0], 0.7), side);
    for (const y of [470, 440, 530, 560]) expect(pickCropHandle(hs, [500, y])).toEqual({ kind: 'axis', axis: 2 });
    // y の軸の線も中心の左右(真横の z の円弧が重なっていた側を含む)から掴める。
    for (const x of [460, 540]) expect(pickCropHandle(hs, [x, 500])).toEqual({ kind: 'axis', axis: 1 });
  });
});
