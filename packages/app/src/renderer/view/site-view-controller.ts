// エンジン・ビュー・ナビゲータ・クロップ・計測の配線と、選び直しの間引き(詳細設計 §1.5・§10.4・§10.8・§13.9)。POI の印を持ち、ホバーとクリックを当たり判定へつなぐ(§9.4.1・§9.4.6)。Angular を知らない。
// 3D モデルの層は useModel3d で載せる: 持ち手の列・拾う源・遠平面の箱・描く前の追従・カーソル(詳細設計 §14.6.3・§14.6.4・§14.7.1)。
// パノラマの印(詳細設計 §15.10.4): AI のラベル付けの対象の印を描き、動かさずに離した押下を POI より先に印の判定へ渡す。
// ドールハウス(詳細設計 §12.7.2): 表示の種類を受け、覚えた一人称の視点・全体を表示・最初の視点を表示の種類に応じて置く。
// 投影(詳細設計 §53.6): 平行投影の間はオービットで見て、拾う・写す口を描くカメラ(activeCamera)と screenRay に替える。
import type { LodCamera } from './lod-selector.ts';
import type { OrthographicCamera, PerspectiveCamera } from 'three';
import type { CloudProjection } from '../../shared/cloud-display.ts';
import type { CameraKind } from '../../shared/dollhouse.ts';
import type { MeasureKind, MeasurePoint } from '../../shared/measure.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { sortForDrawing } from '../services/poi-text.ts';
import { showBox } from './ceiling.ts';
import { depthSlab, sameSlab, slabContains } from './crop-mode.ts';
import type { CropDepthSetting } from '../../shared/crop-mode.ts';
import { CloudNavigator, type NavState, type PointerClaim, type PointerNote } from './cloud-navigator.ts';
import { CloudView, type CloudPreparedTree, type CloudStats, type NodeLoader } from './cloud-view.ts';
import { type CloudCamera, ORTHO_DEPTH_M, ORTHO_INITIAL_MPP, add, cameraMetersPerPx, depthMatchingMpp, length, orthoDistanceMatching, orthoDistanceOf, orthoMppAt, orthoMppMatching, scale, screenRay, screenRayDir, sub, viewDirection } from './cloud-camera.ts';
import { LOAD_RENDER_INTERVAL_MS, RESELECT_INTERVAL_MS } from './constants.ts';
import { cropBoxAt, cropBoxFromBounds, cropContains, cropCorners, type CropBox } from './crop-box.ts';
import { CropController, type CropCursor } from './crop-controller.ts';
import { CropLayer } from './crop-layer.ts';
import { boxCorners, fitBoxView, fitOrbitState } from './fit-box.ts';
import { type MeasureCamera, MeasureController, type MeasureControllerEvents, type MeasureWriter } from './measure-controller.ts';
import { PICK_RADIUS_PX, type PickHit, type PickQuery, type Pickable, cloudPickable, multiply, pickDepth, pickNearest } from './pick.ts';
import { ORBIT_FREE_PITCH_MAX, ORBIT_MIN_DISTANCE, type OrbitState, clampOrthoDistance, orbitKeeping, orbitMaxDistance, orbitThrough, orbitToCamera, orbitView } from './orbit-camera.ts';
import { type OrientButton, type ProjectionEntry, cropOrbitFrom, leaveFreeOrbit, orientAngles, orientCenter, orientDistance, orientFirstPerson, orientOrbit, sameNavState } from './cloud-preset.ts';
import type { PointSizeMode } from './point-size.ts';
import { clampPlan, fitPlanRect, initialPlan, type PlanView } from './plan-camera.ts';
import { PanoMarkers, type PanoMarkerDraw } from './pano-markers.ts';
import { pickMarker, type ScreenMarker } from './pano-pick.ts';
import { PlateMarkers, type PlateMarkerDraw } from './plate-markers.ts';
import { pickPlate, type ScreenPlate } from './plate-pick.ts';
import { flyCamera, type FlyTarget } from './plate-fly.ts';
import { POI_OCCLUDE_BIAS_M, POI_STATE, PoiLayer } from './poi-layer.ts';
import { PANO_MODEL_OCCLUDE_BIAS_M } from './mark-occlusion.ts';
import { pickPoi, poiBox, poiFocusView, projectPois, type ScreenPoi } from './poi-pick.ts';
import { DEFAULT_FAR_M, FIT_NEAR_M, FIT_YAW_DEG, farPlane, fitPointsView, fitSphereView, fitView, moveSpeed, panDepth, rangeFar, unionBoxes } from './site-fit.ts';
import { type ViewLock, boxCenter, flatLockCamera, isFlatLock, isOrbitLock, lockAheadCenter, lockOrbit } from './view-lock.ts';
import { DEFAULT_CLOUD_QUALITY, MONO_POINT_COLORS, POINT_COLOR_MODE_DEFAULT, type CloudQualitySettings, type PointColorMode } from '../../shared/cloud-display.ts';
import type { CloudDisplayProbe } from '../../shared/test-probe.ts';
import type { ViewEngine } from './view-engine.ts';
import type { VolumeLayer } from './volume-layer.ts';

/** POI の印の入力(絵は読み込み済みの最初の候補の iconId。無ければ null)。 */
export interface PoiMarkerInput {
  readonly id: number;
  /** サイト座標。 */
  readonly location: Vec3;
  readonly importance: number;
  readonly iconId: number | null;
  /** 点群に隠れたら描かず選べない(IVION の visibility_check。詳細設計 §33.8)。 */
  readonly occlude?: boolean;
}

/** 印の当たりの知らせ。hover と click の id は当たった印(無ければ null)。x・y は canvas の CSS px。 */
export type PoiPointerEvent = { readonly kind: 'hover'; readonly id: number | null; readonly x: number; readonly y: number } | { readonly kind: 'click'; readonly id: number | null } | { readonly kind: 'leave' | 'escape' };

/** 配線が使うエンジンの口。 */
export type ViewEnginePort = Pick<
  ViewEngine,
  'scene' | 'camera' | 'activeCamera' | 'setPlan' | 'width' | 'height' | 'pixelRatio' | 'requestRender' | 'onBeforeRender' | 'beforeEachRender' | 'onResize' | 'onContextLost' | 'onContextRestored' | 'setBackground' | 'dispose'
> &
  Partial<Pick<ViewEngine, 'setEdl' | 'setCloudOrtho'>>;

/** 画面へ写す行列と奥行きの行(詳細設計 §53.6)。奥行きはビューの z の符号を替えたもの(透視では同次座標の w と同じ)。 */
interface Projector {
  readonly m: readonly number[];
  readonly v: ArrayLike<number>;
  readonly near: number;
  readonly width: number;
  readonly height: number;
}

function projector(camera: PerspectiveCamera | OrthographicCamera, width: number, height: number): Projector {
  return { m: multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements), v: camera.matrixWorldInverse.elements, near: camera.near, width, height };
}

/** 点の画面の px と奥行き(近い面より手前なら null)。 */
function projectBy(pr: Projector, p: readonly [number, number, number] | readonly number[]): { readonly x: number; readonly y: number; readonly depth: number } | null {
  const { m, v } = pr;
  const depth = -(v[2]! * p[0]! + v[6]! * p[1]! + v[10]! * p[2]! + v[14]!);
  if (depth < pr.near) return null;
  const w = m[3]! * p[0]! + m[7]! * p[1]! + m[11]! * p[2]! + m[15]!;
  return { x: ((m[0]! * p[0]! + m[4]! * p[1]! + m[8]! * p[2]! + m[12]!) / w + 1) * (pr.width / 2), y: (1 - (m[1]! * p[0]! + m[5]! * p[1]! + m[9]! * p[2]! + m[13]!) / w) * (pr.height / 2), depth };
}

/** 点群の表示の設定のうち描き方に効くもの(詳細設計 §47.6)。 */
export interface CloudDisplay {
  readonly colorMode: PointColorMode;
  /** 不透明度(1 で不透明)。 */
  readonly opacity: number;
  readonly edl: boolean;
  readonly quality: CloudQualitySettings;
  /** 単色(X-Ray)の点の色('#rrggbb'。背景の明るさで決める。詳細設計 §47.4)。 */
  readonly monoColor: string;
}

/** 計測の配線に要るもの(詳細設計 §13.10)。無ければ計測を持たない。 */
export interface SiteMeasureDeps {
  readonly writer: MeasureWriter;
  readonly events: MeasureControllerEvents;
  nameFor(kind: MeasureKind): string;
  newId(): string;
  /** ホバーの道具を出さない間(計測のギズモのハンドルの上。詳細設計 §13.18.3)。 */
  toolsBlocked?(): boolean;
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
  /** クロップの箱が取っ手のドラッグで変わった(done は離した時だけ真。詳細設計 §10.4)。 */
  cropChanged?(box: CropBox, done: boolean): void;
  readonly measure?: SiteMeasureDeps;
  /** 計測の後に問う持ち手(先の持ち手から問う。詳細設計 §13.9.2。3D モデルの持ち手は useModel3d で足す)。 */
  readonly pointerClaims?: readonly PointerClaim[];
  /** ビューの固定の種類が替わった(画面のボタンの押した見た目を写す。詳細設計 §60.4)。 */
  viewLockChanged?(lock: ViewLock): void;
}

/** カーソルの形を当てる canvas の口。 */
export interface CursorTarget {
  readonly style?: { cursor: string };
}

/** SiteViewController に載せる 3D モデルの層(Model3dController が満たす。詳細設計 §14.7.1)。 */
export interface SiteModel3d {
  /** ギズモと再配置の持ち手(クロップの取っ手と計測より先に問う)。 */
  readonly before: PointerClaim;
  /** 選択とメニューの持ち手(計測の後に問う)。 */
  readonly after: PointerClaim;
  /** パノラマの表示で押下を先に問う持ち手(ギズモのハンドルの左の押下だけを受ける。詳細設計 §21.4.4)。無ければパノラマの表示はギズモを受けない。 */
  readonly gizmoClaim?: PointerClaim;
  /** パノラマの表示の、印に当たらない左クリック(選択・ダブルクリックの再配置。詳細設計 §14.7.1)。 */
  panoClick(x: number, y: number, time: number): void;
  /** メッシュの拾う源。 */
  readonly pickable: Pickable;
  /** 表示中のモデルの世界の箱の和(無ければ null)。 */
  bounds(): Box3 | null;
  /** 描く前(ギズモと補助の表示の追従)。 */
  beforeRender(): void;
  /** 利用者が視点を動かした。 */
  viewChanged(): void;
  /** ギズモのホバー(grab)とドラッグ(grabbing)のカーソル。無ければ空。 */
  cursor(): string;
}

/** SiteViewController に載せるスペースクリアのセッションの持ち手(HideSessionInput が満たす。詳細設計 §62.18)。 */
export interface SiteHideSession extends PointerClaim {
  /** セッションの間か(クロップの持ち手を退かせる)。 */
  active(): boolean;
  /** 置く前か(左クリックを POI のクリックへ渡さない)。 */
  placing(): boolean;
  /** ハンドル・ギズモのカーソル(無ければ空)。最も先に当てる。 */
  cursor(): string;
}

/** 複数の持ち手を列にまとめる: down は先から問い、取った持ち手へ以後の移動・離す・取り消しを渡す。キーも先から問う。列は呼ぶたびに読む。 */
export function combineClaims(claims: readonly PointerClaim[]): PointerClaim {
  let active: PointerClaim | null = null;
  return {
    down: (x, y, time, press) => {
      active = claims.find((c) => c.down(x, y, time, press)) ?? null;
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
    passCancel: () => {
      for (const c of claims) c.passCancel?.();
    },
    hover: (x, y) => {
      for (const c of claims) c.hover(x, y);
    },
    click: (x, y, time, press) => {
      for (const c of claims) c.click(x, y, time, press);
    },
    key: (code) => claims.some((c) => c.key(code)),
    // dblclick は先から問い、最初に真を返した持ち手で止める(詳細設計 §62.22)。
    dblclick: (x, y) => claims.some((c) => c.dblclick?.(x, y) === true),
    lookDelayPx: () => Math.max(0, ...claims.map((c) => c.lookDelayPx())),
    get dragging() {
      return active?.dragging === true;
    },
  };
}

export class SiteViewController {
  readonly view: CloudView;
  readonly navigator: CloudNavigator;
  readonly crop: CropController;
  readonly #cropLayer: CropLayer;
  /** 計測(deps.measure が無ければ null)。 */
  readonly measure: MeasureController | null;
  readonly #engine: ViewEnginePort;
  #hidden: ReadonlySet<number> = new Set();
  /** 点群の拾う源。 */
  readonly cloudPickable: Pickable;
  /** 持ち手の列(3D モデルの先・クロップの取っ手・計測・3D モデルの後)。navigator が呼ぶたびに読む。 */
  readonly #claims: PointerClaim[];
  #model3d: SiteModel3d | null = null;
  /** パノラマの表示の持ち手の列(スペースクリアのセッション > 3D モデルのギズモ。どれもカーソルを当て直す包みで。詳細設計 §21.4.4)と、それを先から問う 1 つの持ち手。 */
  readonly #panoClaims: PointerClaim[] = [];
  readonly #panoClaim: PointerClaim = combineClaims(this.#panoClaims);
  /** 描画の持ち手(詳細設計 §69.9)。 */
  #draw: (PointerClaim & { cursor(): string }) | null = null;
  /** スペースクリアのセッションの持ち手(詳細設計 §62.18)。 */
  #hide: SiteHideSession | null = null;
  /** パノラマのマスクの持ち手(詳細設計 §73.23.2)。 */
  #panoMask: (PointerClaim & { active(): boolean }) | null = null;
  readonly #now: () => number;
  readonly #schedule: (fn: () => void, ms: number) => unknown;
  #lastReselect = -Infinity;
  #reselectQueued = false;
  /** 選び直しに足すカメラの口(詳細設計 §58.10)。 */
  readonly #lodViews = new Set<() => LodCamera | null>();
  /** 最後に描いた時刻と、読み込みの進みによる描き直しの待ち(詳細設計 §21.4.14)。 */
  #lastRender = -Infinity;
  #loadRenderQueued = false;
  #disposed = false;
  #userMoved = false;
  /** 最後に視点を置いたのが「全体を表示」か(真なら動かす前の当て直しも今の向きのまま #fitBox で収める。詳細設計 §5.6.1)。 */
  #fitKept = false;
  #inputEnabled = true;
  #cursorTarget: CursorTarget | null = null;
  /** 平面図を表示しているか(詳細設計 §11.7)と、前の平面図の視点・計測を始める前の透視の視点。 */
  #planOn = false;
  #lastPlan: PlanView | null = null;
  /** 計測を始める前のナビゲータの状態(一人称かオービット)と表示の種類。 */
  #beforeMeasure: NavState | null = null;
  #beforeMeasureCamera: CameraKind = 'firstPerson';
  /** カーソルの形の出どころ(クロップの取っ手 > 計測 > POI の印の順に当てる)。 */
  #cropCursor: string = '';
  #measureCursor: string = '';
  #overlay: VolumeLayer | null = null;
  readonly #off: (() => void)[] = [];
  /** カメラの種類(ナビゲータが視点を持つ前に受けた種類も覚える。詳細設計 §12.7.2)。 */
  #cameraKind: CameraKind = 'firstPerson';
  /** 点群の表示の設定(詳細設計 §47.6)と、ViewEngine へエッジの強調を渡しているか。 */
  #display: CloudDisplay = { colorMode: POINT_COLOR_MODE_DEFAULT, opacity: 1, edl: false, quality: DEFAULT_CLOUD_QUALITY, monoColor: MONO_POINT_COLORS.onDark };
  #edlOn = false;
  /** 遠い面に範囲を当てているか(試験の口)。 */
  #rangeApplied = false;
  /** オービットへ入る前の一人称の視点(サイトを替えると捨てる)。 */
  /** クロップの奥行きのニアとファー(奥行きのモードでクロップ中でなければ null。詳細設計 §10.15.4)。 */
  #depthRange: CropDepthSetting | null = null;
  readonly #poiLayer: PoiLayer;
  #pois: readonly PoiMarkerInput[] = [];
  #poiBox: Box3 | null = null;
  #poiSelected: number | null = null;
  #poiHover: number | null = null;
  /** 描いている印(重なりの順)。 */
  #poiOrder: readonly PoiMarkerInput[] = [];
  /** 前に描いた POI の印の並び・絵・状態の鍵と、印の列・絵・アトラスが替わって鍵では比べられないこと。 */
  #poiDrawKey = '';
  #poiKeyStale = true;
  /** パノラマの表示の間の POI の隠れ(今のパノラマの奥行き。visibility_check の印だけに当てる。詳細設計 §21.4.16)。 */
  #panoHidden: ((p: Vec3, bias?: number) => boolean) | null = null;
  /** パノラマの表示の画面の点の奥行きの画像の面(setPanoSurface)。 */
  #panoSurface: ((x: number, y: number) => { readonly point: Vec3; readonly normal: Vec3 } | null) | null = null;
  readonly #panoGround: Pickable = {
    pick: (query) => {
      const s = this.#panoSurface?.(query.x, query.y) ?? null;
      return s === null ? null : { point: s.point, depth: pickDepth(query, s.point), source: 'pano', normal: s.normal };
    },
  };
  #poiListener: (event: PoiPointerEvent) => void = () => undefined;
  readonly #panoMarkers: PanoMarkers;
  #panos: readonly PanoMarkerDraw[] = [];
  /** 印を押した(選んだパノラマを対象にしているときだけ置く。null なら印の判定をしない)。 */
  #panoListener: ((imageId: number) => void) | null = null;
  readonly #plateMarkers: PlateMarkers;
  #plates: readonly PlateMarkerDraw[] = [];
  /** プレートの印を押した(null なら印の判定をしない)。 */
  #plateListener: ((id: string) => void) | null = null;
  /** パノラマの表示の間(詳細設計 §21.4.4)。点群を隠し、ナビゲータの入力と点群の選び直しを止める。 */
  #panoOn = false;
  /** 選んだ投影と、透視から平行投影へ切り替えたときの控え(詳細設計 §53.6)。 */
  #projection: CloudProjection = 'perspective';
  #projectionEntry: ProjectionEntry | null = null;
  /** 直前に描いた平行投影の縮尺(m/px。まだ平行投影で描いていなければ null。詳細設計 §53.6)。 */
  #orthoMppMemo: number | null = null;
  readonly #viewLockChanged: (lock: ViewLock) => void;

  constructor(deps: SiteViewDeps) {
    this.#engine = deps.engine;
    this.#viewLockChanged = (lock) => deps.viewLockChanged?.(lock);
    this.#now = deps.now ?? (() => performance.now());
    this.#schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms));
    this.view = new CloudView(this.#engine.scene, deps.loader, {
      stats: (s) => deps.stats(s),
      changed: () => {
        this.requestReselect();
        this.#requestLoadRender();
      },
    });
    this.cloudPickable = cloudPickable(this.view);
    this.#cropLayer = new CropLayer(this.#engine.scene, this.#engine.camera);
    this.crop = new CropController({
      view: this.view,
      layer: this.#cropLayer,
      camera: () => this.navigator.camera,
      size: () => ({ width: this.#engine.width, height: this.#engine.height }),
      // 平行投影の間は視点の後ろの取っ手も出す(詳細設計 §53.6)。
      near: () => (this.navigator.camera?.orthoMpp !== undefined ? -ORTHO_DEPTH_M : this.#engine.camera.near),
      changed: (box, done) => {
        // サイド・バードの固定は離した時だけ箱の中心を追う(ドラッグの途中に視点が動くと取っ手がずれる。詳細設計 §60.4)。
        if (done) this.#followCropCenter();
        deps.cropChanged?.(box, done);
      },
      reselectNow: () => this.reselectNow(),
      requestReselect: () => this.requestReselect(),
      requestRender: () => this.#engine.requestRender(),
      cursor: (cursor) => this.#setCursor(cursor),
    });
    const measureDeps = deps.measure;
    this.measure =
      measureDeps === undefined
        ? null
        : new MeasureController({
            frames: this.#engine,
            camera: () => this.#measureCamera(),
            // 3D モデルを載せていればメッシュも拾う(要件 REQ-118。メッシュはクロップで隠さないので accept を当てない)。
            // パノラマの表示の間は点群の代わりに今のパノラマの奥行きの画像の面を拾う(groundPickAt と同じ列。詳細設計 §13.15.1)。
            pickables: () => (this.#panoOn ? this.#groundPickables() : this.pickables()),
            drawnNodes: () => this.view.drawnNodes(),
            drawnVersion: () => this.view.drawnVersion,
            moving: () => this.navigator.moving,
            writer: measureDeps.writer,
            // カーソルは SiteViewController がクロップ・POI と合わせて当てる(#applyCursor)。
            events: {
              ...measureDeps.events,
              cursor: (cursor) => {
                this.#measureCursor = cursor;
                this.#applyCursor();
                measureDeps.events.cursor(cursor);
              },
            },
            nameFor: (kind) => measureDeps.nameFor(kind),
            newId: () => measureDeps.newId(),
            ...(measureDeps.toolsBlocked === undefined ? {} : { toolsBlocked: () => measureDeps.toolsBlocked!() }),
            // クロップの外(箱・奥行きのスラブ)の点はピック・断面に使わない(描いていない点を掴まない。pick.ts の accept)。スペースクリアの立体の中は断面の走査のために当てる(ピックは cloudPickable が当てる)。
            accept: (p) => this.#shownAt(p) && !this.view.hiddenAt(p),
          });
    // 入力の取り合いは、3D モデルのギズモ・再配置 > クロップの取っ手のドラッグ > 計測 > 3D モデルの選択・メニュー > 視点の操作の順(先の持ち手から問う。3D モデルは useModel3d で足す)。
    this.#claims = [this.crop, ...(this.measure === null ? [] : [this.measure]), ...(deps.pointerClaims ?? [])];
    this.navigator = new CloudNavigator({
      frames: this.#engine,
      camera: this.#engine.camera,
      size: () => ({ width: this.#engine.width, height: this.#engine.height }),
      now: this.#now,
      active: () => this.#inputEnabled && !this.#planOn && !this.#panoOn && this.view.preparedCount > 0,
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
      orbitMaxDistance: () => {
        const box = this.#showBox();
        return box === null ? Number.POSITIVE_INFINITY : orbitMaxDistance(box, this.#aspect());
      },
      changed: (cam, byUser) => this.#cameraChanged(cam, byUser),
      // 平行投影の CloudCamera は平行投影のカメラへ写し、透視なら外す(詳細設計 §53.6)。
      projected: (cam) => {
        if (cam.orthoMpp !== undefined) this.#orthoMppMemo = cam.orthoMpp;
        this.#engine.setCloudOrtho?.(cam.orthoMpp === undefined ? null : cam);
      },
      pointerClaim: combineClaims(this.#claims),
      pointer: (note) => this.#pointer(note),
      lockReleased: () => this.#lockReleased(),
    });
    this.#poiLayer = new PoiLayer(this.#engine.scene);
    this.#panoMarkers = new PanoMarkers(this.#engine.scene);
    this.#plateMarkers = new PlateMarkers(this.#engine.scene);
    this.#off.push(
      this.#engine.beforeEachRender(() => {
        this.#lastRender = this.#now();
        this.view.syncPixelRatio(this.#engine.pixelRatio);
        this.view.syncViewport(this.#engine.height);
        this.#poiLayer.setPixelRatio(this.#engine.pixelRatio);
        this.#panoMarkers.setPixelRatio(this.#engine.pixelRatio);
        // プレートの印の 10 px の下限(1 px の長さ / 奥行き 1 m。平行投影は 1 px の長さ。詳細設計 §53.9)。
        const navCam = this.navigator.camera;
        this.#plateMarkers.setPxToWorld(navCam?.orthoMpp !== undefined && !this.#planOn ? cameraMetersPerPx(navCam, 1, this.#engine.height) : (2 * Math.tan((this.#engine.camera.fov * Math.PI) / 360)) / Math.max(1, this.#engine.height));
        this.view.flushUploads();
        // 取っ手の px の大きさがカメラで変わるので、描くたびに置き直す。
        this.crop.prepareFrame();
        // 奥行きのスラブは視点に付いて動く(詳細設計 §10.15.4)。
        this.#syncDepth();
        this.measure?.render();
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

  /** ポインタ・ホイール・キーの聞き手を付ける。カーソルの形(取っ手の上・ドラッグ中)は canvas の style へ当てる。 */
  attach(canvas: Parameters<CloudNavigator['attach']>[0] & CursorTarget, win: Parameters<CloudNavigator['attach']>[1]): void {
    this.#cursorTarget = canvas;
    this.#off.push(this.navigator.attach(canvas, win));
  }

  /**
   * パノラマの表示で押下を先に問う持ち手(詳細設計 §21.4.4)。スペースクリアのセッションの持ち手と 3D モデルのギズモの持ち手(どれもカーソルを当て直す包み)を
   * 点群の表示と同じ順(セッションが先。§62.18)で問う列で、どちらも載せていなければ null。
   * パノラマの表示の間はナビゲータが入力を受けないので、PanoViewController が押下を見回し・クリックにする前にこれへ渡す(§21.4.3)。
   */
  get panoClaim(): PointerClaim | null {
    return this.#panoClaims.length === 0 ? null : this.#panoClaim;
  }

  /**
   * パノラマの表示の、印に当たらない 3 px 以内の左クリック(詳細設計 §21.4.4)。PanoViewController が面のクリック・POI のクリックより先に呼ぶ(§21.4.3)。
   * パノラマの表示でない・3D モデルの層が無ければ何もしない。
   */
  panoClick(x: number, y: number, time: number): void {
    if (!this.#panoOn) return;
    this.#model3d?.panoClick(x, y, time);
  }

  /**
   * 点がパノラマの表示の今のパノラマの奥行きの画像で隠れるか(パノラマの表示でない・奥行きが無ければ偽。3D モデルのクリックの選択の当たり。§21.4.4)。
   * 寄せは 3D モデルを描く側の奥行きの球と同じ PANO_MODEL_OCCLUDE_BIAS_M(見えている所だけが当たる。§21.4.19)。
   */
  panoHides(p: Vec3): boolean {
    return this.#panoOn && this.#panoHidden?.(p, PANO_MODEL_OCCLUDE_BIAS_M) === true;
  }

  /** パノラマの表示の画面の点の奥行きの画像の面(PanoViewController.surfaceAt。null で無し。§21.4.4)。 */
  setPanoSurface(fn: ((x: number, y: number) => { readonly point: Vec3; readonly normal: Vec3 } | null) | null): void {
    this.#panoSurface = fn;
  }

  /**
   * 再配置が拾う地の源(§21.4.4): 点群の表示は点群(cloudPickable)、パノラマの表示は今のパノラマの奥行きの画像の面(当たりの種類は pano、法線はその面の法線、
   * 奥行きは視線の向きの奥行きで、メッシュの当たりと比べられる)。奥行きの値が無い方向は当たり無し。
   */
  get groundPickable(): Pickable {
    return this.#panoOn ? this.#panoGround : this.cloudPickable;
  }

  /** 持ち手の列(試験で並びを確かめる)。 */
  get pointerClaims(): readonly PointerClaim[] {
    return this.#claims;
  }

  /** 描くカメラ(点群の平行投影の間は平行投影のカメラ。詳細設計 §53.6)。 */
  get camera(): PerspectiveCamera | OrthographicCamera {
    return this.#viewCamera();
  }

  /** 拾う・写すのに使うカメラ: 平面図の間は透視のカメラ(今までどおり)、そうでなければ描くカメラ。 */
  #viewCamera(): PerspectiveCamera | OrthographicCamera {
    return this.#planOn ? this.#engine.camera : this.#engine.activeCamera;
  }

  /** 拾う・写すのが平行投影か(点群の平行投影で、平面図でない)。 */
  #orthoView(cam: CloudCamera): boolean {
    return cam.orthoMpp !== undefined && !this.#planOn;
  }

  /** 描く面の大きさ(CSS の px)。 */
  viewSize(): { readonly width: number; readonly height: number } {
    return { width: this.#engine.width, height: this.#engine.height };
  }

  requestRender(): void {
    this.#engine.requestRender();
  }

  /**
   * 3D モデルの層を載せる: 持ち手を [3D モデルの先, クロップの取っ手, 計測, 他の持ち手, 3D モデルの後] に並べる(詳細設計 §13.9.2・§14.7.1)。外す関数を返す。
   * 先の持ち手はカーソルを当て直すよう包む(ギズモのホバーとドラッグはクロップの取っ手と同じ段)。
   */
  useModel3d(model3d: SiteModel3d): () => void {
    this.#model3d = model3d;
    const before = this.#cursorAfter(model3d.before);
    this.#claims.unshift(before);
    this.#claims.push(model3d.after);
    const gizmo = model3d.gizmoClaim === undefined ? null : this.#cursorAfter(model3d.gizmoClaim);
    if (gizmo !== null) this.#panoClaims.push(gizmo);
    this.refreshFar();
    return () => {
      if (this.#model3d !== model3d) return;
      this.#model3d = null;
      const gi = gizmo === null ? -1 : this.#panoClaims.indexOf(gizmo);
      if (gi >= 0) this.#panoClaims.splice(gi, 1);
      for (const c of [before, model3d.after]) {
        const i = this.#claims.indexOf(c);
        if (i >= 0) this.#claims.splice(i, 1);
      }
      this.#applyCursor();
      this.refreshFar();
    };
  }

  /**
   * 描画の持ち手を載せる(詳細設計 §69.9): 持ち手の列の先頭に置き(3D モデルのギズモより先)、カーソルを当て直すよう包む。描画のカーソルは最も先に当てる。外す関数を返す。
   */
  useDraw(draw: PointerClaim & { cursor(): string }): () => void {
    this.#draw = draw;
    const claim = this.#cursorAfter(draw);
    this.#claims.unshift(claim);
    return () => {
      const i = this.#claims.indexOf(claim);
      if (i >= 0) this.#claims.splice(i, 1);
      if (this.#draw === draw) this.#draw = null;
      this.#applyCursor();
    };
  }

  /**
   * 計測のギズモの持ち手を載せる(詳細設計 §13.18.2): 持ち手の列の計測の直前に置き(計測の点の印より先に問う)、パノラマの表示の持ち手の列の先頭にも入れる。
   * カーソルを当て直すよう包む。外す関数を返す。
   */
  useMeasureGizmo(gizmo: PointerClaim): () => void {
    const claim = this.#cursorAfter(gizmo);
    const at = this.measure === null ? 0 : Math.max(0, this.#claims.indexOf(this.measure));
    this.#claims.splice(at, 0, claim);
    this.#panoClaims.unshift(claim);
    return () => {
      const i = this.#claims.indexOf(claim);
      if (i >= 0) this.#claims.splice(i, 1);
      const pi = this.#panoClaims.indexOf(claim);
      if (pi >= 0) this.#panoClaims.splice(pi, 1);
      this.#applyCursor();
    };
  }

  /** パノラマのマスクの持ち手(載せていなければ null)。PanoViewController が置いている間のクリック・キーを渡す(詳細設計 §73.23.2)。 */
  get panoMask(): (PointerClaim & { active(): boolean }) | null {
    return this.#panoMask;
  }

  /** パノラマのマスクの持ち手を、パノラマの表示の持ち手の列の先頭に入れる(ナビゲータの列には入れない。詳細設計 §73.23.2)。外す関数を返す。 */
  usePanoMask(input: PointerClaim & { active(): boolean }): () => void {
    this.#panoMask = input;
    this.#panoClaims.unshift(input);
    return () => {
      const i = this.#panoClaims.indexOf(input);
      if (i >= 0) this.#panoClaims.splice(i, 1);
      if (this.#panoMask === input) this.#panoMask = null;
    };
  }

  /**
   * スペースクリアのセッションの持ち手を載せる(詳細設計 §62.18): 持ち手の列の先頭に置き(描画とセッションは同時に無い)、カーソルを当て直すよう包む。
   * セッションの間はクロップの取っ手を問わない(列のクロップを、active() が真の間は down で偽を返す包みに替える)。
   * 同じ包みをパノラマの表示の持ち手の列(panoClaim)の先頭にも入れる(3D モデルのギズモより先。§21.4.4)。外す関数を返す。
   */
  useHideSession(hide: SiteHideSession): () => void {
    this.#hide = hide;
    const claim = this.#cursorAfter(hide);
    this.#claims.unshift(claim);
    this.#panoClaims.unshift(claim);
    const crop: PointerClaim = this.crop;
    const quiet: PointerClaim = {
      down: (x, y, time, press) => !hide.active() && crop.down(x, y, time, press),
      move: (x, y) => crop.move(x, y),
      up: (x, y, time) => crop.up(x, y, time),
      cancel: () => crop.cancel(),
      passCancel: () => crop.passCancel?.(),
      hover: (x, y) => crop.hover(x, y),
      click: (x, y, time, press) => crop.click(x, y, time, press),
      key: (code) => crop.key(code),
      dblclick: (x, y) => crop.dblclick?.(x, y) ?? false,
      lookDelayPx: () => crop.lookDelayPx(),
      get dragging() {
        return crop.dragging === true;
      },
    };
    const ci = this.#claims.indexOf(crop);
    if (ci >= 0) this.#claims[ci] = quiet;
    return () => {
      const i = this.#claims.indexOf(claim);
      if (i >= 0) this.#claims.splice(i, 1);
      const pi = this.#panoClaims.indexOf(claim);
      if (pi >= 0) this.#panoClaims.splice(pi, 1);
      const qi = this.#claims.indexOf(quiet);
      if (qi >= 0) this.#claims[qi] = crop;
      if (this.#hide === hide) this.#hide = null;
      this.#applyCursor();
    };
  }

  /** スペースクリアのカーソルが変わった(セッションの持ち手が呼ぶ)。 */
  applyHideCursor(): void {
    this.#applyCursor();
  }

  /** 描画のカーソルが変わった(描画の持ち手が呼ぶ)。 */
  applyDrawCursor(): void {
    this.#applyCursor();
  }

  /** 持ち手の各操作の後にカーソルを当て直す包み。 */
  #cursorAfter(claim: PointerClaim): PointerClaim {
    const after = <T>(value: T): T => {
      this.#applyCursor();
      return value;
    };
    return {
      down: (x, y, time, press) => after(claim.down(x, y, time, press)),
      move: (x, y) => after(claim.move(x, y)),
      up: (x, y, time) => after(claim.up(x, y, time)),
      cancel: () => after(claim.cancel()),
      passCancel: () => after(claim.passCancel?.()),
      hover: (x, y) => after(claim.hover(x, y)),
      click: (x, y, time, press) => after(claim.click(x, y, time, press)),
      key: (code) => after(claim.key(code)),
      dblclick: (x, y) => after(claim.dblclick?.(x, y) ?? false),
      lookDelayPx: () => claim.lookDelayPx(),
      get dragging() {
        return claim.dragging === true;
      },
    };
  }

  /** カーソルの問い(視点が無ければ null)。行列は倍精度のまま掛ける。 */
  pickQuery(x: number, y: number): PickQuery | null {
    const cam = this.navigator.camera;
    if (cam === null) return null;
    const camera = this.#viewCamera();
    const { width, height } = this.#engine;
    // 平行投影は光線を視線に平行にし、起点を描くカメラの面へ戻す(詳細設計 §53.6)。
    const ortho = this.#orthoView(cam);
    const ray = ortho ? screenRay(cam, x, y, width, height) : { origin: cam.position, dir: screenRayDir(cam, x, y, width, height) };
    return {
      x,
      y,
      radius: PICK_RADIUS_PX,
      width,
      height,
      viewProjection: multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements),
      near: ortho ? 0 : camera.near,
      ray: { origin: ray.origin, direction: ray.dir },
      focalPx: Math.max(1, height) / 2 / Math.tan((cam.fov * Math.PI) / 360),
      // クロップの外(箱・奥行きのスラブ)の点は拾わない(計測と同じ。メッシュの源は accept を見ない)。描かない点(スペースクリア・ドールハウス・範囲)は cloudPickable が落とす。
      accept: (p) => this.#shownAt(p),
      ...(ortho ? { ortho: { metersPerPx: cameraMetersPerPx(cam, 1, height) } } : {}),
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

  /**
   * 置き場所を拾う(地の源 groundPickable と、載せていれば 3D モデルのメッシュのうち奥行きの最も小さいもの。ライブラリのドロップ。詳細設計 §14.6.3)。
   * パノラマの表示の間は隠した点群ではなく今のパノラマの奥行きの画像の面で拾い、その方向に値が無ければ当たり無し(§21.4.4)。
   */
  groundPickAt(x: number, y: number): PickHit | null {
    const query = this.pickQuery(x, y);
    return query === null ? null : pickNearest(this.#groundPickables(), query);
  }

  /** 地の源と、載せていれば 3D モデルのメッシュ(groundPickAt とパノラマの表示の計測の拾う列。§13.15.1)。 */
  #groundPickables(): Pickable[] {
    return this.#model3d === null ? [this.groundPickable] : [this.groundPickable, this.#model3d.pickable];
  }

  /** サイト座標の点の画面の px(視点が無い・近平面より手前なら null。試験の口 project に使う)。 */
  projectPoint(p: Vec3): { readonly x: number; readonly y: number } | null {
    if (this.navigator.camera === null) return null;
    const s = projectBy(projector(this.#viewCamera(), this.#engine.width, this.#engine.height), p);
    return s === null ? null : { x: s.x, y: s.y };
  }

  /** 今の向きのまま球を収める視点へ移す(3D モデルへ視点を移す。詳細設計 §14.6.4)。 */
  fitSphere(center: Vec3, radius: number): void {
    const cam = this.navigator.camera;
    if (cam === null) return;
    const next = fitSphereView(cam, center, radius, this.#engine.width / Math.max(1, this.#engine.height));
    if (next === null) return;
    this.#lookAt(next, center);
  }

  /** 求めた視点を置く(スペースクリアの立体を見る視点。詳細設計 §62.7)。後処理は fitSphere と同じ「見る」の入口(#lookAt)。 */
  placeViewAt(camera: CloudCamera, target: Vec3): void {
    if (this.navigator.camera === null) return;
    this.#lookAt(camera, target);
  }

  /** 遠平面を求め直す(モデルの表示の切り替え・変形の確定・読み込みの完了。詳細設計 §14.6.4)。 */
  refreshFar(): void {
    this.#updateFar();
    this.#engine.requestRender();
  }

  #setCursor(cursor: CropCursor): void {
    this.#cropCursor = cursor;
    this.#applyCursor();
  }

  /**
   * カーソルの形(詳細設計 §21.4.11): クロップの取っ手・3D モデルのギズモのホバーとドラッグ > 計測の点の掴む形(grab・grabbing)だけを当てる。
   * 計測の道具の十字(crosshair)と POI の印のホバーでは形を変えない(普通の矢印のまま。機能設計 §20.2)。
   */
  #applyCursor(): void {
    const style = this.#cursorTarget?.style;
    if (style === undefined) return;
    const hide = this.#hide?.cursor() ?? '';
    const draw = hide !== '' ? hide : (this.#draw?.cursor() ?? '');
    const top = draw !== '' ? draw : this.#cropCursor !== '' ? this.#cropCursor : (this.#model3d?.cursor() ?? '');
    const measure = this.#measureCursor === 'grab' || this.#measureCursor === 'grabbing' ? this.#measureCursor : '';
    style.cursor = top !== '' ? top : measure;
  }

  /** ピックと描画のカメラ(視点が無ければ null)。行列は倍精度のまま掛ける。 */
  #measureCamera(): MeasureCamera | null {
    const cam = this.navigator.camera;
    if (cam === null) return null;
    const camera = this.#viewCamera();
    const width = this.#engine.width;
    const height = this.#engine.height;
    const ortho = this.#orthoView(cam);
    return {
      viewProjection: multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements),
      width,
      height,
      near: ortho ? 0 : camera.near,
      position: cam.position,
      focalPx: Math.max(1, height) / 2 / Math.tan((cam.fov * Math.PI) / 360),
      rayDirection: (x, y) => screenRayDir(cam, x, y, width, height),
      // 平行投影の光線と 1 px の長さ(詳細設計 §53.6)。
      ...(ortho ? { ray: (x: number, y: number) => screenRay(cam, x, y, width, height), ortho: { metersPerPx: cameraMetersPerPx(cam, 1, height) } } : {}),
    };
  }

  /** 「見る」: 今の向きのまま点の列を収める視点へ移す(詳細設計 §13.10)。 */
  fitPoints(points: readonly MeasurePoint[]): void {
    const cam = this.navigator.camera;
    if (cam === null) return;
    const next = fitPointsView(cam, points, this.#engine.width / Math.max(1, this.#engine.height));
    if (next === null) return;
    const n = Math.max(1, points.length);
    const centroid: Vec3 = [0, 1, 2].map((k) => points.reduce((a, q) => a + q[k]!, 0) / n) as unknown as Vec3;
    this.#lookAt(next, centroid);
  }

  /**
   * 「見る」の入口(詳細設計 §60.4): 行き先の視点を飛ぶ操作の入口(navigator.lockTransit)に通す。null なら何もしない。
   * トップ・ボトムの間は返ったカメラを一人称で置き(平行投影の縮尺は保つ)、それ以外(固定なし・解けた後)は今までどおり置いてクロップのカメラを合わせる。
   */
  #lookAt(next: CloudCamera, center: Vec3): void {
    const placed = this.navigator.lockTransit(next);
    if (placed === null) return;
    if (isFlatLock(this.navigator.viewLock)) this.navigator.setFirstPerson(placed, false);
    else {
      this.#placeView(placed, center);
      this.#syncCropCamera(false);
    }
    this.#userMoved = true;
    this.reselectNow();
  }

  /** 一人称の視点を置く。平行投影のオービットの間は、その位置と向きのまま注視点を center に最も近い視線の上の点に置いたオービットにする(詳細設計 §53.6)。 */
  #placeView(cam: CloudCamera, center: Vec3): void {
    if (this.#orthoActive() && this.navigator.state?.kind === 'orbit') {
      // 平行投影のオービットの距離は、center の奥行きの物が透視と同じ見かけになる縮尺の距離にする(注視点と向きは orbitKeeping のまま。詳細設計 §53.6)。
      const o = orbitKeeping(cam, center);
      this.navigator.setOrbit({ ...o, distance: orthoDistanceMatching(o.fov, o.distance, this.#engine.height) }, false);
    }
    else this.#setFirstPerson(cam, center);
  }

  /**
   * 一人称の視点を置く。平行投影の間は、center の奥行きの物の見かけの大きさが透視と同じになる縮尺(orthoMppMatching(画角, center までの視線の向きの距離, 高さ))を添える
   * (詳細設計 §53.6)。center が null なら縮尺は今のまま。
   */
  #setFirstPerson(cam: CloudCamera, center: Vec3 | null): void {
    if (this.#orthoActive() && center !== null) this.navigator.setOrtho(true, orthoMppMatching(cam.fov, orbitKeeping(cam, center).distance, this.#engine.height));
    this.navigator.set(cam);
  }

  /**
   * クロップのオービット(機能設計 §45.2): 注視点は視線の上で箱の中心に最も近い点。ただし画面の中央の点(無ければ見せる範囲の中心)より手前にはしない
   * (入れたときの箱の中心が視点のときは 0.5 m になり、ホイール・平行移動がほとんど効かないため。2026-11-06)。位置と向きは変えない。平行投影の間は縮尺も保つ。
   */
  #cropOrbit(cam: CloudCamera, boxCenter: Vec3): OrbitState {
    const o = cropOrbitFrom(cam, boxCenter);
    const site = this.view.bounds();
    const far = site === null ? o : orbitKeeping(cam, this.#keepingCenter(site));
    return this.#orthoOrbit(far.distance > o.distance ? orbitThrough(orbitToCamera(o), far.distance, o.pitchMax) : o);
  }

  /**
   * 平行投影の間に置くクロップのオービットの距離を、直前の平行投影の縮尺を保つ距離(縮尺 × 300)以上にする(詳細設計 §53.6)。「見る」・fitSphere の収める視点には当てない。
   * 注視点が視点のすぐ先(箱の中心が視点の近く・後ろ。パノラマから戻ったときなど)だと距離 0.5 m から縮尺が 0.0017 m/px に縮み、極端に寄った表示になるため。
   * カメラの位置と向きは変えない(注視点だけ視線の先へ動く)。平行投影でない・まだ平行投影で描いていなければそのまま。
   */
  #orthoOrbit(o: OrbitState): OrbitState {
    const m = this.#orthoMppMemo;
    if (!this.#orthoActive() || m === null) return o;
    const d = orthoDistanceOf(m);
    return d <= o.distance ? o : orbitThrough(orbitToCamera(o), d, o.pitchMax);
  }

  /** ダイアログの間はキーを受けない(機能設計 §2.5.1)。押している途中の押下は pointercancel と同じく取り消す(ギズモのドラッグは押した時の変形へ戻す。詳細設計 §14.7.3)。取っ手のドラッグは取り消す(詳細設計 §10.4)。 */
  setInputEnabled(enabled: boolean): void {
    this.#inputEnabled = enabled;
    if (!enabled) {
      this.navigator.cancel();
      this.navigator.blur();
      this.crop.cancel();
      this.measure?.stop();
    }
  }

  /** クロップの箱を当てる(null で切る)。サイトの準備を待たず、最初の選択から効く(詳細設計 §10.8)。live は 2D フロアマップのドラッグの途中の箱で、選び直しを間引く(§10.12.2)。 */
  setCrop(box: CropBox | null, live = false): void {
    const was = this.crop.box !== null;
    this.crop.setCrop(box, live);
    // 入れた・切った時だけカメラを替える。箱の置き換え(リセット・別の箱)では視点を動かさない(機能設計 §45.2)。サイド・バードの固定は箱の中心を追う(§60.4)。
    if (was !== (box !== null)) this.#syncCropCamera(true);
    else this.#followCropCenter();
  }

  /**
   * クロップのオービットを保つ(詳細設計 §45.4)。クロップ中で一人称か普段のオービットなら、または入れた時(changed)はクロップのオービットへ(画面は動かさない)。
   * 切った時(changed)は、下からも見られるオービットをカメラの種類へ戻す。視点が無い・パノラマの表示・平面図の間は何もしない。
   */
  #syncCropCamera(changed: boolean): void {
    const state = this.navigator.state;
    const cam = this.navigator.camera;
    if (state === null || cam === null || this.#panoOn || this.#planOn) return;
    // ビューの固定の間はクロップのオービットへ替えない。サイド・バードは箱の中心を追う(詳細設計 §60.4)。
    if (this.navigator.viewLock !== 'none') {
      this.#followCropCenter();
      return;
    }
    const box = this.crop.box;
    if (box !== null) {
      // クロップとカメラの種類は独立: 一人称の種類ならクロップ中も一人称のまま(機能設計 §45.2。2026-11-06)。
      if (this.#cameraKind === 'orbit' && (changed || state.kind === 'firstPerson' || state.orbit.pitchMax === undefined)) this.navigator.setOrbit(this.#cropOrbit(cam, box.center), false);
      return;
    }
    if (!changed || state.kind !== 'orbit' || state.orbit.pitchMax === undefined) return;
    // 平行投影の間も一人称へ戻す。縮尺はオービットの縮尺のまま(画面は動かない。詳細設計 §53.6)。
    if (this.#cameraKind === 'firstPerson') {
      if (this.#orthoActive()) this.navigator.setOrtho(true, orthoMppAt(state.orbit.distance));
      this.navigator.setFirstPerson(orbitToCamera(state.orbit), false);
    } else this.navigator.setOrbit(leaveFreeOrbit(state.orbit), false);
  }

  /**
   * 向きのボタン(詳細設計 §45.4)。回転の中心を向き、押す前の距離を保って仰角を替える。オービット(クロップのオービットを含む)はオービットのまま、
   * 一人称は一人称のまま置く。視点が無い・パノラマの表示・平面図・入力を止めている間は偽。
   */
  orient(button: OrientButton): boolean {
    const state = this.navigator.state;
    const cam = this.navigator.camera;
    if (state === null || cam === null || this.#panoOn || this.#planOn || !this.#inputEnabled || this.navigator.viewLock !== 'none') return false;
    this.navigator.cancel();
    this.navigator.blur();
    const box = this.crop.box;
    const hit = box === null ? this.pickAt(this.#engine.width / 2, this.#engine.height / 2) : null;
    const center = orientCenter(cam, box?.center ?? null, hit?.point ?? null, state.kind === 'orbit' ? state.orbit.target : null);
    const { yaw, pitch } = orientAngles(cam, button);
    const distance = orientDistance(cam, center);
    // クロップ中は一人称の種類でも箱の周りのオービットに置く(種類は viewport がオービットへ替える。機能設計 §45.3。2026-11-06)。
    if (state.kind === 'orbit' || box !== null) {
      const site = this.view.bounds();
      const max = site === null ? Number.POSITIVE_INFINITY : orbitMaxDistance(this.#showBox() ?? site, this.#aspect());
      this.navigator.setOrbit(orientOrbit(cam, center, yaw, pitch, distance, max), false);
    } else {
      this.navigator.set(orientFirstPerson(cam, center, yaw, pitch, distance));
    }
    this.#userMoved = true;
    this.reselectNow();
    return true;
  }

  /**
   * 入れたときの箱: 今の位置(オービットなら注視点、一人称ならカメラの位置)を中心にした既定の大きさの箱(機能設計 §9.4、詳細設計 §10.6)。
   * 視点がまだ無ければサイトの箱、サイトの箱が無ければ null。サイトの箱と交わるかは見ない。
   */
  initialCropBox(): CropBox | null {
    const site = this.view.bounds();
    if (site === null) return null;
    const state = this.navigator.state;
    const cam = this.navigator.camera;
    if (state === null || cam === null) return cropBoxFromBounds(site);
    return cropBoxAt(state.kind === 'orbit' ? state.orbit.target : cam.position);
  }

  /** カメラの種類。 */
  get cameraKind(): CameraKind {
    return this.#cameraKind;
  }

  /**
   * カメラの種類を替える(詳細設計 §12.7.2)。オービットへは今の一人称の視点を覚えて今の方位のオービットの視点へ、一人称へは覚えた視点(無ければ初期の視点)へ。
   * ナビゲータがまだ視点を持たないときは種類だけを覚え、最初の視点を決めるときにその種類の視点を置く。
   */
  setCamera(kind: CameraKind, _animate: boolean): void {
    if (kind === this.#cameraKind) return;
    this.#cameraKind = kind;
    this.#updateFar();
    // クロップ中も平行投影の間も種類を替える(機能設計 §45.2・§53.2。2026-11-06)。
    // ビューの固定の間は種類だけを覚える(解いたときにこの種類へ戻す。詳細設計 §60.4)。
    if (this.navigator.viewLock !== 'none') return;
    if (this.#matchCameraKind()) this.reselectNow();
  }

  /** 視点を動かさずに操作をカメラの種類へ合わせる(setCamera と固定を解くときに使う。詳細設計 §60.4)。付け替えたら真。 */
  #matchCameraKind(): boolean {
    const kind = this.#cameraKind;
    const state = this.navigator.state;
    const site = this.view.bounds();
    if (state === null || site === null) return false;
    // 入切で視点は動かさない(機能設計 §11.4。2026-11-05)。注視点は画面の中央の点、無ければ見せる範囲の中心に最も近い視線の上の点。
    // 平行投影の間は縮尺を保つ: オービットへは注視点を同じにして距離を縮尺 × 300 にし(視線に沿って動いても平行投影の絵は変わらない)、
    // 一人称へはオービットの縮尺を一人称の縮尺にする(詳細設計 §53.6)。
    const ortho = this.#orthoActive();
    if (kind === 'orbit') {
      const box = this.crop.box;
      if (state.kind === 'firstPerson' && box !== null && !this.#panoOn) {
        // クロップ中はクロップのオービット。平行投影は視点の位置と向きのまま縮尺を保つ距離(縮尺 × 300)の先を注視点にする(詳細設計 §45.4)。
        const m = this.navigator.firstPersonOrthoMpp;
        this.navigator.setOrbit(ortho && m !== null ? orbitThrough(state.cam, orthoDistanceOf(m), ORBIT_FREE_PITCH_MAX) : this.#cropOrbit(state.cam, box.center), false);
      } else if (state.kind === 'firstPerson') {
        const o = orbitKeeping(state.cam, this.#keepingCenter(site));
        const m = this.navigator.firstPersonOrthoMpp;
        this.navigator.setOrbit(ortho && m !== null ? { ...o, distance: orthoDistanceOf(m) } : o, false);
      }
    } else if (state.kind === 'orbit') {
      if (ortho) this.navigator.setOrtho(true, orthoMppAt(state.orbit.distance));
      this.navigator.setFirstPerson(orbitToCamera(state.orbit), false);
    }
    return true;
  }

  /** オービットへ入るときの注視点の寄せ先: 画面の中央の点、無ければ見せる範囲の中心(機能設計 §11.4)。 */
  #keepingCenter(site: Box3): Vec3 {
    const hit = this.pickAt(this.#engine.width / 2, this.#engine.height / 2);
    const box = this.#showBox() ?? site;
    return hit?.point ?? [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
  }

  // ---- ビューの固定(詳細設計 §60.4) ----

  /** ビューの固定の種類。 */
  get viewLock(): ViewLock {
    return this.navigator.viewLock;
  }

  /**
   * ビューの固定を替える。視点が無い・パノラマの表示・平面図・入力を止めている間は偽(none はいつでも受ける)。同じ種類なら何もしない。
   * 入るときは今の視点から固定の向きへアニメーションなしで置き、none は視点を動かさずに操作の種類だけを戻す。
   */
  setViewLock(lock: ViewLock): boolean {
    const prev = this.navigator.viewLock;
    if (lock === prev) return true;
    if (lock !== 'none' && (this.navigator.state === null || this.navigator.camera === null || this.#panoOn || this.#planOn || !this.#inputEnabled)) return false;
    this.navigator.cancel();
    this.navigator.blur();
    this.#projectionEntry = null;
    this.navigator.setViewLock(lock);
    if (lock === 'none') this.#unlock();
    else {
      this.#placeLock(lock, 'enter');
      this.#userMoved = true;
    }
    this.reselectNow();
    this.#viewLockChanged(lock);
    return true;
  }

  /** 固定を解いた後、視点を動かさずに操作を固定の前の規則へ戻す: クロップ中はクロップのオービット、そうでなければカメラの種類。 */
  #unlock(): void {
    const state = this.navigator.state;
    const cam = this.navigator.camera;
    if (state === null || cam === null || this.#panoOn || this.#planOn) return;
    const crop = this.crop.box !== null;
    // サイド・バードの固定のオービットは注視点と距離(平行投影の縮尺)をそのまま保つ。クロップ中は下からも見られるオービットにするだけ
    // (クロップのオービットの距離の決め方で置き直すと、画面の中央の点が奥にあるとき遠く・平行投影では小さくなるため。2026-11-06 の不具合)。
    if (state.kind === 'orbit' && this.#cameraKind === 'orbit') {
      if (crop) this.navigator.setOrbit({ ...state.orbit, pitchMax: ORBIT_FREE_PITCH_MAX }, false);
      return;
    }
    // トップ・ボトム(一人称)から平行投影のオービットへ: 視点の位置と向きを保ち、縮尺を保つ距離(縮尺 × 300)の先を注視点にする。
    if (state.kind === 'firstPerson' && this.#cameraKind === 'orbit' && this.#orthoActive() && cam.orthoMpp !== undefined) {
      const d = orthoDistanceOf(cam.orthoMpp);
      const site = this.view.bounds();
      const pitchMax = crop ? ORBIT_FREE_PITCH_MAX : site === null ? undefined : orbitKeeping(cam, this.#keepingCenter(site)).pitchMax;
      this.navigator.setOrbit(orbitThrough(cam, d, pitchMax), false);
      return;
    }
    this.#matchCameraKind();
  }

  /** パノラマの表示へ入る: 視点を置かずに固定の種類だけを none にして知らせる。 */
  #dropLock(): void {
    if (this.navigator.viewLock === 'none') return;
    this.navigator.setViewLock('none');
    this.#viewLockChanged('none');
  }

  /** 飛ぶ操作で固定が解けた(ナビゲータの lockReleased。固定は none になった後): 控えを捨て、操作の種類を固定の前の規則へ戻して知らせる(詳細設計 §60.4)。 */
  #lockReleased(): void {
    this.#projectionEntry = null;
    this.#unlock();
    this.#viewLockChanged('none');
  }

  /** クロップの箱を囲む軸に沿った箱。 */
  #cropBounds(crop: CropBox): Box3 {
    const corners = cropCorners(crop);
    const min = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i]!))) as unknown as Vec3;
    const max = [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i]!))) as unknown as Vec3;
    return { min, max };
  }

  /**
   * 固定の視点を置く(詳細設計 §60.4)。mode は enter(入る・替える)と fit(全体を表示・準備で箱が広がったときの当て直し)。
   * サイド・バードの中心 C は状態のオービットの注視点そのもので、enter で決め(クロップ中は箱の中心、無ければ画面の中央の点、当たらなければ視線の 10 m 先)、
   * fit では動かさない(距離だけを決め直す)。
   */
  #placeLock(lock: Exclude<ViewLock, 'none'>, mode: 'enter' | 'fit'): void {
    const cam = this.navigator.camera;
    const state = this.navigator.state;
    if (cam === null || state === null) return;
    const ortho = this.#orthoActive();
    const orthoPx = ortho ? this.#engine.height : null;
    if (isFlatLock(lock)) {
      const show = this.#showBox();
      if (mode === 'fit' && show !== null) {
        // 固定の向きのまま箱の頂点を画面にちょうど収める(詳細設計 §5.6.1)。
        const f = fitBoxView(this.#fitCorners(show), flatLockCamera(cam, lock, boxCenter(show)), this.#aspect(), orthoPx);
        if (f.orthoMpp !== null) this.navigator.setOrtho(true, f.orthoMpp);
        this.navigator.setFirstPerson(flatLockCamera({ ...cam, position: [f.center[0], f.center[1], lock === 'top' ? f.center[2] + f.distance : f.center[2] - f.distance] }, lock, f.center), false);
        return;
      }
      const box = this.crop.box;
      const hit = box === null ? this.pickAt(this.#engine.width / 2, this.#engine.height / 2) : null;
      const focus = orientCenter(cam, box?.center ?? null, hit?.point ?? null, state.kind === 'orbit' ? state.orbit.target : null);
      if (ortho && cam.orthoMpp !== undefined) this.navigator.setOrtho(true, cam.orthoMpp);
      this.navigator.setFirstPerson(flatLockCamera(cam, lock, focus), false);
      return;
    }
    const show = this.#showBox();
    if (show === null) return;
    const crop = this.crop.box;
    const max = orbitMaxDistance(show, this.#aspect());
    // 平行投影の間は縮尺の範囲になる距離(0.075〜1,000 m)、透視は 0.5 m〜オービットの距離の上限に挟む。
    const clampDistance = (d: number): number => (ortho ? clampOrthoDistance(d) : Math.max(ORBIT_MIN_DISTANCE, Math.min(Math.max(ORBIT_MIN_DISTANCE, max), d)));
    if (mode === 'fit') {
      // 注視点(= C)は動かさず、クロップ中はクロップの箱、そうでなければ見せる範囲の 8 頂点 p に、C について点対称な 8 点(2C − p)を足した 16 点を
      // 固定の向きで収める距離にする(fitBoxView は点の重心を注視点とみなすので、16 点の重心を C にして箱を画面に収める)。
      const center: Vec3 = state.kind === 'orbit' ? state.orbit.target : (crop?.center ?? boxCenter(show));
      const corners = this.#fitCorners(show);
      const points = [...corners, ...corners.map((p): Vec3 => [2 * center[0] - p[0], 2 * center[1] - p[1], 2 * center[2] - p[2]])];
      const d = fitBoxView(points, orbitToCamera(lockOrbit(lock, center, cam.yaw, 1, cam.fov)), this.#aspect(), orthoPx).distance;
      this.navigator.setOrbit(lockOrbit(lock, center, cam.yaw, clampDistance(d), cam.fov), false);
      return;
    }
    const center: Vec3 = crop?.center ?? this.pickAt(this.#engine.width / 2, this.#engine.height / 2)?.point ?? lockAheadCenter(cam);
    // 距離: 平行投影は今の縮尺を保つ距離、オービットは今の注視点までの距離、一人称でクロップ無しはカメラから C まで、一人称でクロップ中は箱を収める距離。
    const d =
      ortho && cam.orthoMpp !== undefined
        ? orthoDistanceOf(cam.orthoMpp)
        : state.kind === 'orbit'
          ? state.orbit.distance
          : crop === null
            ? length(sub(center, cam.position))
            : fitView(this.#cropBounds(crop), this.#aspect(), cam.fov).distance;
    this.navigator.setOrbit(lockOrbit(lock, center, cam.yaw, clampDistance(d), cam.fov), false);
  }

  /** サイド・バードの固定の間にクロップの箱があれば、距離・方位・仰角を保って注視点(C)を箱の中心へ移す(詳細設計 §60.4)。 */
  #followCropCenter(): void {
    if (!isOrbitLock(this.navigator.viewLock)) return;
    const state = this.navigator.state;
    const center = this.crop.box?.center ?? null;
    if (state?.kind !== 'orbit' || center === null) return;
    const t = state.orbit.target;
    if (t[0] === center[0] && t[1] === center[1] && t[2] === center[2]) return;
    this.navigator.setOrbit({ ...state.orbit, target: [center[0], center[1], center[2]] }, false);
  }

  // ---- 投影(詳細設計 §53.6) ----

  /** 選んだ投影。 */
  get projection(): CloudProjection {
    return this.#projection;
  }

  /** 平行投影が効いているか(平行投影を選んでいて、パノラマの表示・平面図の間でない)。 */
  #orthoActive(): boolean {
    return this.#projection === 'ortho' && !this.#panoOn && !this.#planOn;
  }

  /** 投影を替える。押している途中の操作を取り消し、視点を当て直してすぐ選び直す。 */
  setProjection(projection: CloudProjection): void {
    if (projection === this.#projection) return;
    this.#projection = projection;
    this.navigator.cancel();
    this.#syncProjection(true);
    this.reselectNow();
  }

  /**
   * 投影を視点へ当てる(詳細設計 §53.6)。カメラの種類は変えない(2026-11-06)。平行投影へは IVION 12.1.6 と同じ縮尺で始める: changed なら、一人称は
   * ORTHO_INITIAL_MPP(1/15 m/px)、クロップも固定も無いオービットは注視点と向きを保って距離をその縮尺の距離(20 m)にし、クロップのオービットと
   * サイドの固定は距離のまま(縮尺 距離 ÷ 300)。changed でなければ一人称は前の縮尺(無ければ ORTHO_INITIAL_MPP)、オービットは距離のまま。changed なら控えを持つ。
   * 透視へ戻す(changed)ときは、控えのあと視点も箱も縮尺も変えていなければ控えの視点へ。そうでなく一人称なら、画面の中央の点の見かけの大きさを保つ位置へ
   * 視線に沿って動かす(点が無ければそのまま)。オービットで一人称の種類でクロップ中でなければ今の視点の一人称へ戻す。
   */
  #syncProjection(changed: boolean): void {
    const ortho = this.#projection === 'ortho';
    const before = this.navigator.state;
    const site = this.view.bounds();
    if (before === null || site === null || this.#panoOn || this.#planOn) {
      this.navigator.setOrtho(ortho);
      if (changed) this.#projectionEntry = null;
      return;
    }
    if (ortho) {
      let mpp: number | undefined;
      if (before.kind === 'firstPerson') {
        const memo = this.navigator.firstPersonOrthoMpp;
        mpp = !changed && memo !== null ? memo : ORTHO_INITIAL_MPP;
      }
      this.navigator.setOrtho(true, mpp);
      if (before.kind === 'orbit') {
        const keep = !changed || this.crop.box !== null || this.navigator.viewLock !== 'none';
        const distance = keep ? clampOrthoDistance(before.orbit.distance) : orthoDistanceOf(ORTHO_INITIAL_MPP);
        if (distance !== before.orbit.distance) this.navigator.setOrbit({ ...before.orbit, distance }, false);
      }
      const after = this.navigator.state;
      if (changed && after !== null) this.#projectionEntry = { before, after, box: this.crop.box, mpp: after.kind === 'firstPerson' ? this.navigator.firstPersonOrthoMpp : null };
      return;
    }
    const entry = this.#projectionEntry;
    this.#projectionEntry = null;
    if (!changed) {
      this.navigator.setOrtho(false);
      return;
    }
    const mpp = this.navigator.firstPersonOrthoMpp;
    if (entry !== null && entry.box === this.crop.box && sameNavState(entry.after, before) && (before.kind !== 'firstPerson' || entry.mpp === mpp)) {
      this.navigator.setOrtho(false);
      if (entry.before.kind === 'orbit') this.navigator.setOrbit(entry.before.orbit, false);
      else this.navigator.set(entry.before.cam);
      return;
    }
    if (before.kind === 'firstPerson') {
      // 画面の中央の点(平行投影の光線で拾う。無ければ見せる範囲の中心に最も近い視線の上の点)の奥行き t を、縮尺と同じ見かけになる
      // 距離 縮尺 × 画面の高さ ÷ (2 tan(θ ÷ 2)) にする(横の位置と向きは変えない)。
      const cam = before.cam;
      const t = mpp === null ? null : orbitKeeping(cam, this.#keepingCenter(site)).distance;
      this.navigator.setOrtho(false);
      if (t === null || mpp === null) return;
      const dir = viewDirection(cam);
      const d = depthMatchingMpp(mpp, cam.fov, this.#engine.height);
      this.navigator.set({ ...cam, position: add(cam.position, scale(dir, t - d)) });
      return;
    }
    this.navigator.setOrtho(false);
    // サイドの固定の間はオービットのまま(詳細設計 §60.4)。
    if (this.#cameraKind === 'firstPerson' && this.navigator.viewLock === 'none') this.navigator.setFirstPerson(orbitToCamera(before.orbit), false);
  }

  /** ドールハウスの入切(詳細設計 §12.12.2)。視点と LOD の選択は変えず、描き直しだけを頼む。 */
  setDollhouse(on: boolean): void {
    if (this.view.dollhouse === on) return;
    this.view.setDollhouse(on);
    this.#engine.requestRender();
  }

  /**
   * クロップの奥行きのモードのニアとファー(null で切る。詳細設計 §10.15.4)。スラブは視点のカメラに付き、描く前ごとに視点が変わっていれば作り直す。
   * 視点・クロップのオービット・LOD の選び直しには当てない(箱が無いときと同じ)。
   */
  setDepthCrop(range: CropDepthSetting | null): void {
    this.#depthRange = range;
    this.#syncDepth();
    this.#engine.requestRender();
  }

  /** 今の視点と奥行きの範囲からスラブを作り、変わっていれば点群へ当てる。 */
  #syncDepth(): void {
    const range = this.#depthRange;
    const cam = this.navigator.camera;
    const slab = range === null || cam === null ? null : depthSlab(cam, range);
    if (sameSlab(slab, this.view.depth)) return;
    this.view.setDepth(slab);
    // POI の印はスラブの外を出さない(機能設計 §9.14.5)。
    this.#drawPois();
  }

  /** 見せる範囲(サイトの箱が無ければ null)。 */
  #showBox(): ReturnType<typeof showBox> | null {
    const site = this.view.bounds();
    return site === null ? null : showBox(site, this.crop.box);
  }

  #aspect(): number {
    return this.#engine.width / Math.max(1, this.#engine.height);
  }

  /** サイトを替える(空の列で閉じる)。視点は次のサイトの準備が届いたら収める。覚えた一人称の視点を捨てる。 */
  setDatasets(ids: readonly number[], colors?: ReadonlyMap<number, string>): void {
    if (this.#planOn || this.#overlay !== null) this.endMeasure();
    this.#beforeMeasure = null;
    this.measure?.stop();
    this.measure?.scanSection(null);
    this.#hidden = new Set();
    const locked = this.navigator.viewLock !== 'none';
    this.navigator.clear();
    if (locked) this.#viewLockChanged('none');
    this.#userMoved = false;
    this.#fitKept = false;
    this.view.setDatasets(ids, colors);
    this.#drawPois();
  }

  /** 準備が届いた: 最初の 1 つで視点を決めて表示を始め、箱が広がれば、利用者が視点を動かしていないときだけ当て直す(詳細設計 §5.6。全体を表示の後は今の向きのまま #fitBox。§5.6.1)。 */
  addPrepared(dataset: number, prepared: CloudPreparedTree): void {
    this.view.addPrepared(dataset, prepared);
    if (!this.#userMoved) {
      if (this.#fitKept) this.#fitBox();
      else this.#fit();
    } else this.#updateFar();
    this.reselectNow();
  }

  /** データセットの表示を捨てる(開き直して addPrepared で戻す)。視点は動かさない。 */
  dropDataset(dataset: number): void {
    this.view.dropDataset(dataset);
    this.reselectNow();
  }

  /** 全体を表示(平面図ではサイトの箱を真上から収める)。 */
  fitSite(): void {
    if (this.#planOn) {
      this.fitPlan(null);
      return;
    }
    if (this.#fitBox()) {
      this.#userMoved = false;
      this.#fitKept = true;
    }
    this.reselectNow();
  }

  /** 収める箱の 8 頂点: クロップ中はクロップの箱、そうでなければ box(詳細設計 §5.6.1)。 */
  #fitCorners(box: Box3): Vec3[] {
    const crop = this.crop.box;
    return crop === null ? boxCorners(box) : cropCorners(crop);
  }

  /**
   * 全体を表示(詳細設計 §5.6.1): 今の向きのまま、クロップ中はクロップの箱、そうでなければ見せる範囲の箱を画面にちょうど収める。種類は変えない
   * (オービットは注視点と距離、クロップ中の一人称はクロップのオービット、一人称は箱の中心の後ろの一人称)。固定の間は固定の向きで収める。視点が無ければ #fit。
   */
  #fitBox(): boolean {
    const state = this.navigator.state;
    const show = this.#showBox();
    if (state === null || show === null) return this.#fit();
    const lock = this.navigator.viewLock;
    if (lock !== 'none') {
      this.#placeLock(lock, 'fit');
      return true;
    }
    const crop = this.crop.box;
    const cam = state.kind === 'orbit' ? orbitToCamera(state.orbit) : state.cam;
    const f = fitBoxView(this.#fitCorners(show), cam, this.#aspect(), this.#orthoActive() ? this.#engine.height : null);
    if (state.kind === 'orbit') this.navigator.setOrbit(fitOrbitState(state.orbit, f, crop !== null), false);
    else {
      if (f.orthoMpp !== null) this.navigator.setOrtho(true, f.orthoMpp);
      this.navigator.set(f.camera);
    }
    return true;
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
    this.#beforeMeasure = this.navigator.state;
    this.#beforeMeasureCamera = this.#cameraKind;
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
    // 始める前の状態へ戻す(オービットならオービットのまま)。計測の間にカメラの種類を替えたら、setCamera が置いた視点を残す。
    const before = this.#beforeMeasure;
    if (before !== null && this.#beforeMeasureCamera === this.#cameraKind) {
      if (before.kind === 'orbit') this.navigator.setOrbit(before.orbit, false);
      else this.navigator.set(before.cam);
    }
    this.#syncCropCamera(false);
    this.#syncProjection(false);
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

  /** 重ね表示を差し替える(Scene には 1 組だけ置く)。 */
  setOverlay(layer: VolumeLayer | null): void {
    if (this.#overlay !== null && this.#overlay !== layer) this.#overlay.group.removeFromParent();
    this.#overlay = layer;
    if (layer !== null && layer.group.parent !== this.#engine.scene) this.#engine.scene.add(layer.group);
    this.#engine.requestRender();
  }

  /** 収める: オービットの間は見せる範囲のオービットの視点を今の方位で(最初の視点は FIT_YAW_DEG)、一人称は初期の視点。 */
  #fit(): boolean {
    const box = this.view.bounds();
    if (box === null) return false;
    // ビューの固定の間は固定の向きのまま見せる範囲を収める(詳細設計 §60.4)。
    const lock = this.navigator.viewLock;
    if (lock !== 'none' && this.navigator.camera !== null) {
      this.#placeLock(lock, 'fit');
      return true;
    }
    const crop = this.crop.box;
    if (this.#cameraKind === 'orbit') {
      const yaw = this.navigator.camera?.yaw ?? FIT_YAW_DEG;
      const fitOrbit = orbitView(this.#showBox() ?? box, this.#aspect(), yaw);
      // 平行投影は、注視点の物が透視と同じ見かけになる縮尺の距離にする(収める範囲を保つ。詳細設計 §53.6)。
      const orbit = this.#orthoActive() ? { ...fitOrbit, distance: orthoDistanceMatching(fitOrbit.fov, fitOrbit.distance, this.#engine.height) } : fitOrbit;
      // クロップ中は同じ視点をクロップのオービットで置く(機能設計 §45.2)。
      this.navigator.setOrbit(crop === null ? orbit : cropOrbitFrom(orbitToCamera(orbit), crop.center), false);
    } else {
      const cam = fitView(box, this.#aspect()).camera;
      // 平行投影の一人称は、サイトの箱の中心の奥行きの見かけが透視と同じになる縮尺で置く(詳細設計 §53.6)。
      const center: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
      // 一人称の種類はクロップ中も一人称で置く(機能設計 §45.2。2026-11-06)。
      this.#setFirstPerson(cam, center);
    }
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

  setPointSize(px: number, mode: PointSizeMode = 'fixed', attenuatedSize = 0.7): void {
    this.view.setPointSize(px);
    this.view.setPointSizeMode(mode, attenuatedSize);
    this.#engine.requestRender();
  }

  setBackground(color: string): void {
    this.#engine.setBackground(color);
  }

  /**
   * 点群の表示の設定(詳細設計 §47.6): 点の色・不透明度・段の上限と最小ノードサイズを CloudView へ、エッジの強調を不透明のときだけ ViewEngine へ渡し、
   * 範囲を遠い面へ当てる。詳細度・最小ノードサイズ・範囲が変わったら選び直し、他は描き直すだけ。
   */
  setCloudDisplay(d: CloudDisplay): void {
    const prev = this.#display;
    this.#display = d;
    this.view.setColorMode(d.colorMode);
    this.view.setMonoColor(d.monoColor);
    this.view.setPointOpacity(d.opacity);
    const edl = d.edl && d.opacity === 1;
    if (edl !== this.#edlOn) this.#engine.setEdl?.(edl ? this.view.root : null);
    this.#edlOn = edl;
    this.view.setLodLimits({ maxDepth: d.quality.maxDepth, minNodePixels: d.quality.minNodePixels });
    const q = prev.quality;
    if (q.maxDepth !== d.quality.maxDepth || q.minNodePixels !== d.quality.minNodePixels || q.range !== d.quality.range) {
      this.#updateFar();
      this.reselectNow();
    } else this.#engine.requestRender();
  }

  /** 点群の表示の設定の試験の口(詳細設計 §47.6)。 */
  cloudDisplayProbe(): CloudDisplayProbe {
    return {
      colorMode: this.#display.colorMode,
      datasetColors: [...this.view.datasetColors].map(([id, rgb]) => ({ id, rgb: [...rgb] })),
      opacity: this.#display.opacity,
      translucent: this.view.translucentNodes,
      edl: this.#edlOn,
      maxDepth: this.view.lodLimits.maxDepth,
      minNodePixels: this.view.lodLimits.minNodePixels,
      range: this.#display.quality.range,
      rangeApplied: this.#rangeApplied,
      far: this.view.rangeFar ?? this.#engine.camera.far,
      maxSelectedDepth: this.view.maxSelectedDepth,
    };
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

  /** 遠い面を、サイトの箱と POI の箱と表示中のモデルの箱の和の最も遠い点までの距離に合わせる(機能設計 §2.5.1・§13.18.1・詳細設計 §9.5)。 */
  #updateFar(cam: CloudCamera | null = this.navigator.camera): void {
    const camera = this.#engine.camera;
    const models = this.#model3d?.bounds() ?? null;
    const box = unionBoxes([this.view.bounds(), this.#poiBox, models].filter((b): b is Box3 => b !== null));
    camera.near = FIT_NEAR_M;
    camera.far = box === null || cam === null ? DEFAULT_FAR_M : farPlane(cam.position, box);
    camera.updateProjectionMatrix();
    // 範囲(詳細設計 §47.6): 一人称の間だけ、視点からサイトの箱までの距離 + 範囲 より奥の点群を描かない(遠い面・POI・3D モデルは変えない)。
    const site = this.view.bounds();
    const ranged = this.navigator.state?.kind !== 'orbit' && this.#cameraKind === 'firstPerson' && cam !== null && site !== null ? rangeFar(cam.position, site, this.#display.quality.range) : null;
    this.#rangeApplied = ranged !== null && ranged < camera.far;
    this.view.setRangeFar(this.#rangeApplied ? ranged : null);
  }

  /** 選び直しを求める(100 ms に 1 回まで)。 */
  /** 読み込みの進みによる描き直し: 前に描いてから LOAD_RENDER_INTERVAL_MS 経つまで待つ(待ちは 1 本)。 */
  #requestLoadRender(): void {
    if (this.#loadRenderQueued || this.#disposed) return;
    const wait = this.#lastRender + LOAD_RENDER_INTERVAL_MS - this.#now();
    if (wait <= 0) {
      this.#engine.requestRender();
      return;
    }
    this.#loadRenderQueued = true;
    this.#schedule(() => {
      this.#loadRenderQueued = false;
      if (!this.#disposed) this.#engine.requestRender();
    }, wait);
  }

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

  /** 選び直しに足すカメラの口(点群の立面のペイン。null を返す間は足さない。詳細設計 §58.10)。 */
  addLodView(fn: () => LodCamera | null): () => void {
    this.#lodViews.add(fn);
    this.requestReselect();
    return () => {
      this.#lodViews.delete(fn);
      this.requestReselect();
    };
  }

  reselectNow(): void {
    this.#lastReselect = this.#now();
    const extra: LodCamera[] = [];
    for (const fn of this.#lodViews) {
      const v = fn();
      if (v !== null) extra.push(v);
    }
    if (this.#panoOn) {
      // パノラマの表示の間は点群を選び直さない(読み込みも止める)。印の並べ直しだけを行う。立面のペインがあればそのカメラだけで選ぶ(詳細設計 §58.10)。
      if (extra.length > 0) this.view.updateViews(extra);
    }
    // 点群の平行投影・平面図の間はそのカメラで選ぶ(詳細設計 §53.6)。立面のペインのカメラを足す。
    else if (this.#planOn || this.navigator.camera !== null) {
      if (extra.length === 0) this.view.update(this.#engine.activeCamera, this.#engine.height);
      else this.view.updateViews([{ camera: this.#engine.activeCamera, height: this.#engine.height }, ...extra]);
    }
    else if (extra.length > 0) this.view.updateViews(extra);
    // 印の重なりの順も選び直しと同じ間引きで並べ直す。
    this.#drawPois();
  }

  // ---- パノラマの表示(詳細設計 §21.4.4) ----

  get panoOn(): boolean {
    return this.#panoOn;
  }

  /**
   * パノラマの表示へ入る・戻る。入ると押している途中の操作・クロップの取っ手のドラッグ・計測の点のドラッグを取り消して点群を隠す
   * (計測の道具と置いている途中の点は保つ。詳細設計 §13.15.1)。
   * 戻ると点群を出してすぐ選び直す。視点は動かさない(入る側が setLook で撮影位置へ置く)。
   */
  setPanoMode(on: boolean): void {
    if (on === this.#panoOn) return;
    if (on) {
      this.navigator.cancel();
      this.navigator.blur();
      this.crop.cancel();
      this.measure?.cancel();
    }
    // パノラマの表示へ入ると固定を解く(視点は入る側が撮影位置へ置く。詳細設計 §60.4)。
    if (on) this.#dropLock();
    this.#panoOn = on;
    // パノラマの表示の間は POI の印の深度を比べない(隠れは奥行きの画像で印ごとに決める。§21.4.19)。
    this.#poiLayer.setDepthTest(!on);
    // パノラマの表示は透視で描く(一人称も平行投影で描くようになったので、入るときに外す。詳細設計 §53.6)。
    if (on) this.navigator.setOrtho(false);
    this.view.root.visible = !on;
    // 点群の表示へ戻ったら、クロップ中ならクロップのオービットへ、平行投影を選んでいれば平行投影のオービットへ戻す(機能設計 §45.2・§53.2)。
    if (!on) {
      this.#syncCropCamera(false);
      this.#syncProjection(false);
    }
    this.#engine.requestRender();
    this.reselectNow();
  }

  /** 視点を置き換える(パノラマの表示の見回し・移動。利用者の操作として数える)。 */
  setLook(cam: CloudCamera): void {
    this.#dropLock();
    // 縮尺を持つ視点(視点のアイテム)は、平行投影の間はその縮尺で置く(詳細設計 §63.6)。
    if (cam.orthoMpp !== undefined && this.#orthoActive()) this.navigator.setOrtho(true, cam.orthoMpp);
    this.navigator.set(cam);
    this.#userMoved = true;
    this.#engine.requestRender();
  }

  // ---- POI(詳細設計 §9.4.5〜§9.4.7) ----

  /** 印の列(空の列で消す)。 */
  setPois(markers: readonly PoiMarkerInput[]): void {
    this.#pois = markers;
    this.#poiKeyStale = true;
    this.#poiBox = poiBox(markers.map((m) => m.location));
    this.#updateFar();
    this.#drawPois();
  }

  /** 絵をアトラスへ載せる。 */
  setPoiIcon(iconId: number, image: CanvasImageSource): void {
    this.#poiLayer.addIcon(iconId, image);
    this.#poiKeyStale = true;
    this.#drawPois();
  }

  /** アトラスを空にする(POI の世代が変わったとき)。 */
  clearPoiIcons(): void {
    this.#poiLayer.clearIcons();
    this.#poiKeyStale = true;
  }

  setPoiState(selectedId: number | null, hoverId: number | null): void {
    this.#poiSelected = selectedId;
    this.#poiHover = hoverId;
    this.#applyCursor();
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

  /** 描いている印のうち、その ID の画面の位置(描いていない・画面の外の奥行きなら null。名札が使う。詳細設計 §33.8)。 */
  poiScreenPosition(id: number): ScreenPoi | null {
    const marker = this.#poiOrder.find((m) => m.id === id);
    return marker === undefined ? null : (projectPois([marker], this.#viewCamera(), this.#engine.width, this.#engine.height)[0] ?? null);
  }

  /** 描いている印の画面の位置(重なりの順。試験の口が使う)。 */
  poiScreenPositions(): ScreenPoi[] {
    if (this.#poiOrder.length === 0) return [];
    return projectPois(this.#poiOrder, this.#viewCamera(), this.#engine.width, this.#engine.height);
  }

  // ---- パノラマの印(詳細設計 §15.10.4) ----

  /** 印の列(空の列で消す)。 */
  setPanoMarkers(markers: readonly PanoMarkerDraw[]): void {
    this.#panos = markers;
    this.#panoMarkers.setMarkers(markers);
    this.#engine.requestRender();
  }

  /** 印を押したときの聞き手(null で印の判定をしない)。 */
  onPanoPick(listener: ((imageId: number) => void) | null): void {
    this.#panoListener = listener;
  }

  /** 強調色(CSS の色)。 */
  setPanoAccent(color: string): void {
    this.#panoMarkers.setAccent(color);
    this.#engine.requestRender();
  }

  /** 印の画面の位置と奥行き(視点が無い・近平面より手前の印は除く。試験の口と押した印の判定が使う)。 */
  panoScreenMarkers(): ScreenMarker[] {
    if (this.navigator.camera === null || this.#panos.length === 0) return [];
    const pr = projector(this.#viewCamera(), this.#engine.width, this.#engine.height);
    const out: ScreenMarker[] = [];
    for (const pano of this.#panos) {
      const s = projectBy(pr, pano.position);
      if (s !== null) out.push({ imageId: pano.imageId, x: s.x, y: s.y, depth: s.depth });
    }
    return out;
  }

  /** 押した位置の印を聞き手へ渡す。渡したら真。 */
  #pickPano(x: number, y: number): boolean {
    const listener = this.#panoListener;
    if (listener === null) return false;
    const id = pickMarker(this.panoScreenMarkers(), x, y);
    if (id === null) return false;
    listener(id);
    return true;
  }

  // ---- プレートの記録の印(詳細設計 §16.11.4) ----

  /** 印の列と選んだ記録(空の列で消す)。 */
  setPlateMarkers(markers: readonly PlateMarkerDraw[], selected: string | null): void {
    this.#plates = markers;
    this.#plateMarkers.setMarkers(markers, selected);
    this.#engine.requestRender();
  }

  /** 印を押したときの聞き手(null で印の判定をしない)。 */
  onPlatePick(listener: ((id: string) => void) | null): void {
    this.#plateListener = listener;
  }

  setPlateAccent(color: string): void {
    this.#plateMarkers.setAccent(color);
    this.#engine.requestRender();
  }

  /** 印の画面の四角(面の 4 隅を投影した外接矩形)と奥行き。隅が近平面より手前の印は除く。 */
  plateScreenRects(): ScreenPlate[] {
    if (this.navigator.camera === null || this.#plates.length === 0) return [];
    const pr = projector(this.#viewCamera(), this.#engine.width, this.#engine.height);
    const out: ScreenPlate[] = [];
    for (const plate of this.#plates) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let ok = true;
      const c = plate.center;
      const v = pr.v;
      const wc = -(v[2]! * c[0] + v[6]! * c[1] + v[10]! * c[2] + v[14]!);
      for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const) {
        const s = projectBy(pr, [0, 1, 2].map((k) => c[k]! + plate.e1[k]! * a * plate.w + plate.e2[k]! * b * plate.h));
        if (s === null) {
          ok = false;
          break;
        }
        x0 = Math.min(x0, s.x);
        x1 = Math.max(x1, s.x);
        y0 = Math.min(y0, s.y);
        y1 = Math.max(y1, s.y);
      }
      if (ok) out.push({ id: plate.id, x0, y0, x1, y1, depth: wc });
    }
    return out;
  }

  #pickPlate(x: number, y: number): boolean {
    const listener = this.#plateListener;
    if (listener === null) return false;
    const id = pickPlate(this.plateScreenRects(), x, y);
    if (id === null) return false;
    listener(id);
    return true;
  }

  /** 記録へ飛ぶ(§2.5.1 の補間)。視点が無ければ偽。 */
  flyToPlate(target: FlyTarget): boolean {
    const cam = this.navigator.camera;
    if (cam === null) return false;
    this.navigator.flyTo(flyCamera(target, cam.fov));
    this.#userMoved = true;
    return true;
  }

  /** 描いている範囲の点か: クロップの箱の中で、奥行きのスラブの中(機能設計 §9・§9.14。POI の印と計測のピックが使う)。 */
  #shownAt(p: Vec3): boolean {
    const box = this.view.crop;
    const depth = this.view.depth;
    return (box === null || cropContains(box, p)) && (depth === null || slabContains(depth, p));
  }

  /** 出すのは印があって視点が決まった後だけ。クロップの箱と奥行きのスラブの外の印は出さない。重なりの順に頂点を並べる。 */
  #drawPois(): void {
    const cam = this.navigator.camera;
    const pois = this.#pois.filter((m) => this.#shownAt(m.location) && !(this.#panoOn && m.occlude === true && this.#panoHidden?.(m.location) === true));
    if (cam === null || pois.length === 0) {
      const had = this.#poiDrawKey !== '';
      if (this.#poiOrder.length > 0) this.#poiLayer.setMarkers([]);
      this.#poiOrder = [];
      this.#poiLayer.setVisible(false);
      this.#poiDrawKey = '';
      // 出していなかったなら描き直さない(読み込み中の選び直しのたびに点群ごと描き直さない。詳細設計 §21.4.14)。
      if (had || this.#poiKeyStale) this.#engine.requestRender();
      this.#poiKeyStale = false;
      return;
    }
    const layer = this.#poiLayer;
    this.#poiOrder = sortForDrawing(pois, cam.position, this.#poiSelected, this.#poiHover);
    const draws = this.#poiOrder.map((m) => ({
      id: m.id,
      location: m.location,
      slot: m.iconId === null ? -1 : layer.slotOf(m.iconId),
      state: m.id === this.#poiSelected ? POI_STATE.selected : m.id === this.#poiHover ? POI_STATE.hover : POI_STATE.normal,
      occlude: m.occlude === true,
    }));
    layer.setMarkers(draws);
    layer.setVisible(true);
    // 並び・絵・状態が前と同じなら描き直さない(印の列や絵が替わると #poiKeyStale が立つ。詳細設計 §21.4.14)。
    const key = draws.map((d) => `${d.id}:${d.slot}:${d.state}`).join(',');
    if (key === this.#poiDrawKey && !this.#poiKeyStale) return;
    this.#poiDrawKey = key;
    this.#poiKeyStale = false;
    this.#engine.requestRender();
  }

  #pointer(note: PointerNote): void {
    if (this.#panoOn) return;
    if (!this.#inputEnabled && note.kind !== 'leave') return;
    switch (note.kind) {
      case 'hover':
        this.#poiListener({ kind: 'hover', id: this.#pick(note.x, note.y), x: note.x, y: note.y });
        return;
      case 'click':
        // 計測の道具を選んでいる間のクリックは計測の点を置くだけで、POI を選ばない(計測が優先)。
        if (this.measure !== null && this.measure.snapshot().kind !== null) return;
        // スペースクリアを置く前のクリックは矩形を置くだけで、POI・パノラマ・プレートを選ばない(詳細設計 §62.18)。
        if (this.#hide?.placing() === true) return;
        // パノラマの印は点と POI の上に重ねるので先に見る(押してから 3 px 以内で離したときだけ。cloud-navigator の click)。
        if (this.#pickPano(note.x, note.y)) return;
        // プレートの印も点と POI の上に重ねるので POI より先に見る。
        if (this.#pickPlate(note.x, note.y)) return;
        this.#poiListener({ kind: 'click', id: this.#pick(note.x, note.y) });
        return;
      default:
        this.#poiListener({ kind: note.kind });
    }
  }

  /**
   * パノラマの表示の間の POI のホバー・クリック(PanoViewController が印の外で渡す。詳細設計 §21.4.16)。当たりは #pick(奥行きで隠れた
   * visibility_check の POI は外す)。点群の表示の間は何もしない(点群の表示は #pointer が受ける)。
   */
  panoPoiPointer(note: { readonly kind: 'hover' | 'click'; readonly x: number; readonly y: number } | { readonly kind: 'leave' }): void {
    if (!this.#panoOn) return;
    if (note.kind === 'leave') this.#poiListener({ kind: 'leave' });
    else if (note.kind === 'hover') this.#poiListener({ kind: 'hover', id: this.#pick(note.x, note.y), x: note.x, y: note.y });
    else this.#poiListener({ kind: 'click', id: this.#pick(note.x, note.y) });
  }

  /** その位置に POI の印があるか(印は 3D モデルより上に描くので、クリックは POI を選び 3D モデルを選ばない。機能設計 §13.11.3)。 */
  poiAt(x: number, y: number): boolean {
    return this.poiIdAt(x, y) !== null;
  }

  /** その位置の POI の印の ID(無ければ null。パノラマの表示の間も印を描くので同じ当たりで引ける。詳細設計 §39.4)。 */
  poiIdAt(x: number, y: number): number | null {
    return this.#pick(x, y);
  }

  /** パノラマの表示の間の POI の隠れと 3D モデルの当たりの判定(今のパノラマの奥行き。bias を省けば印の寄せ。null で隠さない。詳細設計 §21.4.16・§21.4.19)。 */
  setPanoHidden(fn: ((p: Vec3, bias?: number) => boolean) | null): void {
    this.#panoHidden = fn;
    this.refreshPois();
  }

  /** POI の印を並べ直す(パノラマの奥行きが届いた・今のパノラマが替わった)。 */
  refreshPois(): void {
    this.#poiKeyStale = true;
    this.#drawPois();
  }

  /** 印を出していない間は当たらない。隠れる印は、その画素の点群がその印より(寄せる距離を超えて)手前にあれば当たらない(詳細設計 §33.8)。 */
  #pick(x: number, y: number): number | null {
    if (this.#poiOrder.length === 0) return null;
    let drawn = projectPois(this.#poiOrder, this.#viewCamera(), this.#engine.width, this.#engine.height);
    for (;;) {
      const id = pickPoi(drawn, x, y, this.#poiSelected);
      if (id === null) return null;
      const marker = this.#poiOrder.find((m) => m.id === id);
      if (marker?.occlude !== true || !this.#poiHidden(marker.location, x, y)) return id;
      drawn = drawn.filter((p) => p.id !== id);
    }
  }

  /** 画面の (x, y) の点群が、その印より POI_OCCLUDE_BIAS_M を超えて視点の側にあるか。パノラマの表示の間は今のパノラマの奥行きで判定する(§21.4.16)。 */
  #poiHidden(location: Vec3, x: number, y: number): boolean {
    if (this.#panoOn) return this.#panoHidden?.(location) === true;
    // 平行投影は視線の向きの奥行きで比べる(詳細設計 §53.6)。
    const nav = this.navigator.camera;
    if (nav !== null && this.#orthoView(nav)) {
      const q = this.pickQuery(x, y);
      const h = q === null ? null : pickNearest(this.pickables(), q);
      return q !== null && h !== null && h.depth < pickDepth(q, location) - POI_OCCLUDE_BIAS_M;
    }
    const cam = this.#engine.camera.position;
    const hit = this.pickAt(x, y);
    if (hit === null) return false;
    const toPoi = Math.hypot(location[0] - cam.x, location[1] - cam.y, location[2] - cam.z);
    const toHit = Math.hypot(hit.point[0] - cam.x, hit.point[1] - cam.y, hit.point[2] - cam.z);
    return toHit < toPoi - POI_OCCLUDE_BIAS_M;
  }

  dispose(): void {
    this.#disposed = true;
    for (const off of this.#off) off();
    this.#cropLayer.dispose();
    this.view.reset();
    this.#poiLayer.dispose();
    this.#panoMarkers.dispose();
    this.#plateMarkers.dispose();
    this.#engine.dispose();
  }
}
