// エンジン・ビュー・ナビゲータの配線と、選び直しの間引き(詳細設計 §1.5)。Angular を知らない。
import type { MeasureKind, MeasurePoint } from '../../shared/measure.ts';
import { CloudNavigator, type PointerClaim } from './cloud-navigator.ts';
import { CloudView, type CloudPreparedTree, type CloudStats, type NodeLoader } from './cloud-view.ts';
import { type CloudCamera, screenRayDir } from './cloud-camera.ts';
import { RESELECT_INTERVAL_MS } from './constants.ts';
import { type MeasureCamera, MeasureController, type MeasureControllerEvents, type MeasureWriter } from './measure-controller.ts';
import { cloudPickable, multiply } from './pick.ts';
import { DEFAULT_FAR_M, FIT_NEAR_M, farPlane, fitPointsView, fitView, moveSpeed, panDepth } from './site-fit.ts';
import type { ViewEngine } from './view-engine.ts';

/** 配線が使うエンジンの口。 */
export type ViewEnginePort = Pick<ViewEngine, 'scene' | 'camera' | 'width' | 'height' | 'pixelRatio' | 'requestRender' | 'onBeforeRender' | 'beforeEachRender' | 'onResize' | 'onContextLost' | 'onContextRestored' | 'setBackground' | 'dispose'>;

/** 計測の配線に要るもの(詳細設計 §13.10)。無ければ計測を持たない。 */
export interface SiteMeasureDeps {
  readonly writer: MeasureWriter;
  readonly events: MeasureControllerEvents;
  nameFor(kind: MeasureKind): string;
  newId(): string;
}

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
  readonly measure?: SiteMeasureDeps;
  /** 計測の後に問う持ち手(先の持ち手から問う。詳細設計 §13.9.2)。 */
  readonly pointerClaims?: readonly PointerClaim[];
}

/** 複数の持ち手を列にまとめる: down は先から問い、取った持ち手へ以後の移動・離す・取り消しを渡す。キーも先から問う。 */
export function combineClaims(claims: readonly PointerClaim[]): PointerClaim {
  let active: PointerClaim | null = null;
  return {
    down: (x, y) => {
      active = claims.find((c) => c.down(x, y)) ?? null;
      return active !== null;
    },
    move: (x, y) => active?.move(x, y),
    up: (x, y, time) => {
      const c = active;
      active = null;
      c?.up(x, y, time);
    },
    cancel: () => {
      const c = active;
      active = null;
      c?.cancel();
    },
    hover: (x, y) => {
      for (const c of claims) c.hover(x, y);
    },
    click: (x, y, time) => {
      for (const c of claims) c.click(x, y, time);
    },
    key: (code) => claims.some((c) => c.key(code)),
    lookDelayPx: () => Math.max(0, ...claims.map((c) => c.lookDelayPx())),
  };
}

export class SiteViewController {
  readonly view: CloudView;
  readonly navigator: CloudNavigator;
  /** 計測(deps.measure が無ければ null)。 */
  readonly measure: MeasureController | null;
  readonly #engine: ViewEnginePort;
  #hidden: ReadonlySet<number> = new Set();
  readonly #now: () => number;
  readonly #schedule: (fn: () => void, ms: number) => unknown;
  #lastReselect = -Infinity;
  #reselectQueued = false;
  #disposed = false;
  #userMoved = false;
  #inputEnabled = true;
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
    const measureDeps = deps.measure;
    this.measure =
      measureDeps === undefined
        ? null
        : new MeasureController({
            frames: this.#engine,
            camera: () => this.#measureCamera(),
            pickables: () => [cloudPickable(this.view)],
            drawnNodes: () => this.view.drawnNodes(),
            drawnVersion: () => this.view.drawnVersion,
            moving: () => this.navigator.moving,
            writer: measureDeps.writer,
            events: measureDeps.events,
            nameFor: (kind) => measureDeps.nameFor(kind),
            newId: () => measureDeps.newId(),
          });
    const claims: PointerClaim[] = [...(this.measure === null ? [] : [this.measure]), ...(deps.pointerClaims ?? [])];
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
      ...(claims.length === 0 ? {} : { pointerClaim: combineClaims(claims) }),
    });
    this.#off.push(
      this.#engine.beforeEachRender(() => {
        this.view.syncPixelRatio(this.#engine.pixelRatio);
        this.view.flushUploads();
        this.measure?.render();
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
    if (!enabled) {
      this.navigator.blur();
      this.measure?.stop();
    }
  }

  /** ピックと描画のカメラ(視点が無ければ null)。行列は倍精度のまま掛ける。 */
  #measureCamera(): MeasureCamera | null {
    const cam = this.navigator.camera;
    if (cam === null) return null;
    const camera = this.#engine.camera;
    const width = this.#engine.width;
    const height = this.#engine.height;
    return {
      viewProjection: multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements),
      width,
      height,
      near: camera.near,
      position: cam.position,
      focalPx: Math.max(1, height) / 2 / Math.tan((cam.fov * Math.PI) / 360),
      rayDirection: (x, y) => screenRayDir(cam, x, y, width, height),
    };
  }

  /** 「見る」: 今の向きのまま点の列を収める視点へ移す(詳細設計 §13.10)。 */
  fitPoints(points: readonly MeasurePoint[]): void {
    const cam = this.navigator.camera;
    if (cam === null) return;
    const next = fitPointsView(cam, points, this.#engine.width / Math.max(1, this.#engine.height));
    if (next === null) return;
    this.navigator.set(next);
    this.#userMoved = true;
    this.reselectNow();
  }

  /** サイトを替える(空の列で閉じる)。視点は次のサイトの準備が届いたら収める。 */
  setDatasets(ids: readonly number[]): void {
    this.measure?.stop();
    this.measure?.scanSection(null);
    this.#hidden = new Set();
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
    // データセットの表示を切り替えたら置いている計測をやめる(機能設計 §12.7)。
    const changed = hidden.size !== this.#hidden.size || [...hidden].some((id) => !this.#hidden.has(id));
    this.#hidden = new Set(hidden);
    if (changed) this.measure?.stop();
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
    this.view.reset();
    this.#engine.dispose();
  }
}
