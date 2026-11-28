// 描画で描かない点を拾わない(詳細設計 §12.12.3、機能設計 §11.6)。pick-hidden.ts の純関数と、それを当てた pickCloudPoint・cloudPickable。
// UT-W610(分岐の網羅)は UT-1078〜UT-1082 の入力で満たす。スペースクリアの立体の条件(詳細設計 §62.6)は UT-6866(test-unit/hide-volume.yml)。
// 視点は (0, 0, 10) から真下近く(仰角 −89°)を向く 200 × 200 px の透視と、同じ向きの平行投影。屋根(天井)の法線は本物の kke と同じく部屋の内側(−z)を向く。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type CloudCamera, cameraMetersPerPx, screenRay, screenRayDir } from '../../../src/renderer/view/cloud-camera.ts';
import { writeCloudCamera } from '../../../src/renderer/view/cloud-navigator.ts';
import { DOLLHOUSE_BACKFACE_DOT } from '../../../src/renderer/view/dollhouse-cull.ts';
import { NO_HIDE, hideViewOf, hidesNothing, isPointHidden, isPointHiddenFixed, siteNormal, type HideView } from '../../../src/renderer/view/pick-hidden.ts';
import type { HideShape } from '../../../src/renderer/view/hide-volume.ts';
import { type DrawnNode, type PickQuery, cloudPickable, multiply, pickCloudPoint } from '../../../src/renderer/view/pick.ts';
import { ViewCameras, createViewCamera } from '../../../src/renderer/view/view-engine.ts';

const W = 200;
const H = 200;
const EYE: Vec3 = [0, 0, 10];
const DOWN: CloudCamera = { position: EYE, yaw: 90, pitch: -89, fov: 90 };
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const persp = (over: Partial<HideView> = {}): HideView => ({ dollhouse: true, rangeFar: null, volumes: [], eye: EYE, viewDir: null, ...over });

/** 透視で真下近くを向く問い(画面の中心)。 */
function perspQuery(): PickQuery {
  const camera = createViewCamera();
  camera.aspect = 1;
  camera.near = 0.1;
  camera.far = 1000;
  writeCloudCamera(DOWN, camera);
  return { x: W / 2, y: H / 2, radius: 6, width: W, height: H, viewProjection: multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements), near: 0.1, ray: { origin: EYE, direction: screenRayDir(DOWN, W / 2, H / 2, W, H) }, focalPx: 100 };
}

/** 平行投影で同じ向きの問い(画面の中心)。 */
function orthoQuery(): PickQuery {
  const cam: CloudCamera = { ...DOWN, orthoMpp: 20 / H };
  const c = new ViewCameras();
  c.resize(W, H);
  c.setCloudOrtho(cam);
  const o = c.orthoCamera;
  const ray = screenRay(cam, W / 2, H / 2, W, H);
  return { x: W / 2, y: H / 2, radius: 6, width: W, height: H, viewProjection: multiply(o.projectionMatrix.elements, o.matrixWorldInverse.elements), near: 0, ray: { origin: ray.origin, direction: ray.dir }, focalPx: 100, ortho: { metersPerPx: cameraMetersPerPx(cam, 1, H) } };
}

/** 画面の中心の光線の上の点(視点から t m)。 */
const onRay = (q: PickQuery, t: number): Vec3 => {
  const d = q.ray.direction;
  const o = q.ortho === undefined ? EYE : q.ray.origin;
  return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
};

/** 恒等の変換で点と法線(Int8 × 127)を持つノード。normals を null にすると法線なし。 */
function nodeWith(points: readonly Vec3[], normals: readonly Vec3[] | null): DrawnNode {
  const lo = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k]!)) - 1) as unknown as Vec3;
  const hi = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k]!)) + 1) as unknown as Vec3;
  return {
    transform: IDENTITY,
    min: lo,
    box: { min: lo, max: hi },
    count: points.length,
    positions: new Float32Array(points.flatMap((p) => [p[0] - lo[0], p[1] - lo[1], p[2] - lo[2]])),
    colors: new Uint8Array(points.length * 3),
    normals: normals === null ? null : new Int8Array(normals.flatMap((n) => n.map((c) => Math.round(c * 127)))),
  };
}

describe('UT-1078 透視のドールハウスでは、上から見た屋根(法線 −z)を描かない点とし、視線に直交する壁と法線の無い点とドールハウスの切は描く点とする', () => {
  it('a〜e', () => {
    const roof: Vec3 = [0, 0, 3];
    // a. 屋根: 視点から点への向き ≈ −z、法線 −z → 内積 ≈ 1 > 0.1。
    expect(isPointHidden(roof, [0, 0, -1], 7, persp())).toBe(true);
    // b. 床(法線 +z): 内積 ≈ −1。
    expect(isPointHidden([0, 0, 0], [0, 0, 1], 10, persp())).toBe(false);
    // c. 壁: 法線が視線に直交(内積 0 ≤ 0.1)。境目は閾値と同じ定数。
    expect(isPointHidden(roof, [1, 0, 0], 7, persp())).toBe(false);
    const c = DOLLHOUSE_BACKFACE_DOT;
    const tilt = (k: number): Vec3 => [Math.sqrt(1 - k * k), 0, -k];
    expect(isPointHidden(roof, tilt(c - 0.01), 7, persp())).toBe(false);
    expect(isPointHidden(roof, tilt(c + 0.01), 7, persp())).toBe(true);
    // d. 法線の無い点・長さ 0 の法線。
    expect(isPointHidden(roof, null, 7, persp())).toBe(false);
    expect(isPointHidden(roof, [0, 0, 0], 7, persp())).toBe(false);
    // e. ドールハウスの切。
    expect(isPointHidden(roof, [0, 0, -1], 7, persp({ dollhouse: false }))).toBe(false);
  });
});

describe('UT-1079 平行投影のドールハウスは視点の位置でなく視線の向きで判定し、hideViewOf は透視で光線の起点・平行投影で光線の向きを使う', () => {
  it('a〜c', () => {
    const ray = { origin: [5, 5, 100] as Vec3, direction: [0, 0, -1] as Vec3 };
    // a. hideViewOf の写し。
    expect(hideViewOf({ ray }, { dollhouse: true, rangeFar: 30 })).toEqual({ dollhouse: true, rangeFar: 30, volumes: [], eye: [5, 5, 100], viewDir: null });
    const ortho = hideViewOf({ ray, ortho: { metersPerPx: 0.1 } }, { dollhouse: true, rangeFar: 30 });
    expect(ortho).toEqual({ dollhouse: true, rangeFar: 30, volumes: [], eye: null, viewDir: [0, 0, -1] });
    // b. 平行投影の向きは点の位置に依らない: 横に 100 m 離れた点の法線 (1, 0, −0.05) は、平行投影では視線にほぼ直交して残り、透視では視点から点への斜めの向きで裏側になる。
    const far: Vec3 = [105, 5, 3];
    expect(isPointHidden(far, [0, 0, -1], 97, ortho)).toBe(true);
    expect(isPointHidden(far, [1, 0, -0.05], 97, ortho)).toBe(false);
    expect(isPointHidden(far, [1, 0, -0.05], 97, hideViewOf({ ray }, { dollhouse: true, rangeFar: null }))).toBe(true);
    // c. 視点も向きも無い視点は裏側にしない。
    expect(isPointHidden(far, [0, 0, -1], 97, { dollhouse: true, rangeFar: null, volumes: [], eye: null, viewDir: null })).toBe(false);
  });
});

describe('UT-1080 範囲(uRangeFar)は透視だけで、奥行きが範囲を超える点を描かない点とし、範囲なし・0 以下・平行投影では当てない', () => {
  it('a〜d', () => {
    const p: Vec3 = [0, 0, 0];
    expect(isPointHidden(p, null, 30.01, persp({ dollhouse: false, rangeFar: 30 }))).toBe(true);
    expect(isPointHidden(p, null, 30, persp({ dollhouse: false, rangeFar: 30 }))).toBe(false);
    expect(isPointHidden(p, null, 1e6, persp({ dollhouse: false, rangeFar: null }))).toBe(false);
    expect(isPointHidden(p, null, 1e6, persp({ dollhouse: false, rangeFar: 0 }))).toBe(false);
    expect(isPointHidden(p, null, 1e6, { dollhouse: false, rangeFar: 30, volumes: [], eye: null, viewDir: [0, 0, -1] })).toBe(false);
    // hidesNothing は判定の要らない視点だけ真。
    expect(hidesNothing(hideViewOf({ ray: { origin: EYE, direction: [0, 0, -1] } }, NO_HIDE))).toBe(true);
    expect(hidesNothing(persp({ dollhouse: false, rangeFar: 30 }))).toBe(false);
    expect(hidesNothing(persp({ dollhouse: false, rangeFar: 0 }))).toBe(true);
    expect(hidesNothing({ dollhouse: false, rangeFar: 30, volumes: [], eye: null, viewDir: [0, 0, -1] })).toBe(true);
    expect(hidesNothing(persp())).toBe(false);
  });
});

describe('UT-1081 siteNormal は Int8 の法線を変換の逆転置で回し、長さ ÷ 127 が 0.5 未満なら法線なしにする', () => {
  it('a〜c', () => {
    // z 軸まわり 90° の回転の逆転置(回転なので回転そのもの、行優先)。
    const rot = [0, -1, 0, 1, 0, 0, 0, 0, 1];
    const ns = new Int8Array([127, 0, 0, 0, 0, 63, 0, 0, 64]);
    const a = siteNormal(ns, 0, rot)!;
    expect(a[0]).toBeCloseTo(0, 9);
    expect(a[1]).toBeCloseTo(127, 9);
    expect(siteNormal(ns, 1, rot)).toBeNull();
    expect(siteNormal(ns, 2, rot)).toEqual([0, 0, 64]);
  });
});

describe('UT-1082 pickCloudPoint はドールハウスの間、上から見て描かない屋根の点を飛ばしてその下の床の点を拾い、切・法線の無いノード・平行投影でも描画と同じに選ぶ', () => {
  it('a〜f', () => {
    const q = perspQuery();
    const roof = onRay(q, 7);
    const floor = onRay(q, 10);
    const room = nodeWith([roof, floor], [[0, 0, -1], [0, 0, 1]]);
    const on = { dollhouse: true, rangeFar: null };
    // a. ドールハウス: 屋根を飛ばして床。
    expect(pickCloudPoint([room], q, on)!.point[2]).toBeCloseTo(floor[2], 4);
    // b. 切(既定の状態も): 手前の屋根。
    expect(pickCloudPoint([room], q, { dollhouse: false, rangeFar: null })!.point[2]).toBeCloseTo(roof[2], 4);
    expect(pickCloudPoint([room], q)!.point[2]).toBeCloseTo(roof[2], 4);
    // c. 法線の無いノードはドールハウスでも屋根(描画と同じく判定しない)。
    expect(pickCloudPoint([nodeWith([roof, floor], null)], q, on)!.point[2]).toBeCloseTo(roof[2], 4);
    // d. 視線に直交する法線の点(壁)は拾う。
    expect(pickCloudPoint([nodeWith([roof, floor], [[1, 0, 0], [0, 0, 1]])], q, on)!.point[2]).toBeCloseTo(roof[2], 4);
    // e. 範囲: 床が範囲の外なら、屋根を飛ばした後に拾う点が無い。
    expect(pickCloudPoint([room], q, { dollhouse: true, rangeFar: 8 })).toBeNull();
    expect(pickCloudPoint([room], q, { dollhouse: false, rangeFar: 8 })!.point[2]).toBeCloseTo(roof[2], 4);
    // f. 平行投影: 視線の向きで屋根を飛ばして床。範囲は当てない。
    const oq = orthoQuery();
    const oRoof: Vec3 = [onRay(q, 7)[0], onRay(q, 7)[1], 3];
    const oFloor: Vec3 = [oRoof[0], oRoof[1], 0];
    const oRoom = nodeWith([oRoof, oFloor], [[0, 0, -1], [0, 0, 1]]);
    expect(pickCloudPoint([oRoom], oq, { dollhouse: false, rangeFar: null })!.point[2]).toBeCloseTo(3, 4);
    expect(pickCloudPoint([oRoom], oq, on)!.point[2]).toBeCloseTo(0, 4);
    expect(pickCloudPoint([oRoom], oq, { dollhouse: false, rangeFar: 1 })!.point[2]).toBeCloseTo(3, 4);
  });

  it('g. cloudPickable は拾う時点の view の dollhouse・rangeFar を読み、持たない view は判定しない', () => {
    const q = perspQuery();
    const roof = onRay(q, 7);
    const floor = onRay(q, 10);
    const room = nodeWith([roof, floor], [[0, 0, -1], [0, 0, 1]]);
    const view = { dollhouse: false, rangeFar: null as number | null, drawnNodes: () => [room] };
    const pickable = cloudPickable(view);
    expect(pickable.pick(q)!.point[2]).toBeCloseTo(roof[2], 4);
    view.dollhouse = true;
    expect(pickable.pick(q)!.point[2]).toBeCloseTo(floor[2], 4);
    view.rangeFar = 8;
    expect(pickable.pick(q)).toBeNull();
    expect(cloudPickable({ drawnNodes: () => [room] }).pick(q)!.point[2]).toBeCloseTo(roof[2], 4);
  });
});

describe('UT-6866 描かない点の条件はスペースクリアの立体の中を最初に見て、pickCloudPoint と cloudPickable が立体の中の点を飛ばして奥の点を拾う', () => {
  // 画面の中心の光線が通る屋根(手前)を囲む立体。底面・上面は屋根の高さの ±0.5 m で、床は外。
  const shapeAround = (p: Vec3): HideShape => ({ origin: [0, 0, 0], orientationDeg: [0, 0, 0], vertices: [[p[0] - 1, p[1] - 1], [p[0] + 1, p[1] - 1], [p[0] + 1, p[1] + 1], [p[0] - 1, p[1] + 1]], bottom: p[2] - 0.5, top: p[2] + 0.5 });
  it('a. isPointHiddenFixed と isPointHidden・hidesNothing・hideViewOf', () => {
    const shape = shapeAround([0, 0, 3]);
    expect(isPointHiddenFixed([0, 0, 3], [shape])).toBe(true);
    expect(isPointHiddenFixed([0, 0, 4], [shape])).toBe(false);
    expect(isPointHiddenFixed([2, 0, 3], [shape])).toBe(false);
    expect(isPointHiddenFixed([0, 0, 3], [])).toBe(false);
    // ドールハウスの切・範囲なしでも、立体の中は描かない点。法線・奥行きに依らない。
    const off = persp({ dollhouse: false, volumes: [shape] });
    expect(isPointHidden([0, 0, 3], null, 1, off)).toBe(true);
    expect(isPointHidden([0, 0, 4], null, 1, off)).toBe(false);
    expect(hidesNothing(off)).toBe(false);
    expect(hidesNothing(persp({ dollhouse: false }))).toBe(true);
    expect(hideViewOf({ ray: { origin: EYE, direction: [0, 0, -1] } }, { dollhouse: false, rangeFar: null, volumes: [shape] }).volumes).toEqual([shape]);
  });
  it('b. pickCloudPoint と cloudPickable', () => {
    const q = perspQuery();
    const roof = onRay(q, 7);
    const floor = onRay(q, 10);
    const room = nodeWith([roof, floor], null);
    const shape = shapeAround(roof);
    expect(pickCloudPoint([room], q, { dollhouse: false, rangeFar: null })!.point[2]).toBeCloseTo(roof[2], 4);
    expect(pickCloudPoint([room], q, { dollhouse: false, rangeFar: null, volumes: [shape] })!.point[2]).toBeCloseTo(floor[2], 4);
    const oq = orthoQuery();
    const oRoof: Vec3 = [roof[0], roof[1], 3];
    const oRoom = nodeWith([oRoof, [roof[0], roof[1], 0]], null);
    expect(pickCloudPoint([oRoom], oq, { dollhouse: false, rangeFar: null, volumes: [shapeAround(oRoof)] })!.point[2]).toBeCloseTo(0, 4);
    const view = { hideShapes: [] as HideShape[], drawnNodes: () => [room] };
    const pickable = cloudPickable(view);
    expect(pickable.pick(q)!.point[2]).toBeCloseTo(roof[2], 4);
    view.hideShapes = [shape];
    expect(pickable.pick(q)!.point[2]).toBeCloseTo(floor[2], 4);
  });
});
