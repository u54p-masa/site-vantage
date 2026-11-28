// ViewController を Node で直接作る試験の足場(test-unit/app-cloud-view.yml・app-cloud-crop.yml の冒頭の「偽物」)。
// WebGL の要る ViewEngine の代わりに、実物の ViewCameras・Scene と、フレームを試験が進める描く時機の口を持つ偽物を渡す。
// 偽物は実物の型から Pick で導出し、実物に無い口を生やさない。読み取りプロセスは実物の ReaderClient を偽の port でつなぎ、要求を記録する。
import { CloudOverlapService } from '../../../src/renderer/services/cloud-overlap.service.ts';
import { signal } from '@angular/core';
import { Scene, type Object3D, type WebGLRenderer } from 'three';
import { vi } from 'vitest';
import { ReaderClient, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { ToReader } from '../../../src/shared/protocol.ts';
import type { BundleSummary, SummaryPanorama } from '../../../src/shared/summary.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';
import { CloudSettings } from '../../../src/renderer/services/cloud-settings.service.ts';
import { CLOUD_BACKGROUND_DEFAULT } from '../../../src/renderer/services/view-background.ts';
import { CloudViewService } from '../../../src/renderer/services/cloud-view.service.ts';
import { EditStore } from '../../../src/renderer/services/edit-store.service.ts';
import type { FloorService } from '../../../src/renderer/services/floor.service.ts';
import { NavigationService } from '../../../src/renderer/services/navigation.service.ts';
import type { OverlayService } from '../../../src/renderer/services/overlay.service.ts';
import type { CloudPreviewService } from '../../../src/renderer/services/cloud-preview.service.ts';
import type { PreviewService } from '../../../src/renderer/services/preview.service.ts';
import { ProjectStore } from '../../../src/renderer/services/project-store.service.ts';
import type { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { LookState } from '../../../src/renderer/view/look-controls.ts';
import { CloudView } from '../../../src/renderer/view/cloud-view.ts';
import type { CropLayer, CropLayerState } from '../../../src/renderer/view/crop-layer.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import type { MarkerLayer } from '../../../src/renderer/view/marker-layer.ts';
import type { NumberLabelLayer } from '../../../src/renderer/view/number-label-layer.ts';
import type { DatasetStyleService } from '../../../src/renderer/services/dataset-style.service.ts';
import { ViewController } from '../../../src/renderer/view/view-controller.ts';
import { ViewCameras, type ViewEngine } from '../../../src/renderer/view/view-engine.ts';
import type { DepthOverlay } from '../../../src/renderer/view/cloud-depth.ts';
import { fakeProjectDeps } from '../services/fakes.ts';

/** canvas の偽物(ViewController が使う口だけ。実物の HTMLCanvasElement にある口)。 */
class FakeCanvas extends EventTarget {
  readonly style = { cursor: '' };
  readonly captured: number[] = [];
  getBoundingClientRect(): Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> {
    return { left: 0, top: 0, width: W, height: H };
  }
  setPointerCapture(id: number): void {
    this.captured.push(id);
  }
}

export const W = 300;
export const H = 200;

type FakeRenderer = Pick<WebGLRenderer, 'getPixelRatio' | 'setClearColor'> & { readonly domElement: FakeCanvas };
type FakeEngine = Pick<ViewEngine, 'scene' | 'cameras' | 'camera' | 'width' | 'height' | 'onBeforeRender' | 'beforeEachRender' | 'requestRender' | 'setDraw' | 'setDepthOverlay' | 'setEdl'> & { readonly renderer: FakeRenderer };

/** 地点の要約(cam_head = position、footprint は z 0 の真下)。 */
export function pano(key: string, position: Vec3, extra: Partial<SummaryPanorama> = {}): SummaryPanorama {
  return { key, dataset: 0, index: 0, name: key, position, quaternion: [1, 0, 0, 0], footprint: [position[0], position[1], 0], hidden: false, hasNvr: true, floor: null, ...extra };
}

export function summaryOf(panoramas: readonly SummaryPanorama[], floors: BundleSummary['floors'] = []): BundleSummary {
  return {
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '', kind: 'bundle' },
    datasets: [{ position: 0, folder: 'd', displayName: 'd', panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: 3, hasMap: false, mapFloor: null }],
    panoramas,
    floors,
    warnings: [],
  };
}

export interface HarnessOptions {
  readonly summary?: BundleSummary;
  /** 押した点・画面の中央に当たる点(既定は無し)。 */
  readonly pick?: Vec3 | null;
  /** 最初の地点の最下段を要求したまま始める(既定は読み取りプロセスをつなぐ前に要約を渡し、最初の地点へ向かっていない状態から始める)。 */
  readonly firstMoveInFlight?: boolean;
}

export function controllerHarness(options: HarnessOptions = {}) {
  if (typeof (globalThis as { window?: unknown }).window === 'undefined') vi.stubGlobal('window', new EventTarget());
  let now = 0;
  const frames = new Set<(now: number) => boolean>();
  const beforeEach = new Set<() => void>();
  let renders = 0;
  const canvas = new FakeCanvas();
  const clearColors: unknown[] = [];
  const cameras = new ViewCameras();
  cameras.resize(W, H);
  /** setDepthOverlay に渡した層と点群表示かの問い(呼んだ順。null は外した)。 */
  const depthOverlays: ({ readonly layer: DepthOverlay; readonly cloud: () => boolean } | null)[] = [];
  /** setEdl に渡した点群の根(呼んだ順。null は切った)。 */
  const edls: (Object3D | null)[] = [];
  const engine: FakeEngine = {
    scene: new Scene(),
    cameras,
    get camera() {
      return cameras.camera;
    },
    width: W,
    height: H,
    onBeforeRender: (fn) => {
      frames.add(fn);
      return () => frames.delete(fn);
    },
    beforeEachRender: (fn) => {
      beforeEach.add(fn);
      return () => beforeEach.delete(fn);
    },
    requestRender: () => void renders++,
    setDraw: () => undefined,
    setDepthOverlay: (layer, cloud) => void depthOverlays.push(layer === null ? null : { layer, cloud: cloud ?? (() => false) }),
    setEdl: (cloud) => void edls.push(cloud),
    renderer: { domElement: canvas, getPixelRatio: () => 1, setClearColor: (color) => void clearColors.push(color) },
  };
  // 読み取りプロセス: 要求を記録し、応答はしない(保留のまま)。
  const sent: ToReader[] = [];
  const port: ClientPort = { postMessage: (m) => void sent.push(m), addEventListener: (() => undefined) as ClientPort['addEventListener'], close: () => undefined };
  const client = new ReaderClient(port);
  const nav = new NavigationService();
  const settings = new CloudSettings();
  const background = { cloud: signal(CLOUD_BACKGROUND_DEFAULT) };
  const cloudView = new CloudViewService();
  const selectedFloors = signal<readonly number[] | null>(null);
  const follows: (number | null)[] = [];
  const floors: Pick<FloorService, 'selectedFloors' | 'follow'> = { selectedFloors, follow: (p) => void follows.push(p.floor) };
  const selects: { readonly at: number; readonly crop: unknown; readonly ortho: boolean; readonly datasets: number[]; readonly budget: number; readonly limits: unknown }[] = [];
  const selector: Pick<LodSelector, 'select'> = {
    select: (view, trees, budget, crop = null, _weights = null, limits) => {
      selects.push({ at: now, crop, ortho: view.camera.type === 'OrthographicCamera', datasets: trees.map((t) => t.dataset), budget, limits });
      return [];
    },
  };
  const shown: { readonly at: number; readonly keys: string[]; readonly depthTest: boolean }[] = [];
  /** MarkerLayer.show に渡した浮かせる高さ(呼んだ順。省いたら実物の既定の 0)。 */
  const markerLifts: number[] = [];
  const colorWrites: ReadonlyMap<number, string>[] = [];
  const markers: Pick<MarkerLayer, 'show' | 'clear' | 'pick' | 'setHover' | 'setColors'> = {
    show: (points, depthTest, _colors, liftM) => {
      highlighted = null;
      markerLifts.push(liftM ?? 0);
      shown.push({ at: now, keys: points.map((p) => p.key), depthTest });
    },
    clear: () => void (highlighted = null),
    pick: () => {
      markerPicks++;
      return markerUnder;
    },
    setHover: (key) => {
      if (key === highlighted) return false;
      highlighted = key;
      return true;
    },
    setColors: (colors) => void colorWrites.push(colors),
  };
  // データセットの色と「#」(試験が書き換える)と、番号の層の偽物(渡された地点と点群表示かを記録する)。
  const styleColors = signal<ReadonlyMap<number, string>>(new Map());
  const styleNumbered = signal<ReadonlySet<number>>(new Set());
  const styleHidden = signal<ReadonlySet<number>>(new Set());
  const style: Pick<DatasetStyleService, 'colors' | 'numbered' | 'hiddenClouds'> = { colors: styleColors, numbered: styleNumbered, hiddenClouds: styleHidden };
  const labelDraws: { readonly at: number; readonly texts: string[]; readonly active: boolean; readonly colors: string[]; readonly positions: readonly Vec3[] }[] = [];
  const numberLabels: Pick<NumberLabelLayer, 'draw'> = {
    draw: (_camera, spots, active) => void labelDraws.push({ at: now, texts: spots.map((s) => s.text), active, colors: spots.map((s) => s.color), positions: spots.map((s) => s.position) }),
  };
  let markerUnder: string | null = null;
  /** 強調している地点(実物の MarkerLayer と同じく、変わったときだけ setHover が真)と、当たりを取った回数。 */
  let highlighted: string | null = null;
  let markerPicks = 0;
  const cropStates: (CropLayerState | null)[] = [];
  const cropVisible: boolean[] = [];
  const cropLayer: Pick<CropLayer, 'update' | 'setVisible' | 'dispose'> = {
    update: (s) => void cropStates.push(s),
    setVisible: (v) => void cropVisible.push(v),
    dispose: () => undefined,
  };
  const win = new EventTarget();
  const look = new LookState();
  // 押した点の取り方(描いているノードからの取り方は point-pick の試験が持つ)を差し替え、呼び出しを記録する。
  let pick: Vec3 | null = options.pick ?? null;
  const picks: [number, number][] = [];
  const clientSignal = signal<ReaderClient | null>(options.firstMoveInFlight === true ? client : null);
  const session: Pick<BundleSession, 'client'> = { client: clientSignal };
  const scene = engine.scene;
  const cloud = new CloudView(scene, () => client, { stats: () => undefined, failed: () => undefined, changed: () => undefined }, selector);
  const controller = new ViewController(
    engine as unknown as ViewEngine,
    { session: session as BundleSession, nav, settings, floors, addWarning: () => undefined, cloudView, style, background, overlap: new CloudOverlapService({ storage: { getItem: () => null, setItem: () => undefined } }) },
    {
      cloud,
      markers,
      numberLabels,
      cropLayer,
      now: () => now,
      window: win as unknown as Window,
      look,
      pickPoint: (x, y) => {
        picks.push([x, y]);
        return pick;
      },
    },
  );
  const project = new ProjectStore(fakeProjectDeps().deps);
  const edit = new EditStore({ project, volumeLabel: () => 'ボリューム', mask2dLabel: () => 'Panoマスク' });
  const overlay: Pick<OverlayService, 'layer' | 'dragMove' | 'dragEnd'> = { layer: signal(null), dragMove: () => undefined, dragEnd: () => undefined };
  const preview: Pick<PreviewService, 'setDragging'> = { setDragging: () => undefined };
  const cloudPreview: Pick<CloudPreviewService, 'setDragging'> = { setDragging: () => undefined };
  controller.attachEdit({ edit, overlay: overlay as OverlayService, preview: preview as PreviewService, cloudPreview, hoverId: () => null, valueLabel: () => undefined });
  const summary = options.summary ?? summaryOf([pano('P', [10, 0, 1.6])]);
  controller.setSummary(summary);
  clientSignal.set(client);

  const pointer = (type: string, x: number, y: number, button = 0, mods: { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean } = {}): void => {
    const e = Object.assign(new Event(type), { clientX: x, clientY: y, button, pointerId: 1, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods });
    canvas.dispatchEvent(e);
    if (type === 'pointerup' || type === 'pointercancel') canvas.captured.length = 0;
  };
  /** canvas の外へ出て放す(実物の Chromium で測った順): 捕まえていれば canvas が動きと放しを受けて window へ泡立ち、その後に pointerleave。捕まえていなければ出た時に pointerleave で、放しは window だけに届く。 */
  const releaseOutside = (x: number, y: number, button = 0): void => {
    const toWindow = (type: string): void => void (globalThis as unknown as { window: EventTarget }).window.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, button, pointerId: 1 }));
    if (canvas.captured.length === 0) {
      pointer('pointerleave', x, y, button);
      toWindow('pointermove');
      toWindow('pointerup');
      return;
    }
    pointer('pointermove', x, y, button);
    toWindow('pointermove');
    pointer('pointerup', x, y, button);
    toWindow('pointerup');
    pointer('pointerleave', x, y, button);
  };
  return {
    controller,
    background,
    clearColors,
    cloud,
    summary,
    nav,
    settings,
    cloudView,
    edit,
    project,
    floors: { selectedFloors, follows },
    sent,
    selects,
    shown,
    markerLifts,
    style: { colors: styleColors, numbered: styleNumbered, hiddenClouds: styleHidden },
    colorWrites,
    labelDraws,
    cropStates,
    cropVisible,
    canvas,
    engine,
    depthOverlays,
    edls,
    win,
    picks,
    get renders() {
      return renders;
    },
    setPick(p: Vec3 | null) {
      pick = p;
    },
    get pick() {
      return pick;
    },
    get highlighted() {
      return highlighted;
    },
    get markerPicks() {
      return markerPicks;
    },
    setMarkerUnder(key: string | null) {
      markerUnder = key;
    },
    /** 時計を進める(フレームは呼ばない)。 */
    advance(ms: number) {
      now += ms;
    },
    get now() {
      return now;
    },
    /** 時計を t まで進めて 1 フレーム(onBeforeRender の関数を呼び、偽を返したものを外す)。 */
    frame(t: number) {
      now = t;
      for (const fn of [...frames]) if (!fn(t)) frames.delete(fn);
      for (const fn of [...beforeEach]) fn();
    },
    get activeFrames() {
      return frames.size;
    },
    /** 点群表示へ入る(パノラマ表示の向き・画角を (yaw, pitch, fov) にしてから)。 */
    enterCloud(at: { position: Vec3; yaw?: number; pitch?: number; fov?: number }) {
      cameras.perspective.position.set(...at.position);
      look.setYaw(at.yaw ?? 0);
      look.setPitch(at.pitch ?? 0);
      look.setFov(at.fov ?? 75);
      controller.setMode('cloud');
    },
    look,
    camera(): CloudCamera {
      return controller.navigator.camera!;
    },
    setCamera(c: CloudCamera) {
      controller.navigator.set(c);
    },
    pointer,
    releaseOutside,
    /** 押して to まで動かして離す。 */
    drag(button: number, from: [number, number], to: [number, number], mods: { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean } = {}) {
      pointer('pointerdown', from[0], from[1], button, mods);
      pointer('pointermove', to[0], to[1], button, mods);
      pointer('pointerup', to[0], to[1], button, mods);
    },
    key(type: 'keydown' | 'keyup', code: string, mods: { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean } = {}) {
      const e = Object.assign(new Event(type, { cancelable: true }), { code, key: code, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...mods });
      win.dispatchEvent(e);
      return e;
    },
    dispose() {
      controller.dispose();
    },
  };
}
