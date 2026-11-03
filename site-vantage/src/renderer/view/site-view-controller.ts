// エンジン・ビュー・ナビゲータの配線と、選び直しの間引き(詳細設計 §1.5)。POI の印を持ち、ホバーとクリックを当たり判定へつなぐ(§9.4.1・§9.4.6)。Angular を知らない。
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { sortForDrawing } from '../services/poi-text.ts';
import { CloudNavigator, type PointerNote } from './cloud-navigator.ts';
import { CloudView, type CloudPreparedTree, type CloudStats, type NodeLoader } from './cloud-view.ts';
import type { CloudCamera } from './cloud-camera.ts';
import { RESELECT_INTERVAL_MS } from './constants.ts';
import { POI_STATE, PoiLayer } from './poi-layer.ts';
import { pickPoi, poiBox, poiFocusView, projectPois, type ScreenPoi } from './poi-pick.ts';
import { DEFAULT_FAR_M, FIT_NEAR_M, farPlane, fitView, moveSpeed, panDepth, unionBoxes } from './site-fit.ts';
import type { ViewEngine } from './view-engine.ts';

/** POI の印の入力(絵は読み込み済みの最初の候補の iconId。無ければ null)。 */
export interface PoiMarkerInput {
  readonly id: number;
  /** サイト座標。 */
  readonly location: Vec3;
  readonly importance: number;
  readonly iconId: number | null;
}

/** 印の当たりの知らせ。hover と click の id は当たった印(無ければ null)。x・y は canvas の CSS px。 */
export type PoiPointerEvent = { readonly kind: 'hover'; readonly id: number | null; readonly x: number; readonly y: number } | { readonly kind: 'click'; readonly id: number | null } | { readonly kind: 'leave' | 'escape' };

/** 配線が使うエンジンの口。 */
export type ViewEnginePort = Pick<ViewEngine, 'scene' | 'camera' | 'width' | 'height' | 'pixelRatio' | 'requestRender' | 'onBeforeRender' | 'beforeEachRender' | 'onResize' | 'onContextLost' | 'onContextRestored' | 'setBackground' | 'dispose'>;

export interface SiteViewDeps {
  readonly engine: ViewEnginePort;
  readonly loader: NodeLoader;
  stats(stats: CloudStats): void;
  /** GPU のメモリ不足: 上限を 1 段下げて保存し知らせる。下げられなければ偽(§5.7)。 */
  contextLost(): boolean;
  /** 3D 表示を再初期化できない状態か(最小の段で失い、戻るまで)。 */
  fatal(fatal: boolean): void;
  now?(): number;
  /** 試験で差し替える(既定は setTimeout)。 */
  schedule?(fn: () => void, ms: number): unknown;
}

export class SiteViewController {
  readonly view: CloudView;
  readonly navigator: CloudNavigator;
  readonly #engine: ViewEnginePort;
  readonly #now: () => number;
  readonly #schedule: (fn: () => void, ms: number) => unknown;
  #lastReselect = -Infinity;
  #reselectQueued = false;
  #disposed = false;
  #userMoved = false;
  #inputEnabled = true;
  readonly #off: (() => void)[] = [];
  readonly #poiLayer: PoiLayer;
  #pois: readonly PoiMarkerInput[] = [];
  #poiBox: Box3 | null = null;
  #poiSelected: number | null = null;
  #poiHover: number | null = null;
  /** 描いている印(重なりの順)。 */
  #poiOrder: readonly PoiMarkerInput[] = [];
  #poiListener: (event: PoiPointerEvent) => void = () => undefined;

  constructor(deps: SiteViewDeps) {
    this.#engine = deps.engine;
    this.#now = deps.now ?? (() => performance.now());
    this.#schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms));
    this.view = new CloudView(this.#engine.scene, deps.loader, {
      stats: (s) => deps.stats(s),
      changed: () => {
        this.requestReselect();
        this.#engine.requestRender();
      },
    });
    this.navigator = new CloudNavigator({
      frames: this.#engine,
      camera: this.#engine.camera,
      size: () => ({ width: this.#engine.width, height: this.#engine.height }),
      now: this.#now,
      active: () => this.#inputEnabled && this.view.preparedCount > 0,
      panDepth: () => {
        const box = this.view.bounds();
        const cam = this.navigator.camera;
        return box === null || cam === null ? null : panDepth(cam.position, box);
      },
      moveSpeed: () => {
        const box = this.view.bounds();
        const cam = this.navigator.camera;
        return box === null || cam === null ? 1 : moveSpeed(cam.position, box);
      },
      changed: (cam, byUser) => this.#cameraChanged(cam, byUser),
      pointer: (note) => this.#pointer(note),
    });
    this.#poiLayer = new PoiLayer(this.#engine.scene);
    this.#off.push(
      this.#engine.beforeEachRender(() => {
        this.view.syncPixelRatio(this.#engine.pixelRatio);
        this.#poiLayer.setPixelRatio(this.#engine.pixelRatio);
        this.view.flushUploads();
      }),
      this.#engine.onResize(() => this.requestReselect()),
      this.#engine.onContextLost(() => {
        if (!deps.contextLost()) deps.fatal(true);
      }),
      this.#engine.onContextRestored(() => {
        deps.fatal(false);
        this.requestReselect();
      }),
    );
  }

  /** 利用者が視点を動かしたか(サイトを開き直す・全体を表示で戻る)。 */
  get userMoved(): boolean {
    return this.#userMoved;
  }

  /** ポインタ・ホイール・キーの聞き手を付ける。 */
  attach(canvas: Parameters<CloudNavigator['attach']>[0], win: Parameters<CloudNavigator['attach']>[1]): void {
    this.#off.push(this.navigator.attach(canvas, win));
  }

  /** ダイアログの間はキーを受けない(機能設計 §2.5.1)。 */
  setInputEnabled(enabled: boolean): void {
    this.#inputEnabled = enabled;
    if (!enabled) this.navigator.blur();
  }

  /** サイトを替える(空の列で閉じる)。視点は次のサイトの準備が届いたら収める。 */
  setDatasets(ids: readonly number[]): void {
    this.navigator.clear();
    this.#userMoved = false;
    this.view.setDatasets(ids);
    this.#drawPois();
  }

  /** 準備が届いた: 最初の 1 つで視点を決めて表示を始め、箱が広がれば、利用者が視点を動かしていないときだけ当て直す(詳細設計 §5.6)。 */
  addPrepared(dataset: number, prepared: CloudPreparedTree): void {
    this.view.addPrepared(dataset, prepared);
    if (!this.#userMoved) this.#fit();
    else this.#updateFar();
    this.reselectNow();
  }

  /** 全体を表示。 */
  fitSite(): void {
    if (this.#fit()) this.#userMoved = false;
    this.reselectNow();
  }

  #fit(): boolean {
    const box = this.view.bounds();
    if (box === null) return false;
    const { width, height } = this.#engine;
    this.navigator.set(fitView(box, width / Math.max(1, height)).camera);
    return true;
  }

  setHidden(hidden: ReadonlySet<number>): void {
    this.view.setHidden(hidden);
    this.reselectNow();
  }

  /** 上限の変更は次の描画までに選び直す(機能設計 §2.6)。 */
  setBudget(budget: number): void {
    this.view.setBudget(budget);
    this.reselectNow();
  }

  setPointSize(px: number): void {
    this.view.setPointSize(px);
    this.#engine.requestRender();
  }

  setBackground(color: string): void {
    this.#engine.setBackground(color);
  }

  /** 読めていないノードを読み直す。 */
  retryFailed(): void {
    this.view.retryFailed();
    this.reselectNow();
  }

  #cameraChanged(cam: CloudCamera, byUser: boolean): void {
    if (byUser) this.#userMoved = true;
    this.#updateFar(cam);
    this.requestReselect();
  }

  /** 遠い面をサイトの箱と POI の箱の最も遠い点までの距離に合わせる(機能設計 §2.5.1・詳細設計 §9.5)。 */
  #updateFar(cam: CloudCamera | null = this.navigator.camera): void {
    const camera = this.#engine.camera;
    const box = unionBoxes([this.view.bounds(), this.#poiBox].filter((b): b is Box3 => b !== null));
    camera.near = FIT_NEAR_M;
    camera.far = box === null || cam === null ? DEFAULT_FAR_M : farPlane(cam.position, box);
    camera.updateProjectionMatrix();
  }

  /** 選び直しを求める(100 ms に 1 回まで)。 */
  requestReselect(): void {
    if (this.#reselectQueued || this.#disposed) return;
    const wait = this.#lastReselect + RESELECT_INTERVAL_MS - this.#now();
    if (wait <= 0) {
      this.reselectNow();
      return;
    }
    this.#reselectQueued = true;
    this.#schedule(() => {
      this.#reselectQueued = false;
      if (!this.#disposed) this.reselectNow();
    }, wait);
  }

  reselectNow(): void {
    this.#lastReselect = this.#now();
    if (this.navigator.camera !== null) this.view.update(this.#engine.camera, this.#engine.height);
    // 印の重なりの順も選び直しと同じ間引きで並べ直す。
    this.#drawPois();
  }

  // ---- POI(詳細設計 §9.4.5〜§9.4.7) ----

  /** 印の列(空の列で消す)。 */
  setPois(markers: readonly PoiMarkerInput[]): void {
    this.#pois = markers;
    this.#poiBox = poiBox(markers.map((m) => m.location));
    this.#updateFar();
    this.#drawPois();
  }

  /** 絵をアトラスへ載せる。 */
  setPoiIcon(iconId: number, image: CanvasImageSource): void {
    this.#poiLayer.addIcon(iconId, image);
    this.#drawPois();
  }

  /** アトラスを空にする(POI の世代が変わったとき)。 */
  clearPoiIcons(): void {
    this.#poiLayer.clearIcons();
  }

  setPoiState(selectedId: number | null, hoverId: number | null): void {
    this.#poiSelected = selectedId;
    this.#poiHover = hoverId;
    this.#drawPois();
  }

  /** 強調色(CSS の色)。 */
  setPoiAccent(color: string): void {
    this.#poiLayer.setAccent(color);
    this.#engine.requestRender();
  }

  /** ホバー・クリック・Escape の聞き手。 */
  onPoiPointer(listener: (event: PoiPointerEvent) => void): void {
    this.#poiListener = listener;
  }

  /** その POI が画面の中央に見える位置へ視点を移す。視点が無い・知らない ID なら偽。 */
  focusPoi(id: number): boolean {
    const marker = this.#pois.find((m) => m.id === id);
    const target = marker === undefined ? null : poiFocusView(this.navigator.camera, marker.location);
    if (target === null) return false;
    this.navigator.flyTo(target);
    return true;
  }

  /** 描いている印の画面の位置(重なりの順。試験の口が使う)。 */
  poiScreenPositions(): ScreenPoi[] {
    if (this.#poiOrder.length === 0) return [];
    return projectPois(this.#poiOrder, this.#engine.camera, this.#engine.width, this.#engine.height);
  }

  /** 出すのは印があって視点が決まった後だけ。重なりの順に頂点を並べる。 */
  #drawPois(): void {
    const cam = this.navigator.camera;
    if (cam === null || this.#pois.length === 0) {
      if (this.#poiOrder.length > 0) this.#poiLayer.setMarkers([]);
      this.#poiOrder = [];
      this.#poiLayer.setVisible(false);
      this.#engine.requestRender();
      return;
    }
    const layer = this.#poiLayer;
    this.#poiOrder = sortForDrawing(this.#pois, cam.position, this.#poiSelected, this.#poiHover);
    layer.setMarkers(
      this.#poiOrder.map((m) => ({
        id: m.id,
        location: m.location,
        slot: m.iconId === null ? -1 : layer.slotOf(m.iconId),
        state: m.id === this.#poiSelected ? POI_STATE.selected : m.id === this.#poiHover ? POI_STATE.hover : POI_STATE.normal,
      })),
    );
    layer.setVisible(true);
    this.#engine.requestRender();
  }

  #pointer(note: PointerNote): void {
    if (!this.#inputEnabled && note.kind !== 'leave') return;
    switch (note.kind) {
      case 'hover':
        this.#poiListener({ kind: 'hover', id: this.#pick(note.x, note.y), x: note.x, y: note.y });
        return;
      case 'click':
        this.#poiListener({ kind: 'click', id: this.#pick(note.x, note.y) });
        return;
      default:
        this.#poiListener({ kind: note.kind });
    }
  }

  /** 印を出していない間は当たらない。 */
  #pick(x: number, y: number): number | null {
    if (this.#poiOrder.length === 0) return null;
    return pickPoi(projectPois(this.#poiOrder, this.#engine.camera, this.#engine.width, this.#engine.height), x, y, this.#poiSelected);
  }

  dispose(): void {
    this.#disposed = true;
    for (const off of this.#off) off();
    this.view.reset();
    this.#poiLayer.dispose();
    this.#engine.dispose();
  }
}
