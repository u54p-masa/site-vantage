// 点群の表示の透視と平行投影の切り替え: 幾何の純関数・ナビゲータ・カメラ・拾う・取っ手・設定・ボタンの原文と辞書(詳細設計 §53。単体試験仕様 test-unit/projection.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ORTHO_DEPTH_M, ORTHO_FAR_M, ORTHO_INITIAL_MPP, ORTHO_MPP_MAX, ORTHO_MPP_MIN, cameraMetersPerPx, clampOrthoMpp, depthMatchingMpp, metersPerPx, orthoDistanceOf, orthoMppAt, orthoMppMatching, orthoViewHeight, projectToScreen, screenRay, screenRayDir, type CloudCamera, type Vec3 } from '../../../src/renderer/view/cloud-camera.ts';
import { clampOrthoDistance, interpolateCamera, orbitToCamera, orthoOrbitWheel, orthoWheelFactor, type OrbitState } from '../../../src/renderer/view/orbit-camera.ts';
import { sameNavState } from '../../../src/renderer/view/cloud-preset.ts';
import { CloudNavigator } from '../../../src/renderer/view/cloud-navigator.ts';
import { FrameScheduler, ORTHO_NEAR_M, ViewCameras, createViewCamera, writeOrthoCamera } from '../../../src/renderer/view/view-engine.ts';
import { type DrawnNode, type PickQuery, multiply, pickCloudPoint, pickDepth } from '../../../src/renderer/view/pick.ts';
import { cropBoxFromBounds, cursorRay, frustumCorners, placeCropHandles } from '../../../src/renderer/view/crop-box.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../../src/shared/bridge-api.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';

/** +x を向く平行投影(右は −y、上は +z)。画面は 200 × 100 px で、縮尺 0.1 m/px(見える高さ 10 m)。 */
const ORTHO: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60, orthoMpp: 0.1 };
const PERSP: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 };
const W = 200;
const H = 100;
const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => a.forEach((v, i) => expect(v, `[${i}]`).toBeCloseTo(b[i]!, -Math.log10(eps)));

describe('UT-6300 cameraMetersPerPx は平行投影で縮尺、透視で metersPerPx。縮尺は距離 ÷ 300 で、範囲・初めの値・見かけを合わせる換算は IVION と同じ', () => {
  it('a. 平行投影 b. 透視 c. 距離と縮尺 d. 範囲 e. 初めの縮尺 f. 見かけを合わせる換算', () => {
    expect(cameraMetersPerPx(ORTHO, 123, H)).toBe(0.1);
    expect(cameraMetersPerPx(ORTHO, 123, 4 * H)).toBe(0.1);
    expect(cameraMetersPerPx(PERSP, 10, H)).toBe(metersPerPx(60, 10, H));
    expect(orthoMppAt(30)).toBeCloseTo(0.1, 12);
    expect(orthoDistanceOf(0.1)).toBeCloseTo(30, 12);
    expect(orthoViewHeight(0.1, H)).toBeCloseTo(10, 12);
    expect([ORTHO_MPP_MIN, ORTHO_MPP_MAX]).toEqual([0.00025, 1000 / 300]);
    expect(clampOrthoMpp(1e-6)).toBe(ORTHO_MPP_MIN);
    expect(clampOrthoMpp(10)).toBe(ORTHO_MPP_MAX);
    expect(clampOrthoDistance(0.01)).toBeCloseTo(0.075, 12);
    expect(clampOrthoDistance(5000)).toBeCloseTo(1000, 9);
    expect(ORTHO_INITIAL_MPP).toBeCloseTo(1 / 15, 12);
    expect(orthoMppMatching(60, 10, H)).toBeCloseTo(metersPerPx(60, 10, H), 12);
    expect(depthMatchingMpp(orthoMppMatching(60, 10, H), 60, H)).toBeCloseTo(10, 9);
  });
});

describe('UT-6301 screenRay は平行投影で向きを視線に、起点を画面の位置へずらして ORTHO_DEPTH_M 戻し、透視は視点から screenRayDir', () => {
  it('a. 平行投影の右上の隅 b. 平行投影の中央 c. 透視', () => {
    const r = screenRay(ORTHO, W, 0, W, H);
    close(r.dir, [1, 0, 0]);
    close(r.origin, [-ORTHO_DEPTH_M, -10, 5]);
    close(screenRay(ORTHO, W / 2, H / 2, W, H).origin, [-ORTHO_DEPTH_M, 0, 0]);
    close(screenRayDir(ORTHO, 0, 0, W, H), [1, 0, 0]);
    const p = screenRay(PERSP, 30, 70, W, H);
    expect(p.origin).toBe(PERSP.position);
    close(p.dir, screenRayDir(PERSP, 30, 70, W, H));
  });
});

describe('UT-6302 projectToScreen は平行投影で右・上の成分を半幅・半高で割り、奥行きは視点からの視線の向き(後ろは負)', () => {
  it('a. 視点の前 b. 視点の後ろ', () => {
    const a = projectToScreen(ORTHO, [3, -10, 5], W, H);
    close([a.x, a.y, a.depth], [W, 0, 3]);
    const b = projectToScreen(ORTHO, [-5, 5, -2.5], W, H);
    close([b.x, b.y, b.depth], [W / 4, H * 0.75, -5]);
  });
});

describe('UT-6303 orbitToCamera は ortho で縮尺 距離 ÷ 300 を持たせ、interpolateCamera は b が持つときだけ縮尺を補間する', () => {
  const o: OrbitState = { target: [10, 0, 0], distance: 10, yaw: 0, pitch: 0, fov: 60 };
  it('a. orbitToCamera', () => {
    expect(orbitToCamera(o, true).orthoMpp).toBeCloseTo(10 / 300, 12);
    expect(orbitToCamera({ ...o, fov: 30 }, true).orthoMpp).toBeCloseTo(10 / 300, 12);
    expect('orthoMpp' in orbitToCamera(o)).toBe(false);
    close(orbitToCamera(o, true).position, [0, 0, 0]);
  });
  it('b. interpolateCamera', () => {
    expect(interpolateCamera(PERSP, { ...PERSP, orthoMpp: 0.1 }, 0.5).orthoMpp).toBe(0.1);
    expect(interpolateCamera({ ...PERSP, orthoMpp: 0.04 }, { ...PERSP, orthoMpp: 0.1 }, 0.5).orthoMpp).toBeCloseTo(0.07, 12);
    expect('orthoMpp' in interpolateCamera({ ...PERSP, orthoMpp: 0.04 }, { ...PERSP, position: [1, 0, 0] }, 0.5)).toBe(false);
  });
});

describe('UT-6304 sameNavState は種類と各値が一致するときだけ真', () => {
  it('一人称・オービット・種類違い・null', () => {
    const o: OrbitState = { target: [1, 2, 3], distance: 5, yaw: 10, pitch: -20, fov: 60 };
    expect(sameNavState({ kind: 'firstPerson', cam: PERSP }, { kind: 'firstPerson', cam: { ...PERSP, position: [0, 0, 0] } })).toBe(true);
    expect(sameNavState({ kind: 'firstPerson', cam: PERSP }, { kind: 'firstPerson', cam: { ...PERSP, yaw: 1 } })).toBe(false);
    expect(sameNavState({ kind: 'orbit', orbit: o }, { kind: 'orbit', orbit: { ...o, target: [1, 2, 3] } })).toBe(true);
    expect(sameNavState({ kind: 'orbit', orbit: o }, { kind: 'orbit', orbit: { ...o, pitchMax: 89.9 } })).toBe(false);
    expect(sameNavState({ kind: 'orbit', orbit: o }, { kind: 'firstPerson', cam: PERSP })).toBe(false);
    expect(sameNavState(null, null)).toBe(false);
  });
});

function navHarness() {
  const frames = new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined);
  const projected: CloudCamera[] = [];
  const nav = new CloudNavigator({
    frames,
    camera: createViewCamera(),
    size: () => ({ width: 1000, height: 500 }),
    now: () => 0,
    active: () => true,
    panDepth: () => 10,
    moveSpeed: () => 1,
    orbitMaxDistance: () => 1000,
    changed: () => undefined,
    projected: (cam) => projected.push(cam),
  });
  return { nav, projected };
}

describe('UT-6305 CloudNavigator.setOrtho はオービットと一人称を平行投影で写し直して projected を呼び、ホイールはオービットで距離、一人称で縮尺を IVION の倍率でカーソルを保って替える', () => {
  const o: OrbitState = { target: [10, 0, 0], distance: 10, yaw: 0, pitch: -20, fov: 60 };
  it('a. 入切 b. オービットのホイール c. 一人称 d. 同じ値 e. 一人称のホイール f. 範囲', () => {
    const { nav, projected } = navHarness();
    nav.setOrbit(o, false);
    expect(nav.camera?.orthoMpp).toBeUndefined();
    nav.setOrtho(true);
    expect(nav.ortho).toBe(true);
    expect(nav.camera?.orthoMpp).toBeCloseTo(10 / 300, 12);
    expect(projected.at(-1)).toBe(nav.camera);
    // オービットのホイール: 距離(と縮尺)に 1.1 ^ (deltaY ÷ 40) を掛ける
    nav.wheel(500, 250, 100);
    const s = nav.state;
    const d1 = s?.kind === 'orbit' ? s.orbit.distance : NaN;
    expect(d1).toBeCloseTo(10 * 1.1 ** 2.5, 9);
    expect(nav.camera!.orthoMpp!).toBeCloseTo(d1 / 300, 12);
    // 一人称も平行投影で描く。縮尺を決めていなければ ORTHO_INITIAL_MPP、決めれば その縮尺。状態は縮尺を持たない
    nav.set(PERSP);
    expect(nav.camera?.orthoMpp).toBe(ORTHO_INITIAL_MPP);
    nav.setOrtho(true, 0.04);
    expect(nav.camera?.orthoMpp).toBe(0.04);
    expect(nav.firstPersonOrthoMpp).toBe(0.04);
    const st = nav.state;
    expect(st?.kind === 'firstPerson' ? st.cam.orthoMpp : 0).toBeUndefined();
    const n = projected.length;
    nav.setOrtho(true);
    expect(projected.length).toBe(n);
    // 一人称のホイール: 位置は横へだけずれ、カーソルの指す所(視線の起点の横の位置)は同じ
    const cam0 = nav.camera!;
    const r0 = screenRay(cam0, 900, 100, 1000, 500);
    nav.wheel(900, 100, -100);
    const cam1 = nav.camera!;
    expect(cam1.orthoMpp).toBeCloseTo(0.04 * orthoWheelFactor(-100), 12);
    expect(orthoWheelFactor(-100)).toBeCloseTo(1.1 ** -2.5, 12);
    expect(nav.firstPersonOrthoMpp).toBeCloseTo(0.04 * 1.1 ** -2.5, 12);
    close(screenRay(cam1, 900, 100, 1000, 500).origin, r0.origin, 1e-9);
    expect([cam1.yaw, cam1.pitch]).toEqual([cam0.yaw, cam0.pitch]);
    // 範囲: 縮尺は 0.00025〜3.33 m/px、オービットの距離は 0.075〜1,000 m に挟む
    for (let i = 0; i < 40; i++) nav.wheel(500, 250, -400);
    expect(nav.camera!.orthoMpp).toBe(ORTHO_MPP_MIN);
    expect(orthoOrbitWheel(o, 100_000).distance).toBeCloseTo(1000, 9);
    expect(orthoOrbitWheel(o, -100_000).distance).toBeCloseTo(0.075, 12);
    nav.clear();
    expect(nav.ortho).toBe(true);
    nav.set(PERSP);
    nav.setOrtho(false);
    expect(nav.camera?.orthoMpp).toBeUndefined();
  });
});

describe('UT-6306 ViewCameras.activeCamera は平面図 > 点群の平行投影 > 透視で、writeOrthoCamera は視点の後ろ ORTHO_DEPTH_M に置いて縮尺 × 描く面の px で範囲を決める', () => {
  it('a. 切り替えの順 b. 写し', () => {
    const c = new ViewCameras();
    c.resize(200, 100);
    expect(c.activeCamera).toBe(c.camera);
    c.setCloudOrtho(ORTHO);
    expect(c.activeCamera).toBe(c.orthoCamera);
    c.setPlan({ cx: 0, cy: 0, height: 10 }, null);
    expect(c.activeCamera).toBe(c.planCamera);
    c.setPlan(null, null);
    expect(c.activeCamera).toBe(c.orthoCamera);
    c.setCloudOrtho(PERSP);
    expect(c.activeCamera).toBe(c.camera);
    c.setCloudOrtho(ORTHO);
    c.setCloudOrtho(null);
    expect(c.activeCamera).toBe(c.camera);
    const cam = c.orthoCamera;
    writeOrthoCamera({ ...ORTHO, position: [1, 2, 3] }, cam, W, H);
    close(cam.position.toArray(), [1 - ORTHO_DEPTH_M, 2, 3]);
    expect([cam.top, cam.bottom, cam.right, cam.left, cam.near, cam.far]).toEqual([5, -5, 10, -10, ORTHO_NEAR_M, ORTHO_FAR_M]);
    const ndc = new Vector3(1, 2, 3).project(cam);
    close([ndc.x, ndc.y], [0, 0], 1e-6);
    const corner = new Vector3(-50, 2 - 10, 3 + 5).project(cam);
    close([corner.x, corner.y], [1, 1], 1e-6);
  });
});

describe('UT-6319 窓の大きさを変えても平行投影の縮尺は変わらず、見える範囲が描く面の px に比例して変わる(IVION の updateOrthographicCameraParameters と同じ)', () => {
  it('a. 高さを 2 倍 b. 幅だけ変える c. 拾う 1 px の長さ', () => {
    const c = new ViewCameras();
    c.resize(W, H);
    c.setCloudOrtho(ORTHO);
    const cam = c.orthoCamera;
    expect([cam.top, cam.right]).toEqual([5, 10]);
    c.resize(W, 2 * H);
    expect([cam.top, cam.bottom, cam.right, cam.left]).toEqual([10, -10, 10, -10]);
    // 1 px が同じ長さ: 縦の 1 px の世界の長さ (top − bottom) ÷ 高さ は縮尺のまま
    expect((cam.top - cam.bottom) / (2 * H)).toBeCloseTo(0.1, 12);
    c.resize(3 * W, 2 * H);
    expect([cam.top, cam.right]).toEqual([10, 30]);
    expect(cameraMetersPerPx(ORTHO, 1, 2 * H)).toBe(cameraMetersPerPx(ORTHO, 1, H));
    // 画面の中央から右へ 100 px の視線の起点は、どの大きさでも横へ 10 m
    close(screenRay(ORTHO, W / 2 + 100, H / 2, W, H).origin, [-ORTHO_DEPTH_M, -10, 0]);
    close(screenRay(ORTHO, 2 * W / 2 + 100, 3 * H / 2, 2 * W, 3 * H).origin, [-ORTHO_DEPTH_M, -10, 0]);
  });
});

/** 1 点ずつのノード(恒等の変換)。 */
const nodeOf = (points: readonly Vec3[]): DrawnNode => {
  const lo = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k]!))) as unknown as Vec3;
  const hi = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k]!))) as unknown as Vec3;
  return {
    transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    min: lo,
    box: { min: lo, max: hi },
    count: points.length,
    positions: new Float32Array(points.flatMap((p) => [p[0] - lo[0], p[1] - lo[1], p[2] - lo[2]])),
    colors: new Uint8Array(points.length * 3),
  };
};

function orthoQuery(x: number, y: number): PickQuery {
  const c = new ViewCameras();
  c.resize(W, H);
  c.setCloudOrtho(ORTHO);
  const cam = c.orthoCamera;
  const ray = screenRay(ORTHO, x, y, W, H);
  return { x, y, radius: 6, width: W, height: H, viewProjection: multiply(cam.projectionMatrix.elements, cam.matrixWorldInverse.elements), near: 0, ray: { origin: ray.origin, direction: ray.dir }, focalPx: 100, ortho: { metersPerPx: cameraMetersPerPx(ORTHO, 1, H) } };
}

describe('UT-6307 pickCloudPoint は平行投影で視線に平行な線の近くの点のうち pickDepth の最も小さい点を選び、視点の後ろの点にも届く', () => {
  it('a. 前と後ろの点 b. 半径の外 c. pickDepth', () => {
    const q = orthoQuery(W / 2, H / 2);
    const hit = pickCloudPoint([nodeOf([[20, 0, 0], [-3, 0.05, 0]])], q);
    close(hit!.point, [-3, 0.05, 0], 1e-6);
    expect(hit!.depth).toBeCloseTo(ORTHO_DEPTH_M - 3, 6);
    expect(pickCloudPoint([nodeOf([[5, 1, 0]])], q)).toBeNull();
    expect(pickCloudPoint([nodeOf([[5, 0.5, 0]])], q)?.point[1]).toBeCloseTo(0.5, 6);
    expect(pickDepth(q, [7, 3, 3])).toBeCloseTo(ORTHO_DEPTH_M + 7, 9);
    const persp = { viewProjection: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 2, 0, 0, 0, 0], ray: q.ray };
    expect(pickDepth(persp, [1, 2, 3])).toBe(6);
  });
});

describe('UT-6308 取っ手は平行投影で視点の後ろも出し、大きさを 1 px の長さで決め、入れたときの箱の直方体と光線を平行にする', () => {
  it('a. frustumCorners b. placeCropHandles c. cursorRay', () => {
    const f = frustumCorners(ORTHO, W, H, -20, 20);
    close(f[0]!, [-20, 10, -5]);
    close(f[6]!, [20, -10, 5]);
    const box = cropBoxFromBounds({ min: [-4, -1, -1], max: [-2, 1, 1] });
    const behind = placeCropHandles(box, { cam: ORTHO, width: W, height: H, near: -ORTHO_DEPTH_M });
    expect(behind.filter((h) => h.handle.kind === 'corner')).toHaveLength(8);
    const face = behind.find((h) => h.handle.kind === 'face' && h.handle.axis === 1 && h.handle.sign === 1);
    const s = projectToScreen(ORTHO, face!.point!.site, W, H);
    close(face!.point!.px, [s.x, s.y]);
    expect(placeCropHandles(box, { cam: ORTHO, width: W, height: H, near: 0.1 }).filter((h) => h.point !== undefined)).toHaveLength(0);
    const r = cursorRay(ORTHO, 10, 20, W, H);
    const e = screenRay(ORTHO, 10, 20, W, H);
    close(r.origin, e.origin);
    close(r.dir, e.dir);
  });
});

describe('UT-6313 設定 projection は既定が透視で、2 つの値だけを受け、mergeSettings が上書きする', () => {
  it('a. 既定 b. parseSettingsPatch c. mergeSettings', () => {
    expect(DEFAULT_SETTINGS.projection).toBe('perspective');
    expect(parseSettingsPatch({ projection: 'ortho' })).toEqual({ projection: 'ortho' });
    expect(parseSettingsPatch({ projection: 'perspective' })).toEqual({ projection: 'perspective' });
    expect(parseSettingsPatch({ projection: 'iso' })).toBeNull();
    expect(mergeSettings(DEFAULT_SETTINGS, { projection: 'ortho' }).projection).toBe('ortho');
    expect(mergeSettings({ ...DEFAULT_SETTINGS, projection: 'ortho' }, { edl: true }).projection).toBe('ortho');
  });
});

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-6314 投影の選択肢の原文と辞書: viewport が view-projection を視点の操作のパネルのカメラの段に置いて設定の保存と setProjection へ配線し、オービットの選択肢が平行投影の間も押せ、辞書に名前の鍵がある', () => {
  it('原文', () => {
    const vp = read('app/viewport.ts');
    for (const s of ["id: 'view-projection'", "title: 'view.projectionTitle'", "this.setProjection(this.ortho() ? 'perspective' : 'ortho')", 'void this.#settings.patch({ projection })', 'c?.setProjection(projection)']) expect(vp, s).toContain(s);
    // 平行投影の間もオービットの入切を押せる(機能設計 §53.2。2026-11-06)
    expect(vp).not.toMatch(/id: 'view-orbit'[^}]*ortho\(\)/);
    expect(vp).toMatch(/id: 'view-projection'[^}]*disabled: noBox \|\| plan \}/);
    expect(vp).toContain('const plan = this.volume.measuring() && this.volume.plan();');
    // パノラマの表示では無効でなく出さない(視点の操作のボタンごと @if。機能設計 §53.4・§58.15、2026-11-07)。
    expect(vp).toMatch(/@if \(panoView\.kind\(\) === 'cloud'\) \{\s*<sv-view-ops-menu /);
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const view = (JSON.parse(read(`i18n/${lang}.json`)) as { view: Record<string, unknown> }).view;
      for (const k of ['projectionTitle']) expect(typeof view[k], `${lang} ${k}`).toBe('string');
    }
  });
});
