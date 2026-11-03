// エンジン・ビュー・ナビゲータ・クロップの配線と、選び直しの間引き(詳細設計 §1.5・§10.4・§10.8)。Angular を知らない。
import { CloudNavigator } from './cloud-navigator.ts';
import { CloudView, type CloudPreparedTree, type CloudStats, type NodeLoader } from './cloud-view.ts';
import type { CloudCamera } from './cloud-camera.ts';
import { RESELECT_INTERVAL_MS } from './constants.ts';
import { cropBoxFromBounds, frustumCorners, visibleCropBox, type CropBox } from './crop-box.ts';
import { CropController, type CropCursor } from './crop-controller.ts';
import { CropLayer } from './crop-layer.ts';
import { DEFAULT_FAR_M, FIT_NEAR_M, farPlane, fitView, moveSpeed, panDepth } from './site-fit.ts';
import type { ViewEngine } from './view-engine.ts';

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
  /** クロップの箱が取っ手のドラッグで変わった(done は離した時だけ真。詳細設計 §10.4)。 */
  cropChanged?(box: CropBox, done: boolean): void;
}

/** カーソルの形を当てる canvas の口。 */
export interface CursorTarget {
  readonly style?: { cursor: string };
}

export class SiteViewController {
  readonly view: CloudView;
  readonly navigator: CloudNavigator;
  readonly crop: CropController;
  readonly #cropLayer: CropLayer;
  readonly #engine: ViewEnginePort;
  readonly #now: () => number;
  readonly #schedule: (fn: () => void, ms: number) => unknown;
  #lastReselect = -Infinity;
  #reselectQueued = false;
  #disposed = false;
  #userMoved = false;
  #inputEnabled = true;
  #cursorTarget: CursorTarget | null = null;
  readonly #off: (() => void)[] = [];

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
    this.#cropLayer = new CropLayer(this.#engine.scene, this.#engine.camera);
    this.crop = new CropController({
      view: this.view,
      layer: this.#cropLayer,
      camera: () => this.navigator.camera,
      size: () => ({ width: this.#engine.width, height: this.#engine.height }),
      near: () => this.#engine.camera.near,
      changed: (box, done) => deps.cropChanged?.(box, done),
      reselectNow: () => this.reselectNow(),
      requestReselect: () => this.requestReselect(),
      requestRender: () => this.#engine.requestRender(),
      cursor: (cursor) => this.#setCursor(cursor),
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
      pointerClaim: this.crop,
    });
    this.#off.push(
      this.#engine.beforeEachRender(() => {
        this.view.syncPixelRatio(this.#engine.pixelRatio);
        this.view.flushUploads();
        // 取っ手の px の大きさがカメラで変わるので、描くたびに置き直す。
        this.crop.prepareFrame();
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

  /** ポインタ・ホイール・キーの聞き手を付ける。カーソルの形(取っ手の上・ドラッグ中)は canvas の style へ当てる。 */
  attach(canvas: Parameters<CloudNavigator['attach']>[0] & CursorTarget, win: Parameters<CloudNavigator['attach']>[1]): void {
    this.#cursorTarget = canvas;
    this.#off.push(this.navigator.attach(canvas, win));
  }

  #setCursor(cursor: CropCursor): void {
    const style = this.#cursorTarget?.style;
    if (style !== undefined) style.cursor = cursor;
  }

  /** ダイアログの間はキーを受けない(機能設計 §2.5.1)。取っ手のドラッグは取り消す(詳細設計 §10.4)。 */
  setInputEnabled(enabled: boolean): void {
    this.#inputEnabled = enabled;
    if (!enabled) {
      this.navigator.blur();
      this.crop.cancel();
    }
  }

  /** クロップの箱を当てる(null で切る)。サイトの準備を待たず、最初の選択から効く(詳細設計 §10.8)。 */
  setCrop(box: CropBox | null): void {
    this.crop.setCrop(box);
  }

  /** 入れたときの箱: 今のカメラの視錐台とサイトの箱の共通部分を囲む箱。カメラが無ければサイトの箱、サイトの箱が無ければ null(詳細設計 §10.6)。 */
  initialCropBox(): CropBox | null {
    const site = this.view.bounds();
    if (site === null) return null;
    const cam = this.navigator.camera;
    if (cam === null) return cropBoxFromBounds(site);
    const aspect = this.#engine.width / Math.max(1, this.#engine.height);
    // 遠平面は §5.6 と同じくサイトの箱の最も遠い点まで。
    return visibleCropBox(site, frustumCorners(cam, aspect, FIT_NEAR_M, farPlane(cam.position, site)));
  }

  /** サイトを替える(空の列で閉じる)。視点は次のサイトの準備が届いたら収める。 */
  setDatasets(ids: readonly number[]): void {
    this.navigator.clear();
    this.#userMoved = false;
    this.view.setDatasets(ids);
    this.#engine.requestRender();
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

  /** 遠い面をサイトの箱の最も遠い点までの距離に合わせる(機能設計 §2.5.1)。 */
  #updateFar(cam: CloudCamera | null = this.navigator.camera): void {
    const camera = this.#engine.camera;
    const box = this.view.bounds();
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
    this.#engine.requestRender();
  }

  dispose(): void {
    this.#disposed = true;
    for (const off of this.#off) off();
    this.#cropLayer.dispose();
    this.view.reset();
    this.#engine.dispose();
  }
}
