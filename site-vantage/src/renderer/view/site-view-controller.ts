// エンジン・ビュー・ナビゲータの配線と、選び直しの間引き(詳細設計 §1.5)。Angular を知らない。
// 3D モデルの層は useModel3d で載せる: 持ち手の列・拾う源・遠平面の箱・描く前の追従(詳細設計 §14.6.3・§14.6.4・§14.7.1)。
import type { PerspectiveCamera } from 'three';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { CloudNavigator, type PointerClaim } from './cloud-navigator.ts';
import { CloudView, type CloudPreparedTree, type CloudStats, type NodeLoader } from './cloud-view.ts';
import { type CloudCamera, screenRayDir } from './cloud-camera.ts';
import { RESELECT_INTERVAL_MS } from './constants.ts';
import { PICK_RADIUS_PX, type PickHit, type PickQuery, type Pickable, cloudPickable, multiply, pickNearest } from './pick.ts';
import { DEFAULT_FAR_M, FIT_NEAR_M, farPlane, fitSphereView, fitView, moveSpeed, panDepth, unionBoxes } from './site-fit.ts';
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
  /** 計測の位置に問う持ち手(3D モデルの先と後の間。詳細設計 §14.7.1)。 */
  readonly pointerClaims?: readonly PointerClaim[];
}

/** SiteViewController に載せる 3D モデルの層(Model3dController が満たす。詳細設計 §14.7.1)。 */
export interface SiteModel3d {
  /** ギズモと再配置の持ち手(計測より先に問う)。 */
  readonly before: PointerClaim;
  /** 選択とメニューの持ち手(計測の後に問う)。 */
  readonly after: PointerClaim;
  /** メッシュの拾う源。 */
  readonly pickable: Pickable;
  /** 表示中のモデルの世界の箱の和(無ければ null)。 */
  bounds(): Box3 | null;
  /** 描く前(ギズモと補助の表示の追従)。 */
  beforeRender(): void;
  /** 利用者が視点を動かした。 */
  viewChanged(): void;
}

/** 複数の持ち手を列にまとめる: down は先から問い、取った持ち手へ以後の移動・離す・取り消しを渡す。キーも先から問う。列は呼ぶたびに読む。 */
export function combineClaims(claims: readonly PointerClaim[]): PointerClaim {
  let active: PointerClaim | null = null;
  return {
    down: (e) => {
      active = claims.find((c) => c.down(e) === 'claim') ?? null;
      return active === null ? 'pass' : 'claim';
    },
    move: (e) => active?.move(e),
    up: (e) => {
      const c = active;
      active = null;
      c?.up(e);
    },
    cancel: () => {
      const c = active;
      active = null;
      c?.cancel();
    },
    hover: (x, y) => {
      for (const c of claims) c.hover(x, y);
    },
    click: (e) => {
      for (const c of claims) c.click(e);
    },
    key: (code) => claims.some((c) => c.key(code)),
    lookDelayPx: () => Math.max(0, ...claims.map((c) => c.lookDelayPx())),
  };
}

export class SiteViewController {
  readonly view: CloudView;
  readonly navigator: CloudNavigator;
  /** 点群の拾う源。 */
  readonly cloudPickable: Pickable;
  readonly #engine: ViewEnginePort;
  /** 持ち手の列(3D モデルの先・計測・3D モデルの後)。navigator が呼ぶたびに読む。 */
  readonly #claims: PointerClaim[];
  #model3d: SiteModel3d | null = null;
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
    this.cloudPickable = cloudPickable(this.view);
    this.#claims = [...(deps.pointerClaims ?? [])];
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
      pointerClaim: combineClaims(this.#claims),
    });
    this.#off.push(
      this.#engine.beforeEachRender(() => {
        this.view.syncPixelRatio(this.#engine.pixelRatio);
        this.view.flushUploads();
        this.#model3d?.beforeRender();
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

  /** 持ち手の列(試験で並びを確かめる)。 */
  get pointerClaims(): readonly PointerClaim[] {
    return this.#claims;
  }

  /** 描くカメラ。 */
  get camera(): PerspectiveCamera {
    return this.#engine.camera;
  }

  /** 描く面の大きさ(CSS の px)。 */
  viewSize(): { readonly width: number; readonly height: number } {
    return { width: this.#engine.width, height: this.#engine.height };
  }

  requestRender(): void {
    this.#engine.requestRender();
  }

  /** 3D モデルの層を載せる: 持ち手を [3D モデルの先, 計測, 3D モデルの後] に並べる(詳細設計 §14.7.1)。外す関数を返す。 */
  useModel3d(model3d: SiteModel3d): () => void {
    this.#model3d = model3d;
    this.#claims.unshift(model3d.before);
    this.#claims.push(model3d.after);
    this.refreshFar();
    return () => {
      if (this.#model3d !== model3d) return;
      this.#model3d = null;
      for (const c of [model3d.before, model3d.after]) {
        const i = this.#claims.indexOf(c);
        if (i >= 0) this.#claims.splice(i, 1);
      }
      this.refreshFar();
    };
  }

  /** カーソルの問い(視点が無ければ null)。行列は倍精度のまま掛ける。 */
  pickQuery(x: number, y: number): PickQuery | null {
    const cam = this.navigator.camera;
    if (cam === null) return null;
    const camera = this.#engine.camera;
    const { width, height } = this.#engine;
    return {
      x,
      y,
      radius: PICK_RADIUS_PX,
      width,
      height,
      viewProjection: multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements),
      near: camera.near,
      ray: { origin: cam.position, direction: screenRayDir(cam, x, y, width, height) },
      focalPx: Math.max(1, height) / 2 / Math.tan((cam.fov * Math.PI) / 360),
    };
  }

  /** 拾う源の列(点群と、載せていれば 3D モデル)。 */
  pickables(): Pickable[] {
    return this.#model3d === null ? [this.cloudPickable] : [this.cloudPickable, this.#model3d.pickable];
  }

  /** 位置を拾う(点群とメッシュのうち奥行きの最も小さいもの。試験の口 pickAt にも使う)。 */
  pickAt(x: number, y: number): PickHit | null {
    const query = this.pickQuery(x, y);
    return query === null ? null : pickNearest(this.pickables(), query);
  }

  /** サイト座標の点の画面の px(視点が無い・近平面より手前なら null。試験の口 project に使う)。 */
  projectPoint(p: Vec3): { readonly x: number; readonly y: number } | null {
    if (this.navigator.camera === null) return null;
    const camera = this.#engine.camera;
    const m = multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements);
    const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
    if (w < camera.near) return null;
    const { width, height } = this.#engine;
    return {
      x: ((m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!) / w + 1) * (width / 2),
      y: (1 - (m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!) / w) * (height / 2),
    };
  }

  /** 今の向きのまま球を収める視点へ移す(3D モデルへ視点を移す。詳細設計 §14.6.4)。 */
  fitSphere(center: Vec3, radius: number): void {
    const cam = this.navigator.camera;
    if (cam === null) return;
    const next = fitSphereView(cam, center, radius, this.#engine.width / Math.max(1, this.#engine.height));
    if (next === null) return;
    this.navigator.set(next);
    this.#userMoved = true;
    this.reselectNow();
  }

  /** 遠平面を求め直す(モデルの表示の切り替え・変形の確定・読み込みの完了。詳細設計 §14.6.4)。 */
  refreshFar(): void {
    this.#updateFar();
    this.#engine.requestRender();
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
    if (byUser) {
      this.#userMoved = true;
      this.#model3d?.viewChanged();
    }
    this.#updateFar(cam);
    this.requestReselect();
  }

  /** 遠い面を、サイトの箱と表示中のモデルの箱の和の最も遠い点までの距離に合わせる(機能設計 §2.5.1・§13.18.1)。 */
  #updateFar(cam: CloudCamera | null = this.navigator.camera): void {
    const camera = this.#engine.camera;
    const site = this.view.bounds();
    const models = this.#model3d?.bounds() ?? null;
    const box = unionBoxes([site, models].filter((b): b is Box3 => b !== null));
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
