// ビューの制御(詳細設計 §5.11〜§5.15)。地点の移動(最下段 → フェード → 上の段・マーカー・先読み)、表示の切り替え、点群の準備と LOD。
import { PerspectiveCamera, Vector3, WebGLRenderTarget, type Object3D, type WebGLRenderer } from 'three';
import { cloudPrepareOrder, floorMarkerPoints, isMarkerPoint, prefetchTargets } from '../../shared/floors.ts';
import { LEVEL_COUNT, REGION_COUNT, rotateByQuatInverse, visibleRegions, type PanoFormat } from '../../shared/pano-geometry.ts';
import { APP_ERROR_CODES, type OverlapMessage, type PanoDepthImage, type PanoTile } from '../../shared/protocol.ts';
import { firstPanorama, type BundleSummary, type SummaryPanorama } from '../../shared/summary.ts';
import type { BundleSession } from '../services/bundle-session.service.ts';
import type { CloudSettings } from '../services/cloud-settings.service.ts';
import type { DatasetStyleService } from '../services/dataset-style.service.ts';
import { colorOfDataset, numberedLabels } from '../services/dataset-style.ts';
import type { FloorService } from '../services/floor.service.ts';
import type { NavigationService, PanoView, ViewMode } from '../services/navigation.service.ts';
import { asProtocolError, isAborted, type ReaderClient } from '../services/reader-client.service.ts';
import { CloudView, gpuOutOfMemory } from './cloud-view.ts';
import { CLICK_SLOP_PX, CLOUD_FAR_MAX_M, CLOUD_MARKER_LIFT_M, CLOUD_NEAR, FADE_MS, PANO_NEAR_FAR, RESELECT_INTERVAL_MS } from './constants.ts';
import { firstPersonCamera, metersPerPx as cloudMetersPerPx, screenRay, sub as subVec, length as lengthVec, viewDirection, type CloudCamera, type CloudProjection } from './cloud-camera.ts';
import { isArrowKey, type ArrowKey } from './cloud-gesture.ts';
import { arrowNeighbor, dblclickTarget } from './cloud-hop.ts';
import { CloudNavigator } from './cloud-navigator.ts';
import { backToPerspective, orbitRowApply, orientButton, placeAround, placeDistance, rotationCenter, switchProjection, type OrientButton, type OrthoEntry } from './cloud-preset.ts';
import { ARC_RADIUS_PX, cropContains, cropHandles, cropInverse, dragCropBox, initialCropBox, pickCropHandle, projectCropHandles, type CropBox, type CropHandle, type Ray } from './crop-box.ts';
import { CropLayer } from './crop-layer.ts';
import type { LodSelector } from './lod-selector.ts';
import { LookState, attachLookControls } from './look-controls.ts';
import { MarkerLayer } from './marker-layer.ts';
import type { LabelSpot, NumberLabelLayer } from './number-label-layer.ts';
import type { PanoDepth } from './pano-depth.ts';
import { PanoNode } from './pano-node.ts';
import { TileScheduler } from './tile-scheduler.ts';
import type { ViewEngine } from './view-engine.ts';
import type { CloudOverlapService } from '../services/cloud-overlap.service.ts';
import type { ViewBackgroundService } from '../services/view-background.service.ts';
import { colorNumber, PANO_CLEAR_COLOR } from '../services/view-background.ts';
import type { CloudViewService } from '../services/cloud-view.service.ts';
import {
  dirToLocal,
  frameOf,
  fromLocal,
  latLonOf,
  mask2dContains,
  normalizeMask2d,
  normalizeVolume,
  pointInPolygon,
  rayEntry,
  rotateByQuat,
  toLocal,
  volumeOrientation,
  type Mask2d,
  type Point2,
  type Vec3,
  type Volume,
  resolveExportSettings,
} from '@bundle-editor/core/geometry';
import { panoKeyOfTarget, targetOfPanoKey } from '../../shared/edit-keys.ts';
import {
  dragHeight,
  dragLonSpanTooWide,
  dragMask2d,
  dragVolume,
  faceW,
  heightAxis,
  heightFromScreen,
  mask2dHandles,
  needsPressPoint,
  pickHandle,
  volumeHandles,
  type Handle,
  type PlacedHandle,
  type ScreenHandle,
} from '../edit/handles.ts';
import { freeDraftFigure } from '../edit/free-volume.ts';
import { rotateVerticalVolume, verticalCenterXY, verticalDraftFigure, volumeFacing } from '../edit/vertical-volume.ts';
import { volumeCamera } from '../edit/mask-list.ts';
import { findMask } from '../edit/mask-ops.ts';
import { latLonDirection } from '../edit/pano-mask-raster.ts';
import { dragValueLabel, editCursor, type DragValueLabel } from '../edit/edit-look.ts';
import { draftFigure, type LonMode, type Segment2 } from '../edit/placement.ts';
import { centerShift, centerXOfYaw, continuousPolylineToPlane, foldLon, latLonPolylineToPlane, nearestCopy, normalViewFrame, yawOfCenterX } from './equirect-plane.ts';
import { EquirectView, type PlaneChange } from './equirect-view.ts';
import { outlineMask2d, splitEdge } from '../edit/pano-mask-raster.ts';
import type { EditStore } from '../services/edit-store.service.ts';
import type { OverlayService } from '../services/overlay.service.ts';
import type { CloudPreviewService, CloudPreviewSink } from '../services/cloud-preview.service.ts';
import type { PreviewService, PreviewTileSink } from '../services/preview.service.ts';
import { axisScreenAngle, EditLayer, footprintOf, maskHandlePoints, maskPoint, type DraftScene, type EditSceneState } from './edit-layer.ts';
import { EditPointer, type PointerModifiers } from './edit-pointer.ts';
import { OverlayLayer } from './overlay-layer.ts';
import { pickFloorPoint } from './point-pick.ts';

/** 編集をつなぐ口(詳細設計 §4.27)。 */
export interface EditViewDeps {
  readonly edit: EditStore;
  readonly overlay: OverlayService;
  readonly preview: PreviewService;
  /** 点群のプレビュー(ドラッグの間は作り直さない。§4.52)。 */
  readonly cloudPreview: Pick<CloudPreviewService, 'setDragging'>;
  /** 一覧の項目にカーソルを載せたマスク。 */
  hoverId(): string | null;
  /** ドラッグ中の値の札(中身とビューの中の位置 px。無ければ null。Viewport が canvas に重ねた DOM に出す)。 */
  valueLabel(label: (DragValueLabel & { readonly x: number; readonly y: number }) | null): void;
}

/** 値の札をカーソルの右下に出すずれ(px)。 */
const VALUE_LABEL_OFFSET_PX = 16;

/** 垂直のボリュームの回転のハンドルか(押した点・今の点を回転のハンドルの高さの水平面の上のサイト座標で取る。§5.45)。 */
function verticalRotate(volume: Volume, handle: Handle): boolean {
  return handle.kind === 'rotate' && volumeOrientation(volume) === 'vertical';
}

/** 回転のハンドルのサイト座標(無ければ null)。 */
function rotateHandleOf(volume: Volume): Vec3 | null {
  return volumeHandles(volume).find((x) => x.handle.kind === 'rotate')?.position ?? null;
}

export interface ViewDeps {
  readonly session: BundleSession;
  readonly nav: NavigationService;
  readonly settings: CloudSettings;
  /** フロアセレクタ(点群の切り取り・点群表示のマーカーの絞り込み・地点の移動の追従。§4.22・§5.12)。 */
  readonly floors: Pick<FloorService, 'selectedFloors' | 'follow'>;
  /** 点群の失敗などを警告の一覧へ足す。 */
  addWarning(code: string, params: Record<string, unknown>): void;
  /** 点群表示の投影・クロップの箱・回り込みの行(§2.16。ViewController だけが書く)。 */
  readonly cloudView: CloudViewService;
  /** データセットのマーカーの色と、番号を出すデータセット(§4.36・§5.33)と、点群を消しているデータセット(§4.44・§5.39)。 */
  readonly style: Pick<DatasetStyleService, 'colors' | 'numbered' | 'hiddenClouds'>;
  /** 点群表示の背景色(§4.69)。 */
  readonly background: Pick<ViewBackgroundService, 'cloud'>;
  readonly overlap: Pick<CloudOverlapService, 'enabled' | 'progress'>;
}

/** 試験で差し替える部品(既定は実物。詳細設計 §4.32)。 */
export interface ViewParts {
  readonly selector?: Pick<LodSelector, 'select'>;
  readonly markers?: Pick<MarkerLayer, 'show' | 'clear' | 'pick' | 'setHover' | 'setColors'>;
  /** 点群表示のパノラマの番号を描く層(Viewport がビューの上の canvas 2D で作る。無ければ番号を描かない。§4.37)。 */
  readonly numberLabels?: Pick<NumberLabelLayer, 'draw'>;
  readonly cropLayer?: Pick<CropLayer, 'update' | 'setVisible' | 'dispose'>;
  /** 時計(ms。既定は performance.now)。 */
  readonly now?: () => number;
  /** キーの聞き手を付ける先(既定は window)。 */
  readonly window?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  /** パノラマ表示の向きと画角(既定は新しい LookState)。 */
  readonly look?: LookState;
  /** 点群の描画と LOD(既定は CloudView を作る)。 */
  readonly cloud?: CloudView;
  /** 画面の位置に当たる描いている点(既定は描いているノードから point-pick.ts で取る)。 */
  readonly pickPoint?: (x: number, y: number) => Vec3 | null;
}

/** 箱のドラッグの押した時の値。 */
interface CropPress {
  readonly box: CropBox;
  readonly handle: CropHandle;
  readonly startRay: Ray;
  readonly startPx: readonly [number, number];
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

/** 水平の点群マスクの画像の向き: 今の方位から 45° 見下ろす(今の上下の向きに左右されず、床や机の上の領域が分かる。詳細設計 §4.74.3)。 */
export function thumbDirection(yawDeg: number): Vec3 {
  const y = (yawDeg * Math.PI) / 180;
  return [Math.SQRT1_2 * Math.cos(y), Math.SQRT1_2 * Math.sin(y), -Math.SQRT1_2];
}

/**
 * 画像のカメラの近い面: 手前の遮る点(天井・壁)を描かないよう、マスクの外接球の手前まで寄せる。距離 d は volumeCamera の値で、
 * 半径 = d · sin(atan(0.6 · tan(f / 2)))。球の少し手前(半径の 1.2 倍)に置く。
 */
export function thumbNear(distance: number, fovDeg: number): number {
  const radius = distance * Math.sin(Math.atan(0.6 * Math.tan((fovDeg * Math.PI) / 360)));
  return Math.max(CLOUD_NEAR, distance - 1.2 * radius);
}

/** 描く口(`drawThumbPixels`)。 */
export type ThumbRenderer = Pick<WebGLRenderer, 'getRenderTarget' | 'setRenderTarget' | 'render' | 'readRenderTargetPixels'>;

/** 小さい描画先へ 1 回描き、RGBA を行は上からの順で返す。背景は今の消去の色(点群表示の背景色)のままで、描画先は元へ戻す。 */
export function drawThumbPixels(renderer: ThumbRenderer, root: Object3D, camera: PerspectiveCamera, size: number): Uint8ClampedArray {
  const target = new WebGLRenderTarget(size, size, { depthBuffer: true });
  const before = renderer.getRenderTarget();
  const raw = new Uint8Array(size * size * 4);
  try {
    renderer.setRenderTarget(target);
    renderer.render(root, camera);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, raw);
  } finally {
    renderer.setRenderTarget(before);
    target.dispose();
  }
  const out = new Uint8ClampedArray(raw.length);
  for (let y = 0; y < size; y++) {
    out.set(raw.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
  }
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return out;
}


export class ViewController {
  readonly #engine: ViewEngine;
  readonly #deps: ViewDeps;
  readonly #look: LookState;
  readonly #pickPoint: ((x: number, y: number) => Vec3 | null) | null;
  readonly #markers: Pick<MarkerLayer, 'show' | 'clear' | 'pick' | 'setHover' | 'setColors'>;
  readonly #numberLabels: Pick<NumberLabelLayer, 'draw'> | null;
  /** 今 MarkerLayer に出しているマーカーの地点(番号はこの中から決める。§5.33)。 */
  #markerPoints: readonly SummaryPanorama[] = [];
  /** 今のマーカーを浮かせている高さ(番号も同じだけ上げる。§4.68)。 */
  #markerLiftM = 0;
  /** パノラマ表示の markers の応答の控え(階で絞る前。移動で捨て、応答までは null。§4.60)。 */
  #panoMarkers: { readonly pano: SummaryPanorama; readonly points: readonly SummaryPanorama[] } | null = null;
  /** カーソルを載せたマーカーの地点(番号を最も上に描く)。 */
  #labelHover: string | null = null;
  /** 番号を出す地点(描く順)。 */
  #labelSpots: readonly LabelSpot[] = [];
  readonly #cloud: CloudView;
  /** 点群表示のカメラ(§4.32)。 */
  readonly #nav: CloudNavigator;
  readonly #cropLayer: Pick<CropLayer, 'update' | 'setVisible' | 'dispose'>;
  readonly #now: () => number;
  /** 点群表示を離れたときのカメラ(箱があるかオルソのときに戻す。§5.30)。 */
  #savedCloud: CloudCamera | null = null;
  /** オルソへ切り替えた時の控え(パースペクティブへ戻すときに元のカメラへ戻すため。§5.31 の 1)。 */
  #orthoEntry: OrthoEntry | null = null;
  #cropPress: CropPress | null = null;
  /** 点群表示からパノラマ表示へ入る途中(最下段を読んでいる間。点群の描画は残っている)。 */
  #leavingCloud = false;
  /** カーソルを載せているクロップのハンドル。 */
  #cropHover: CropHandle | null = null;
  /** 箱のドラッグ中のマーカーの絞り込みの最後の時刻(最短 100 ms おき)。 */
  #lastCropMarkers = 0;
  readonly #cleanup: (() => void)[] = [];
  #summary: BundleSummary | null = null;
  #byKey = new Map<string, SummaryPanorama>();
  #node: PanoNode | null = null;
  #tiles = new TileScheduler();
  /** プレビューで差し替え中の区画(段の読み込みはここへ貼らない。§5.24)。地点の移動・bundle を閉じる時に空にする。 */
  readonly #previewed = new Set<number>();
  /** 今の地点の上の段・マーカーの要求を止める。 */
  #currentAbort = new AbortController();
  #moveAbort: AbortController | null = null;
  #lastTopCheck = 0;
  #lastLod = 0;
  /** 前の描画で GPU へ載せたノードの数。 */
  #uploadedLastFrame = 0;
  #lodTimer: ReturnType<typeof setTimeout> | null = null;
  #topTimer: ReturnType<typeof setTimeout> | null = null;
  #prepareStarted = false;
  /** パノラマの流れで最後に向かった地点(まだどの地点へも入っていないときに、点群表示へ切り替えた先の置き場に使う。§5.30)。 */
  #movingTo: SummaryPanorama | null = null;
  /** 重なりの整理の結果の受け手の解除(§5.56)。 */
  #overlapUnwatch: (() => void) | null = null;
  /** 段 → タイルの一辺(px)。 */
  readonly #levelSizes = new Map<number, number>();
  #edit: EditViewDeps | null = null;
  #editLayer: EditLayer | null = null;
  /** 今の地点の深度の控え(§5.55。応答までと点群表示は null)。 */
  #panoDepth: PanoDepth | null = null;
  #overlayLayer: OverlayLayer | null = null;
  #press: { readonly start: Point2; readonly handle: Handle; readonly screenY: number; readonly startZ: number } | null = null;
  #editShift = false;
  /** ビューの上のカーソル(px。外れたら null)。 */
  #editCursor: [number, number] | null = null;
  /** 押していない間にカーソルを載せているハンドル。 */
  #hoverHandle: Handle | null = null;
  /** マーカーにカーソルを載せているか。 */
  #markerHover = false;
  /** カメラだけが動いたときにマーカーの当たりを取り直す(#bindPointer が差し替える。§5.30)。 */
  #rehover: () => void = () => undefined;
  /** 正距円筒の表示(詳細設計 §4.39)。平面のシーン・カメラ・入力・写しの口。 */
  readonly #plane = new EquirectView();
  /** 平面のシーンに置く 2 つ目の編集の層(2D マスクの輪郭・枠・置いている途中の形・ハンドル)。 */
  #planeEdit: EditLayer | null = null;
  /** 平面の描き方(ViewEngine の描く関数の差し替え口へ渡す。同じ参照を使い回す)。 */
  readonly #drawPlane = (): void => {
    this.#syncPlaneSize();
    this.#plane.render(this.#engine.renderer);
  };
  /** ビューへ当てた見せ方(NavigationService が先に値を変えてから呼ぶので、変化はこちらで見る)。 */
  #appliedView: PanoView = 'normal';
  /** 地点ごとの「貼り終えた中の段」(0 は最下段だけ。§5.35)。 */
  #middleDone = 0;
  /** 中の段を読んでいる流れ(その地点の signal。2 本目を始めない)。 */
  #middleRun: AbortSignal | null = null;
  /** 一覧から 2D マスクへ別の地点で移るとき、移動先の #enter まで持ち越す平面の中心(§5.34 の 6)。 */
  #pendingCenter: { readonly key: string; readonly lat: number; readonly lon: number } | null = null;

  constructor(engine: ViewEngine, deps: ViewDeps, parts: ViewParts = {}) {
    this.#engine = engine;
    this.#deps = deps;
    this.#now = parts.now ?? (() => performance.now());
    this.#look = parts.look ?? new LookState();
    this.#pickPoint = parts.pickPoint ?? null;
    this.#markers = parts.markers ?? new MarkerLayer(engine.scene);
    this.#numberLabels = parts.numberLabels ?? null;
    this.#cropLayer = parts.cropLayer ?? new CropLayer(engine.scene);
    this.#cloud = parts.cloud ?? new CloudView(engine.scene, () => this.#client(), {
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
    }, parts.selector);
    const canvas = engine.renderer.domElement;
    this.#nav = new CloudNavigator({
      frames: engine,
      cameras: engine.cameras,
      size: () => ({ width: engine.width, height: engine.height }),
      now: this.#now,
      pickPoint: (x, y) => this.#floorPoint(x, y),
      settings: deps.settings,
      active: () => deps.nav.mode() === 'cloud' && this.#summary !== null,
      orbitRowOpen: () => deps.cloudView.orbitRow() !== null,
      arrow: (code) => this.#arrow(code),
      changed: () => {
        this.#onCloudCameraMoved();
        this.#rehover();
      },
    });
    this.#cleanup.push(this.#nav.attach(canvas, parts.window ?? window));
    // GPU のメモリが足りずコンテキストが失われたら上限を 1 段下げ、戻ったら選び直して描き直す(three が載せ直す。§5.14)。
    const lost = (): void => this.#onGpuShort();
    const restored = (): void => this.refreshCloudSettings();
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    this.#cleanup.push(() => {
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
    });
    // 点の材質の投影の倍率と画素比を、描くたびに今のカメラと画面に合わせる(§4.23)。クロップの箱のハンドルも描くたびに置き直す(§4.34)。
    this.#cleanup.push(
      engine.beforeEachRender(() => {
        // 前の描画で GPU へ載せたノードがあれば、メモリが足りたかを見てから次を載せる(§5.14)。
        if (this.#uploadedLastFrame > 0 && gpuOutOfMemory(engine.renderer.getContext())) this.#onGpuShort();
        this.#uploadedLastFrame = this.#cloud.flushUploads();
        this.#cloud.syncView(engine.camera, engine.height, engine.renderer.getPixelRatio());
        this.#placeCropLayer();
        // ビューの大きさの変化を縦横比へ写す(全周の枠の見えている範囲と地図の扇。§4.74.5)。
        deps.nav.aspect.set(engine.cameras.aspect);
        // パノラマの番号(点群表示だけ。パノラマ表示の間は消すだけ。§4.37)。
        this.#numberLabels?.draw(engine.camera, this.#labelSpots, deps.nav.mode() === 'cloud', engine.renderer.getPixelRatio());
      }),
    );
    this.#cleanup.push(
      attachLookControls(canvas, this.#look, () => deps.nav.mode() === 'pano' && this.#node !== null && !this.#planeActive(), () => this.#onLookChanged()),
    );
    // 正距円筒の表示の拡大と移動(通常の見回しはこの間は受けない。詳細設計 §4.40)。
    this.#cleanup.push(
      this.#plane.attachInput(
        canvas,
        () => this.#planeActive(),
        (change) => this.#onPlaneChanged(change),
        () => this.#publishReadout(),
      ),
    );
    this.#bindPointer(canvas);
  }

  /** 点群表示のカメラ(状態の読み出しと ViewBar・試験から)。 */
  get navigator(): CloudNavigator {
    return this.#nav;
  }

  #client(): ReaderClient | null {
    return this.#deps.session.client();
  }

  // ---- 開く・閉じる ----

  /** 新しい要約で始める(§5.11)。null は閉じた状態。 */
  setSummary(summary: BundleSummary | null): void {
    this.#overlapUnwatch?.();
    this.#overlapUnwatch = null;
    this.#deps.overlap.progress.set(null);
    this.#abortAll();
    this.#node?.dispose();
    this.#node = null;
    this.#previewed.clear();
    this.#clearMarkers();
    this.#cloud.reset();
    this.#cloud.setActive(false);
    // 点群表示の投影・クロップの箱・回り込みの行は既定へ戻す(§2.16)。
    this.#nav.invalidate();
    this.#deps.cloudView.reset();
    this.#savedCloud = null;
    this.#leavingCloud = false;
    this.#cropPress = null;
    this.#cropHover = null;
    this.#cloud.setCrop(null);
    this.#cropLayer.update(null);
    this.#engine.cameras.setOrtho(false);
    this.#prepareStarted = false;
    this.#movingTo = null;
    this.#summary = summary;
    this.#byKey = new Map((summary?.panoramas ?? []).map((p) => [p.key, p]));
    this.#deps.nav.reset();
    // 背景色の選択はパノラマ表示へ持ち込まない(§4.69)。
    this.#engine.renderer.setClearColor(PANO_CLEAR_COLOR);
    this.#appliedView = 'normal';
    this.#pendingCenter = null;
    this.#syncDraw();
    this.#deps.settings.prepared.set(null);
    this.#deps.settings.cloudStates.set(null);
    this.#deps.settings.unavailable.set(null);
    this.#deps.settings.drawn.set(0);
    if (summary === null) {
      this.#engine.requestRender();
      return;
    }
    this.#cloud.setSummary(summary);
    // 点群を消しているデータセットは要約が替わると空になる(effect の順に依らずここで当てる。§5.39)。
    this.#cloud.setHidden(this.#deps.style.hiddenClouds());
    // データセットの色は新しい要約の色から始める(effect の順に依らない。§5.41)。
    this.#cloud.setDatasetColors(this.#deps.style.colors());
    this.#cloud.setOverlapEnabled(this.#deps.overlap.enabled());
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

  /** 地点の移動の入口(§5.30)。点群表示ならタイルを読まずに視点を移し、パノラマ表示なら §5.12 の流れ。 */
  moveTo(key: string, options: { fade?: boolean } = {}): void {
    if (this.#deps.nav.mode() === 'cloud') this.#moveInCloud(key);
    else this.#movePano(key, options);
  }

  /** 点群表示での移動(§5.30): 今の地点と最後のパノラマの地点を移し、一人称は位置を、オービットは注視点を cam_head へ 0.5 秒で動かす。 */
  #moveInCloud(key: string): void {
    const pano = this.#byKey.get(key);
    if (pano === undefined || !isMarkerPoint(pano) || this.#summary === null) return;
    this.#deps.nav.current.set(pano.key);
    this.#deps.nav.lastPano.set(pano.key);
    this.#deps.floors.follow(pano);
    // 視点が動くので、カーソルを載せていたマーカーの吹き出しと強調は消す(動きのフレームで当たりを取り直す。§5.30)。
    this.#deps.nav.hover.set(null);
    if (this.#markers.setHover(null)) {
      this.#labelHover = null;
      this.#refreshLabels();
      this.#engine.requestRender();
    }
    this.#markerHover = false;
    this.#applyCursor();
    this.#nav.flyToPoint(pano.position);
  }

  /** パノラマ表示の流れ(§5.12)。パノラマ表示へ入る切り替えも直接これを呼ぶ。 */
  #movePano(key: string, options: { fade?: boolean } = {}): void {
    const pano = this.#byKey.get(key);
    const client = this.#client();
    const summary = this.#summary;
    if (pano === undefined || client === null || summary === null || !pano.hasNvr) return;
    const format = summary.datasets[pano.dataset]?.panoramaFormat;
    this.#moveAbort?.abort();
    this.#movingTo = pano;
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
    this.#clearMarkers();
    this.#setCurrent(pano);
    this.#deps.nav.moving.set(false);
    this.#deps.nav.panoError.set(error);
    this.#deps.nav.level.set(null);
    this.#leavingCloud = false;
    if (this.#deps.nav.mode() === 'cloud') this.#leaveCloud();
    this.#engine.requestRender();
    this.#startBackground(pano);
  }

  #setCurrent(pano: SummaryPanorama): void {
    this.#deps.nav.current.set(pano.key);
    this.#deps.nav.lastPano.set(pano.key);
    this.#deps.nav.mode.set('pano');
    // 背景色の選択はパノラマ表示へ持ち込まない(§4.69)。
    this.#engine.renderer.setClearColor(PANO_CLEAR_COLOR);
  }

  #enter(pano: SummaryPanorama, format: PanoFormat, bitmaps: { region: number; bitmap: ImageBitmap }[], fade: boolean, fromCloud: boolean): void {
    // 前の地点の残りの要求を取り消す。
    this.#currentAbort.abort();
    this.#currentAbort = new AbortController();
    this.#clearMarkers();
    this.#deps.nav.hover.set(null);
    this.#deps.nav.panoError.set(null);
    this.#leavingCloud = false;
    if (fromCloud && this.#pendingCenter?.key !== pano.key) {
      // 点群のカメラの水平の向きを引き継ぎ、上下は 0°(一覧から移るときは lookAtLatLon が決めた向きのまま)。
      this.#look.setYaw(this.#nav.camera?.yaw ?? this.#look.yaw);
      this.#look.setPitch(0);
    }
    // 正距円筒の表示のまま地点を移るときは、前の地点で平面の中心の経度からサイト座標の水平の向きを求めておく(§5.34 の 5)。
    const previousPano = this.#node === null || fromCloud ? undefined : this.#byKey.get(this.#node.key);
    const keptYaw = previousPano === undefined || !this.#planeActive() ? null : yawOfCenterX(this.#plane.state.xc, previousPano.quaternion);
    this.#setCurrent(pano);
    // フェードの始めにフロアセレクタを移動先の地点の階へ追従させる(点群表示から入るとき・同じ地点へ戻るときも。§5.12)。
    this.#deps.floors.follow(pano);
    this.#deps.nav.moving.set(false);

    const node = new PanoNode(pano.key, format, pano.quaternion, pano.position);
    for (const b of bitmaps) node.setTile(b.region, b.bitmap);
    const size = bitmaps[0]?.bitmap.width ?? 0;
    this.#tiles.reset();
    this.#previewed.clear();
    this.#levelSizes.clear();
    this.#levelSizes.set(0, size);
    this.#middleDone = 0;
    this.#middleRun = null;
    for (const b of bitmaps) this.#tiles.applied(b.region, 0);
    this.#deps.nav.level.set({ level: 0, count: LEVEL_COUNT, size });
    this.#engine.scene.add(node.group);
    this.#plane.tiles.add(node.planeGroup);
    const previous = this.#node;
    this.#node = node;
    this.#placePlane(pano, keptYaw);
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
    const cam = this.#engine.cameras.perspective;
    cam.near = PANO_NEAR_FAR[0];
    cam.far = PANO_NEAR_FAR[1];
    cam.fov = this.#look.fov;
    cam.position.set(...pano.position);
    this.#lookAt();
  }

  #lookAt(): void {
    const cam = this.#engine.cameras.perspective;
    const d = this.#look.direction();
    cam.fov = this.#look.fov;
    cam.updateProjectionMatrix();
    cam.lookAt(cam.position.x + d[0], cam.position.y + d[1], cam.position.z + d[2]);
    this.#deps.nav.yaw.set(this.#look.yaw);
    this.#deps.nav.pitch.set(this.#look.pitch);
    this.#deps.nav.fovY.set(this.#look.fov);
    this.#deps.nav.aspect.set(cam.aspect);
    this.#deps.nav.cameraPosition.set([cam.position.x, cam.position.y, cam.position.z]);
  }

  #afterEnter(pano: SummaryPanorama, format: PanoFormat): void {
    const signal = this.#currentAbort.signal;
    this.#ensureLevels(pano, format, signal);
    void this.#loadMarkers(pano, signal);
    void this.#loadPanoDepth(pano, signal);
    this.#startBackground(pano);
  }

  /** 段の目標(§5.35): 通常の表示は最上段、正距円筒の表示は画面の細かさに見合う段(§4.38)。 */
  #targetLevel(format: PanoFormat): number {
    const top = LEVEL_COUNT - 1;
    const bottom = this.#levelSizes.get(0) ?? 0;
    if (!this.#planeActive() || bottom <= 0) return top;
    this.#syncPlaneSize();
    return this.#plane.readLevel(format, this.#engine.renderer.getPixelRatio(), bottom, LEVEL_COUNT);
  }

  /**
   * 段の目標まで読む(§5.35)。中の段は目標が上がったら次の段から 1 段ずつ全区画を求め、読んでいる最中なら同じ流れが続けて進む(2 本目を始めない)。
   * 目標が最上段で中の段を貼り終えていれば、見えている区画のうちまだ求めていない区画だけ最上段を求める。目標が下がっても読んだ段は捨てない。
   */
  #ensureLevels(pano: SummaryPanorama, format: PanoFormat, signal: AbortSignal): void {
    if (signal.aborted || this.#node?.key !== pano.key || this.#middleRun === signal) return;
    const top = LEVEL_COUNT - 1;
    const target = this.#targetLevel(format);
    if (this.#middleDone < Math.min(target, top - 1)) {
      void this.#loadMiddleLevels(pano, format, signal);
      return;
    }
    if (target >= top) this.#requestTop(pano, format, signal);
  }

  /** 中の段を目標まで 1 段ずつ全区画読む(見えている区画の中心に近い順に 1 フレームに 1 区画ずつ差し替える)。 */
  async #loadMiddleLevels(pano: SummaryPanorama, format: PanoFormat, signal: AbortSignal): Promise<void> {
    const client = this.#client();
    if (client === null) return;
    this.#middleRun = signal;
    try {
      while (!signal.aborted && this.#node?.key === pano.key && this.#middleDone < Math.min(this.#targetLevel(format), LEVEL_COUNT - 2)) {
        const level = this.#middleDone + 1;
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
        const order = this.#visible(format);
        bitmaps.sort((a, b) => {
          const ia = order.indexOf(a.region);
          const ib = order.indexOf(b.region);
          return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
        });
        await this.#applyPerFrame(pano, level, bitmaps, signal);
        if (signal.aborted || this.#node?.key !== pano.key) return;
        this.#middleDone = level;
        this.#updateLevel(format);
      }
    } finally {
      if (this.#middleRun === signal) this.#middleRun = null;
    }
    this.#ensureLevels(pano, format, signal);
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
          // プレビューで差し替え中の区画へは貼らない(読んだ段としては記録し、戻すときに読み直す)。
          if (this.#previewed.has(b.region)) b.bitmap.close();
          else node.setTile(b.region, b.bitmap);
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
    // 正距円筒の表示は平面の見えている区画(§4.38)。
    if (this.#planeActive()) {
      this.#syncPlaneSize();
      return this.#plane.visibleRegions(format);
    }
    const local = rotateByQuatInverse(pano.quaternion, this.#look.direction());
    return visibleRegions(format, local, this.#look.fov, this.#engine.cameras.aspect);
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
    this.#panoMarkers = { pano, points: keys.map((k) => this.#byKey.get(k)).filter((p): p is SummaryPanorama => p !== undefined) };
    this.#showPanoMarkers();
  }

  /** 地点の深度を求めて編集の層へ渡す(§5.55)。応答までと読めない地点では渡さない(どこも裏でない)。 */
  async #loadPanoDepth(pano: SummaryPanorama, signal: AbortSignal): Promise<void> {
    const client = this.#client();
    if (client === null) return;
    let image: PanoDepthImage | null;
    try {
      image = await client.request('panoDepth', { pano: pano.key }, 'markers', { signal });
    } catch {
      return;
    }
    if (image === null || signal.aborted || this.#deps.nav.current() !== pano.key || this.#deps.nav.mode() !== 'pano') return;
    this.#setPanoDepth({ image, position: pano.position, quaternion: pano.quaternion });
  }

  #setPanoDepth(depth: PanoDepth | null): void {
    if (this.#panoDepth === depth) return;
    this.#panoDepth = depth;
    this.#editLayer?.setPanoDepth(depth);
    this.#engine.requestRender();
  }

  /** 控えを選択の階で絞ってマーカーを出し、絞った後の地点を先読みする(控えが無ければ何も出さない。§4.60)。 */
  #showPanoMarkers(): void {
    if (this.#panoMarkers === null) return;
    const { pano, points } = this.#panoMarkers;
    const shown = floorMarkerPoints(points, this.#deps.floors.selectedFloors());
    this.#showMarkers(shown, false);
    this.#engine.requestRender();
    const targets = prefetchTargets(pano.footprint, shown);
    if (targets.length > 0) this.#client()?.request('prefetch', { panos: targets }, 'prefetch').catch(() => undefined);
  }

  // ---- 見回し ----

  #onLookChanged(): void {
    this.#lookAt();
    this.#engine.requestRender();
    this.#scheduleLevelCheck();
    this.#rehover();
  }

  /** 段の目標と今の段を見直す(見回し・平面の拡大と移動・ビューの大きさの変化。最短 100 ms おきにまとめる。§5.35)。 */
  #scheduleLevelCheck(immediate = false): void {
    const pano = this.#deps.nav.current() === null ? undefined : this.#byKey.get(this.#deps.nav.current() as string);
    const format = pano === undefined ? undefined : this.#summary?.datasets[pano.dataset]?.panoramaFormat;
    if (pano === undefined || format === undefined || !isPanoFormat(format)) return;
    const panoFormat: PanoFormat = format;
    const run = (): void => {
      this.#lastTopCheck = this.#now();
      this.#updateLevel(panoFormat);
      this.#ensureLevels(pano, panoFormat, this.#currentAbort.signal);
    };
    if (immediate) {
      run();
      return;
    }
    const now = this.#now();
    if (this.#topTimer !== null) return;
    const wait = Math.max(0, RESELECT_INTERVAL_MS - (now - this.#lastTopCheck));
    this.#topTimer = setTimeout(() => {
      this.#topTimer = null;
      run();
    }, wait);
  }

  // ---- 正距円筒の表示(詳細設計 §4.39・§4.40・§5.34) ----

  /** 正距円筒の表示の間か(パノラマ表示で見せ方が正距円筒)。 */
  #planeActive(): boolean {
    return this.#deps.nav.mode() === 'pano' && this.#deps.nav.panoView() === 'equirect';
  }

  /** ViewEngine の描き方を見せ方に合わせる(正距円筒の表示の間は平面、それ以外は透視のシーン)。 */
  #syncDraw(): void {
    this.#engine.setDraw(this.#planeActive() ? this.#drawPlane : null);
  }

  /** 平面のビューの大きさを合わせる(変わったら読み値・段を見直す)。 */
  #syncPlaneSize(): void {
    if (this.#plane.setViewSize(this.#engine.width, this.#engine.height) && this.#planeActive()) {
      this.#publishReadout();
      this.#scheduleLevelCheck();
    }
  }

  /** 平面の読み値を NavigationService へ(正距円筒の表示でないときは null)。 */
  #publishReadout(): void {
    this.#deps.nav.planeReadout.set(this.#planeActive() ? this.#plane.readout() : null);
  }

  /**
   * 見せ方の切り替え(§5.34 の 1・2)。置いている途中の形とドラッグを捨て、正距円筒へは入るときの状態(倍率 1・縦は中央・中心は通常の表示の水平の向き)
   * にする。通常の表示のカメラ(向き・画角)には触らない。
   */
  setPanoView(view: PanoView): void {
    const nav = this.#deps.nav;
    if (view === this.#appliedView) return;
    this.#appliedView = view;
    this.#cancelEditPending();
    nav.panoView.set(view);
    const pano = this.#currentPano();
    if (this.#planeActive()) {
      this.#syncPlaneSize();
      this.#plane.enter(pano === null ? 0 : centerXOfYaw(this.#look.yaw, pano.quaternion));
      this.#markerHover = false;
      nav.hover.set(null);
    }
    this.#publishReadout();
    this.#syncDraw();
    this.refreshEdit();
    this.#scheduleLevelCheck(true);
  }

  /** 置いている途中の形とドラッグを捨てる(見せ方の切り替え)。 */
  #cancelEditPending(): void {
    const deps = this.#edit;
    if (deps === null) return;
    if (this.#press !== null) {
      this.#press = null;
      deps.overlay.dragEnd();
      deps.preview.setDragging(false);
      deps.cloudPreview.setDragging(false);
    }
    deps.edit.cancelPending();
  }

  /**
   * 地点に入ったときの平面の中心(§5.34 の 4〜6)。点群から・前の地点が無いときは入るときの状態、正距円筒のまま地点を移るときは
   * 前の地点で求めたサイト座標の水平の向き keptYaw を移動先の中心の経度に戻す(倍率と縦は保つ)。一覧から 2D マスクへ移るときはその中心。
   */
  #placePlane(pano: SummaryPanorama, keptYaw: number | null): void {
    const pending = this.#pendingCenter;
    this.#pendingCenter = null;
    this.#syncDraw();
    if (!this.#planeActive()) return;
    this.#syncPlaneSize();
    if (keptYaw === null) this.#plane.enter(centerXOfYaw(this.#look.yaw, pano.quaternion));
    else this.#plane.setCenterX(nearestCopy(centerXOfYaw(keptYaw, pano.quaternion), this.#plane.state.xc));
    if (pending !== null && pending.key === pano.key) this.#plane.centerOn(pending.lat, pending.lon);
    this.#publishReadout();
  }

  /** 平面の拡大・移動・ビューの大きさの変化(層は作り直さない。R が飛んだときと、下書きがあって倍率が変わったときだけ平面の編集の層を描き直す)。 */
  #onPlaneChanged(change: PlaneChange): void {
    this.#publishReadout();
    this.#engine.requestRender();
    if (change.rChanged || (change.zoomChanged && this.#edit?.edit.placing() != null)) this.#refreshPlaneEdit();
    this.#scheduleLevelCheck();
  }

  /** 通常の表示の今の向きと画角の枠(平面の座標の折れ線。z = 0)。 */
  #planeFrame(pano: SummaryPanorama): Vec3[][] {
    const frame = normalViewFrame({ yaw: this.#look.yaw, pitch: this.#look.pitch, fovY: this.#look.fov, aspect: this.#deps.nav.aspect(), quaternion: pano.quaternion });
    return [continuousPolylineToPlane(frame).map(([x, y]): Vec3 => [x, y, 0])];
  }

  // ---- 表示の切り替え(§5.12) ----

  setMode(mode: ViewMode): void {
    const nav = this.#deps.nav;
    if (mode === nav.mode() && !(mode === 'cloud' && this.#leavingCloud)) return;
    if (mode === 'pano') {
      const key = nav.lastPano() ?? firstPanorama(this.#summary?.panoramas ?? [])?.key;
      if (key === undefined || key === null) return;
      this.#prepareLeaveCloud();
      // 切り替えのボタンからは点群のカメラの向きで入る(一覧から移る途中の向きの持ち越しを当てない)。
      this.#pendingCenter = null;
      this.#movePano(key);
      return;
    }
    if (nav.mode() === 'cloud' && this.#leavingCloud) {
      // パノラマ表示へ入る途中で点群表示へ戻す: 最下段の読み込みを取り消し、控えたカメラとクロップの箱を当て直す。
      this.#leavingCloud = false;
      this.#moveAbort?.abort();
      this.#moveAbort = null;
      nav.moving.set(false);
      if (this.#savedCloud !== null) this.#nav.set(this.#savedCloud);
      this.#savedCloud = null;
      this.#engine.cameras.setOrtho(this.#deps.cloudView.projection() === 'ortho');
      this.#applyCrop();
      this.#onCloudCameraMoved(true);
      return;
    }
    // パノラマ → 点群(§5.30): カメラを置き、クロップの箱を当て、マーカーを点群表示の絞り込みで出して LOD を始める。
    this.#currentAbort.abort();
    this.#currentAbort = new AbortController();
    this.#moveAbort?.abort();
    nav.moving.set(false);
    this.#setPanoDepth(null);
    // 最初の地点へ入る前に切り替えた: 取り消した移動の代わりに、その地点を今の地点にしてカメラを置く(§5.30)。
    const entering = this.#prepareStarted ? null : this.#movingTo;
    if (entering !== null) {
      this.#setCurrent(entering);
      this.#deps.floors.follow(entering);
      this.#applyCamera(entering);
    }
    nav.mode.set('cloud');
    // 正距円筒の表示から入っても通常の表示の向きを引き継ぐ。描き方は透視へ戻す(§5.34 の 3)。
    nav.planeReadout.set(null);
    this.#syncDraw();
    const cam = this.#engine.cameras.perspective;
    cam.near = CLOUD_NEAR;
    this.#applyCloudFar();
    const view = this.#deps.cloudView;
    const saved = this.#savedCloud;
    if (saved !== null && (view.crop() !== null || view.projection() === 'ortho')) {
      this.#nav.set(saved);
    } else {
      // 今のカメラの位置に、パノラマ表示の向きと画角のまま一人称で置く。
      let next = firstPersonCamera([cam.position.x, cam.position.y, cam.position.z], this.#look.yaw, this.#look.pitch, this.#look.fov);
      if (view.projection() === 'ortho') next = switchProjection(next, 'ortho', rotationCenter(next, null, null), view.crop() !== null);
      else if (view.crop() !== null) next = { ...next, control: 'orbit', target: view.crop()!.center };
      this.#nav.set(next);
      // 新しく置いたので、前にオルソへ切り替えた時の控えは使わない。
      this.#orthoEntry = null;
    }
    this.#savedCloud = null;
    this.#applyCrop();
    if (this.#node !== null) this.#node.group.visible = false;
    this.#showCloudMarkers();
    this.#cloud.setColorMode(this.#deps.settings.colorMode());
    this.#cloud.setPointSize(this.#deps.settings.sizeMode(), this.#deps.settings.pointSize());
    this.#cloud.setPointOpacity(1 - this.#deps.settings.pointTransparency() / 100);
    this.#pushCloudLimits();
    this.#cloud.setActive(true);
    this.#engine.scene.background = null;
    this.#applyCloudBackground();
    this.#onCloudCameraMoved();
    // 最下段の後に始まるはずだった点群の準備は、取り消した移動の代わりにここで始める(§5.30)。
    if (entering !== null) this.#startBackground(entering);
    // カメラを置いた時の取り直しはパノラマ表示のマーカーに当たっている。出し直した点群表示のマーカーで取り直す(§5.30)。
    this.#rehover();
    this.#engine.requestRender();
  }

  /**
   * 点群 → パノラマ(§5.30)の下ごしらえ: 今の状態を控え、材質のクロップを外し、CropLayer を隠し、描くカメラをパースペクティブにする。
   * 箱・投影の選択(CloudViewService)はそのまま残す。点群表示でなければ何もせず false。
   */
  #prepareLeaveCloud(): boolean {
    if (this.#deps.nav.mode() !== 'cloud') return false;
    this.#savedCloud = this.#nav.camera;
    this.#nav.invalidate();
    this.#cropPress = null;
    this.#cloud.setCrop(null);
    this.#cropLayer.setVisible(false);
    this.#engine.cameras.setOrtho(false);
    this.#leavingCloud = true;
    return true;
  }

  #leaveCloud(): void {
    this.#cloud.setActive(false);
    this.#nav.invalidate();
    this.#cloud.setCrop(null);
    this.#cropLayer.setVisible(false);
    this.#engine.cameras.setOrtho(false);
  }

  /** マーカーを出し、出した地点から番号を出す地点を求め直す(絞り込みの時機はマーカーと同じ。§5.33)。 */
  #showMarkers(points: readonly SummaryPanorama[], depthTest: boolean, liftM = 0): void {
    this.#markers.show(points, depthTest, this.#deps.style.colors(), liftM);
    this.#markerPoints = points;
    this.#markerLiftM = liftM;
    this.#labelHover = null;
    this.#refreshLabels();
  }

  /** 点群表示のマーカーを、今の遮蔽の設定と浮かせる高さで出す(§4.68)。 */
  #showCloudMarkers(): void {
    this.#showMarkers(this.#cloudMarkerPoints(), this.#deps.settings.markerOcclusion() === 'occluded', CLOUD_MARKER_LIFT_M);
  }

  #clearMarkers(): void {
    this.#setPanoDepth(null);
    this.#panoMarkers = null;
    this.#markers.clear();
    this.#markerPoints = [];
    this.#labelHover = null;
    this.#refreshLabels();
  }

  /** 番号を出す地点を、出しているマーカーの地点・「#」・色・カーソルから求め直す。 */
  #refreshLabels(): void {
    const colors = this.#deps.style.colors();
    this.#labelSpots = numberedLabels(this.#markerPoints, this.#deps.style.numbered(), this.#labelHover).map((p) => ({
      text: p.name,
      color: colorOfDataset(colors, p.dataset),
      position: [p.footprint[0], p.footprint[1], p.footprint[2] + this.#markerLiftM],
    }));
  }

  /** データセットの色か「#」が変わった: マーカーを作り直さずに色だけを書き換え、番号を求め直して描き直す(§5.33)。点群の材質の色も書き換える(§5.41)。 */
  refreshStyle(): void {
    this.#markers.setColors(this.#deps.style.colors());
    this.#cloud.setDatasetColors(this.#deps.style.colors());
    this.#refreshLabels();
    this.#engine.requestRender();
  }

  /** 点群を消しているデータセットが変わった: 隠し、点群表示の間はすぐ選び直して描き直す(§5.39)。 */
  refreshCloudVisibility(): void {
    this.#cloud.setHidden(this.#deps.style.hiddenClouds());
    this.#onCloudCameraMoved(true);
    this.#sendOverlapHidden();
    this.#engine.requestRender();
  }

  /** 重なりの整理の ON / OFF が変わった(共有の uniform を書き換えて選び直す。§5.56)。 */
  refreshOverlap(): void {
    this.#cloud.setOverlapEnabled(this.#deps.overlap.enabled());
    // データセットの重みの上限が替わるので選び直す。読み込み済みの点は読み直さない。
    this.#reselect();
  }

  /** 勝者の候補から外すデータセットを読み取り側へ送る(§5.56。数えを始める前は開始の後に送る)。 */
  #sendOverlapHidden(): void {
    const client = this.#client();
    if (!this.#prepareStarted || client === null) return;
    client.request('overlapHidden', { datasets: [...this.#deps.style.hiddenClouds()] }, 'cloudNode').catch(() => undefined);
  }

  /** 重なりの整理の結果と進み具合(§5.56)。 */
  #onOverlap(message: OverlapMessage): void {
    this.#cloud.setOverlapGeneration(message.generation);
    this.#deps.overlap.progress.set(message.counting ? { percent: message.percent } : null);
    this.#engine.requestRender();
  }

  /** 点群表示のロケーションマーカー: 選択の階が null なら全地点、そうでなければその階すべての地点。クロップ中は footprint が箱の内側の地点に絞る(§4.23)。 */
  #cloudMarkerPoints(): SummaryPanorama[] {
    const points = floorMarkerPoints(this.#summary?.panoramas ?? [], this.#deps.floors.selectedFloors());
    const box = this.#deps.cloudView.crop();
    if (box === null) return points;
    const inverse = cropInverse(box);
    return points.filter((p) => cropContains(inverse, p.footprint));
  }

  /** GPU のメモリが足りない: 上限を 1 段下げて知らせを出し、選び直す(下げられなければ何もしない。§5.14)。 */
  #onGpuShort(): void {
    if (this.#deps.settings.lowerForGpu()) this.refreshCloudSettings();
  }

  /** 上限・点群の品質を CloudView へ渡す(§4.63)。 */
  #pushCloudLimits(): void {
    const { settings } = this.#deps;
    this.#cloud.setBudget(settings.budget());
    this.#cloud.setQuality({ range: settings.range(), maxDepth: settings.maxDepth(), minNodePixels: settings.minNodePixels() });
  }

  /** 透視カメラの遠平面を範囲にする(点群表示の間だけ。オルソのカメラには書かない。§4.63)。 */
  #applyCloudFar(): void {
    const cam = this.#engine.cameras.perspective;
    cam.far = Math.min(this.#deps.settings.range(), CLOUD_FAR_MAX_M);
    cam.updateProjectionMatrix();
  }

  /** 上限・点群の品質が変わった(選び直す)。 */
  refreshCloudSettings(): void {
    this.#pushCloudLimits();
    if (this.#deps.nav.mode() === 'cloud') this.#applyCloudFar();
    this.#onCloudCameraMoved(true);
    this.#engine.requestRender();
  }

  /** 点の色の選び方が変わった(共有の uniform を書き換えて描き直すだけ。§5.41)。 */
  refreshCloudColor(): void {
    this.#cloud.setColorMode(this.#deps.settings.colorMode());
    this.#engine.requestRender();
  }

  /** 点の大きさの別・固定の px が変わった(共有の uniform を書き換えて描き直すだけ。§5.14)。 */
  refreshPointSize(): void {
    this.#cloud.setPointSize(this.#deps.settings.sizeMode(), this.#deps.settings.pointSize());
    this.#engine.requestRender();
  }

  /** エッジの強調の ON / OFF が変わった(点群の根を ViewEngine へ渡す。掛かるのは点群表示の間だけ。§5.38)。 */
  refreshEdl(): void {
    // 半透明の点は深度を書かないので、深度で陰を付けるエッジの強調は掛けない。
    this.#engine.setEdl(this.#deps.settings.edl() && this.#deps.settings.pointTransparency() === 0 ? this.#cloud.root : null);
  }

  /** 点の透明度が変わった(描き直すだけ)。 */
  refreshPointOpacity(): void {
    this.#cloud.setPointOpacity(1 - this.#deps.settings.pointTransparency() / 100);
    this.refreshEdl();
    this.#engine.requestRender();
  }

  /** 点群表示の背景色が変わった: 点群表示ならクリアの色を替えて描く(パノラマ表示は変えない。ノードは選び直さない。§5.52)。 */
  refreshCloudBackground(): void {
    if (this.#deps.nav.mode() !== 'cloud') return;
    this.#applyCloudBackground();
    this.#engine.requestRender();
  }

  #applyCloudBackground(): void {
    this.#engine.renderer.setClearColor(colorNumber(this.#deps.background.cloud()));
  }

  /** マーカーの遮蔽が変わった: 点群表示なら出し直して描く(パノラマ表示は変えない。ノードは選び直さない。§5.51)。 */
  refreshMarkerOcclusion(): void {
    if (this.#deps.nav.mode() !== 'cloud') return;
    this.#showCloudMarkers();
    this.#rehover();
    this.#engine.requestRender();
  }

  /** フロアセレクタの選択の階が変わった: マーカーを出し直して描くだけで、ノードは選び直さない(点群は階で絞らない。§4.60)。 */
  refreshFloor(): void {
    if (this.#deps.nav.mode() === 'cloud') this.#showCloudMarkers();
    else this.#showPanoMarkers();
    this.#engine.requestRender();
  }

  /** カメラが動いた: 向き・位置・画角を NavigationService へ書き、LOD の選び直しを予約する(最短 100 ms おき。force はすぐ選び直す。§5.14)。 */
  #onCloudCameraMoved(force = false): void {
    if (this.#deps.nav.mode() !== 'cloud') return;
    const cam = this.#nav.camera;
    if (cam !== null) {
      this.#deps.nav.yaw.set(cam.yaw);
      this.#deps.nav.cameraPosition.set(cam.position);
      this.#deps.nav.fovY.set(cam.fov);
    }
    this.#deps.nav.aspect.set(this.#engine.cameras.aspect);
    if (force) {
      if (this.#lodTimer !== null) clearTimeout(this.#lodTimer);
      this.#lodTimer = null;
      this.#reselect();
      return;
    }
    if (this.#lodTimer !== null) return;
    const wait = Math.max(0, RESELECT_INTERVAL_MS - (this.#now() - this.#lastLod));
    this.#lodTimer = setTimeout(() => {
      this.#lodTimer = null;
      this.#reselect();
    }, wait);
  }

  #reselect(): void {
    this.#lastLod = this.#now();
    this.#cloud.update(this.#engine.camera, this.#engine.height);
    this.#engine.requestRender();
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
            this.#setCloudState(summary, dataset, 'ready');
            this.#onCloudCameraMoved(true);
          },
          (error: unknown) => {
            if (this.#summary !== summary) return;
            const e = asProtocolError(error);
            this.#cloud.markFailed(dataset);
            this.#setCloudState(summary, dataset, 'failed');
            if (e.code === APP_ERROR_CODES.WORK_DIR_UNAVAILABLE) this.#deps.settings.unavailable.set(e.code);
          },
        )
        .finally(() => {
          if (this.#summary !== summary) return;
          done++;
          this.#deps.settings.prepared.set({ done, total: order.length });
        });
    }
    // 点群の準備の要求の後に送る(準備の列で後ろに並び、画面の準備の順を変えない。§5.56)。
    this.#overlapUnwatch = client.onOverlap((message) => this.#onOverlap(message));
    client.request('overlapStart', {}, 'cloudNode').catch(() => undefined);
    if (this.#deps.style.hiddenClouds().size > 0) this.#sendOverlapHidden();
  }

  /** データセットの点群の準備の結果を書く(§4.75.8)。 */
  #setCloudState(summary: BundleSummary, dataset: number, state: 'ready' | 'failed'): void {
    const before = this.#deps.settings.cloudStates();
    this.#deps.settings.cloudStates.set({ summary, states: new Map(before?.states).set(dataset, state) });
  }

  // ---- マーカーのクリックとホバー ----

  #bindPointer(canvas: HTMLCanvasElement): void {
    let down: { x: number; y: number } | null = null;
    /** canvas の上の最後のポインタの位置(clientX・clientY。canvas を出たら null)。 */
    let last: { x: number; y: number } | null = null;
    const ndc = (e: Pick<MouseEvent, 'clientX' | 'clientY'>): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
    };
    const onDown = (e: PointerEvent): void => {
      down = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent): void => {
      // 正距円筒の表示の間はマーカーの当たりを取らない(透視のカメラで当たりを取ると見えないマーカーに当たるため。詳細設計 §4.39)。
      if (this.#planeActive()) {
        down = null;
        return;
      }
      if (down === null) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      // どのボタンでも放せば押している途中を終える(当たりの取り直しを止めたままにしない)。クリックに数えるのは左だけ。
      down = null;
      if (e.button !== 0 || moved > CLICK_SLOP_PX) return;
      const [x, y] = ndc(e);
      const key = this.#markers.pick(this.#engine.camera, x, y);
      if (key !== null) this.moveTo(key);
    };
    /** 取り消しは押している途中を終えるだけで、クリックに数えない。 */
    const onCancel = (): void => {
      down = null;
    };
    /** 位置 (clientX, clientY) でマーカーの当たりを取り、強調・吹き出し・番号の並び・カーソルを更新する。 */
    const hoverAt = (clientX: number, clientY: number): void => {
      const [x, y] = ndc({ clientX, clientY });
      const key = this.#markers.pick(this.#engine.camera, x, y);
      if (this.#markers.setHover(key)) {
        // 番号の並びを求め直す(載せた地点を最も上へ。§5.33)。
        this.#labelHover = key;
        this.#refreshLabels();
        this.#engine.requestRender();
      }
      const r = canvas.getBoundingClientRect();
      this.#deps.nav.hover.set(key === null ? null : { key, x: clientX - r.left, y: clientY - r.top });
      this.#markerHover = key !== null;
      this.#applyCursor();
    };
    const onMove = (e: PointerEvent): void => {
      last = { x: e.clientX, y: e.clientY };
      if (down !== null || this.#planeActive()) return;
      hoverAt(e.clientX, e.clientY);
    };
    const onLeave = (): void => {
      last = null;
      // canvas を出たらカーソルは載っていないので、吹き出しと強調を消す(残すと次に canvas へ戻るまで出たままになる)。
      if (this.#deps.nav.hover() === null && !this.#markerHover) return;
      if (this.#markers.setHover(null)) {
        this.#labelHover = null;
        this.#refreshLabels();
        this.#engine.requestRender();
      }
      this.#deps.nav.hover.set(null);
      this.#markerHover = false;
      this.#applyCursor();
    };
    // カメラだけが動いたとき(慣性・移動のキー・ホイール・移動の動き)は、覚えた位置で当たりを取り直す(ドラッグ中・正距円筒の表示は除く。§5.30)。
    this.#rehover = () => {
      if (last === null || down !== null || this.#planeActive()) return;
      hoverAt(last.x, last.y);
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    this.#cleanup.push(() => {
      this.#rehover = () => undefined;
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
    });
  }


  // ---- 編集(詳細設計 §4.27・§5.19。ポインタの振り分けは EditPointer、判定は renderer/edit と EditStore) ----

  /** 編集をつなぐ。描き直しは refreshEdit を呼ぶ(部品の effect から)。 */
  attachEdit(deps: EditViewDeps): void {
    this.#edit = deps;
    this.#editLayer = new EditLayer(this.#engine.scene);
    this.#editLayer.setPanoDepth(this.#panoDepth);
    this.#planeEdit = new EditLayer(this.#plane.edits);
    // 点群表示の間は、点群の深度を取ってから編集の層を描く(ボリュームの辺・面の点群の裏の判定。§5.38)。
    this.#engine.setDepthOverlay(this.#editLayer, () => this.#deps.nav.mode() === 'cloud');
    this.#overlayLayer = new OverlayLayer(this.#engine.scene, this.#plane.overlays);
    const canvas = this.#engine.renderer.domElement;
    const local = (e: PointerEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    let mods: PointerModifiers = {};
    const pointer = new EditPointer({
      tool: () => deps.edit.tool(),
      readOnly: () => deps.edit.readOnly(),
      placing: () => {
        const p = deps.edit.placing();
        return p !== null && (p.kind === 'polygon' || p.kind === 'free' || p.phase === 'armed');
      },
      hitsHandle: (x, y) => this.#pickHandle(x, y) !== null,
      hitsCrop: (x, y) => this.#pickCrop(x, y) !== null,
      crop: { down: (x, y) => this.#cropDown(x, y), move: (x, y) => this.#cropMove(x, y), up: () => this.#cropUp() },
      handle: { down: (x, y) => this.#handleDown(x, y), move: (x, y) => this.#handleMove(x, y), up: () => this.#handleUp() },
      rect: { down: (x, y) => this.#rectDown(x, y), move: (x, y) => this.#rectMove(x, y), up: (x, y, click) => this.#rectUp(x, y, click) },
      polygonClick: (x, y) => this.#polygonClick(x, y),
      selectClick: (x, y) => this.#selectClick(x, y),
      // 点群表示の視点の操作(パノラマ表示の見回しは LookControls が受ける)。
      look: {
        down: (x, y, button) => this.#nav.down(x, y, button, mods, pointer.route),
        move: (x, y) => this.#nav.move(x, y),
        up: (x, y) => this.#nav.up(x, y),
      },
    });
    // ポインタの入口は capture 段のこの 1 か所(§4.32.2)。ハンドル・矩形の道具・クロップのハンドルの左ドラッグは見回しへ渡さない。
    // canvas で押したらどの行き先でも捕まえる(外で放しても放しが canvas に届き、#bindPointer の押している途中と行き先を終えられる。§4.32.2)。
    const down = (e: PointerEvent): void => {
      canvas.setPointerCapture(e.pointerId);
      if (this.#summary === null) return;
      shift = e.shiftKey;
      mods = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey };
      const [x, y] = local(e);
      pointer.down(x, y, e.button, mods);
      const own = pointer.route === 'handle' || pointer.route === 'rect' || pointer.route === 'crop';
      if (own) e.stopImmediatePropagation();
    };
    let shift = false;
    const move = (e: PointerEvent): void => {
      shift = e.shiftKey;
      this.#editShift = shift;
      const [x, y] = local(e);
      if (pointer.route === 'handle' || pointer.route === 'rect' || pointer.route === 'crop') e.stopImmediatePropagation();
      this.#editCursor = [x, y];
      pointer.move(x, y);
      if (pointer.route === null) {
        this.#hover(x, y);
        this.#hoverCrop(x, y);
      }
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
    const dbl = (e: MouseEvent): void => {
      const [x, y] = local(e as PointerEvent);
      this.#dblclick(x, y);
    };
    canvas.addEventListener('pointerdown', down, { capture: true });
    canvas.addEventListener('pointermove', move, { capture: true });
    canvas.addEventListener('pointerup', up, { capture: true });
    canvas.addEventListener('pointercancel', up, { capture: true });
    canvas.addEventListener('dblclick', dbl);
    canvas.addEventListener('pointerleave', leave);
    // 描くたびに直前にカメラの位置へ置き、太い線の resolution を画面の大きさに合わせる。次のフレームは求めない(止まっている間は描かない。詳細設計 §4.23)。
    const unplace = this.#engine.beforeEachRender(() => {
      const c = this.#engine.camera.position;
      this.#overlayLayer?.placeAt(c.x, c.y, c.z);
      this.#editLayer?.setResolution(this.#engine.width, this.#engine.height);
      this.#editLayer?.refreshDashes();
      this.#planeEdit?.setResolution(this.#engine.width, this.#engine.height);
    });
    this.#cleanup.push(() => {
      unplace();
      canvas.removeEventListener('pointerdown', down, { capture: true });
      canvas.removeEventListener('pointermove', move, { capture: true });
      canvas.removeEventListener('pointerup', up, { capture: true });
      canvas.removeEventListener('pointercancel', up, { capture: true });
      canvas.removeEventListener('dblclick', dbl);
      canvas.removeEventListener('pointerleave', leave);
      deps.edit.setMask2dTarget(null);
      deps.valueLabel(null);
      this.#engine.setDepthOverlay(null);
      this.#editLayer?.dispose();
      this.#planeEdit?.dispose();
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
    const plane = this.#planeActive();
    if (sel.kind === 'volume') {
      // 正距円筒の表示には 3D ボリュームの辺とハンドルを置かない(詳細設計 §4.39)。
      if (plane) return { handles: [], points: [], screen: [] };
      handles = volumeHandles(sel.mask);
      points = handles.map((h) => h.position);
    } else {
      if (pano === null || panoKeyOfTarget(summary, sel.mask.target) !== pano.key) return { handles: [], points: [], screen: [] };
      handles = mask2dHandles(sel.mask);
      if (plane) {
        // 平面の写し: 輪郭と同じ写しに置き(外接の中点を寄せた輪郭の中心に最も近い写し)、画面の位置は窓の中で最も近い写し(§4.40)。
        const outline = latLonPolylineToPlane(outlineMask2d(sel.mask).flat());
        const xs = outline.map((p) => p[0]);
        const cx = xs.length === 0 ? 0 : (Math.min(...xs) + Math.max(...xs)) / 2;
        points = handles.map((h): Vec3 => [nearestCopy(-h.position[1], cx), h.position[0], 0]);
        const screen: ScreenHandle[] = [];
        for (const h of handles) {
          const s = this.#plane.screen(h.position[0], h.position[1]);
          if (s !== null) screen.push({ maskId: sel.mask.id, handle: h.handle, x: s[0], y: s[1] });
        }
        return { handles, points, screen };
      }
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
    // 点群表示はカメラの状態から求める(オルソは光線が平行で、起点がカメラの位置でない。§4.32)。
    const cloud = this.#deps.nav.mode() === 'cloud' ? this.#nav.camera : null;
    if (cloud !== null) return screenRay(cloud, x, y, this.#engine.width, this.#engine.height);
    const cam = this.#engine.cameras.perspective;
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

  /** 画面の px の視線を、ボリュームの局所座標へ直したもの(水平はサイト座標のまま。§4.57)。 */
  #localRay(x: number, y: number, volume: Volume): { readonly origin: Vec3; readonly dir: Vec3 } {
    const { origin, dir } = this.#ray(x, y);
    const frame = frameOf(volume);
    return { origin: toLocal(frame, origin), dir: dirToLocal(frame, dir) };
  }

  /** 視線とボリュームの局所座標の面 w の交点の (u, v)(水平は水平面 z との交点の xy。交わらなければ null。§5.45)。 */
  #onFace(x: number, y: number, volume: Volume, w: number): Point2 | null {
    const { origin, dir } = this.#localRay(x, y, volume);
    if (Math.abs(dir[2]) < 1e-9) return null;
    const t = (w - origin[2]) / dir[2];
    return t <= 0 ? null : [origin[0] + dir[0] * t, origin[1] + dir[1] * t];
  }

  /** 2D マスクの経度の持ち方(写しの口。通常の表示は短い方の弧、正距円筒の表示は続けて読む。§2.18・§4.40)。 */
  #lonMode(): LonMode {
    return this.#planeActive() ? 'continuous' : 'short';
  }

  /** [緯度, 経度] の画面の位置(写しの口。通常の表示は今の視線と maskPoint の写し、正距円筒の表示は平面の写し)。 */
  #maskScreen(p: Point2): readonly [number, number] | null {
    return this.#planeActive() ? this.#plane.screen(p[0], p[1]) : this.#project(this.#placingPoint(p, false, 0));
  }

  /**
   * 画面の px の [緯度, 経度](今の地点の cam_head の局所。写しの口)。通常の表示は視線から、正距円筒の表示は平面の上の位置をそのまま読み、
   * 経度を続けた値で返す(窓の外は null)。
   */
  #latLon(x: number, y: number): Point2 | null {
    const pano = this.#currentPano();
    if (pano === null) return null;
    if (this.#planeActive()) return this.#plane.latLon(x, y);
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
      if (this.#planeActive()) return null;
      // 本体の当たり: 押す面(水平は底面、垂直は手前の面)と局所座標の視線の交点が形の中か(§5.45)。
      const p = this.#onFace(x, y, sel.mask, faceW(sel.mask));
      if (p !== null && pointInPolygon(footprintOf(sel.mask), p[0], p[1])) body = sel.mask.id;
    } else {
      const ll = this.#latLon(x, y);
      try {
        if (ll !== null && mask2dContains(normalizeMask2d(sel.mask), ll[0], foldLon(ll[1]))) body = sel.mask.id;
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
    // 高さのハンドルは押した位置を使わない(局所座標の w の直線の上で決める)。上面のハンドルは水平線より上にあり、底面の水平面と交わらないことがある。
    // 垂直の回転は回転のハンドルの高さの水平面との交点(サイト座標)、ほかは押す面との交点(局所座標。§5.45)。
    let start: Point2 | null;
    if (sel.kind !== 'volume') start = this.#latLon(x, y);
    else if (!needsPressPoint(handle)) start = heightAxis(sel.mask);
    else if (verticalRotate(sel.mask, handle)) start = this.#onPlane(x, y, rotateHandleOf(sel.mask)?.[2] ?? 0);
    else start = this.#onFace(x, y, sel.mask, faceW(sel.mask));
    if (start === null || !deps.edit.beginDrag(sel.mask.id, handle)) return;
    this.#press = { start, handle, screenY: y, startZ: handle.kind === 'height' && sel.kind === 'volume' ? (handle.which === 'top' ? sel.mask.zTop : sel.mask.zBottom) : 0 };
    deps.preview.setDragging(true);
    deps.cloudPreview.setDragging(true);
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
      if (ll !== null) {
        // 続けて読む経度で隣の頂点との経度の差が 180° 以上になる頂点・中点のドラッグは拒み、知らせの行に理由を出す(§4.40)。
        if (dragLonSpanTooWide(original as Mask2d, press.handle, press.start, ll, this.#lonMode())) {
          deps.edit.reject('lonSpan');
          return;
        }
        next = dragMask2d(original as Mask2d, press.handle, press.start, ll, this.#lonMode());
      }
    } else {
      const volume = original as Volume;
      if (press.handle.kind === 'height') {
        // 厚み・高さは局所座標の視線で w の直線の最近点(視線が軸に近ければ画面の上下の移動量。§5.45)。
        const { origin, dir } = this.#localRay(x, y, volume);
        const center = heightAxis(volume);
        const site = fromLocal(frameOf(volume), [center[0], center[1], press.startZ]);
        next =
          dragHeight(volume, press.handle.which, center, origin, dir) ??
          heightFromScreen(volume, press.handle.which, press.startZ, y - press.screenY, this.#metersPerPx([site[0], site[1]], site[2]));
      } else if (verticalRotate(volume, press.handle)) {
        const p = this.#onPlane(x, y, rotateHandleOf(volume)?.[2] ?? 0);
        if (p !== null) next = rotateVerticalVolume({ volume, start: press.start, current: p, shift: this.#editShift });
      } else {
        const p = this.#onFace(x, y, volume, faceW(volume));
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
    deps.cloudPreview.setDragging(false);
    this.refreshEdit();
  }

  /** 画面の 1 px あたりの高さ(点の深さでの縦の画角から)。 */
  #metersPerPx(xy: Point2, z: number): number {
    // 点群表示は metersPerPx の 1 か所から引く(オルソは奥行きによらない。§4.32)。
    const cloud = this.#deps.nav.mode() === 'cloud' ? this.#nav.camera : null;
    const cam = this.#engine.cameras.perspective;
    const dist = cam.position.distanceTo(new Vector3(xy[0], xy[1], z));
    if (cloud !== null) return cloudMetersPerPx(cloud, dist, this.#engine.height);
    return (2 * dist * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(1, this.#engine.height);
  }

  /** 矩形の押す: 下書きが無ければ始め、1 つ目の角を置いた後(armed)なら対角を追うだけ(始め直さない)。 */
  #rectDown(x: number, y: number): void {
    const deps = this.#edit;
    if (deps === null) return;
    const kind = deps.edit.placing()?.kind;
    // 自由は離した位置で点を取る(§5.54)。押した時点では下書きを作らない。
    if (kind === 'rect' || kind === 'vertical' || kind === 'free') {
      this.#rectMove(x, y);
      return;
    }
    if (deps.edit.tool() === 'volumeFree') return;
    if (deps.edit.tool() === 'volumeVertical') {
      // 垂直のボリューム: 押した位置の点群の点で始める(点が無ければ始めない。§5.44)。
      const point = this.#floorPoint(x, y);
      if (point === null) deps.edit.reject('noPoint');
      else deps.edit.beginVertical(point);
      this.refreshEdit();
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
      if (ll !== null) deps.edit.beginRect('mask2d', ll, 0, this.#lonMode());
    }
    this.refreshEdit();
  }

  #rectMove(x: number, y: number): void {
    const deps = this.#edit;
    const p = deps?.edit.placing();
    if (deps !== null && p?.kind === 'vertical') {
      deps.edit.moveVertical(this.#floorPoint(x, y));
      this.refreshEdit();
      return;
    }
    if (deps !== null && p?.kind === 'free') {
      deps.edit.moveFree(this.#floorPoint(x, y));
      this.refreshEdit();
      return;
    }
    if (deps === null || p?.kind !== 'rect') return;
    const current = p.target === 'volume' ? this.#onPlane(x, y, p.floorZ) : this.#latLon(x, y);
    if (current !== null) deps.edit.moveRect(current);
    this.refreshEdit();
  }

  /** 矩形の離す: 離した位置(平面の座標へ直せなければ null)とクリックだったかで、置くか 1 つ目の角を置いて待つ(詳細設計 §2.11)。 */
  #rectUp(x: number, y: number, click: boolean): void {
    const deps = this.#edit;
    const p = deps?.edit.placing();
    if (deps !== null && deps.edit.tool() === 'volumeFree') {
      // 離した位置の点とカメラの位置で、段階を進めるか置く(§5.54)。
      deps.edit.clickFree(this.#floorPoint(x, y), this.#cameraPosition());
      this.refreshEdit();
      return;
    }
    if (deps !== null && p?.kind === 'vertical') {
      // 離した位置の点とカメラの位置で置くか待つ(手前の側はカメラの位置で決める。§5.44)。
      deps.edit.releaseVertical(this.#floorPoint(x, y), click, this.#cameraPosition());
      this.refreshEdit();
      return;
    }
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
    if (p?.kind === 'rect' || p?.kind === 'vertical' || p?.kind === 'free') this.#rectMove(x, y);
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
    const firstScreen = first === undefined ? null : volume ? this.#project(this.#placingPoint(first, volume, floorZ)) : this.#maskScreen(first);
    const pxToFirst = firstScreen === null ? Number.POSITIVE_INFINITY : Math.hypot(firstScreen[0] - x, firstScreen[1] - y);
    deps.edit.clickPolygon(volume ? 'volume' : 'mask2d', point, pxToFirst, floorZ, this.#lonMode());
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
          if (mask2dContains(normalizeMask2d(m), ll[0], foldLon(ll[1]))) {
            deps.edit.select(m.id);
            this.refreshEdit();
            return;
          }
        } catch {
          // 正規化できない形は選べない。
        }
      }
    }
    // 正距円筒の表示は今の地点の 2D マスクだけを当て、当たらなければ選択を外す(ボリュームは一覧から選ぶ。§4.40)。
    if (this.#planeActive()) {
      deps.edit.select(null);
      this.refreshEdit();
      return;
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
    if (this.#pickPoint !== null) return this.#pickPoint(x, y);
    return pickFloorPoint(this.#cloud.pickNodes(), this.#engine.camera, [x, y], this.#engine.width, this.#engine.height);
  }

  /**
   * 置いている途中の図形(詳細設計 §5.19 の 5)。placement の図形を、3D は床の高さへ、2D は splitEdge で細分して maskPoint で持ち上げる
   * (置き終えた輪郭と同じ線にするため)。カーソルが平面の座標に直せないときは、多角形の仮の辺・戻る辺を描かない。
   */
  #draftScene(): DraftScene | null {
    const placing = this.#edit?.edit.placing() ?? null;
    if (placing === null) return null;
    if (placing.kind === 'vertical') {
      // 垂直の矩形: カーソルの下の点で面を求めた 4 隅(サイト座標。§5.44)。
      const c = this.#editCursor;
      return verticalDraftFigure(placing, c === null ? null : this.#floorPoint(c[0], c[1]), this.#cameraPosition());
    }
    if (placing.kind === 'free') {
      // 自由: カーソルの下の点までの線、または面の上の矩形(サイト座標。§5.54)。
      const c = this.#editCursor;
      return freeDraftFigure(placing, c === null ? null : this.#floorPoint(c[0], c[1]), this.#cameraPosition());
    }
    const volume = placing.kind === 'rect' ? placing.target === 'volume' : placing.draft.kind === 'volume';
    const z = placing.kind === 'rect' ? placing.floorZ : placing.draft.floorZ;
    if (!volume && this.#currentPano() === null) return null;
    const c = this.#editCursor;
    const cursor = c === null ? null : volume ? this.#onPlane(c[0], c[1], z) : this.#latLon(c[0], c[1]);
    let pxToFirst = Number.POSITIVE_INFINITY;
    if (placing.kind === 'polygon' && c !== null) {
      const first = placing.draft.points[0];
      const s = first === undefined ? null : volume ? this.#project(this.#placingPoint(first, volume, z)) : this.#maskScreen(first);
      if (s !== null) pxToFirst = Math.hypot(s[0] - c[0], s[1] - c[1]);
    }
    const figure = draftFigure(placing, cursor, pxToFirst);
    if (!volume && this.#planeActive()) {
      // 平面の写し: 続けた経度のまま X = −経度・Y = 緯度にし、図形全体の外接の X の中点を [−180, 180) へ寄せる(辺は平面の上の直線。§2.18)。
      const all = [...figure.points, ...figure.solid.flat(), ...figure.dashed.flat()].map((p) => -p[1]);
      const k = all.length === 0 ? 0 : centerShift(Math.min(...all), Math.max(...all));
      const toPlane = (p: Point2): Vec3 => [-p[1] + k, p[0], 0];
      return {
        points: figure.points.map(toPlane),
        closable: figure.closable === null ? null : toPlane(figure.closable),
        solid: figure.solid.map((seg) => seg.map(toPlane)),
        dashed: figure.dashed.map((seg) => seg.map(toPlane)),
        invalid: figure.invalid,
      };
    }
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

  /** 点群表示のカメラの位置(垂直の面の手前の側を決める。無ければ今のカメラの位置)。 */
  #cameraPosition(): Vec3 {
    const cloud = this.#nav.camera;
    if (cloud !== null) return cloud.position;
    const p = this.#engine.cameras.perspective.position;
    return [p.x, p.y, p.z];
  }

  /**
   * 回転の案内の円: ボリュームの中心を通る鉛直線を軸に、回転のハンドルを通る水平の円(水平は矩形だけ)。垂直は形の中心(w = 0)のサイト座標を
   * 中心に、回転のハンドルまでの水平の距離を半径にする(§4.58)。
   */
  #rotateGuide(volume: Volume): { readonly center: Vec3; readonly radius: number } | null {
    if (volumeOrientation(volume) === 'vertical') {
      const h = rotateHandleOf(volume);
      if (h === null) return null;
      const [cx, cy] = verticalCenterXY(volume);
      return { center: [cx, cy, h[2]], radius: Math.hypot(h[0] - cx, h[1] - cy) };
    }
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

  /** 今の地点の 2D マスク(ドラッグの下書きを入れたもの)。 */
  #currentMasks(): Mask2d[] {
    const deps = this.#edit;
    const pano = this.#currentPano();
    const summary = this.#summary;
    if (deps === null || pano === null || summary === null) return [];
    const drag = deps.edit.drag();
    return (deps.edit.value()?.masks2d ?? []).filter((m) => panoKeyOfTarget(summary, m.target) === pano.key).map((m) => (drag !== null && drag.id === m.id ? (drag.current as Mask2d) : m));
  }

  /** 何も描かない編集の層の状態。 */
  #emptyEditState(): EditSceneState {
    return { mode: this.#deps.nav.mode(), volumes: [], selectedId: null, invalidId: null, hoverId: null, masks2d: [], pano: null, handles: [], draft: null, guide: null, outlinesOnly: false, worldPerPx: () => 0 };
  }

  /**
   * 平面の編集の層を描き直す(2D マスクの輪郭・枠・置いている途中の形・ハンドル。§4.39)。平面の拡大・移動ではこれだけを呼び、重ね表示の層は作り直さない。
   */
  #refreshPlaneEdit(): void {
    const deps = this.#edit;
    const layer = this.#planeEdit;
    if (deps === null || layer === null) return;
    const pano = this.#currentPano();
    if (!this.#planeActive() || pano === null) {
      layer.update(this.#emptyEditState());
      return;
    }
    const drag = deps.edit.drag();
    const { handles, points } = this.#screenHandles();
    layer.update({
      mode: 'pano',
      plane: true,
      volumes: [],
      selectedId: deps.edit.selection()?.id ?? null,
      invalidId: drag !== null && deps.edit.dragInvalid() ? drag.id : null,
      hoverId: deps.hoverId(),
      masks2d: this.#currentMasks(),
      pano: { position: pano.position, quaternion: pano.quaternion },
      handles: handles.map((h, i) => ({ handle: h.handle, position: points[i] as Vec3 })),
      draft: this.#draftScene(),
      guide: null,
      outlinesOnly: deps.edit.preview(),
      worldPerPx: () => 1 / this.#plane.scale,
      liftOutline: (edges) => [latLonPolylineToPlane(edges.flat()).map(([x, y]): Vec3 => [x, y, 0])],
      frame: this.#planeFrame(pano),
    });
    this.#engine.requestRender();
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
    const masks = this.#currentMasks();
    const sel = this.#selectedMask();
    const plane = this.#planeActive();
    this.#editLayer.setPanoTolerance(resolveExportSettings(value?.export ?? {}).occlusion.toleranceM);
    // 正距円筒の表示の間は透視のシーンを描かないので、透視の編集の層は空にし、平面の編集の層へ描く(§4.39)。
    if (plane) this.#editLayer.update(this.#emptyEditState());
    else {
      const { handles, points } = this.#screenHandles();
      this.#editLayer.update({
        mode,
        volumes,
        selectedId: deps.edit.selection()?.id ?? null,
        invalidId: drag !== null && deps.edit.dragInvalid() ? drag.id : null,
        hoverId: deps.hoverId(),
        masks2d: masks,
        pano: pano === null ? null : { position: pano.position, quaternion: pano.quaternion },
        handles: handles.map((h, i) => (h.axis === undefined ? { handle: h.handle, position: points[i] as Vec3 } : { handle: h.handle, position: points[i] as Vec3, axis: h.axis })),
        draft: this.#draftScene(),
        guide: sel?.kind === 'volume' && this.#rotateActive() ? this.#rotateGuide(sel.mask) : null,
        screenAngle: (position, axis) => {
          // 厚みの矢印の向き: ハンドルの位置と法線の向きへ 1 m 進めた点の画面の位置から(§4.58)。
          const a = this.#project(position);
          const b = this.#project([position[0] + axis[0], position[1] + axis[1], position[2] + axis[2]]);
          return a === null || b === null ? null : axisScreenAngle(a, b);
        },
        outlinesOnly: preview && mode === 'pano',
        worldPerPx: (p) => this.#metersPerPx([p[0], p[1]], p[2]),
      });
    }
    this.#refreshPlaneEdit();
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
   * 最上段を読んでいない区画は、貼っていた段の最大を読み直して外す。差し替え中の区画は段の読み込みが上書きせず、
   * 読み直しが届いた時にその区画がまた差し替えられているか、より上の段を貼っていれば捨てる(§5.35)。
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
      this.#previewed.delete(region);
      if (node === null || client === null || region < 0 || level < 0) return;
      const key = node.key;
      void client
        .request('panoLevel', { pano: key, level, regions: [region] }, 'current', { signal: this.#currentAbort.signal })
        .then((tiles) => decodeTiles(tiles))
        .then((bitmaps) => {
          for (const b of bitmaps) {
            // 届く前にまた差し替えられた区画と、より上の段を貼った区画(remove のあとに最上段が届いた)には貼らない(下の段へ戻さない)。
            if (this.#node?.key === key && !this.#previewed.has(b.region) && this.#tiles.levelOf(b.region) <= level) this.#node.setTile(b.region, b.bitmap);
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
        this.#previewed.add(region);
        this.#node.setTile(region, image as ImageBitmap);
        this.#engine.requestRender();
      },
      restore: (index) => reload(index, top),
      hasOriginal: (index) => this.#tiles.levelOf(regionOf(index)) >= top,
      remove: (index) => reload(index, this.#tiles.levelOf(regionOf(index))),
    };
  }

  /** 点群のプレビューの判定を当てる口(CloudPreviewService が使う。§4.52・§4.53)。 */
  cloudPreviewSink(): CloudPreviewSink {
    return {
      apply: (judge) => {
        this.#cloud.setCloudPreview(judge);
        this.#engine.requestRender();
      },
    };
  }

  /** 点の強調を作り直す(選択中のボリュームの中の点)。 */
  refreshHighlight(request: Parameters<CloudView['highlight']>[0]): void {
    this.#cloud.highlight(request);
    this.#engine.requestRender();
  }

  /**
   * 点群マスクの画像を 1 回描く(機能設計 §2.33.3・詳細設計 §4.74.3)。ビューのカメラと表示は動かさない。
   * 点群表示でない・読み込みの途中・点群のプレビューの間は null。戻り値は RGBA で、行は上から。
   */
  renderVolumeThumb(volume: Volume, size: number): Uint8ClampedArray | null {
    const cam = this.#nav.camera;
    if (this.#deps.nav.mode() !== 'cloud' || this.#leavingCloud || cam === null || !this.#cloud.settled || this.#cloud.previewActive) return null;
    const fit = volumeCamera(volume, volumeFacing(volume) ?? thumbDirection(cam.yaw), cam.fov, 1);
    const camera = new PerspectiveCamera(cam.fov, 1, thumbNear(lengthVec(subVec(fit.target, fit.position)), cam.fov), CLOUD_FAR_MAX_M);
    camera.up.set(0, 0, 1);
    camera.position.set(...fit.position);
    camera.lookAt(...fit.target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const engine = this.#engine;
    let pixels: Uint8ClampedArray | null = null;
    this.#cloud.withPlainNodes(() => {
      this.#cloud.syncView(camera, size, 1);
      pixels = drawThumbPixels(engine.renderer, this.#cloud.root, camera, size);
    });
    this.#cloud.syncView(engine.camera, engine.height, engine.renderer.getPixelRatio());
    return pixels;
  }

  /** 一覧からボリュームへ移る: 点群表示で、水平は今の向きを保ち、垂直は手前から面に正対する向きで、全体を画面の 6 割に収める(§4.26・§4.59)。 */
  focusVolume(volume: Volume): void {
    if (this.#deps.nav.mode() !== 'cloud') this.setMode('cloud');
    const cam = this.#nav.camera;
    if (cam === null) return;
    // 一人称のカメラのまま、向き(垂直は volumeFacing、水平は今の方位)でボリュームの中心を画面の中央に見る位置へ 0.5 秒で移る(全体が画面に入る距離)。
    // オルソは中心を移して範囲を合わせる。
    const fit = volumeCamera(volume, volumeFacing(volume) ?? viewDirection(cam), cam.fov, this.#engine.cameras.aspect);
    const distance = lengthVec(subVec(fit.target, fit.position));
    this.#nav.flyTo({
      ...cam,
      position: fit.position,
      target: fit.target,
      orthoHeight: cam.projection === 'ortho' ? 2 * distance * Math.tan((cam.fov * Math.PI) / 360) : cam.orthoHeight,
    });
  }

  /** 写るパノラマへ移り、ボリュームの中心の方向を向く(機能設計 §2.23)。 */
  lookAtVolume(key: string, volume: Volume): void {
    const pano = this.#byKey.get(key);
    if (pano === undefined) return;
    const fit = volumeCamera(volume, [1, 0, 0], this.#look.fov, this.#engine.cameras.aspect);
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
      // 正距円筒の表示なら平面の中心もマスクの中心へ(倍率は保ち、縦は挟み、X は今の中心に最も近い写し。§5.34 の 6)。
      if (this.#planeActive()) {
        this.#plane.centerOn(lat, lon);
        this.#publishReadout();
        this.#scheduleLevelCheck();
        this.refreshEdit();
      }
      this.#engine.requestRender();
    } else if (this.#deps.nav.mode() === 'cloud') {
      // 点群表示からは(今の地点でも)その地点のパノラマ表示へ入る(機能設計 §2.22・§2.23)。点群のカメラの向きでなく、上で決めた向きで入る。
      const target = this.#byKey.get(key);
      if (target === undefined || !target.hasNvr || !this.#prepareLeaveCloud()) return;
      this.#pendingCenter = { key, lat, lon };
      this.#movePano(key);
    } else {
      // 別の地点なら、中心を移動先の #enter まで持ち越して地点の移動の合わせ直しの代わりに当てる。
      this.#pendingCenter = { key, lat, lon };
      this.moveTo(key);
    }
  }

  // ---- 点群表示の投影・向きのボタン・回り込み・クロップ・矢印キー・ダブルクリック(詳細設計 §4.33〜§4.35・§5.31) ----

  /** 画面の中央に当たる点(点群表示。§4.35)。 */
  #centerPoint(): Vec3 | null {
    return this.#floorPoint(this.#engine.width / 2, this.#engine.height / 2);
  }

  /** 回転の中心 C(§4.33)。 */
  #rotationCenter(cam: CloudCamera): Vec3 {
    const box = this.#deps.cloudView.crop();
    return rotationCenter(cam, box?.center ?? null, box === null ? this.#centerPoint() : null);
  }

  /**
   * 投影を切り替える(§5.31 の 1)。中心と画面に入る範囲を保ち、描くカメラを替え、LOD をすぐ選び直す。
   * パースペクティブへ戻すときは、オルソの間に動かしていなければ切り替える前のカメラへ戻す(backToPerspective)。
   */
  setProjection(projection: CloudProjection): void {
    const cam = this.#nav.camera;
    if (this.#deps.nav.mode() !== 'cloud' || cam === null || cam.projection === projection || this.#deps.cloudView.orbitRow() !== null) return;
    const box = this.#deps.cloudView.crop();
    const next = projection === 'ortho' ? switchProjection(cam, 'ortho', this.#rotationCenter(cam), box !== null) : backToPerspective(cam, this.#orthoEntry, box);
    this.#deps.cloudView.projection.set(projection);
    this.#nav.set(next);
    const placed = this.#nav.camera;
    this.#orthoEntry = projection === 'ortho' && placed !== null ? { perspective: cam, ortho: placed, box } : null;
    this.#engine.cameras.setOrtho(projection === 'ortho');
    this.#onCloudCameraMoved(true);
  }

  /** 向きのボタン(§5.31 の 2)。慣性と移動の動きを止めて当て、サイド・バードなら回り込みの行を開く。 */
  orient(button: OrientButton): void {
    const cam = this.#nav.camera;
    if (this.#deps.nav.mode() !== 'cloud' || cam === null || this.#deps.cloudView.orbitRow() !== null) return;
    this.#nav.stop();
    const center = this.#rotationCenter(cam);
    const { yaw, pitch } = orientButton(cam, button);
    const distance = placeDistance(cam, center);
    const next = placeAround(cam, center, yaw, pitch);
    this.#nav.set(next);
    if (button === 'side' || button === 'bird') this.#deps.cloudView.orbitRow.set({ center, distance, lon0: next.yaw, pitch, button, angle: 0 });
  }

  /** 回り込みの行のスライダの値(§5.31 の 3。入力のたびに同期で当てる)。 */
  orbitRowInput(angle: number): void {
    const row = this.#deps.cloudView.orbitRow();
    const cam = this.#nav.camera;
    if (row === null || cam === null) return;
    const theta = Math.max(-180, Math.min(180, Math.round(angle)));
    this.#deps.cloudView.orbitRow.set({ ...row, angle: theta });
    this.#nav.set(orbitRowApply(cam, row, theta));
  }

  /** 回り込みの行を閉じる([OK(確定)]・Esc。今の向きのまま)。 */
  closeOrbitRow(): void {
    this.#deps.cloudView.orbitRow.set(null);
  }

  /** クロップの出し入れ(§5.31 の 4)。出すときは視線の 2 m 先に箱を作ってオービットにし、消すときはオルソでなければ一人称へ戻す。 */
  toggleCrop(): void {
    const cam = this.#nav.camera;
    const view = this.#deps.cloudView;
    if (this.#deps.nav.mode() !== 'cloud' || cam === null || view.orbitRow() !== null) return;
    this.#nav.stop();
    this.#cropPress = null;
    this.#cropHover = null;
    if (view.crop() === null) {
      const box = initialCropBox(cam);
      view.crop.set(box);
      this.#nav.set({ ...cam, control: 'orbit', target: box.center });
    } else {
      view.crop.set(null);
      this.#nav.set(cam.projection === 'ortho' ? cam : { ...cam, control: 'firstPerson' });
    }
    this.#applyCrop();
    this.#showCloudMarkers();
    this.#onCloudCameraMoved(true);
  }

  /** クロップの箱を材質と CropLayer へ当てる(箱が無ければ外す)。 */
  #applyCrop(): void {
    const box = this.#deps.cloudView.crop();
    this.#cloud.setCrop(box);
    this.#cropLayer.setVisible(box !== null);
    this.#placeCropLayer();
    this.#engine.requestRender();
  }

  /** 箱の中心からカメラの方への向き(オルソは視線の逆)。 */
  #eye(box: CropBox, cam: CloudCamera): Vec3 {
    if (cam.projection === 'ortho') {
      const d = viewDirection(cam);
      return [-d[0], -d[1], -d[2]];
    }
    return subVec(cam.position, box.center);
  }

  #cropHandlesNow(): ReturnType<typeof cropHandles> {
    const box = this.#deps.cloudView.crop();
    const cam = this.#nav.camera;
    if (box === null || cam === null) return [];
    const mpp = cloudMetersPerPx(cam, Math.max(1e-6, lengthVec(subVec(box.center, cam.position))), this.#engine.height);
    return cropHandles(box, this.#eye(box, cam), ARC_RADIUS_PX * mpp);
  }

  /** CropLayer を今のカメラに合わせて置き直す(描くたびの直前)。 */
  #placeCropLayer(): void {
    const box = this.#deps.cloudView.crop();
    const cam = this.#nav.camera;
    if (box === null || cam === null || this.#deps.nav.mode() !== 'cloud') return;
    const persp = this.#engine.camera;
    this.#cropLayer.update({
      box,
      handles: this.#cropHandlesNow(),
      hover: this.#cropHover,
      metersPerPx: (p) => cloudMetersPerPx(cam, Math.max(1e-6, lengthVec(subVec(p, cam.position))), this.#engine.height),
      facing: persp.quaternion,
    });
  }

  /** 押した位置のクロップのハンドル(点群表示で箱のあるとき)。 */
  #pickCrop(x: number, y: number): CropHandle | null {
    if (this.#deps.nav.mode() !== 'cloud' || this.#deps.cloudView.crop() === null) return null;
    return pickCropHandle(projectCropHandles(this.#cropHandlesNow(), (p) => this.#project(p)), [x, y]);
  }

  #hoverCrop(x: number, y: number): void {
    const hover = this.#pickCrop(x, y);
    const same = JSON.stringify(hover) === JSON.stringify(this.#cropHover);
    this.#cropHover = hover;
    if (!same) this.#engine.requestRender();
  }

  #cropDown(x: number, y: number): void {
    const box = this.#deps.cloudView.crop();
    const handle = this.#pickCrop(x, y);
    if (box === null || handle === null) return;
    this.#nav.stop();
    this.#cropPress = { box, handle, startRay: this.#ray(x, y), startPx: [x, y] };
    this.#cropHover = handle;
  }

  /** 箱のドラッグ(§5.31 の 5): 動きのたびに CloudViewService・材質の uniform・CropLayer を書き、LOD とマーカーは最短 100 ms おき。 */
  #cropMove(x: number, y: number): void {
    const press = this.#cropPress;
    const cam = this.#nav.camera;
    if (press === null || cam === null) return;
    const center = this.#project(press.box.center) ?? [this.#engine.width / 2, this.#engine.height / 2];
    const box = dragCropBox(press.box, press.handle, { startRay: press.startRay, ray: this.#ray(x, y), startPx: press.startPx, px: [x, y], centerPx: center, eye: this.#eye(press.box, cam) });
    this.#deps.cloudView.crop.set(box);
    this.#cloud.setCrop(box);
    this.#placeCropLayer();
    this.#engine.requestRender();
    this.#onCloudCameraMoved();
    const now = this.#now();
    if (now - this.#lastCropMarkers >= RESELECT_INTERVAL_MS) {
      this.#lastCropMarkers = now;
      this.#showCloudMarkers();
    }
  }

  #cropUp(): void {
    if (this.#cropPress === null) return;
    this.#cropPress = null;
    this.#showCloudMarkers();
    this.#onCloudCameraMoved(true);
  }

  /** 矢印キー: 移れる地点(階名を選んでいればその名の階すべて)から隣を求めて点群表示のまま飛ぶ(§4.35)。 */
  #arrow(code: ArrowKey): void {
    const cam = this.#nav.camera;
    if (cam === null || !isArrowKey(code)) return;
    const candidates = floorMarkerPoints(this.#summary?.panoramas ?? [], this.#deps.floors.selectedFloors());
    const next = arrowNeighbor(cam.position, cam.yaw, code, candidates);
    if (next !== null) this.moveTo(next.key);
  }

  /** ダブルクリックの振り分け(§4.35)。置く道具の間は道具の操作だけ、点群表示でない・マーカーの上・点が無いときは何もしない。 */
  #dblclick(x: number, y: number): void {
    const edit = this.#edit;
    const tool = edit?.edit.tool() ?? 'select';
    if (edit !== null && tool !== 'select') {
      if (edit.edit.closePolygon() !== null) this.refreshEdit();
      return;
    }
    if (this.#deps.nav.mode() !== 'cloud' || this.#markerHover || this.#summary === null) return;
    const point = this.#floorPoint(x, y);
    if (point === null) return;
    const target = dblclickTarget(point, this.#summary.floors, this.#summary.panoramas, this.#deps.floors.selectedFloors());
    if (target !== null) this.moveTo(target.key);
    else this.#nav.flyToPoint(point);
  }

  #abortAll(): void {
    this.#moveAbort?.abort();
    this.#moveAbort = null;
    this.#currentAbort.abort();
    this.#currentAbort = new AbortController();
  }

  dispose(): void {
    this.#overlapUnwatch?.();
    this.#overlapUnwatch = null;
    this.#abortAll();
    for (const c of this.#cleanup) c();
    this.#nav.invalidate();
    this.#cropLayer.dispose();
    this.#node?.dispose();
    this.#clearMarkers();
    this.#cloud.reset();
  }
}
