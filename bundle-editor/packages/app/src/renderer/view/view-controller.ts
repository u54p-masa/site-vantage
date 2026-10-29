// ビューの制御(詳細設計 §5.11〜§5.15)。地点の移動(最下段 → フェード → 上の段・マーカー・先読み)、表示の切り替え、点群の準備と LOD。
import { Vector3 } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { cloudPrepareOrder, prefetchTargets } from '../../shared/floors.ts';
import { LEVEL_COUNT, rotateByQuatInverse, visibleRegions, type PanoFormat } from '../../shared/pano-geometry.ts';
import { APP_ERROR_CODES, type PanoTile } from '../../shared/protocol.ts';
import { firstPanorama, type BundleSummary, type SummaryPanorama } from '../../shared/summary.ts';
import type { BundleSession } from '../services/bundle-session.service.ts';
import type { CloudSettings } from '../services/cloud-settings.service.ts';
import type { NavigationService, ViewMode } from '../services/navigation.service.ts';
import { asProtocolError, isAborted, type ReaderClient } from '../services/reader-client.service.ts';
import { CloudView } from './cloud-view.ts';
import { CLICK_SLOP_PX, CLOUD_NEAR_FAR, FADE_MS, ORBIT_TARGET_DISTANCE_M, PANO_NEAR_FAR, RESELECT_INTERVAL_MS } from './constants.ts';
import { LookState, attachLookControls } from './look-controls.ts';
import { MarkerLayer } from './marker-layer.ts';
import { PanoNode } from './pano-node.ts';
import { TileScheduler } from './tile-scheduler.ts';
import type { ViewEngine } from './view-engine.ts';

export interface ViewDeps {
  readonly session: BundleSession;
  readonly nav: NavigationService;
  readonly settings: CloudSettings;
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
    this.#cleanup.push(
      attachLookControls(canvas, this.#look, () => deps.nav.mode() === 'pano' && this.#node !== null, () => this.#onLookChanged()),
    );
    this.#bindPointer(canvas);
    engine.onBeforeRender(() => {
      this.#placeNode();
      return false;
    });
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
    this.#deps.nav.moving.set(false);

    const node = new PanoNode(pano.key, format, pano.quaternion);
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
    this.#deps.nav.cameraXY.set([cam.position.x, cam.position.y]);
  }

  /** 背景はいつもカメラの位置に置く。 */
  #placeNode(): void {
    if (this.#node !== null) this.#node.group.position.copy(this.#engine.camera.position);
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
    this.#markers.show(this.#allMarkerPoints(), true);
    this.#cloud.setPointSize(this.#deps.settings.pointSize());
    this.#cloud.setBudget(this.#deps.settings.budget());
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

  #allMarkerPoints(): SummaryPanorama[] {
    return (this.#summary?.panoramas ?? []).filter((p) => !p.hidden && p.hasNvr);
  }

  /** 点の大きさ・上限が変わった。 */
  refreshCloudSettings(): void {
    this.#cloud.setPointSize(this.#deps.settings.pointSize());
    this.#cloud.setBudget(this.#deps.settings.budget());
    this.#onCloudCameraMoved(true);
    this.#engine.requestRender();
  }

  #onCloudCameraMoved(force = false): void {
    if (this.#deps.nav.mode() !== 'cloud') return;
    const cam = this.#engine.camera;
    const dir = cam.getWorldDirection(new Vector3());
    this.#deps.nav.yaw.set((Math.atan2(dir.y, dir.x) * 180) / Math.PI);
    this.#deps.nav.cameraXY.set([cam.position.x, cam.position.y]);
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
      canvas.style.cursor = key === null ? '' : 'pointer';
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
