// 3D モデルの入力・拾う口の試験の共通(詳細設計 §14.6.3・§14.7)。WebGL の無い three の Scene とカメラで組み、点群は描いているノードの偽、層と場面は実物を使う。
// カメラは視点 position から +Y を向く縦の画角 90°・200 × 200 px(焦点距離 100 px、画面の中心が (100, 100))。
import { BoxGeometry, type BufferGeometry, Mesh, MeshBasicMaterial, Scene } from 'three';
import { vi } from 'vitest';
import type { AffineMatrix12 } from '../../../../src/shared/bridge-api.ts';
import type { PlacementRecord } from '../../../../src/shared/model3d-api.ts';
import type { Vec3 } from '../../../../src/shared/node-box.ts';
import { Model3dSceneService, rowFromRecord } from '../../../../src/renderer/services/model3d-scene.service.ts';
import type { CloudCamera } from '../../../../src/renderer/view/cloud-camera.ts';
import { screenRayDir } from '../../../../src/renderer/view/cloud-camera.ts';
import type { PointerClaim } from '../../../../src/renderer/view/cloud-navigator.ts';
import { writeCloudCamera } from '../../../../src/renderer/view/cloud-navigator.ts';
import type { NodeLoader } from '../../../../src/renderer/view/cloud-view.ts';
import { Model3dController, type Model3dControllerDeps, type Model3dSitePort } from '../../../../src/renderer/view/model3d/model3d-controller.ts';
import { Model3dLayer } from '../../../../src/renderer/view/model3d/model3d-layer.ts';
import type { RelocationSettings } from '../../../../src/renderer/view/model3d/relocation.ts';
import { NodeTree } from '../../../../src/renderer/view/node-tree.ts';
import { type DrawnNode, PICK_RADIUS_PX, type PickQuery, cloudPickable, multiply } from '../../../../src/renderer/view/pick.ts';
import { SiteViewController, type ViewEnginePort } from '../../../../src/renderer/view/site-view-controller.ts';
import { FrameScheduler, ViewCameras, createViewCamera } from '../../../../src/renderer/view/view-engine.ts';

export const SIZE = 200;
const IDENTITY16 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const IDENTITY12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** 視点 position から +Y を向くカメラ。 */
export function cameraAt(position: Vec3 = [0, 0, 0]): CloudCamera {
  return { position, yaw: 90, pitch: 0, fov: 90 };
}

/** 視点 position から +Y を向くカメラの問い。 */
export function queryAt(x: number, y: number, position: Vec3 = [0, 0, 0], over: Partial<PickQuery> = {}): PickQuery {
  return queryFor(cameraAt(position), x, y, over);
}

/** 任意のカメラ(縦の画角 90° を前提に焦点距離 100 px)の問い。 */
export function queryFor(cam: CloudCamera, x: number, y: number, over: Partial<PickQuery> = {}): PickQuery {
  const position = cam.position;
  const camera = createViewCamera();
  camera.aspect = 1;
  camera.near = 0.1;
  camera.far = 1e7;
  writeCloudCamera(cam, camera);
  return {
    x,
    y,
    radius: PICK_RADIUS_PX,
    width: SIZE,
    height: SIZE,
    viewProjection: multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements),
    near: 0.1,
    ray: { origin: position, direction: screenRayDir(cam, x, y, SIZE, SIZE) },
    focalPx: 100,
    ...over,
  };
}

/** サイト座標の点を持つ描いているノード(transform は単位、最小の角は min)。 */
export function nodeOf(points: readonly Vec3[], min: Vec3 = [0, 0, 0]): DrawnNode {
  const positions = new Float32Array(points.length * 3);
  points.forEach((p, i) => positions.set([p[0] - min[0], p[1] - min[1], p[2] - min[2]], i * 3));
  const lo: Vec3 = [0, 1, 2].map((a) => Math.min(...points.map((p) => p[a]!), min[a]!) - 1) as unknown as Vec3;
  const hi: Vec3 = [0, 1, 2].map((a) => Math.max(...points.map((p) => p[a]!), min[a]!) + 1) as unknown as Vec3;
  return { transform: IDENTITY16, min, box: { min: lo, max: hi }, count: points.length, positions, colors: new Uint8Array(points.length * 3) };
}

/** 中心 center・辺 size の箱のメッシュ(局所の原点が中心)。 */
export function boxMesh(size: readonly [number, number, number] = [1, 1, 1], geometry?: BufferGeometry): Mesh {
  return new Mesh(geometry ?? new BoxGeometry(size[0], size[1], size[2]), new MeshBasicMaterial());
}

/** 試験の記録(位置 p、スケールの属性なし)。 */
export function record(id: string, p: Vec3): PlacementRecord {
  return {
    formatVersion: 1,
    id,
    siteId: 1,
    hasIcon: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    title: id,
    description: '',
    position: { x: p[0], y: p[1], z: p[2] },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    attributes: [],
    held: {},
  };
}

const NO_CORRECTION = { leftToRight: false, upCorrection: 'none', originCorrection: 'none' } as const;

/** 実物の SiteViewController・Model3dLayer・Model3dSceneService・Model3dController を、WebGL の無い Scene で組む。 */
export function model3dHarness(o: { pointerClaims?: readonly PointerClaim[]; camera?: Vec3; drawn?: () => readonly DrawnNode[]; over?: Partial<Model3dControllerDeps> } = {}) {
  let now = 1000;
  const frames = new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined);
  const cameras = new ViewCameras();
  const camera = cameras.camera;
  camera.aspect = 1;
  const engine: ViewEnginePort = {
    scene: new Scene(),
    camera,
    get activeCamera() {
      return cameras.activeCamera;
    },
    setPlan: (view, box) => cameras.setPlan(view, box),
    width: SIZE,
    height: SIZE,
    pixelRatio: 1,
    requestRender: vi.fn(),
    onBeforeRender: (fn) => frames.onBeforeRender(fn),
    beforeEachRender: (fn) => frames.beforeEachRender(fn),
    onResize: () => () => true,
    onContextLost: () => () => true,
    onContextRestored: () => () => true,
    setBackground: vi.fn(),
    dispose: vi.fn(),
  };
  const loader: NodeLoader = { loadNode: () => new Promise(() => undefined), loadProxy: () => new Promise(() => undefined) };
  const site = new SiteViewController({ engine, loader, stats: () => undefined, contextLost: () => true, fatal: () => undefined, now: () => now, schedule: () => undefined, ...(o.pointerClaims === undefined ? {} : { pointerClaims: o.pointerClaims }) });
  site.setDatasets([0]);
  site.addPrepared(0, { rootBox: { min: [-100, -100, -100], max: [100, 100, 100] }, matrix: IDENTITY12, tree: new NodeTree({ nodes: [{ name: 'r', points: 10, offset: 0, size: 10 }], proxies: [] }, null), pointBytes: 26 });
  site.navigator.set(cameraAt(o.camera));
  const layer = new Model3dLayer(engine);
  const scene = new Model3dSceneService();
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const events = { openMenu: vi.fn(), closeMenu: vi.fn(), planeFitFailed: vi.fn() };
  const settings: { measureTool: boolean; menuOpen: boolean; simultaneous: boolean; scaleLocked: boolean; relocation: RelocationSettings } = {
    measureTool: false,
    menuOpen: false,
    simultaneous: false,
    scaleLocked: false,
    relocation: { limit: 'horizontal', pivot: 'origin', levelHorizontal: false, alignToFace: false },
  };
  // 点群は描いているノードの偽から拾う(CloudView の実物はノードを持たない)。他は実物の SiteViewController へ渡す。
  const drawn = o.drawn;
  const sitePort: Model3dSitePort =
    drawn === undefined
      ? site
      : {
          pickQuery: (x, y) => site.pickQuery(x, y),
          cloudPickable: cloudPickable({ drawnNodes: () => [...drawn()] }),
          // 点群の表示の地は点群の偽、パノラマの表示は実物の奥行きの画像の面。
          get groundPickable() {
            return site.panoOn ? site.groundPickable : this.cloudPickable;
          },
          get panoOn() {
            return site.panoOn;
          },
          panoHides: (p) => site.panoHides(p),
          fitSphere: (c, r) => site.fitSphere(c, r),
          refreshFar: () => site.refreshFar(),
          get camera() {
            return site.camera;
          },
          viewSize: () => site.viewSize(),
          requestRender: () => site.requestRender(),
          poiAt: (x, y) => site.poiAt(x, y),
        };
  const controller = new Model3dController({
    site: sitePort,
    layer,
    scene,
    events,
    drawnNodes: o.drawn ?? (() => []),
    measureTool: () => settings.measureTool,
    menuOpen: () => settings.menuOpen,
    relocation: () => settings.relocation,
    scaleLocked: () => settings.scaleLocked,
    simultaneous: () => settings.simultaneous,
    selectionBox: () => null,
    schedule: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return t;
    },
    cancelSchedule: (h) => void ((h as { cancelled: boolean }).cancelled = true),
    ...o.over,
  });
  const offModel3d = site.useModel3d(controller);
  /** モデルを置いて、場面に表示中・ロックを外した行を足す。 */
  const addModel = (id: string, p: Vec3, mesh: Mesh = boxMesh(), row: { visible?: boolean; locked?: boolean } = {}): Mesh => {
    layer.add(id, mesh, NO_CORRECTION, { position: p, quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, { visible: row.visible ?? true });
    scene.upsertRow({ ...rowFromRecord({ id, version: 'v1', content: record(id, p), writable: true }), visible: row.visible ?? true, locked: row.locked ?? false, load: 'ready' });
    return mesh;
  };
  const fireTimers = (): void => {
    for (const t of timers.splice(0)) if (!t.cancelled) t.fn();
  };
  return { site, engine, layer, scene, controller, events, settings, timers, fireTimers, addModel, offModel3d, advance: (ms: number) => (now += ms) };
}
