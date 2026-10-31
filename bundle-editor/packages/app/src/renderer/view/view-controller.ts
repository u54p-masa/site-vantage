// ビューの制御(詳細設計 §5.11〜§5.15)。地点の移動(最下段 → フェード → 上の段・マーカー・先読み)、表示の切り替え、点群の準備と LOD。
import { Vector3 } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { cloudMarkerPoints, cloudPrepareOrder, prefetchTargets } from '../../shared/floors.ts';
import { LEVEL_COUNT, REGION_COUNT, rotateByQuatInverse, visibleRegions, type PanoFormat } from '../../shared/pano-geometry.ts';
import { APP_ERROR_CODES, type PanoTile } from '../../shared/protocol.ts';
import { firstPanorama, type BundleSummary, type SummaryPanorama } from '../../shared/summary.ts';
import type { BundleSession } from '../services/bundle-session.service.ts';
import type { CloudSettings } from '../services/cloud-settings.service.ts';
import type { FloorService } from '../services/floor.service.ts';
import type { NavigationService, ViewMode } from '../services/navigation.service.ts';
import { asProtocolError, isAborted, type ReaderClient } from '../services/reader-client.service.ts';
import { CloudView } from './cloud-view.ts';
import { CLICK_SLOP_PX, CLOUD_NEAR_FAR, FADE_MS, ORBIT_TARGET_DISTANCE_M, PANO_NEAR_FAR, RESELECT_INTERVAL_MS } from './constants.ts';
import { LookState, attachLookControls } from './look-controls.ts';
import { MarkerLayer } from './marker-layer.ts';
import { PanoNode } from './pano-node.ts';
import { TileScheduler } from './tile-scheduler.ts';
import type { ViewEngine } from './view-engine.ts';
import { latLonOf, mask2dContains, normalizeMask2d, normalizeVolume, pointInPolygon, rayEntry, rotateByQuat, type Mask2d, type Point2, type Vec3, type Volume } from '@bundle-editor/core/geometry';
import { panoKeyOfTarget, targetOfPanoKey } from '../../shared/edit-keys.ts';
import { dragHeight, dragMask2d, dragVolume, heightFromScreen, mask2dHandles, needsPressPoint, pickHandle, volumeHandles, type Handle, type PlacedHandle, type ScreenHandle } from '../edit/handles.ts';
import { volumeCamera } from '../edit/mask-list.ts';
import { findMask } from '../edit/mask-ops.ts';
import { latLonDirection } from '../edit/pano-mask-raster.ts';
import { dragValueLabel, editCursor, type DragValueLabel } from '../edit/edit-look.ts';
import { draftFigure, type Segment2 } from '../edit/placement.ts';
import { splitEdge } from '../edit/pano-mask-raster.ts';
import type { EditStore } from '../services/edit-store.service.ts';
import type { OverlayService } from '../services/overlay.service.ts';
import type { PreviewService, PreviewTileSink } from '../services/preview.service.ts';
import { EditLayer, footprintOf, maskHandlePoints, maskPoint, type DraftScene } from './edit-layer.ts';
import { EditPointer } from './edit-pointer.ts';
import { OverlayLayer } from './overlay-layer.ts';
import { pickFloorPoint } from './point-pick.ts';

/** 編集をつなぐ口(詳細設計 §4.27)。 */
export interface EditViewDeps {
  readonly edit: EditStore;
  readonly overlay: OverlayService;
  readonly preview: PreviewService;
  /** 一覧の項目にカーソルを載せたマスク。 */
  hoverId(): string | null;
  /** ドラッグ中の値の札(中身とビューの中の位置 px。無ければ null。Viewport が canvas に重ねた DOM に出す)。 */
  valueLabel(label: (DragValueLabel & { readonly x: number; readonly y: number }) | null): void;
}

/** 値の札をカーソルの右下に出すずれ(px)。 */
const VALUE_LABEL_OFFSET_PX = 16;

/** 高さのハンドルを通る鉛直線の xy(底面の中心)。 */
function handleXY(volume: Volume): Point2 {
  const h = volumeHandles(volume).find((x) => x.handle.kind === 'height');
  return h === undefined ? [0, 0] : [h.position[0], h.position[1]];
}

export interface ViewDeps {
  readonly session: BundleSession;
  readonly nav: NavigationService;
  readonly settings: CloudSettings;
  /** フロアセレクタ(点群の切り取り・点群表示のマーカーの絞り込み・地点の移動の追従。§4.22・§5.12)。 */
  readonly floors: Pick<FloorService, 'selected' | 'follow'>;
  /** 点群の失敗などを警告の一覧へ足す。 */
  addWarning(code: string, params: Record<string, unknown>): void;
}

function isPanoFormat(format: string): format is PanoFormat {
  return format === 'equirect' || format === 'cubemap';
}

async function decodeTiles(tiles: readonly PanoTile[]): Promise<{ region: number; bitmap: ImageBitmap }[]> {
  const out: { region: number; bitmap: ImageBitmap }[] = [];
  try {
    for (const t of tiles) {
      const bitmap = await createImageBitmap(new Blob([t.bytes as Uint8Array<ArrayBuffer>], { type: t.mime }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      out.push({ region: t.region, bitmap });
    }
    return out;
  } catch (error) {
    for (const o of out) o.bitmap.close();
    throw error;
  }
}

export class ViewController {
  readonly #engine: ViewEngine;
  readonly #deps: ViewDeps;
  readonly #look = new LookState();
  readonly #markers: MarkerLayer;
  readonly #cloud: CloudView;
  readonly #orbit: OrbitControls;
  readonly #cleanup: (() => void)[] = [];
  #summary: BundleSummary | null = null;
  #byKey = new Map<string, SummaryPanorama>();
  #node: PanoNode | null = null;
  #tiles = new TileScheduler();
  /** 今の地点の上の段・マーカーの要求を止める。 */
  #currentAbort = new AbortController();
  #moveAbort: AbortController | null = null;
  #lastTopCheck = 0;
  #lastLod = 0;
  #lodTimer: ReturnType<typeof setTimeout> | null = null;
  #topTimer: ReturnType<typeof setTimeout> | null = null;
  #prepareStarted = false;
  /** 段 → タイルの一辺(px)。 */
  readonly #levelSizes = new Map<number, number>();
  #edit: EditViewDeps | null = null;
  #editLayer: EditLayer | null = null;
  #overlayLayer: OverlayLayer | null = null;
  #press: { readonly start: Point2; readonly handle: Handle; readonly screenY: number; readonly startZ: number } | null = null;
  #editShift = false;
  /** ビューの上のカーソル(px。外れたら null)。 */
  #editCursor: [number, number] | null = null;
  /** 押していない間にカーソルを載せているハンドル。 */
  #hoverHandle: Handle | null = null;
  /** マーカーにカーソルを載せているか。 */
  #markerHover = false;

  constructor(engine: ViewEngine, deps: ViewDeps) {
    this.#engine = engine;
    this.#deps = deps;
    this.#markers = new MarkerLayer(engine.scene);
    this.#cloud = new CloudView(engine.scene, () => this.#client(), {
      stats: (drawn, loading) => {
        deps.settings.drawn.set(drawn);
        deps.settings.loading.set(loading);
      },
      failed: (dataset, error) => {
        const e = asProtocolError(error);
        if (e.code === APP_ERROR_CODES.WORK_DIR_UNAVAILABLE) deps.settings.unavailable.set(e.code);
        void dataset;
      },
      changed: () => engine.requestRender(),
    });
    const canvas = engine.renderer.domElement;
    this.#orbit = new OrbitControls(engine.camera, canvas);
    this.#orbit.enabled = false;
    this.#orbit.zoomToCursor = true;
    this.#orbit.minPolarAngle = 0.01;
    this.#orbit.maxPolarAngle = Math.PI - 0.01;
    this.#orbit.addEventListener('change', () => {
      engine.requestRender();
      this.#onCloudCameraMoved();
    });
    // 点の材質の投影の倍率と画素比を、描くたびに今のカメラと画面に合わせる(§4.23)。
    this.#cleanup.push(engine.beforeEachRender(() => this.#cloud.syncView(engine.camera, engine.height, engine.renderer.getPixelRatio())));
    this.#cleanup.push(
      attachLookControls(canvas, this.#look, () => deps.nav.mode() === 'pano' && this.#node !== null, () => this.#onLookChanged()),
    );
    this.#bindPointer(canvas);
  }

  #client(): ReaderClient | null {
    return this.#deps.session.client();
  }

  // ---- 開く・閉じる ----

  /** 新しい要約で始める(§5.11)。null は閉じた状態。 */
  setSummary(summary: BundleSummary | null): void {
    this.#abortAll();
    this.#node?.dispose();
    this.#node = null;
    this.#markers.clear();
    this.#cloud.reset();
    this.#cloud.setActive(false);
    this.#orbit.enabled = false;
    this.#prepareStarted = false;
    this.#summary = summary;
    this.#byKey = new Map((summary?.panoramas ?? []).map((p) => [p.key, p]));
    this.#deps.nav.reset();
    this.#deps.settings.prepared.set(null);
    this.#deps.settings.unavailable.set(null);
    this.#deps.settings.drawn.set(0);
    if (summary === null) {
      this.#engine.requestRender();
      return;
    }
    this.#cloud.setSummary(summary);
    const first = firstPanorama(summary.panoramas);
    if (first === null) {
      this.#startBackground(null);
      this.#engine.requestRender();
      return;
    }
    // 最初の地点の向きは地点の正面(局所の +x)。
    this.#look.setYaw(this.#yawOfQuat(first));
    this.#look.setPitch(0);
    this.moveTo(first.key, { fade: false });
  }

  #yawOfQuat(p: SummaryPanorama): number {
    const [w, x, y, z] = p.quaternion;
    // R(q)·(1, 0, 0) の xy。
    const fx = 1 - 2 * (y * y + z * z);
    const fy = 2 * (x * y + w * z);
    return (Math.atan2(fy, fx) * 180) / Math.PI;
  }

  // ---- 地点の移動(§5.12) ----

  moveTo(key: string, options: { fade?: boolean } = {}): void {
    const pano = this.#byKey.get(key);
    const client = this.#client();
    const summary = this.#summary;
    if (pano === undefined || client === null || summary === null || !pano.hasNvr) return;
    const format = summary.datasets[pano.dataset]?.panoramaFormat;
    this.#moveAbort?.abort();
    const abort = new AbortController();
    this.#moveAbort = abort;
    this.#deps.nav.moving.set(true);
    const fromCloud = this.#deps.nav.mode() === 'cloud';
    if (format === undefined || !isPanoFormat(format)) {
      this.#failPano(pano, { code: 'NVR_TYPE', params: { entry: `${pano.key}`, format: String(format), count: 0 } });
      return;
    }
    void (async () => {
      let bitmaps: { region: number; bitmap: ImageBitmap }[];
      try {
        const tiles = await client.request('panoLevel', { pano: key, level: 0, regions: null }, 'move', { signal: abort.signal });
        bitmaps = await decodeTiles(tiles);
      } catch (error) {
        if (isAborted(error) || abort.signal.aborted) return;
        this.#failPano(pano, asProtocolError(error));
        return;
      }
      if (abort.signal.aborted) {
        for (const b of bitmaps) b.bitmap.close();
        return;
      }
      this.#moveAbort = null;
      this.#enter(pano, format, bitmaps, options.fade !== false, fromCloud);
    })();
  }

  #failPano(pano: SummaryPanorama, error: { code: string; params: Readonly<Record<string, unknown>> }): void {
    this.#moveAbort = null;
    this.#currentAbort.abort();
    this.#currentAbort = new AbortController();
    this.#node?.dispose();
    this.#node = null;
    this.#markers.clear();
    this.#setCurrent(pano);
    this.#deps.nav.moving.set(false);
    this.#deps.nav.panoError.set(error);
    this.#deps.nav.level.set(null);
    if (this.#deps.nav.mode() === 'cloud') this.#leaveCloud();
    this.#engine.requestRender();
    this.#startBackground(pano);
  }

  #setCurrent(pano: SummaryPanorama): void {
    this.#deps.nav.current.set(pano.key);
    this.#deps.nav.lastPano.set(pano.key);
    this.#deps.nav.mode.set('pano');
  }

  #enter(pano: SummaryPanorama, format: PanoFormat, bitmaps: { region: number; bitmap: ImageBitmap }[], fade: boolean, fromCloud: boolean): void {
    // 前の地点の残りの要求を取り消す。
    this.#currentAbort.abort();
    this.#currentAbort = new AbortController();
    this.#markers.clear();
    this.#deps.nav.hover.set(null);
    this.#deps.nav.panoError.set(null);
    if (fromCloud) {
      // 点群のカメラの水平の向きを引き継ぎ、上下は 0°。
      const dir = this.#engine.camera.getWorldDirection(new Vector3());
      this.#look.setYaw((Math.atan2(dir.y, dir.x) * 180) / Math.PI);
      this.#look.setPitch(0);
      this.#orbit.enabled = false;
    }
    this.#setCurrent(pano);
    // フェードの始めにフロアセレクタを移動先の地点の階へ追従させる(点群表示から入るとき・同じ地点へ戻るときも。§5.12)。
    this.#deps.floors.follow(pano);
    this.#deps.nav.moving.set(false);

    const node = new PanoNode(pano.key, format, pano.quaternion, pano.position);
    for (const b of bitmaps) node.setTile(b.region, b.bitmap);
    const size = bitmaps[0]?.bitmap.width ?? 0;
    this.#tiles.reset();
    this.#levelSizes.clear();
    this.#levelSizes.set(0, size);
    for (const b of bitmaps) this.#tiles.applied(b.region, 0);
    this.#deps.nav.level.set({ level: 0, count: LEVEL_COUNT, size });
    this.#engine.scene.add(node.group);
    const previous = this.#node;
    this.#node = node;
    this.#applyCamera(pano);
    // フェード中の前の地点の球も移動先(カメラの位置)を中心にする(詳細設計 §4.23)。
    previous?.placeAt(pano.position);

    const finish = (): void => {
      previous?.dispose();
      node.setRenderOrder(-10);
      node.setOpacity(1);
      if (fromCloud) this.#cloud.setActive(false);
      this.#engine.requestRender();
      this.#afterEnter(pano, format);
    };
    if (!fade || (previous === null && !fromCloud)) {
      finish();
      return;
    }
    node.setRenderOrder(fromCloud ? 10 : -9);
    node.setOpacity(0);
    const start = performance.now();
    this.#engine.onBeforeRender((now) => {
      const t = Math.min(1, (now - start) / FADE_MS);
      node.setOpacity(t);
      if (t >= 1) {
        finish();
        return false;
      }
      return this.#node === node;
    });
  }

  #applyCamera(pano: SummaryPanorama): void {
    const cam = this.#engine.camera;
    cam.near = PANO_NEAR_FAR[0];
    cam.far = PANO_NEAR_FAR[1];
    cam.fov = this.#look.fov;
    cam.position.set(...pano.position);
    this.#lookAt();
  }

  #lookAt(): void {
    const cam = this.#engine.camera;
    const d = this.#look.direction();
    cam.fov = this.#look.fov;
    cam.updateProjectionMatrix();
    cam.lookAt(cam.position.x + d[0], cam.position.y + d[1], cam.position.z + d[2]);
    this.#deps.nav.yaw.set(this.#look.yaw);
    this.#deps.nav.fovY.set(this.#look.fov);
    this.#deps.nav.aspect.set(cam.aspect);
    this.#deps.nav.cameraPosition.set([cam.position.x, cam.position.y, cam.position.z]);
  }

  #afterEnter(pano: SummaryPanorama, format: PanoFormat): void {
    const signal = this.#currentAbort.signal;
    void this.#loadUpperLevels(pano, format, signal);
    void this.#loadMarkers(pano, signal);
    this.#startBackground(pano);
  }

  /** 中の 2 段は全区画、最上段は視野の区画だけ(§5.13)。 */
  async #loadUpperLevels(pano: SummaryPanorama, format: PanoFormat, signal: AbortSignal): Promise<void> {
    const client = this.#client();
    if (client === null) return;
    for (let level = 1; level < LEVEL_COUNT - 1; level++) {
      let bitmaps: { region: number; bitmap: ImageBitmap }[];
      try {
        const tiles = await client.request('panoLevel', { pano: pano.key, level, regions: null }, 'current', { signal });
        bitmaps = await decodeTiles(tiles);
      } catch (error) {
        if (!isAborted(error) && !signal.aborted) this.#failPano(pano, asProtocolError(error));
        return;
      }
      if (signal.aborted || this.#node?.key !== pano.key) {
        for (const b of bitmaps) b.bitmap.close();
        return;
      }
      if (bitmaps[0] !== undefined) this.#levelSizes.set(level, bitmaps[0].bitmap.width);
      // 視野の中心に近い区画から 1 フレームに 1 区画ずつ差し替える。
      const order = this.#visible(format);
      bitmaps.sort((a, b) => {
        const ia = order.indexOf(a.region);
        const ib = order.indexOf(b.region);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      });
      await this.#applyPerFrame(pano, level, bitmaps, signal);
      this.#updateLevel(format);
    }
    this.#requestTop(pano, format, signal);
  }

  #applyPerFrame(pano: SummaryPanorama, level: number, bitmaps: { region: number; bitmap: ImageBitmap }[], signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      let i = 0;
      this.#engine.onBeforeRender(() => {
        const node = this.#node;
        if (signal.aborted || node?.key !== pano.key) {
          for (; i < bitmaps.length; i++) bitmaps[i]!.bitmap.close();
          resolve();
          return false;
        }
        const b = bitmaps[i++];
        if (b !== undefined) {
          node.setTile(b.region, b.bitmap);
          this.#tiles.applied(b.region, level);
        }
        if (i >= bitmaps.length) {
          resolve();
          return false;
        }
        return true;
      });
    });
  }

  #visible(format: PanoFormat): number[] {
    const pano = this.#deps.nav.current() === null ? undefined : this.#byKey.get(this.#deps.nav.current() as string);
    if (pano === undefined) return [];
    const local = rotateByQuatInverse(pano.quaternion, this.#look.direction());
    return visibleRegions(format, local, this.#look.fov, this.#engine.camera.aspect);
  }

  #updateLevel(format: PanoFormat): void {
    const level = this.#tiles.currentLevel(this.#visible(format));
    const prev = this.#deps.nav.level();
    if (prev !== null && level >= 0) this.#deps.nav.level.set({ ...prev, level, size: this.#levelSizes.get(level) ?? prev.size });
  }

  /** 最上段は視野の区画だけを求める(まだ求めていない区画だけ)。 */
  #requestTop(pano: SummaryPanorama, format: PanoFormat, signal: AbortSignal): void {
    const client = this.#client();
    if (client === null || signal.aborted || this.#node?.key !== pano.key) return;
    const top = LEVEL_COUNT - 1;
    // 中の段が済む前は最上段を求めない。
    if (this.#tiles.currentLevel(this.#visible(format)) < top - 1) return;
    const regions = this.#tiles.takeTopRequests(this.#visible(format));
    if (regions.length === 0) return;
    void (async () => {
      let bitmaps: { region: number; bitmap: ImageBitmap }[];
      try {
        const tiles = await client.request('panoLevel', { pano: pano.key, level: top, regions }, 'current', { signal });
        bitmaps = await decodeTiles(tiles);
      } catch (error) {
        this.#tiles.forgetTop(regions);
        if (!isAborted(error) && !signal.aborted) this.#failPano(pano, asProtocolError(error));
        return;
      }
      if (bitmaps[0] !== undefined) this.#levelSizes.set(top, bitmaps[0].bitmap.width);
      await this.#applyPerFrame(pano, top, bitmaps, signal);
      this.#updateLevel(format);
    })();
  }

  async #loadMarkers(pano: SummaryPanorama, signal: AbortSignal): Promise<void> {
    const client = this.#client();
    if (client === null) return;
    let keys: readonly string[];
    try {
      keys = await client.request('markers', { pano: pano.key }, 'markers', { signal });
    } catch {
      return;
    }
    if (signal.aborted || this.#deps.nav.current() !== pano.key || this.#deps.nav.mode() !== 'pano') return;
    const points = keys.map((k) => this.#byKey.get(k)).filter((p): p is SummaryPanorama => p !== undefined);
    this.#markers.show(points, false);
    this.#engine.requestRender();
    const targets = prefetchTargets(pano.footprint, points);
    if (targets.length > 0) client.request('prefetch', { panos: targets }, 'prefetch').catch(() => undefined);
  }

  // ---- 見回し ----

  #onLookChanged(): void {
    this.#lookAt();
    this.#engine.requestRender();
    const pano = this.#deps.nav.current() === null ? undefined : this.#byKey.get(this.#deps.nav.current() as string);
    const format = pano === undefined ? undefined : this.#summary?.datasets[pano.dataset]?.panoramaFormat;
    if (pano === undefined || format === undefined || !isPanoFormat(format)) return;
    const panoFormat: PanoFormat = format;
    const now = performance.now();
    if (this.#topTimer !== null) return;
    const wait = Math.max(0, RESELECT_INTERVAL_MS - (now - this.#lastTopCheck));
    this.#topTimer = setTimeout(() => {
      this.#topTimer = null;
      this.#lastTopCheck = performance.now();
      this.#updateLevel(panoFormat);
      this.#requestTop(pano, panoFormat, this.#currentAbort.signal);
    }, wait);
  }

  // ---- 表示の切り替え(§5.12) ----

  setMode(mode: ViewMode): void {
    const nav = this.#deps.nav;
    if (mode === nav.mode()) return;
    if (mode === 'pano') {
      const key = nav.lastPano() ?? firstPanorama(this.#summary?.panoramas ?? [])?.key;
      if (key !== undefined && key !== null) this.moveTo(key);
      return;
    }
    // パノラマ → 点群: 注視点を向きの先 5 m にし、マーカーを全地点に替えて LOD を始める。
    this.#currentAbort.abort();
    this.#currentAbort = new AbortController();
    this.#moveAbort?.abort();
    nav.moving.set(false);
    nav.mode.set('cloud');
    const cam = this.#engine.camera;
    cam.near = CLOUD_NEAR_FAR[0];
    cam.far = CLOUD_NEAR_FAR[1];
    cam.updateProjectionMatrix();
    const d = this.#look.direction();
    this.#orbit.target.set(cam.position.x + d[0] * ORBIT_TARGET_DISTANCE_M, cam.position.y + d[1] * ORBIT_TARGET_DISTANCE_M, cam.position.z + d[2] * ORBIT_TARGET_DISTANCE_M);
    this.#orbit.enabled = true;
    this.#orbit.update();
    if (this.#node !== null) this.#node.group.visible = false;
    this.#markers.show(this.#cloudMarkerPoints(), true);
    this.#cloud.setPointSize(this.#deps.settings.sizeMode(), this.#deps.settings.pointSize());
    this.#cloud.setBudget(this.#deps.settings.budget());
    this.#cloud.setClip(this.#floorClip());
    this.#cloud.setActive(true);
    this.#engine.scene.background = null;
    this.#engine.renderer.setClearColor(0x202124);
    this.#onCloudCameraMoved();
    this.#engine.requestRender();
  }

  #leaveCloud(): void {
    this.#cloud.setActive(false);
    this.#orbit.enabled = false;
  }

  /** 点群表示のロケーションマーカー: 選択が null なら全地点、そうでなければその階の地点(§4.23)。 */
  #cloudMarkerPoints(): SummaryPanorama[] {
    return cloudMarkerPoints(this.#summary?.panoramas ?? [], this.#deps.floors.selected());
  }

  /** 選んだ階の高さの範囲(null は全階)。 */
  #floorClip(): { readonly zMin: number; readonly zMax: number } | null {
    const floor = this.#deps.floors.selected();
    const f = floor === null ? undefined : this.#summary?.floors[floor];
    return f === undefined ? null : { zMin: f.zMin, zMax: f.zMax };
  }

  /** 上限が変わった(選び直す)。 */
  refreshCloudSettings(): void {
    this.#cloud.setBudget(this.#deps.settings.budget());
    this.#onCloudCameraMoved(true);
    this.#engine.requestRender();
  }

  /** 点の大きさの別・固定の px が変わった(共有の uniform を書き換えて描き直すだけ。§5.14)。 */
  refreshPointSize(): void {
    this.#cloud.setPointSize(this.#deps.settings.sizeMode(), this.#deps.settings.pointSize());
    this.#engine.requestRender();
  }

  /** フロアセレクタの選択が変わった: 点群の切り取りの範囲と点群表示のマーカーを替えて選び直す(§5.14)。 */
  refreshFloor(): void {
    this.#cloud.setClip(this.#floorClip());
    if (this.#deps.nav.mode() === 'cloud') {
      this.#markers.show(this.#cloudMarkerPoints(), true);
      this.#onCloudCameraMoved(true);
    }
    this.#engine.requestRender();
  }

  #onCloudCameraMoved(force = false): void {
    if (this.#deps.nav.mode() !== 'cloud') return;
    const cam = this.#engine.camera;
    const dir = cam.getWorldDirection(new Vector3());
    this.#deps.nav.yaw.set((Math.atan2(dir.y, dir.x) * 180) / Math.PI);
    this.#deps.nav.cameraPosition.set([cam.position.x, cam.position.y, cam.position.z]);
    this.#deps.nav.aspect.set(cam.aspect);
    this.#deps.nav.fovY.set(cam.fov);
    if (this.#lodTimer !== null) return;
    const wait = force ? 0 : Math.max(0, RESELECT_INTERVAL_MS - (performance.now() - this.#lastLod));
    this.#lodTimer = setTimeout(() => {
      this.#lodTimer = null;
      this.#lastLod = performance.now();
      this.#cloud.update(this.#engine.camera, this.#engine.height);
      this.#engine.requestRender();
    }, wait);
  }

  // ---- 点群の準備・地図・先読み(§5.11 の 5) ----

  #startBackground(pano: SummaryPanorama | null): void {
    if (this.#prepareStarted || this.#summary === null) return;
    this.#prepareStarted = true;
    const summary = this.#summary;
    const client = this.#client();
    if (client === null) return;
    const withCloud = summary.datasets.filter((d) => d.points !== null);
    const order = cloudPrepareOrder(
      pano?.footprint ?? null,
      withCloud.map((d) => ({ position: d.position, footprints: summary.panoramas.filter((p) => p.dataset === d.position).map((p) => p.footprint) })),
    );
    let done = 0;
    this.#deps.settings.prepared.set({ done, total: order.length });
    for (const dataset of order) {
      client
        .request('cloudPrepare', { dataset }, 'cloudNode')
        .then(
          (prepared) => {
            if (this.#summary !== summary) return;
            this.#cloud.addPrepared(dataset, prepared);
            this.#onCloudCameraMoved(true);
          },
          (error: unknown) => {
            if (this.#summary !== summary) return;
            const e = asProtocolError(error);
            this.#cloud.markFailed(dataset);
            if (e.code === APP_ERROR_CODES.WORK_DIR_UNAVAILABLE) this.#deps.settings.unavailable.set(e.code);
          },
        )
        .finally(() => {
          if (this.#summary !== summary) return;
          done++;
          this.#deps.settings.prepared.set({ done, total: order.length });
        });
    }
  }

  // ---- マーカーのクリックとホバー ----

  #bindPointer(canvas: HTMLCanvasElement): void {
    let down: { x: number; y: number } | null = null;
    const ndc = (e: PointerEvent | MouseEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
    };
    const onDown = (e: PointerEvent): void => {
      down = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent): void => {
      if (down === null || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > CLICK_SLOP_PX) return;
      const [x, y] = ndc(e);
      const key = this.#markers.pick(this.#engine.camera, x, y);
      if (key !== null) this.moveTo(key);
    };
    const onMove = (e: PointerEvent): void => {
      if (down !== null) return;
      const [x, y] = ndc(e);
      const key = this.#markers.pick(this.#engine.camera, x, y);
      if (this.#markers.setHover(key)) this.#engine.requestRender();
      const r = canvas.getBoundingClientRect();
      this.#deps.nav.hover.set(key === null ? null : { key, x: e.clientX - r.left, y: e.clientY - r.top });
      this.#markerHover = key !== null;
      this.#applyCursor();
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointermove', onMove);
    this.#cleanup.push(() => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointermove', onMove);
    });
  }


  // ---- 編集(詳細設計 §4.27・§5.19。ポインタの振り分けは EditPointer、判定は renderer/edit と EditStore) ----

  /** 編集をつなぐ。描き直しは refreshEdit を呼ぶ(部品の effect から)。 */
  attachEdit(deps: EditViewDeps): void {
    this.#edit = deps;
    this.#editLayer = new EditLayer(this.#engine.scene);
    this.#overlayLayer = new OverlayLayer(this.#engine.scene);
    const canvas = this.#engine.renderer.domElement;
    const local = (e: PointerEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const pointer = new EditPointer({
      tool: () => deps.edit.tool(),
      placing: () => {
        const p = deps.edit.placing();
        return p !== null && (p.kind === 'polygon' || p.phase === 'armed');
      },
      hitsHandle: (x, y) => this.#pickHandle(x, y) !== null,
      handle: { down: (x, y) => this.#handleDown(x, y), move: (x, y) => this.#handleMove(x, y), up: () => this.#handleUp() },
      rect: { down: (x, y) => this.#rectDown(x, y), move: (x, y) => this.#rectMove(x, y), up: (x, y, click) => this.#rectUp(x, y, click) },
      polygonClick: (x, y) => this.#polygonClick(x, y),
      selectClick: (x, y) => this.#selectClick(x, y),
      look: { down: () => undefined, move: () => undefined, up: () => undefined },
    });
    // 見回し・オービットより先に受ける(ハンドル・矩形の道具の左ドラッグは見回しへ渡さない)。
    const down = (e: PointerEvent): void => {
      if (this.#summary === null || deps.edit.readOnly()) return;
      shift = e.shiftKey;
      const [x, y] = local(e);
      pointer.down(x, y, e.button);
      if (pointer.route === 'handle' || pointer.route === 'rect') {
        e.stopImmediatePropagation();
        canvas.setPointerCapture(e.pointerId);
      }
    };
    let shift = false;
    const move = (e: PointerEvent): void => {
      shift = e.shiftKey;
      this.#editShift = shift;
      const [x, y] = local(e);
      if (pointer.route === 'handle' || pointer.route === 'rect') e.stopImmediatePropagation();
      this.#editCursor = [x, y];
      pointer.move(x, y);
      if (pointer.route === null) this.#hover(x, y);
      else if (pointer.route !== 'handle' && pointer.route !== 'rect' && deps.edit.placing()?.kind === 'polygon') this.refreshEdit();
    };
    const leave = (): void => {
      if (pointer.route !== null) return;
      this.#editCursor = null;
      this.#hoverHandle = null;
      this.#applyCursor();
      this.refreshEdit();
    };
    const up = (e: PointerEvent): void => {
      const [x, y] = local(e);
      pointer.up(x, y);
    };
    // 閉じた多角形は EditStore が足す(2D マスクの対象はここでつなぐ口から引く)。
    deps.edit.setMask2dTarget(() => this.#currentTarget());
    const dbl = (): void => {
      if (deps.edit.closePolygon() !== null) this.refreshEdit();
    };
    canvas.addEventListener('pointerdown', down, { capture: true });
    canvas.addEventListener('pointermove', move, { capture: true });
    canvas.addEventListener('pointerup', up, { capture: true });
    canvas.addEventListener('dblclick', dbl);
    canvas.addEventListener('pointerleave', leave);
    // 描くたびに直前にカメラの位置へ置き、太い線の resolution を画面の大きさに合わせる。次のフレームは求めない(止まっている間は描かない。詳細設計 §4.23)。
    const unplace = this.#engine.beforeEachRender(() => {
      const c = this.#engine.camera.position;
      this.#overlayLayer?.placeAt(c.x, c.y, c.z);
      this.#editLayer?.setResolution(this.#engine.width, this.#engine.height);
    });
    this.#cleanup.push(() => {
      unplace();
      canvas.removeEventListener('pointerdown', down, { capture: true });
      canvas.removeEventListener('pointermove', move, { capture: true });
      canvas.removeEventListener('pointerup', up, { capture: true });
      canvas.removeEventListener('dblclick', dbl);
      canvas.removeEventListener('pointerleave', leave);
      deps.edit.setMask2dTarget(null);
      deps.valueLabel(null);
      this.#editLayer?.dispose();
      this.#overlayLayer?.dispose();
      this.#edit = null;
    });
  }

  /** 今の地点(パノラマ表示で背景のあるとき)。 */
  #currentPano(): SummaryPanorama | null {
    const key = this.#deps.nav.current();
    if (key === null || this.#deps.nav.mode() !== 'pano' || this.#node === null) return null;
    return this.#byKey.get(key) ?? null;
  }

  /** 選択中のマスクと、今描いている形(ドラッグの下書きを入れたもの)。 */
  #selectedMask(): { readonly kind: 'volume'; readonly mask: Volume } | { readonly kind: 'mask2d'; readonly mask: Mask2d } | null {
    const deps = this.#edit;
    const value = deps?.edit.value();
    const sel = deps?.edit.selection();
    if (deps === undefined || deps === null || value === null || value === undefined || sel === null || sel === undefined) return null;
    const drag = deps.edit.drag();
    const found = findMask(value, sel.id);
    if (found === null) return null;
    if (drag !== null && drag.id === sel.id) return found.kind === 'volume' ? { kind: 'volume', mask: drag.current as Volume } : { kind: 'mask2d', mask: drag.current as Mask2d };
    return found;
  }

  /** 選択中のマスクのハンドル(画面の位置つき)。2D マスクは対象の地点に立っているときだけ。 */
  #screenHandles(): { readonly handles: PlacedHandle[]; readonly points: Vec3[]; readonly screen: ScreenHandle[] } {
    const sel = this.#selectedMask();
    const pano = this.#currentPano();
    const summary = this.#summary;
    if (sel === null || summary === null) return { handles: [], points: [], screen: [] };
    let handles: PlacedHandle[];
    let points: Vec3[];
    if (sel.kind === 'volume') {
      handles = volumeHandles(sel.mask);
      points = handles.map((h) => h.position);
    } else {
      if (pano === null || panoKeyOfTarget(summary, sel.mask.target) !== pano.key) return { handles: [], points: [], screen: [] };
      handles = mask2dHandles(sel.mask);
      points = maskHandlePoints({ position: pano.position, quaternion: pano.quaternion }, handles);
    }
    const screen: ScreenHandle[] = [];
    handles.forEach((h, i) => {
      const s = this.#project(points[i] as Vec3);
      if (s !== null) screen.push({ maskId: sel.mask.id, handle: h.handle, x: s[0], y: s[1] });
    });
    return { handles, points, screen };
  }

  /** サイト座標の点 → 画面の px(カメラの後ろは null)。 */
  #project(p: Vec3): [number, number] | null {
    const v = new Vector3(...p).project(this.#engine.camera);
    if (v.z < -1 || v.z > 1) return null;
    return [((v.x + 1) / 2) * this.#engine.width, ((1 - v.y) / 2) * this.#engine.height];
  }

  /** 画面の px の視線(サイト座標)。 */
  #ray(x: number, y: number): { readonly origin: Vec3; readonly dir: Vec3 } {
    const cam = this.#engine.camera;
    const p = new Vector3((x / this.#engine.width) * 2 - 1, -(y / this.#engine.height) * 2 + 1, 0.5).unproject(cam);
    const d = p.sub(cam.position).normalize();
    return { origin: [cam.position.x, cam.position.y, cam.position.z], dir: [d.x, d.y, d.z] };
  }

  /** 視線と水平面 z の交点の xy(交わらなければ null)。 */
  #onPlane(x: number, y: number, z: number): Point2 | null {
    const { origin, dir } = this.#ray(x, y);
    if (Math.abs(dir[2]) < 1e-9) return null;
    const t = (z - origin[2]) / dir[2];
    return t <= 0 ? null : [origin[0] + dir[0] * t, origin[1] + dir[1] * t];
  }

  /** 視線の [緯度, 経度](今の地点の cam_head の局所)。 */
  #latLon(x: number, y: number): Point2 | null {
    const pano = this.#currentPano();
    if (pano === null) return null;
    const { dir } = this.#ray(x, y);
    const [lat, lon] = latLonOf(rotateByQuatInverse(pano.quaternion, dir));
    return [lat, lon];
  }

  #pickHandle(x: number, y: number): Handle | null {
    const sel = this.#selectedMask();
    if (sel === null) return null;
    const { screen } = this.#screenHandles();
    let body: string | null = null;
    if (sel.kind === 'volume') {
      const p = this.#onPlane(x, y, sel.mask.zBottom);
      if (p !== null && pointInPolygon(footprintOf(sel.mask), p[0], p[1])) body = sel.mask.id;
    } else {
      const ll = this.#latLon(x, y);
      try {
        if (ll !== null && mask2dContains(normalizeMask2d(sel.mask), ll[0], ll[1])) body = sel.mask.id;
      } catch {
        // 形が正規化できない(下書きの途中)。
      }
    }
    return pickHandle(screen, [x, y], sel.mask.id, body);
  }

  #handleDown(x: number, y: number): void {
    const deps = this.#edit;
    const sel = this.#selectedMask();
    const handle = this.#pickHandle(x, y);
    if (deps === null || sel === null || handle === null) return;
    // 高さのハンドルは押した位置を使わない(鉛直線の上で決める)。上面のハンドルは水平線より上にあり、底面の水平面と交わらないことがある。
    const start =
      sel.kind !== 'volume' ? this.#latLon(x, y) : needsPressPoint(handle) ? this.#onPlane(x, y, sel.mask.zBottom) : handleXY(sel.mask);
    if (start === null || !deps.edit.beginDrag(sel.mask.id, handle)) return;
    this.#press = { start, handle, screenY: y, startZ: handle.kind === 'height' && sel.kind === 'volume' ? (handle.which === 'top' ? sel.mask.zTop : sel.mask.zBottom) : 0 };
    deps.preview.setDragging(true);
  }

  #handleMove(x: number, y: number): void {
    const deps = this.#edit;
    const press = this.#press;
    const drag = deps?.edit.drag();
    if (deps === null || press === null || drag === null || drag === undefined) return;
    const original = drag.original;
    let next: Volume | Mask2d | null = null;
    if ('target' in original) {
      const ll = this.#latLon(x, y);
      if (ll !== null) next = dragMask2d(original as Mask2d, press.handle, press.start, ll);
    } else {
      const volume = original as Volume;
      if (press.handle.kind === 'height') {
        const { origin, dir } = this.#ray(x, y);
        const center = handleXY(volume);
        next =
          dragHeight(volume, press.handle.which, center, origin, dir) ??
          heightFromScreen(volume, press.handle.which, press.startZ, y - press.screenY, this.#metersPerPx(center, press.startZ));
      } else {
        const p = this.#onPlane(x, y, volume.zBottom);
        if (p !== null) next = dragVolume({ volume, handle: press.handle, start: press.start, current: p, shift: this.#editShift });
      }
    }
    if (next === null) return;
    deps.edit.dragTo(next);
    if (!('target' in next)) {
      const value = deps.edit.value();
      if (value !== null) deps.overlay.dragMove(value.volumes.map((v) => (v.id === next.id ? (next as Volume) : v)), deps.edit.dragInvalid());
    }
    this.refreshEdit();
  }

  #handleUp(): void {
    const deps = this.#edit;
    if (deps === null) return;
    this.#press = null;
    deps.edit.endDrag();
    deps.overlay.dragEnd();
    deps.preview.setDragging(false);
    this.refreshEdit();
  }

  /** 画面の 1 px あたりの高さ(点の深さでの縦の画角から)。 */
  #metersPerPx(xy: Point2, z: number): number {
    const cam = this.#engine.camera;
    const dist = cam.position.distanceTo(new Vector3(xy[0], xy[1], z));
    return (2 * dist * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(1, this.#engine.height);
  }

  /** 矩形の押す: 下書きが無ければ始め、1 つ目の角を置いた後(armed)なら対角を追うだけ(始め直さない)。 */
  #rectDown(x: number, y: number): void {
    const deps = this.#edit;
    if (deps === null) return;
    if (deps.edit.placing()?.kind === 'rect') {
      this.#rectMove(x, y);
      return;
    }
    if (deps.edit.tool() === 'volumeRect') {
      const floor = this.#floorPoint(x, y);
      if (floor === null) {
        deps.edit.reject('noPoint');
        return;
      }
      deps.edit.beginRect('volume', [floor[0], floor[1]], floor[2]);
    } else {
      const ll = this.#latLon(x, y);
      if (ll !== null) deps.edit.beginRect('mask2d', ll);
    }
    this.refreshEdit();
  }

  #rectMove(x: number, y: number): void {
    const deps = this.#edit;
    const p = deps?.edit.placing();
    if (deps === null || p?.kind !== 'rect') return;
    const current = p.target === 'volume' ? this.#onPlane(x, y, p.floorZ) : this.#latLon(x, y);
    if (current !== null) deps.edit.moveRect(current);
    this.refreshEdit();
  }

  /** 矩形の離す: 離した位置(平面の座標へ直せなければ null)とクリックだったかで、置くか 1 つ目の角を置いて待つ(詳細設計 §2.11)。 */
  #rectUp(x: number, y: number, click: boolean): void {
    const deps = this.#edit;
    const p = deps?.edit.placing();
    if (deps === null || p?.kind !== 'rect') return;
    const current = p.target === 'volume' ? this.#onPlane(x, y, p.floorZ) : this.#latLon(x, y);
    deps.edit.releaseRect(current, click);
    this.refreshEdit();
  }

  /**
   * 押していない間の動き: 矩形の 1 つ目の角の後は対角を追い、多角形は仮の辺を描き直し、どちらでもなければ載っているハンドルを見る
   * (回転のハンドルならカーソルと案内の円を出す)。
   */
  #hover(x: number, y: number): void {
    const deps = this.#edit;
    if (deps === null) return;
    const p = deps.edit.placing();
    const hovered = p === null && !deps.edit.readOnly() ? this.#pickHandle(x, y) : null;
    const changed = (hovered?.kind === 'rotate') !== (this.#hoverHandle?.kind === 'rotate');
    this.#hoverHandle = hovered;
    if (changed) this.#applyCursor();
    if (p?.kind === 'rect') this.#rectMove(x, y);
    else if (p?.kind === 'polygon' || changed) this.refreshEdit();
  }

  /** 回転のハンドルを掴んでいるか、載っているか。 */
  #rotateActive(): boolean {
    const drag = this.#edit?.edit.drag() ?? null;
    return drag !== null ? drag.handle.kind === 'rotate' : this.#hoverHandle?.kind === 'rotate';
  }

  /** カーソルは 1 か所で決める: 回転のハンドル > マーカー > 既定(詳細設計 §4.27)。 */
  #applyCursor(): void {
    const canvas = this.#engine.renderer.domElement;
    canvas.style.cursor = editCursor(this.#rotateActive(), this.#markerHover);
  }

  #currentTarget(): { readonly dataset: string; readonly index: number } | null {
    const pano = this.#currentPano();
    return pano === null || this.#summary === null ? null : targetOfPanoKey(this.#summary, pano.key);
  }

  #polygonClick(x: number, y: number): void {
    const deps = this.#edit;
    if (deps === null) return;
    const volume = deps.edit.tool() === 'volumePolygon';
    const p = deps.edit.placing();
    let point: Point2 | null;
    let floorZ = 0;
    if (p?.kind !== 'polygon') {
      if (volume) {
        const floor = this.#floorPoint(x, y);
        if (floor === null) {
          deps.edit.reject('noPoint');
          return;
        }
        point = [floor[0], floor[1]];
        floorZ = floor[2];
      } else {
        point = this.#latLon(x, y);
      }
    } else {
      floorZ = p.draft.floorZ;
      point = volume ? this.#onPlane(x, y, floorZ) : this.#latLon(x, y);
    }
    if (point === null) return;
    const first = p?.kind === 'polygon' ? p.draft.points[0] : undefined;
    const firstScreen = first === undefined ? null : this.#project(this.#placingPoint(first, volume, floorZ));
    const pxToFirst = firstScreen === null ? Number.POSITIVE_INFINITY : Math.hypot(firstScreen[0] - x, firstScreen[1] - y);
    deps.edit.clickPolygon(volume ? 'volume' : 'mask2d', point, pxToFirst, floorZ);
    this.refreshEdit();
  }

  /** 置いている途中の頂点の 3D の位置。 */
  #placingPoint(p: Point2, volume: boolean, floorZ: number): Vec3 {
    if (volume) return [p[0], p[1], floorZ];
    const pano = this.#currentPano();
    return pano === null ? [0, 0, 0] : maskPoint({ position: pano.position, quaternion: pano.quaternion }, p[0], p[1]);
  }

  /** 選ぶ道具のクリック: 今の地点の 2D マスク → ボリュームの順に、押した位置のものを選ぶ(無ければ外す)。 */
  #selectClick(x: number, y: number): void {
    const deps = this.#edit;
    const value = deps?.edit.value();
    if (deps === null || value === null || value === undefined || this.#summary === null) return;
    const pano = this.#currentPano();
    if (pano !== null) {
      const ll = this.#latLon(x, y);
      for (const m of value.masks2d) {
        if (ll === null || panoKeyOfTarget(this.#summary, m.target) !== pano.key) continue;
        try {
          if (mask2dContains(normalizeMask2d(m), ll[0], ll[1])) {
            deps.edit.select(m.id);
            this.refreshEdit();
            return;
          }
        } catch {
          // 正規化できない形は選べない。
        }
      }
    }
    const { origin, dir } = this.#ray(x, y);
    let best: { id: string; t: number } | null = null;
    for (const v of value.volumes) {
      let t: number | null = null;
      try {
        t = rayEntry(normalizeVolume(v), origin, dir);
      } catch {
        t = null;
      }
      if (t !== null && (best === null || t < best.t)) best = { id: v.id, t };
    }
    deps.edit.select(best?.id ?? null);
    this.refreshEdit();
  }

  /** 点群表示の床の点(描いているノードから)。 */
  #floorPoint(x: number, y: number): Vec3 | null {
    if (this.#deps.nav.mode() !== 'cloud') return null;
    return pickFloorPoint(this.#cloud.pickNodes(), this.#engine.camera, [x, y], this.#engine.width, this.#engine.height);
  }

  /**
   * 置いている途中の図形(詳細設計 §5.19 の 5)。placement の図形を、3D は床の高さへ、2D は splitEdge で細分して maskPoint で持ち上げる
   * (置き終えた輪郭と同じ線にするため)。カーソルが平面の座標に直せないときは、多角形の仮の辺・戻る辺を描かない。
   */
  #draftScene(): DraftScene | null {
    const placing = this.#edit?.edit.placing() ?? null;
    if (placing === null) return null;
    const volume = placing.kind === 'rect' ? placing.target === 'volume' : placing.draft.kind === 'volume';
    const z = placing.kind === 'rect' ? placing.floorZ : placing.draft.floorZ;
    if (!volume && this.#currentPano() === null) return null;
    const c = this.#editCursor;
    const cursor = c === null ? null : volume ? this.#onPlane(c[0], c[1], z) : this.#latLon(c[0], c[1]);
    let pxToFirst = Number.POSITIVE_INFINITY;
    if (placing.kind === 'polygon' && c !== null) {
      const first = placing.draft.points[0];
      const s = first === undefined ? null : this.#project(this.#placingPoint(first, volume, z));
      if (s !== null) pxToFirst = Math.hypot(s[0] - c[0], s[1] - c[1]);
    }
    const figure = draftFigure(placing, cursor, pxToFirst);
    const lift = (p: Point2): Vec3 => this.#placingPoint(p, volume, z);
    const line = (seg: Segment2): Vec3[] => (volume ? [lift(seg[0]), lift(seg[1])] : splitEdge(seg[0], seg[1]).map(lift));
    return {
      points: figure.points.map(lift),
      closable: figure.closable === null ? null : lift(figure.closable),
      solid: figure.solid.map(line),
      dashed: figure.dashed.map(line),
      invalid: figure.invalid,
    };
  }

  /** 回転の案内の円: ボリュームの中心を通る鉛直線を軸に、回転のハンドルを通る水平の円(矩形だけ)。 */
  #rotateGuide(volume: Volume): { readonly center: Vec3; readonly radius: number } | null {
    if (volume.shape.type !== 'rect') return null;
    const h = volumeHandles(volume).find((x) => x.handle.kind === 'rotate');
    if (h === undefined) return null;
    const [cx, cy] = volume.shape.center;
    return { center: [cx, cy, h.position[2]], radius: Math.hypot(h.position[0] - cx, h.position[1] - cy) };
  }

  /** ドラッグ中の値の札(高さ・回転)をカーソルの右下に出す。ドラッグを終えると消す。 */
  #updateValueLabel(): void {
    const deps = this.#edit;
    if (deps === null) return;
    const drag = deps.edit.drag();
    const c = this.#editCursor;
    const label = c === null ? null : dragValueLabel(drag);
    deps.valueLabel(label === null || c === null ? null : { ...label, x: c[0] + VALUE_LABEL_OFFSET_PX, y: c[1] + VALUE_LABEL_OFFSET_PX });
  }

  /** 編集の層を描き直す(値・選択・下書き・重ね表示・表示の変化で呼ぶ)。 */
  refreshEdit(): void {
    const deps = this.#edit;
    if (deps === null || this.#editLayer === null || this.#overlayLayer === null) return;
    const value = deps.edit.value();
    const summary = this.#summary;
    const mode = this.#deps.nav.mode();
    const pano = this.#currentPano();
    const drag = deps.edit.drag();
    const preview = deps.edit.preview();
    const volumes = (value?.volumes ?? []).map((v) => (drag !== null && drag.id === v.id ? (drag.current as Volume) : v));
    const masks = pano === null || summary === null ? [] : (value?.masks2d ?? []).filter((m) => panoKeyOfTarget(summary, m.target) === pano.key).map((m) => (drag !== null && drag.id === m.id ? (drag.current as Mask2d) : m));
    const { handles, points } = this.#screenHandles();
    const sel = this.#selectedMask();
    this.#editLayer.update({
      mode,
      volumes,
      selectedId: deps.edit.selection()?.id ?? null,
      invalidId: drag !== null && deps.edit.dragInvalid() ? drag.id : null,
      hoverId: deps.hoverId(),
      masks2d: masks,
      pano: pano === null ? null : { position: pano.position, quaternion: pano.quaternion },
      handles: handles.map((h, i) => ({ handle: h.handle, position: points[i] as Vec3 })),
      draft: this.#draftScene(),
      guide: sel?.kind === 'volume' && this.#rotateActive() ? this.#rotateGuide(sel.mask) : null,
      outlinesOnly: preview && mode === 'pano',
      worldPerPx: (p) => this.#metersPerPx([p[0], p[1]], p[2]),
    });
    this.#updateValueLabel();
    this.#applyCursor();
    const layer = deps.overlay.layer();
    const format = summary === null || pano === null ? undefined : summary.datasets[pano.dataset]?.panoramaFormat;
    this.#overlayLayer.update(
      pano === null || format === undefined || !isPanoFormat(format)
        ? null
        : {
            format,
            quaternion: pano.quaternion,
            overlay: layer !== null && layer.pano === pano.key ? layer.value : null,
            volumes,
            masks2d: masks,
            selectedId: deps.edit.selection()?.id ?? null,
            fills: !preview,
          },
    );
    this.#engine.requestRender();
  }

  /**
   * プレビューのタイルの差し替え口(詳細設計 §5.24)。最上段の区画へ貼り、戻すときは最上段を読み直す。
   * 最上段を読んでいない区画は、貼っていた段の最大を読み直して外す。
   */
  previewSink(): PreviewTileSink {
    const top = LEVEL_COUNT - 1;
    const regionOf = (index: number): number => {
      const format = this.#node?.format;
      return format === undefined ? -1 : index - top * REGION_COUNT[format];
    };
    const reload = (index: number, level: number): void => {
      const node = this.#node;
      const client = this.#client();
      const region = regionOf(index);
      if (node === null || client === null || region < 0 || level < 0) return;
      const key = node.key;
      void client
        .request('panoLevel', { pano: key, level, regions: [region] }, 'current', { signal: this.#currentAbort.signal })
        .then((tiles) => decodeTiles(tiles))
        .then((bitmaps) => {
          for (const b of bitmaps) {
            if (this.#node?.key === key) this.#node.setTile(b.region, b.bitmap);
            else b.bitmap.close();
          }
          this.#engine.requestRender();
        })
        .catch(() => undefined);
    };
    return {
      replace: (index, image) => {
        const region = regionOf(index);
        if (region < 0 || this.#node === null) return;
        this.#node.setTile(region, image as ImageBitmap);
        this.#engine.requestRender();
      },
      restore: (index) => reload(index, top),
      hasOriginal: (index) => this.#tiles.levelOf(regionOf(index)) >= top,
      remove: (index) => reload(index, this.#tiles.levelOf(regionOf(index))),
    };
  }

  /** 点の強調を作り直す(選択中のボリュームの中の点)。 */
  refreshHighlight(request: Parameters<CloudView['highlight']>[0]): void {
    this.#cloud.highlight(request);
    this.#engine.requestRender();
  }

  /** 一覧からボリュームへ移る: 点群表示で、水平の向きを保って全体を画面の 6 割に収める(§4.26)。 */
  focusVolume(volume: Volume): void {
    if (this.#deps.nav.mode() !== 'cloud') this.setMode('cloud');
    const cam = this.#engine.camera;
    const d = cam.getWorldDirection(new Vector3());
    const fit = volumeCamera(volume, [d.x, d.y, d.z], cam.fov, cam.aspect);
    cam.position.set(...fit.position);
    this.#orbit.target.set(...fit.target);
    this.#orbit.update();
    this.#engine.requestRender();
  }

  /** 写るパノラマへ移り、ボリュームの中心の方向を向く(機能設計 §2.23)。 */
  lookAtVolume(key: string, volume: Volume): void {
    const pano = this.#byKey.get(key);
    if (pano === undefined) return;
    const fit = volumeCamera(volume, [1, 0, 0], this.#look.fov, this.#engine.camera.aspect);
    const d: Vec3 = [fit.target[0] - pano.position[0], fit.target[1] - pano.position[1], fit.target[2] - pano.position[2]];
    const [lat, lon] = latLonOf(rotateByQuatInverse(pano.quaternion, d));
    this.lookAtLatLon(key, lat, lon);
  }

  /** 地点のパノラマ表示へ移り、[緯度, 経度] の方向を向く(画角は保つ)。 */
  lookAtLatLon(key: string, lat: number, lon: number): void {
    const pano = this.#byKey.get(key);
    if (pano === undefined) return;
    const local = latLonDirection(lat, lon);
    const site = rotateByQuat(pano.quaternion, local);
    this.#look.setYaw((Math.atan2(site[1], site[0]) * 180) / Math.PI);
    this.#look.setPitch((Math.asin(Math.max(-1, Math.min(1, site[2]))) * 180) / Math.PI);
    if (this.#deps.nav.current() === key && this.#deps.nav.mode() === 'pano') {
      this.#lookAt();
      this.#engine.requestRender();
    } else this.moveTo(key);
  }

  #abortAll(): void {
    this.#moveAbort?.abort();
    this.#moveAbort = null;
    this.#currentAbort.abort();
    this.#currentAbort = new AbortController();
  }

  dispose(): void {
    this.#abortAll();
    for (const c of this.#cleanup) c();
    this.#orbit.dispose();
    this.#node?.dispose();
    this.#markers.clear();
    this.#cloud.reset();
  }
}
