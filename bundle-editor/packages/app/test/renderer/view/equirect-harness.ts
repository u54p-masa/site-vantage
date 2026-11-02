// 正距円筒の表示の ViewController の試験の足場(test-unit/app-pano-equirect.yml の冒頭の「偽物」)。view-harness.ts と同じく ViewController を
// Node で直接作り、WebGL の要る ViewEngine の代わりに実物の ViewCameras・Scene と、フレームを試験が進める偽物を渡す。読み取りプロセスは実物の
// ReaderClient を偽の port でつなぎ、要求を記録して試験が応答を返す(panoLevel のタイルは段の幅だけを持つ偽の ImageBitmap に復号する)。
// 偽物は実物の型から Pick で導出し、実物に無い口を生やさない。
import { CloudOverlapService } from '../../../src/renderer/services/cloud-overlap.service.ts';
import { signal } from '@angular/core';
import { Scene, type Object3D, type WebGLRenderer } from 'three';
import { vi } from 'vitest';
import type { Quat } from '@bundle-editor/core/geometry';
import { ReaderClient, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { FromReader, PanoTile, ToReader } from '../../../src/shared/protocol.ts';
import type { BundleSummary, SummaryPanorama } from '../../../src/shared/summary.ts';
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
import { LookState } from '../../../src/renderer/view/look-controls.ts';
import { EditLayer } from '../../../src/renderer/view/edit-layer.ts';
import type { CropLayer } from '../../../src/renderer/view/crop-layer.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import type { MarkerLayer } from '../../../src/renderer/view/marker-layer.ts';
import { ViewController } from '../../../src/renderer/view/view-controller.ts';
import { ViewCameras, type ViewEngine } from '../../../src/renderer/view/view-engine.ts';
import { fakeProjectDeps } from '../services/fakes.ts';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { v0 } from '../edit/fixtures.ts';

/** canvas の偽物(ViewController と EquirectView が使う口だけ。実物の HTMLCanvasElement にある口)。 */
class FakeCanvas extends EventTarget {
  readonly style = { cursor: '' };
  getBoundingClientRect(): Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> {
    return { left: 0, top: 0, width: 0, height: 0 };
  }
  readonly captured: number[] = [];
  setPointerCapture(id: number): void {
    this.captured.push(id);
  }
}

type FakeRenderer = Pick<WebGLRenderer, 'getPixelRatio' | 'setClearColor'> & { readonly domElement: FakeCanvas };
type FakeEngine = Pick<ViewEngine, 'scene' | 'cameras' | 'camera' | 'width' | 'height' | 'onBeforeRender' | 'beforeEachRender' | 'requestRender' | 'setDraw' | 'setDepthOverlay'> & { readonly renderer: FakeRenderer };

/** M6 の最下段のタイルの幅(段 L の幅は 128 × 2^L)。 */
export const M6_BOTTOM = 128;

/** +z まわり θ° の四元数 [w, x, y, z]。 */
export const qz = (deg: number): Quat => [Math.cos((deg * Math.PI) / 360), 0, 0, Math.sin((deg * Math.PI) / 360)];

/** 地点(鍵は panoKey と同じ「データセットの位置 / 名前」= `0/<名前>`。2D マスクの対象 { dataset: 'ds-a', index } と行き来する)。 */
export function pano(name: string, quaternion: Quat = [1, 0, 0, 0], index = 0): SummaryPanorama {
  return { key: `0/${name}`, dataset: 0, index, name, position: [index * 5, 0, 1.6], quaternion, footprint: [index * 5, 0, 0], hidden: false, hasNvr: true, floor: null };
}

export function summaryOf(panoramas: readonly SummaryPanorama[]): BundleSummary {
  return {
    bundle: { path: '/s.bundle', fileName: 's.bundle', size: 1, serial: '1', siteName: '', kind: 'bundle' },
    datasets: [{ position: 0, folder: 'ds-a', displayName: 'd', panoramaFormat: 'equirect', rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], points: null, hasMap: false, mapFloor: null }],
    panoramas,
    floors: [],
    warnings: [],
  };
}

interface Req {
  readonly id: number;
  readonly op: string;
  readonly args: { readonly pano?: string; readonly level?: number; readonly regions?: readonly number[] | null };
}

export function equirectHarness(options: { width?: number; height?: number; summary?: BundleSummary; value?: ProjectValue } = {}) {
  if (typeof (globalThis as { window?: unknown }).window === 'undefined') vi.stubGlobal('window', new EventTarget());
  // タイルの復号: MIME の引数 level を段にした幅の偽の ImageBitmap(実物の口 width・height・close だけ)。Blob の中身は読まない(約束 1 つで済ませる)。
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    const level = Number(/level=(\d+)/.exec(blob.type)?.[1] ?? 0);
    const width = M6_BOTTOM * 2 ** level;
    return { width, height: width, close: () => undefined } satisfies Pick<ImageBitmap, 'width' | 'height' | 'close'>;
  });
  // 重ね表示の層とハンドルの形の canvas(実物の口 width・height・getContext だけ。2D の文脈は無い = null として描かない)。
  if (typeof (globalThis as { document?: unknown }).document === 'undefined') {
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
  }
  if (typeof (globalThis as { ImageData?: unknown }).ImageData === 'undefined') {
    vi.stubGlobal(
      'ImageData',
      class {
        readonly data: Uint8ClampedArray;
        readonly width: number;
        readonly height: number;
        constructor(data: Uint8ClampedArray, width: number, height: number) {
          this.data = data;
          this.width = width;
          this.height = height;
        }
      },
    );
  }
  const size = { width: options.width ?? 720, height: options.height ?? 360 };
  let now = 0;
  const frames = new Set<(now: number) => boolean>();
  const beforeEach = new Set<() => void>();
  const canvas = new FakeCanvas();
  const clearColors: unknown[] = [];
  const cameras = new ViewCameras();
  cameras.resize(size.width, size.height);
  const draws: ((() => void) | null)[] = [];
  const engine: FakeEngine = {
    scene: new Scene(),
    cameras,
    get camera() {
      return cameras.camera;
    },
    get width() {
      return size.width;
    },
    get height() {
      return size.height;
    },
    onBeforeRender: (fn) => {
      frames.add(fn);
      return () => frames.delete(fn);
    },
    beforeEachRender: (fn) => {
      beforeEach.add(fn);
      return () => beforeEach.delete(fn);
    },
    requestRender: () => undefined,
    setDraw: (fn) => void draws.push(fn),
    setDepthOverlay: () => undefined,
    renderer: { domElement: canvas, getPixelRatio: () => 1, setClearColor: (color) => void clearColors.push(color) },
  };
  // 読み取りプロセス: 要求を記録し、試験が応答を返す。
  const sent: Req[] = [];
  let listener: ((event: { data: unknown }) => void) | null = null;
  const port: ClientPort = {
    postMessage: (m: ToReader) => {
      if (m.t === 'req') sent.push({ id: m.id, op: m.op, args: m.args as Req['args'] });
    },
    addEventListener: ((type: string, fn: (event: { data: unknown }) => void) => {
      if (type === 'message') listener = fn;
    }) as ClientPort['addEventListener'],
    close: () => undefined,
  };
  const client = new ReaderClient(port);
  const nav = new NavigationService();
  const settings = new CloudSettings();
  const background = { cloud: signal(CLOUD_BACKGROUND_DEFAULT) };
  const cloudView = new CloudViewService();
  const selectedFloors = signal<readonly number[] | null>(null);
  const floors: Pick<FloorService, 'selectedFloors' | 'follow'> = { selectedFloors, follow: () => undefined };
  const selector: Pick<LodSelector, 'select'> = { select: () => [] };
  let markerUnder: string | null = null;
  const shown: string[][] = [];
  /** MarkerLayer.show に渡した深度の比べ方と浮かせる高さ(呼んだ順)。 */
  const markerShows: { readonly depthTest: boolean; readonly liftM: number }[] = [];
  const markers: Pick<MarkerLayer, 'show' | 'clear' | 'pick' | 'setHover' | 'setColors'> = { show: (points, depthTest, _colors, liftM) => {
    shown.push(points.map((p) => p.key));
    markerShows.push({ depthTest, liftM: liftM ?? 0 });
  }, clear: () => undefined, pick: () => markerUnder, setHover: () => false, setColors: () => undefined };
  const cropLayer: Pick<CropLayer, 'update' | 'setVisible' | 'dispose'> = { update: () => undefined, setVisible: () => undefined, dispose: () => undefined };
  const win = new EventTarget();
  const look = new LookState();
  const session: Pick<BundleSession, 'client'> = { client: signal<ReaderClient | null>(client) };
  const hiddenClouds = signal<ReadonlySet<number>>(new Set());
  const overlap = new CloudOverlapService({ storage: { getItem: () => null, setItem: () => undefined } });
  const controller = new ViewController(
    engine as unknown as ViewEngine,
    { session: session as BundleSession, nav, settings, floors, addWarning: () => undefined, cloudView, style: { colors: signal(new Map()), numbered: signal(new Set()), hiddenClouds }, background, overlap },
    { selector, markers, cropLayer, now: () => now, window: win as unknown as Window, look, pickPoint: () => null },
  );
  nav.attach(controller);
  const project = new ProjectStore(fakeProjectDeps().deps);
  // プロジェクトは V0(app-edit.yml の冒頭。M は地点 P の 2D マスク)を開いた状態にする。
  const value = options.value ?? v0();
  project.applyProbe({ kind: 'opened', defaultPath: '/d/s.mask.json', path: '/d/s.mask.json', value, migration: null }, '/d/s.bundle', value.source as Parameters<ProjectStore['applyProbe']>[2]);
  const edit = new EditStore({ project, volumeLabel: () => 'ボリューム', mask2dLabel: () => 'Panoマスク' });
  const overlayLayer = signal<ReturnType<OverlayService['layer']>>(null);
  const overlay: Pick<OverlayService, 'layer' | 'dragMove' | 'dragEnd'> = { layer: overlayLayer, dragMove: () => undefined, dragEnd: () => undefined };
  const preview: Pick<PreviewService, 'setDragging'> = { setDragging: () => undefined };
  const cloudPreview: Pick<CloudPreviewService, 'setDragging'> = { setDragging: () => undefined };
  controller.attachEdit({ edit, overlay: overlay as OverlayService, preview: preview as PreviewService, cloudPreview, hoverId: () => null, valueLabel: () => undefined });
  const summary = options.summary ?? summaryOf([pano('P')]);

  const respond = (id: number, value: unknown): void => listener?.({ data: { t: 'res', id, ok: true, value } satisfies FromReader });
  const tiles = (level: number, regions: readonly number[]): PanoTile[] => regions.map((region) => ({ region, mime: `image/jpeg;level=${level}` as PanoTile['mime'], bytes: new Uint8Array([level]) }));
  const levelReqs = () => sent.filter((r) => r.op === 'panoLevel');
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  // フレームの時刻は描く時機の実物(requestAnimationFrame)と同じく performance.now の時計に揃える(フェードの始まりは performance.now で取るため)。
  const frame = (): void => {
    now = Math.max(now + 16, performance.now());
    for (const fn of [...frames]) if (!fn(now)) frames.delete(fn);
    for (const fn of [...beforeEach]) fn();
  };

  const h = {
    controller,
    nav,
    edit,
    look,
    engine,
    settings,
    background,
    overlap,
    hiddenClouds,
    /** 読み取りプロセスからの通知を受けたことにする。 */
    async emit(message: FromReader): Promise<void> {
      listener?.({ data: message });
      await flush();
    },
    clearColors,
    canvas,
    win,
    sent,
    draws,
    size,
    overlayLayer,
    selectedFloors,
    /** MarkerLayer.show に渡した地点の鍵(呼ばれた順)。 */
    shown,
    markerShows,
    /** 要求に値で答える(markers など)。 */
    async respond(id: number, value: unknown): Promise<void> {
      respond(id, value);
      await flush();
    },
    /** 要求を失敗で答える。 */
    async failRequest(id: number): Promise<void> {
      listener?.({ data: { t: 'res', id, ok: false, error: { code: 'NVR_TYPE', params: {} } } satisfies FromReader });
      await flush();
    },
    setMarkerUnder(key: string | null) {
      markerUnder = key;
    },
    get now() {
      return now;
    },
    advance(ms: number) {
      now += ms;
    },
    levelReqs,
    /** まだ答えていない panoLevel の要求。 */
    pending(): Req[] {
      return levelReqs().filter((r) => !answered.has(r.id));
    },
    /** panoLevel の要求に答え、復号と 1 フレーム 1 区画の差し替えが済むまでフレームを進める。 */
    async answer(req: Req): Promise<void> {
      answered.add(req.id);
      const regions = req.args.regions ?? Array.from({ length: 32 }, (_, m) => m);
      respond(req.id, tiles(req.args.level ?? 0, regions));
      await h.settle();
    },
    /** panoLevel の要求を失敗で答える。 */
    fail(req: Req): void {
      answered.add(req.id);
      listener?.({ data: { t: 'res', id: req.id, ok: false, error: { code: 'NVR_TYPE', params: {} } } satisfies FromReader });
    },
    /** 約束と描く時機を進める。 */
    async settle(): Promise<void> {
      for (let i = 0; i < 80; i++) {
        await flush();
        if (frames.size === 0) {
          await flush();
          if (frames.size === 0) break;
        }
        frame();
      }
    },
    /** 地点を開く(最下段の要求に答えるまで)。 */
    async open(s: BundleSummary = summary): Promise<void> {
      controller.setSummary(s);
      await flush();
      const first = h.pending()[0];
      if (first !== undefined) await h.answer(first);
    },
    pointer(type: string, x: number, y: number, button = 0, target: EventTarget = canvas): Event {
      const e = Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, button, pointerId: 1, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, deltaY: 0 });
      target.dispatchEvent(e);
      if (target === canvas && (type === 'pointerup' || type === 'pointercancel')) canvas.captured.length = 0;
      return e;
    },
    /** canvas の外へ出て放す(view-harness の releaseOutside と同じ順。捕まえていなければ canvas に放しが届かない)。 */
    releaseOutside(x: number, y: number, button = 0): void {
      const win = (globalThis as unknown as { window: EventTarget }).window;
      if (canvas.captured.length === 0) {
        h.pointer('pointerleave', x, y, button);
        h.pointer('pointermove', x, y, button, win);
        h.pointer('pointerup', x, y, button, win);
        return;
      }
      h.pointer('pointermove', x, y, button);
      h.pointer('pointermove', x, y, button, win);
      h.pointer('pointerup', x, y, button);
      h.pointer('pointerup', x, y, button, win);
      h.pointer('pointerleave', x, y, button);
    },
    /** 押して to まで動かして離す(動きは window へも流す)。 */
    drag(button: number, from: readonly [number, number], to: readonly [number, number]): void {
      h.pointer('pointerdown', from[0], from[1], button);
      for (const t of [canvas, (globalThis as unknown as { window: EventTarget }).window]) h.pointer('pointermove', to[0], to[1], button, t);
      for (const t of [canvas, (globalThis as unknown as { window: EventTarget }).window]) h.pointer('pointerup', to[0], to[1], button, t);
    },
    wheel(x: number, y: number, deltaY: number): void {
      const e = Object.assign(new Event('wheel', { cancelable: true }), { clientX: x, clientY: y, deltaY });
      canvas.dispatchEvent(e);
    },
    /** 平面のシーン(平面の EditLayer の group の親の親)。refreshEdit を 1 回呼んで見つける。 */
    planeScene(): Object3D {
      const spy = vi.spyOn(EditLayer.prototype, 'update');
      controller.refreshEdit();
      const layer = spy.mock.contexts.find((c) => (c as EditLayer).group.parent !== engine.scene) as EditLayer | undefined;
      spy.mockRestore();
      if (layer === undefined) throw new Error('平面の EditLayer が無い');
      return layer.group.parent!.parent!;
    },
    dispose() {
      controller.dispose();
      vi.unstubAllGlobals();
    },
  };
  const answered = new Set<number>();
  return h;
}
