// エンジン・ビュー・ナビゲータの配線と、選び直しの間引き(詳細設計 §1.5)。Angular を知らない。
import { CloudNavigator } from './cloud-navigator.ts';
import { CloudView, type CloudPreparedTree, type CloudStats, type NodeLoader } from './cloud-view.ts';
import type { CloudCamera } from './cloud-camera.ts';
import { RESELECT_INTERVAL_MS } from './constants.ts';
import { clampPlan, fitPlanRect, initialPlan, type PlanView } from './plan-camera.ts';
import { DEFAULT_FAR_M, FIT_NEAR_M, farPlane, fitView, moveSpeed, panDepth } from './site-fit.ts';
import type { ViewEngine } from './view-engine.ts';
import type { VolumeLayer } from './volume-layer.ts';

/** 配線が使うエンジンの口。 */
export type ViewEnginePort = Pick<
  ViewEngine,
  'scene' | 'camera' | 'activeCamera' | 'setPlan' | 'width' | 'height' | 'pixelRatio' | 'requestRender' | 'onBeforeRender' | 'beforeEachRender' | 'onResize' | 'onContextLost' | 'onContextRestored' | 'setBackground' | 'dispose'
>;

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
  /** 平面図を表示しているか(詳細設計 §11.7)と、前の平面図の視点・計測を始める前の透視の視点。 */
  #planOn = false;
  #lastPlan: PlanView | null = null;
  #beforeMeasure: CloudCamera | null = null;
  #overlay: VolumeLayer | null = null;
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
    this.navigator = new CloudNavigator({
      frames: this.#engine,
      camera: this.#engine.camera,
      size: () => ({ width: this.#engine.width, height: this.#engine.height }),
      now: this.#now,
      active: () => this.#inputEnabled && !this.#planOn && this.view.preparedCount > 0,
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
    });
    this.#off.push(
      this.#engine.beforeEachRender(() => {
        this.view.syncPixelRatio(this.#engine.pixelRatio);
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
    if (this.#planOn || this.#overlay !== null) this.endMeasure();
    this.#beforeMeasure = null;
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

  /** 全体を表示(平面図ではサイトの箱を真上から収める)。 */
  fitSite(): void {
    if (this.#planOn) {
      this.fitPlan(null);
      return;
    }
    if (this.#fit()) this.#userMoved = false;
    this.reselectNow();
  }

  // ---- 平面図(詳細設計 §11.7) ----

  get planOn(): boolean {
    return this.#planOn;
  }

  /** 入力を受けるか(ダイアログの間は偽)。 */
  get inputEnabled(): boolean {
    return this.#inputEnabled;
  }

  get planView(): PlanView | null {
    return this.#planOn ? this.#lastPlan : null;
  }

  /** 計測を始める: 透視の視点を控え、今の視点から平面図を当てる。 */
  beginMeasure(): void {
    this.#beforeMeasure = this.navigator.camera;
    this.#lastPlan = null;
    this.setPlan(true);
  }

  /** 計測を終える: 重ね表示を外し、始める前の透視の視点へ戻す。 */
  endMeasure(): void {
    this.setOverlay(null);
    this.setPlan(false);
    this.#lastPlan = null;
    this.#beforeMeasure = null;
  }

  /** 平面図と 3D の切り替え。平面図は前の平面図の視点へ、3D は計測を始める前の視点へ戻す。 */
  setPlan(on: boolean): void {
    if (on) {
      const box = this.view.bounds();
      const cam = this.navigator.camera;
      const view = this.#lastPlan ?? (cam !== null ? initialPlan(cam, box) : box !== null ? fitPlanRect({ x0: box.min[0], y0: box.min[1], x1: box.max[0], y1: box.max[1] }, this.#aspect(), box, 1) : { cx: 0, cy: 0, height: 100 });
      this.#planOn = true;
      this.navigator.blur();
      this.setPlanView(view);
      return;
    }
    this.#planOn = false;
    this.#engine.setPlan(null, null);
    if (this.#beforeMeasure !== null) this.navigator.set(this.#beforeMeasure);
    this.reselectNow();
  }

  /** 平面図の視点を置き換える(表示の高さは範囲へ丸める)。 */
  setPlanView(view: PlanView): void {
    if (!this.#planOn) return;
    const box = this.view.bounds();
    const v = clampPlan(view, box);
    this.#lastPlan = v;
    this.#engine.setPlan(v, box);
    this.requestReselect();
    this.#engine.requestRender();
  }

  /** 矩形(サイト座標の x・y)か、null ならサイトの箱を収める。 */
  fitPlan(rect: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null): void {
    const box = this.view.bounds();
    if (rect === null) {
      if (box === null) return;
      this.setPlanView(fitPlanRect({ x0: box.min[0], y0: box.min[1], x1: box.max[0], y1: box.max[1] }, this.#aspect(), box, 1));
      return;
    }
    this.setPlanView(fitPlanRect(rect, this.#aspect(), box));
  }

  #aspect(): number {
    return this.#engine.width / Math.max(1, this.#engine.height);
  }

  /** 重ね表示を差し替える(Scene には 1 組だけ置く)。 */
  setOverlay(layer: VolumeLayer | null): void {
    if (this.#overlay !== null && this.#overlay !== layer) this.#overlay.group.removeFromParent();
    this.#overlay = layer;
    if (layer !== null && layer.group.parent !== this.#engine.scene) this.#engine.scene.add(layer.group);
    this.#engine.requestRender();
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
    if (this.#planOn) this.view.update(this.#engine.activeCamera, this.#engine.height);
    else if (this.navigator.camera !== null) this.view.update(this.#engine.camera, this.#engine.height);
    this.#engine.requestRender();
  }

  dispose(): void {
    this.#disposed = true;
    for (const off of this.#off) off();
    this.view.reset();
    this.#engine.dispose();
  }
}
