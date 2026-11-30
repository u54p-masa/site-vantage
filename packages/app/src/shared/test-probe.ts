// 試験の口のレンダラの側(詳細設計 §3.4)。--test-hooks のビルドでだけ置き、メインの memoryBudget が executeJavaScript で読む。
import type { DollhouseService } from '../renderer/services/dollhouse.service.ts';
import type { CloudNavigator } from '../renderer/view/cloud-navigator.ts';
import type { CloudView } from '../renderer/view/cloud-view.ts';
import { countBackfacing } from '../renderer/view/dollhouse-cull.ts';
import { cropHandleId, type PlacedCropHandle } from '../renderer/view/crop-box.ts';
import type { CropController } from '../renderer/view/crop-controller.ts';
import { isHideFillMode, type HideFillMode } from './bridge-api.ts';
import type { CropBox } from './crop.ts';
import { MASK_SERVICE_STATES, type MaskServiceState } from './mask-service-api.ts';
import { isOverlapState, type OverlapState } from './overlap-api.ts';
import type { MeasureController } from '../renderer/view/measure-controller.ts';
import type { MeasureValues } from '../renderer/view/measure-math.ts';
import type { MeasureKind, MeasurePoint, Measurement } from './measure.ts';

export const RENDERER_PROBE_GLOBAL = '__siteVantageTestRenderer';

/** メインが executeJavaScript へ渡す式(レンダラの主ワールドで評価する)。束で落ちるよう文字列の定数で書く。 */
export const RENDERER_BUDGET_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.memoryBudget() ?? null';

/** 体積の計測の状態と丸める前の結果(詳細設計 §11.1)。 */
export const RENDERER_VOLUME_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.volumeResult() ?? null';

export const VOLUME_PROBE_STATES = ['idle', 'draw', 'edit', 'calc', 'done', 'fail'] as const;
export type VolumeProbeState = (typeof VOLUME_PROBE_STATES)[number];

export interface VolumeProbeResult {
  readonly fill: number;
  readonly cut: number;
  readonly area: number;
  readonly maxHeight: number;
  readonly points: number;
  readonly excluded: number;
  readonly filledRatio: number;
}

export interface VolumeProbe {
  readonly state: VolumeProbeState;
  readonly vertices: number;
  /** 結果あり(開いた記録を含む)のときだけ。 */
  readonly result: VolumeProbeResult | null;
  /** 失敗の理由(失敗のときだけ)。 */
  readonly failure: string | null;
  /** 近くに点の無い頂点の番号(vertexNoPoints のときだけ)。 */
  readonly vertex: number | null;
}

/** レンダラの予算の値。メインは形が合わない戻りの値を null にする。 */
export interface RendererBudget {
  readonly inFlightBytes: number;
  readonly retainedBytes: number | null;
  readonly evictedNodes: number | null;
  readonly deferredRequests: number | null;
}

/** 描いている POI の印の画面の位置(canvas の CSS px。詳細設計 §9.1)。 */
export interface PoiMarkerPosition {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

/** 3D モデルの口の式(詳細設計 §14.10)。E2E が page.evaluate で直接評価する(メインを経由しない)。 */
export const RENDERER_MODEL3D_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.model3d?.() ?? null';

export interface ProbePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
/** 画面の px(CSS の px。3D 表示の左上が原点)。写らないときは null。 */
export interface ProbePixel {
  readonly x: number;
  readonly y: number;
}

/** 画面に写した取っ手の 1 つ(E2E が掴む位置。canvas の左上からの px)。 */
export interface ProbeCropHandle {
  /** 種類(corner・face・arc・axis・rotate・vertical。face・arc・axis は設定 cropGizmo が真の間だけ、rotate・vertical は頂点のホバーの後だけ。詳細設計 §10.14)。 */
  readonly kind: string;
  /** corner:+-+・face:x+・arc・axis:z・rotate:+-+・vertical:+-+(crop-box.ts の cropHandleId)。 */
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** 掴む位置が描く面の中(0 ≤ x ≤ 幅、0 ≤ y ≤ 高さ)にあるか。 */
  readonly onScreen: boolean;
}

/** クロップの今の箱と画面に写した取っ手(詳細設計 §10.1)。 */
export interface ProbeCrop {
  readonly box: CropBox | null;
  /** 箱の編集が入っているか(切っている間の handles は空。詳細設計 §10.13.5)。 */
  readonly edit: boolean;
  readonly handles: readonly ProbeCropHandle[];
}

/** ドールハウス・オービット・階の切り取りの状態(詳細設計 §12.1。E2E が結果を数値で読む)。 */
export interface ProbeDollhouse {
  /** 表示の種類(normal・dollhouse)。 */
  readonly mode: string;
  /** カメラの種類(firstPerson・orbit)。 */
  readonly camera: string;
  /** 描いている点のうち法線を持つ点の数と、今の視点から裏側に見える点の数(ドールハウスの入切によらず数える。詳細設計 §12.12.2)。 */
  readonly withNormals: number;
  readonly backfacing: number;
  /** オービットの状態(一人称・視点が無いときは null)。 */
  readonly orbit: { readonly target: readonly [number, number, number]; readonly distance: number; readonly yaw: number; readonly pitch: number } | null;
  /** 階の数(未着・読めないときは 0)。 */
  readonly floors: number;
  /** 今の視点(ナビゲータの今のカメラ。視点が無ければ null。詳細設計 §45.8)。 */
  readonly view: { readonly position: readonly [number, number, number]; readonly yaw: number; readonly pitch: number } | null;
  /** ナビゲータの投影(perspective・ortho)と、今のカメラの平行投影の縮尺(m/px。透視・視点が無ければ null。詳細設計 §53.10)。 */
  readonly projection: string;
  readonly orthoMpp: number | null;
  /** ビューの固定の種類(none・top・bottom・side。詳細設計 §60.6)。 */
  readonly viewLock: string;
}

/** 計測の口の 1 件(詳細設計 §13.10)。value は measureValues と同じ値、screen は各点の画面の px(近平面より手前は null)。 */
export interface MeasureProbeItem {
  readonly id: string;
  readonly kind: MeasureKind;
  readonly name: string;
  readonly visible: boolean;
  readonly points: readonly MeasurePoint[];
  readonly value: MeasureValues;
  readonly screen: readonly ({ readonly x: number; readonly y: number } | null)[];
  /** 色・説明・フォルダ(無ければ null。詳細設計 §13.18.1)。 */
  readonly color: string | null;
  readonly note: string | null;
  readonly folder: string | null;
}

export interface MeasureProbeState {
  readonly items: readonly MeasureProbeItem[];
  readonly selectedId: string | null;
  /** 道具の状態と、置いている途中の点(無ければ null)。 */
  readonly tool: { readonly mode: string; readonly kind: MeasureKind | null; readonly placing: readonly MeasurePoint[] | null };
  /** 断面の帯の状態。total は帯の中の点の全体、drawn は図に描く点の数(求めている間は null)。 */
  readonly section: { readonly id: string; readonly status: 'scanning' | 'done'; readonly total: number | null; readonly drawn: number | null; readonly stale: boolean; readonly truncated: boolean } | null;
  /** ホバーの道具を出している計測(無ければ null。詳細設計 §13.18.3)。 */
  readonly hoverTools: string | null;
  /** 全体の移動・回転のギズモ(出していなければ null)。handles はハンドルの画面の px(center・x・y・z・xy・arc)。 */
  readonly gizmo: { readonly id: string; readonly handles: readonly { readonly name: string; readonly x: number; readonly y: number }[] } | null;
}

/** 口が読む計測の源。 */
export interface MeasureProbeSource {
  measurements(): readonly Measurement[];
  selectedId(): string | null;
  values(m: Measurement): MeasureValues;
  readonly controller: Pick<MeasureController, 'snapshot' | 'screenOf' | 'pickAt' | 'section'>;
  /** 出しているホバーの道具の計測(省けば null)。 */
  hoverTools?(): string | null;
  /** ギズモ(省けば null)。 */
  gizmo?(): MeasureProbeState['gizmo'];
}

/** 3D モデルの行(詳細設計 §14.10)。 */
export interface Model3dProbeRow {
  readonly id: string;
  readonly title: string;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly unsaved: boolean;
  /** 競合の下書き。 */
  readonly conflict: boolean;
  /** 読み込みの状態(none・loading・loaded・failed)。 */
  readonly loadState: 'none' | 'loading' | 'loaded' | 'failed';
  readonly position: ProbePoint;
  readonly quaternion: ProbePoint & { readonly w: number };
  readonly scale: ProbePoint;
  /** モデルの原点の画面の px。 */
  readonly originPx: ProbePixel | null;
}

export interface Model3dProbe {
  readonly rows: readonly Model3dProbeRow[];
  readonly selectedId: string | null;
  /** 操作モード(move・rotate・scale・relocate・deform)。 */
  readonly mode: string;
  /** ギズモのハンドルの名前と画面の px(center・x・y・z。回転のモードでは X・Y・Z まわりの輪の上で他の輪と交わらない 45° の点 rx・ry・rz も)。出していなければ空。 */
  readonly gizmoHandles: readonly (ProbePixel & { readonly name: string })[];
  /** 下書きの件数(全範囲)。 */
  readonly draftCount: number;
  /** 変換と変換結果の再利用の回数。 */
  readonly conversions: number;
  readonly reuses: number;
  /** 直前の読み込みの時間(ms)。まだ無ければ null。 */
  readonly lastLoadMs: number | null;
  /** renderer.info.memory。3D 表示ができる前は null。 */
  readonly memory: { readonly geometries: number; readonly textures: number } | null;
  /** シーン直下の光源の名前の列。 */
  readonly lights: readonly string[];
}

/** 拾う口の結果(種類・点・法線)。 */
export interface PickProbe {
  readonly kind: 'cloud' | 'mesh';
  readonly point: ProbePoint;
  readonly normal: ProbePoint | null;
}

/** 簡易物理の印の口(機能試験仕様 §2.19 の口 PHY)。overlays は上掛けのあるモデル(hit = 赤・outside = 灰)、contacts は描いている橙の接触点の数。 */
export interface PhysicsProbe {
  readonly overlays: readonly { readonly id: string; readonly title: string; readonly kind: 'hit' | 'outside' }[];
  readonly contacts: number;
  /** 使っている索引の方式とボクセルの数(索引が無ければ null。詳細設計 §65.14)。 */
  readonly index: { readonly kind: 'points' | 'bitmap'; readonly count: number } | null;
}

/** 3D モデルの口(詳細設計 §14.10)。3D 表示ができる前はどれも null を返す。 */
export interface Model3dRendererProbe {
  model3d(): Model3dProbe | null;
  pickAt(x: number, y: number): PickProbe | null;
  /** サイト座標の点の画面の px。 */
  project(point: ProbePoint): ProbePixel | null;
  /** 簡易物理の上掛けと接触点(3D 表示ができる前は null)。 */
  physics(): PhysicsProbe | null;
  /** 簡易物理のタイルの一辺(m)と塊の大きさ(バイト)を替える(詳細設計 §65.14。渡さない・範囲の外の項目は今の値のまま。再起動で既定に戻る)。 */
  physicsTuning(tuning: PhysicsTuningProbe): void;
}

/** 試験の口 physicsTuning の値(tile は 1 m 以上の有限の数、chunk は 64 KiB 以上 32 MiB 以下の整数)。 */
export interface PhysicsTuningProbe {
  readonly tile?: number;
  readonly chunk?: number;
}

// ---- AI のラベル付けの口(詳細設計 §15.11)。renderer の 3 つはメインが executeJavaScript で読み、形を確かめてから返す ----

export const RENDERER_AI_RUN_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.aiRun?.() ?? null';
export const RENDERER_FRAME_TIMES_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.frameTimes?.() ?? null';
export const RENDERER_AI_WORK_FILES_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.aiWorkFiles?.() ?? null';

/** 1 回の実行の状態(AiRun の値。実行がまだ無ければ口は null を返す)。 */
export interface AiRunProbe {
  /** 実行の状態(節の状態の名前。preparing・running・merging・saving・done・failed・cancelled など)。 */
  readonly state: string;
  /** 済んだ枚数(飛ばしたものを含む)と全数。 */
  readonly done: number;
  readonly total: number;
  /** 理由のコード → 飛ばした枚数。 */
  readonly skipped: Readonly<Record<string, number>>;
  /** 距離を縮めた枚数。 */
  readonly shrunk: number;
  /** 候補の点の数。 */
  readonly candidates: number;
  /** 結果の点数と点の指し(符号化した points.svl)の SHA-256。結果の前は null。 */
  readonly pointCount: number | null;
  readonly pointsSha256: string | null;
  /** ラベルの worker が持ったバイト数の最大。 */
  readonly workerBytesMax: number;
}

/** ai-work/ の下のファイルの数と合計の大きさ。 */
export interface AiWorkFilesProbe {
  readonly files: number;
  readonly bytes: number;
}

/** renderer の AI の口(AI の部品を配線したときだけ足す)。 */
export interface AiRendererProbe {
  /** 実行がまだ無ければ null。 */
  aiRun(): AiRunProbe | null;
  /** 3D 表示のフレームの時間(ms)の列(要件 AC-341 の 95 パーセンタイル)。3D 表示ができる前は null。 */
  frameTimes(): number[] | null;
  /** OPFS を読むので Promise。読めなければ null。 */
  aiWorkFiles(): Promise<AiWorkFilesProbe | null>;
}

// ---- メッシュ化の口(詳細設計 §17.1.6)。aiRun() と同じく、メインが executeJavaScript で読み、形を確かめてから返す ----

export const RENDERER_MESH_RUN_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.meshRun?.() ?? null';
export const RENDERER_MESH_LAYER_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.meshLayer?.() ?? null';

/** 1 回のメッシュ化の実行の状態(実行がまだ無ければ口は null を返す)。 */
export interface MeshRunProbe {
  /** 節の状態の名前(idle・preparing・running・done・failed・cancelled など)。 */
  readonly state: string;
  /** 今の段階(無ければ null)。 */
  readonly stage: string | null;
  /** 読んだ点の数と代表の点の数。 */
  readonly readPoints: number;
  readonly representatives: number;
  /** 段階の予定。 */
  readonly plan: readonly { readonly stage: string; readonly state: 'run' | 'skip'; readonly reason?: string }[];
}

/** メッシュの層の描いている面の数と、印の種類ごとの数(層が無ければ口は null を返す)。 */
export interface MeshLayerProbe {
  readonly faces: number;
  readonly marks: { readonly far: number; readonly filled: number; readonly suspect: number; readonly pointed: number };
}

/** renderer のメッシュ化の口。 */
export interface MeshRendererProbe {
  meshRun(): MeshRunProbe | null;
  meshLayer(): MeshLayerProbe | null;
}

// ---- タイル化メッシュの口(詳細設計 §19.1.5)。meshRun と同じく、メインが executeJavaScript で読み、形を確かめてから返す ----

export const RENDERER_MESH_TILED_RUN_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.meshTiledRun?.() ?? null';
export const RENDERER_MESH_TILED_LAYER_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.meshTiledLayer?.() ?? null';

/** タイル化メッシュの実行の状態。作業を開いていないときは途中の結果の要約の状態と数を、要約も無ければ state idle・数 0 を返す(null にしない)。 */
export interface MeshTiledRunProbe {
  /** 実行の状態(idle・planning・running・cancelling・paused・done)。 */
  readonly state: string;
  /** 目録のタイルの状態ごとの数。 */
  readonly counts: { readonly wait: number; readonly done: number; readonly failed: number; readonly skipped: number };
  /** 今の N(実行が無ければ null)。 */
  readonly n: number | null;
  /** 実行中(準備・面張りの待ち・面張り・仕上げ)のタイルの名前(蛇行の順)。 */
  readonly running: readonly string[];
}

/** タイル化したモデルの層(層が無ければ口は null を返す)。level は描いている段(描かなければ null)。 */
export interface MeshTiledLayerProbe {
  readonly tiles: readonly { readonly name: string; readonly level: 0 | 1 | 2 | null; readonly faces: number }[];
  /** 描いている面の数の合計。 */
  readonly faces: number;
  /** GPU に載せた量(頂点 × 28 + 面 × 12 バイト)。 */
  readonly gpuBytes: number;
}

/** renderer のタイル化メッシュの口。 */
export interface MeshTiledRendererProbe {
  meshTiledRun(): MeshTiledRunProbe | null;
  meshTiledLayer(): MeshTiledLayerProbe | null;
}

/** メインの ai() の値(詳細設計 §15.11)。鍵は持たない。ポートと pid は外からの拒否と強制終了の試験のために返す。 */
export interface AiProbe {
  /** 推論の口の種類。 */
  readonly provider: string;
  /** 推論の部品の状態(local は InferenceState、他は推論の口の状態)。 */
  readonly state: string;
  readonly form: 'native' | 'wsl' | null;
  readonly tier: number | null;
  readonly pid: number | null;
  readonly port: number | null;
  readonly failure: string | null;
  /** 要求のパス(/v1/health など)→ main が送った回数。 */
  readonly requests: Readonly<Record<string, number>>;
  /** 状態のコード('401' など)→ main が受けた署名の無い応答の数。 */
  readonly rejections: Readonly<Record<string, number>>;
  /** 進行中の導入の操作と段。 */
  readonly job: { readonly op: string; readonly stage: string } | null;
}

// ---- プレートの読み取り(詳細設計 §16.13) ----

export const RENDERER_PLATE_RUN_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.plateRun?.() ?? null';

/** PlateRun の段階(§16.12.2)。 */
export const PLATE_RUN_STAGES = ['prepare', 'detect', 'cluster', 'read', 'decide', 'commit'] as const;

/** renderer の plateRun() の値(§16.13)。実行がまだ無ければ口は null を返す。 */
export interface PlateRunProbe {
  /** 進捗(§16.12.2)。 */
  readonly progress: {
    readonly stage: (typeof PLATE_RUN_STAGES)[number];
    readonly panosDone: number;
    readonly panosTotal: number;
    readonly clustersRead: number;
    readonly clustersTotal: number;
    /** 理由のコード → 飛ばした枚数。 */
    readonly skipped: Readonly<Record<string, number>>;
    readonly placeMismatch: number;
    readonly readFailed: number;
  };
  /** 写りの数。 */
  readonly sightings: number;
  /** まとめの数。 */
  readonly clusters: number;
  /** プレートの worker が持ったバイト数の最大。 */
  readonly heldBytesMax: number;
}

/** renderer のプレートの口(G2 が viewport.ts の probe に plateRun: () => …probe() の形で足す)。 */
export interface PlateRendererProbe {
  plateRun(): PlateRunProbe | null;
}

/** メインの bimRun() の値(詳細設計 §18.1.5・§20.1.5)。実行の状態・種類・段・送った点の数・塊の数・統計と、面張りの済んだ塊と総数。パスは返さない。 */
export interface BimRunProbe {
  readonly state: string;
  /** fit・objects・join・split(実行が無ければ null)。 */
  readonly kind: string | null;
  readonly meshDone: number;
  readonly meshTotal: number;
  readonly stage: string | null;
  readonly points: number;
  readonly chunks: number;
  readonly stats: Readonly<Record<string, unknown>> | null;
}

// ---- 部材の重ねの口(詳細設計 §18.1.5)。メインが executeJavaScript で読み、形を確かめてから返す ----

export const RENDERER_BIM_LAYER_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.bimLayer?.() ?? null';

/**
 * 部材の重ね(層が無ければ口は null を返す)。members は描いている部材の数、groups は種類 × 確認の状態のまとまりの数、
 * objects は描いているオブジェクトの数、triangles はオブジェクトの三角形の数(詳細設計 §20.1.5)。
 */
export interface BimLayerProbe {
  readonly members: number;
  readonly groups: number;
  readonly objects: number;
  readonly triangles: number;
}

/** renderer の部材の当てはめの口。 */
export interface BimRendererProbe {
  bimLayer(): BimLayerProbe | null;
}

/** bimLayer の戻りを確かめる。形が合わない・未知のキー・負の数は null。 */
export function parseBimLayerProbe(value: unknown): BimLayerProbe | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (keys.length !== 4 || !count(v['members']) || !count(v['groups']) || !count(v['objects']) || !count(v['triangles'])) return null;
  return { members: v['members'], groups: v['groups'], objects: v['objects'], triangles: v['triangles'] };
}

// ---- CAD 変換の部品の口(詳細設計 §67.9)。メインが executeJavaScript で読み、形を確かめてから返す ----

export const RENDERER_CAD_CONVERT_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.cadConvert?.() ?? null';

/**
 * CAD 変換の部品の状態と直前の変換。installed は cadUsable の値、lastEngine(wasmFallback は wasm)・lastMethod・lastMs・fallback は
 * CadStatusService.lastConvert の値(変換がまだ無ければ null)、badge は札の phase(出ていなければ null)、
 * count は起動してから変換を始めた回数(CadStatusService.convertCount。変換結果の再利用では増えない)。
 */
export interface CadConvertProbe {
  readonly installed: boolean;
  readonly lastEngine: 'native' | 'wasm' | null;
  readonly lastMethod: 'native' | 'wasm' | 'reused' | 'wasmFallback' | null;
  readonly lastMs: number | null;
  readonly fallback: string | null;
  readonly badge: 'running' | 'done' | null;
  readonly count: number;
}

/** renderer の CAD 変換の部品の口。 */
export interface CadConvertRendererProbe {
  cadConvert(): CadConvertProbe;
}

const CAD_PROBE_KEYS = ['installed', 'lastEngine', 'lastMethod', 'lastMs', 'fallback', 'badge', 'count'] as const;

/** cadConvert の戻りを確かめる。形が合わない・未知のキー・欠けたキーは null。 */
export function parseCadConvertProbe(value: unknown): CadConvertProbe | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  if (keys.length !== CAD_PROBE_KEYS.length || !CAD_PROBE_KEYS.every((k) => keys.includes(k))) return null;
  const oneOf = (x: unknown, values: readonly unknown[]): boolean => x === null || values.includes(x);
  if (typeof v['installed'] !== 'boolean') return null;
  if (!oneOf(v['lastEngine'], ['native', 'wasm']) || !oneOf(v['lastMethod'], ['native', 'wasm', 'reused', 'wasmFallback']) || !oneOf(v['badge'], ['running', 'done'])) return null;
  if (!(v['lastMs'] === null || (typeof v['lastMs'] === 'number' && Number.isFinite(v['lastMs']) && v['lastMs'] >= 0))) return null;
  if (!(v['fallback'] === null || typeof v['fallback'] === 'string')) return null;
  if (!(typeof v['count'] === 'number' && Number.isSafeInteger(v['count']) && v['count'] >= 0)) return null;
  return v as unknown as CadConvertProbe;
}

// ---- スペースクリアの枠線の口(詳細設計 §62.14.8)。メインが executeJavaScript で読み、形を確かめてから返す ----

export const RENDERER_HIDE_VOLUME_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.hideVolume?.() ?? null';

/** 3D 表示の枠線の項目 1 つ(描く順)。id は新しい下書きなら null、points は底面の多角形の頂点・続いて上面の多角形の頂点の、向きを掛けたサイト座標。origin・orientationDeg は姿勢(§62.25.2)。 */
export interface HideOutlineProbe {
  readonly id: string | null;
  readonly segments: number;
  readonly points: readonly (readonly [number, number, number])[];
  readonly origin: readonly [number, number, number];
  readonly orientationDeg: readonly [number, number, number];
  readonly color: number;
  readonly widthPx: number;
}

/** セッションのプレビュー(詳細設計 §62.14.8)。 */
export interface HidePreviewProbeValue {
  readonly id: string | null;
  readonly segments: number;
  readonly points: readonly (readonly [number, number, number])[];
  readonly origin: readonly [number, number, number];
  readonly orientationDeg: readonly [number, number, number];
  readonly color: number;
  readonly widthPx: { readonly bottom: number; readonly rest: number };
}

export const HIDE_PROBE_MODES = ['move', 'rotate', 'relocate', 'shape', 'attributes'] as const;
export const HIDE_PROBE_SAVE_BLOCKS = ['notPlaced', 'invalidShape', 'nameEmpty', 'nameTooLong'] as const;
export const HIDE_PROBE_NOTICES = ['intersect', 'vertexLimit', 'minVertices'] as const;
export const HIDE_PROBE_HANDLE_KINDS = ['corner', 'vertex', 'mid'] as const;
export const HIDE_PROBE_FACES = ['bottom', 'top'] as const;
export const HIDE_PROBE_GRIPS = ['vertical', 'rotate'] as const;
/** ドラッグしているもの(詳細設計 §62.23)。 */
export const HIDE_PROBE_DRAGGING = ['corner', 'vertex', 'mid', 'vertical', 'rotate', 'gizmo'] as const;

/** セッションの口(詳細設計 §62.23)。 */
export interface HideSessionProbe {
  readonly kind: 'create' | 'edit';
  readonly targetId: string | null;
  readonly placed: boolean;
  readonly mode: (typeof HIDE_PROBE_MODES)[number];
  readonly space: 'site' | 'object';
  readonly shape: 'rect' | 'polygon' | null;
  /** 姿勢(置く前は null)。 */
  readonly origin: readonly [number, number, number] | null;
  readonly orientationDeg: readonly [number, number, number] | null;
  /** 局所の x・y(置く前は空)。 */
  readonly vertices: readonly (readonly [number, number])[];
  /** 局所の Z(置く前は null)。 */
  readonly bottom: number | null;
  readonly top: number | null;
  /** 底面の多角形の頂点、続いて上面の多角形の頂点の、向きを掛けたサイト座標(置く前は空)。 */
  readonly points: readonly (readonly [number, number, number])[];
  /** モデル原点・箱の中心のサイト座標(置く前は null)。 */
  readonly modelOrigin: readonly [number, number, number] | null;
  readonly boxCenter: readonly [number, number, number] | null;
  /** 再配置の「水平にする」の入切。 */
  readonly level: boolean;
  readonly name: string;
  readonly selected: number | null;
  readonly saveBlock: (typeof HIDE_PROBE_SAVE_BLOCKS)[number] | null;
  readonly notice: (typeof HIDE_PROBE_NOTICES)[number] | null;
  readonly shortcutsEnabled: boolean;
  readonly topFill: boolean;
  readonly dragging: (typeof HIDE_PROBE_DRAGGING)[number] | null;
}

/** 形状編集のハンドル(view-canvas の左上からの画面の px)。 */
export interface HideHandleProbeValue {
  readonly kind: (typeof HIDE_PROBE_HANDLE_KINDS)[number];
  readonly face: (typeof HIDE_PROBE_FACES)[number];
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly selected: boolean;
}

/** 形状編集の取っ手(view-canvas の左上からの画面の px)。 */
export interface HideGripProbeValue {
  readonly face: (typeof HIDE_PROBE_FACES)[number];
  readonly index: number;
  readonly hovered: (typeof HIDE_PROBE_GRIPS)[number] | null;
  readonly vertical: { readonly x: number; readonly y: number };
  readonly rotate: { readonly x: number; readonly y: number };
}

/** 操作パネルの姿と位置(設定の値と、出している姿)。 */
export interface HidePanelProbe {
  readonly dock: 'embed' | 'float';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly embedHeight: number | null;
  readonly shown: 'float' | 'embed' | null;
}

/** 塗りの項目 1 つ(詳細設計 §62.24.9)。top の 'plain' は高さのドラッグ中の水色の面。 */
export interface HideFillFaceProbe {
  readonly id: string | null;
  readonly preview: boolean;
  readonly bottom: number;
  readonly top: 'none' | 'stripe' | 'plain';
  readonly sides: number;
}

export const HIDE_PROBE_FILL_TOPS = ['none', 'stripe', 'plain'] as const;

/** 塗りの口(詳細設計 §62.24.9)。faces は描く順で、切り取りで描かない立体は除く。 */
export interface HideFillProbe {
  readonly mode: HideFillMode;
  readonly faces: readonly HideFillFaceProbe[];
}

export interface HideVolumeProbe {
  readonly outlines: readonly HideOutlineProbe[];
  readonly preview: HidePreviewProbeValue | null;
  readonly session: HideSessionProbe | null;
  readonly handles: readonly HideHandleProbeValue[];
  /** 出している取っ手(出している隅・頂点、載せている取っ手、2 つの丸の中心の px。出していなければ null。詳細設計 §62.23)。 */
  readonly grip: HideGripProbeValue | null;
  readonly gizmoHandles: readonly { readonly name: string; readonly x: number; readonly y: number }[];
  /** ギズモを付けている間の代理の姿勢(位置は移動でモデル原点・回転で箱の中心。付けていなければ null)。 */
  readonly proxy: { readonly position: readonly [number, number, number]; readonly orientationDeg: readonly [number, number, number] } | null;
  readonly plate: boolean;
  /** 再配置の XYZ 軸を出しているか。 */
  readonly axes: boolean;
  readonly hoverId: string | null;
  readonly panel: HidePanelProbe;
  readonly fill: HideFillProbe;
  /** 作成・編集中の点群の見せ方(設定の 2 つのチェック・押せない理由・3D 表示が今当てている見せ方。詳細設計 §62.26.7)。 */
  readonly points: HidePointsProbe;
}

/** 口 HV(作成・編集中の点群の見せ方)。applied は作成・編集中の立体を置いていないあいだ 2 つとも偽。 */
export interface HidePointsProbe {
  readonly insideOnly: boolean;
  readonly highlight: boolean;
  readonly blocked: 'panorama' | null;
  readonly applied: { readonly insideOnly: boolean; readonly highlight: boolean };
}

/** renderer のスペースクリアの口(層が無ければ null)。 */
export interface HideVolumeRendererProbe {
  hideVolume(): HideVolumeProbe | null;
}

/** マスクの口(詳細設計 §73.6.3)。行は MaskService.rows の順、輪郭とプレビューはマスクの輪郭の層の値(スペースクリアの口と同じ形)。 */
export interface MaskProbe {
  readonly status: 'off' | 'loading' | 'none' | 'ready' | 'mismatch' | 'invalid' | 'error';
  readonly rows: readonly { readonly id: string; readonly name: string; readonly summary: readonly [string, string]; readonly readable: boolean; readonly outlined: boolean }[];
  readonly masks2dCount: number;
  /** 客が mask のセッションか。 */
  readonly editing: boolean;
  readonly hoverId: string | null;
  readonly outlines: readonly HideOutlineProbe[];
  readonly preview: HidePreviewProbeValue | null;
  /** マスクのヘルパーの状態(MaskPreviewService.serviceState。§73.13.5)。 */
  readonly service: MaskServiceState;
  /** 写るパノラマの数(MaskPreviewService.counts の行。done の姿は done = total。§73.13.5)。 */
  readonly counts: readonly MaskCountProbe[];
  /** パノラマのプレビュー(MaskPreviewService.probePano。§73.14.4)。imageId・changed は最後に届いた応え(無ければ null)。 */
  readonly panoPreview: { readonly on: boolean; readonly busy: boolean; readonly imageId: number | null; readonly changed: number | null };
  /** 当たる範囲の重ね表示(MaskPreviewService.probeOverlay。§73.15.2)。imageId・coarse・volumes は描いている区分(無ければ null・null・0)。failed は overlayFailed。 */
  readonly overlay: { readonly on: boolean; readonly imageId: number | null; readonly coarse: boolean | null; readonly volumes: number; readonly failed: boolean };
  /** 点群のプレビュー(MaskPreviewService.probeCloud と CloudView.maskJudgeApplied。§73.16.2)。applied は点群に判定を置いているか。failed は cloudPreviewFailed。 */
  readonly cloudPreview: { readonly on: boolean; readonly busy: boolean; readonly failed: boolean; readonly applied: boolean };
}

/** マスクの口の数え上げの行(§73.13.5)。found は写る地点の imageId、unreadable は読めなかった地点の数。 */
export interface MaskCountProbe {
  readonly id: string;
  readonly kind: 'counting' | 'done';
  readonly done: number;
  readonly total: number;
  readonly found: readonly number[];
  readonly unreadable: number;
}

/** renderer のマスクの口(層が無ければ null)。 */
export interface MaskRendererProbe {
  mask(): MaskProbe | null;
}

/**
 * パノラマの 2D マスクの口(詳細設計 §73.25。E2E の機能試験仕様 mask-pano.yml)。masks は MaskService.masks2d の順(読んだ値。name は持つマスクだけ)。
 * session は MaskService.panoSession(無ければ null)。points は置いている途中の点の数(矩形の 1 つ目の隅は 1)。panos は開けるパノラマの imageId(PanoViewService.panos の順)。
 */
export interface MaskPanoProbe {
  readonly panos: readonly number[];
  readonly masks: readonly { readonly id: string; readonly name: string | null; readonly imageId: number | null; readonly shape: unknown }[];
  readonly session: {
    readonly kind: 'create' | 'edit';
    readonly tool: 'rect' | 'polygon';
    readonly imageId: number | null;
    readonly points: number;
    readonly shape: unknown;
    readonly mode: string;
    readonly notice: string | null;
    readonly away: boolean;
    readonly saveBlock: string | null;
  } | null;
}

/** renderer のパノラマの 2D マスクの口(§73.25)。maskPanoScreen は今のパノラマの緯度・経度が写る描く面の CSS px(パノラマの表示でない・カメラの後ろは null)。panoOpen はパノラマの表示でそのパノラマを開く(PanoViewService.open)。 */
export interface MaskPanoRendererProbe {
  maskPano(): MaskPanoProbe | null;
  maskPanoScreen(lat: number, lon: number): readonly [number, number] | null;
  panoOpen(imageId: number): Promise<boolean>;
}

export const RENDERER_MASK_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.mask?.() ?? null';

/**
 * 重なりの整理の口(詳細設計 §74.5.4)。on・state・percent・generation・resumedLevels・levelsTotal は CloudOverlapService.probe、applied・marked・dropped は CloudView.overlapStats。
 * state はまだ知らせが無ければ 'off'。generation は当てている表の世代(無ければ 0)。resumedLevels は最初の counting・done の知らせの levelsDone(まだ無ければ null)。
 */
export interface CloudOverlapProbe {
  readonly on: boolean;
  readonly state: OverlapState | 'off';
  readonly percent: number;
  readonly generation: number;
  readonly resumedLevels: number | null;
  readonly levelsTotal: number;
  readonly applied: boolean;
  readonly marked: number;
  readonly dropped: number;
}

/** renderer の重なりの整理の口(3D 表示が無ければ null)。 */
export interface CloudOverlapRendererProbe {
  overlap(): CloudOverlapProbe | null;
}

export const RENDERER_OVERLAP_EXPRESSION = 'globalThis.__siteVantageTestRenderer?.overlap?.() ?? null';

const OUTLINE_KEYS = ['id', 'segments', 'points', 'origin', 'orientationDeg', 'color', 'widthPx'] as const;
const PROBE_KEYS = ['outlines', 'preview', 'session', 'handles', 'grip', 'gizmoHandles', 'proxy', 'plate', 'axes', 'hoverId', 'panel', 'fill', 'points'] as const;
const FILL_FACE_KEYS = ['id', 'preview', 'bottom', 'top', 'sides'] as const;
const PREVIEW_KEYS = ['id', 'segments', 'points', 'origin', 'orientationDeg', 'color', 'widthPx'] as const;
const SESSION_KEYS = ['kind', 'targetId', 'placed', 'mode', 'space', 'shape', 'origin', 'orientationDeg', 'vertices', 'bottom', 'top', 'points', 'modelOrigin', 'boxCenter', 'level', 'name', 'selected', 'saveBlock', 'notice', 'shortcutsEnabled', 'topFill', 'dragging'] as const;
const HANDLE_KEYS = ['kind', 'face', 'index', 'x', 'y', 'selected'] as const;
const PANEL_KEYS = ['dock', 'x', 'y', 'width', 'embedHeight', 'shown'] as const;

const probeRecord = (v: unknown, keys: readonly string[]): Record<string, unknown> | null => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const own = Object.keys(r);
  return own.length === keys.length && keys.every((k) => own.includes(k)) ? r : null;
};
const probeFinite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const probeCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const probeColor = (n: unknown): n is number => probeCount(n);
const probePoint3 = (p: unknown): p is [number, number, number] => Array.isArray(p) && p.length === 3 && p.every(probeFinite);
const probePoints3 = (v: unknown): v is number[][] => Array.isArray(v) && v.every(probePoint3);
const point3 = (p: readonly number[]): readonly [number, number, number] => [p[0]!, p[1]!, p[2]!];
const probeOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const probeIdOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

function parseHideSessionProbe(v: unknown): HideSessionProbe | null | undefined {
  if (v === null) return null;
  const r = probeRecord(v, SESSION_KEYS);
  if (r === null) return undefined;
  const { kind, targetId, placed, mode, space, shape, origin, orientationDeg, vertices, bottom, top, points, modelOrigin, boxCenter, level, name, selected, saveBlock, notice, shortcutsEnabled, topFill, dragging } = r;
  if (kind !== 'create' && kind !== 'edit') return undefined;
  if (!probeIdOrNull(targetId) || typeof placed !== 'boolean' || !probeOneOf(HIDE_PROBE_MODES, mode) || (space !== 'site' && space !== 'object')) return undefined;
  if (!(shape === null || shape === 'rect' || shape === 'polygon')) return undefined;
  if (!Array.isArray(vertices) || !vertices.every((p) => Array.isArray(p) && p.length === 2 && p.every(probeFinite))) return undefined;
  if (!(bottom === null || probeFinite(bottom)) || !(top === null || probeFinite(top)) || typeof name !== 'string' || !(selected === null || probeCount(selected))) return undefined;
  // 姿勢・モデル原点・箱の中心は置いた後だけ値を持ち、置く前は null。
  const poses = [origin, orientationDeg, modelOrigin, boxCenter];
  if (!poses.every((x) => (placed ? probePoint3(x) : x === null)) || !probePoints3(points) || typeof level !== 'boolean') return undefined;
  if (!(saveBlock === null || probeOneOf(HIDE_PROBE_SAVE_BLOCKS, saveBlock)) || !(notice === null || probeOneOf(HIDE_PROBE_NOTICES, notice))) return undefined;
  if (typeof shortcutsEnabled !== 'boolean' || typeof topFill !== 'boolean' || !(dragging === null || probeOneOf(HIDE_PROBE_DRAGGING, dragging))) return undefined;
  return {
    kind,
    targetId,
    placed,
    mode,
    space,
    shape,
    origin: origin === null ? null : point3(origin as number[]),
    orientationDeg: orientationDeg === null ? null : point3(orientationDeg as number[]),
    vertices: (vertices as number[][]).map((p) => [p[0]!, p[1]!] as const),
    bottom,
    top,
    points: points.map(point3),
    modelOrigin: modelOrigin === null ? null : point3(modelOrigin as number[]),
    boxCenter: boxCenter === null ? null : point3(boxCenter as number[]),
    level,
    name,
    selected,
    saveBlock,
    notice,
    shortcutsEnabled,
    topFill,
    dragging,
  };
}

/** 輪郭の列(hideVolume().outlines と mask().outlines)を確かめる。列でない・どれかの形が合わなければ null。 */
function parseHideOutlines(value: unknown): HideOutlineProbe[] | null {
  if (!Array.isArray(value)) return null;
  const outlines: HideOutlineProbe[] = [];
  for (const o of value as unknown[]) {
    const r = probeRecord(o, OUTLINE_KEYS);
    if (r === null) return null;
    const { id, segments, points, origin, orientationDeg, color, widthPx } = r;
    if (!probeIdOrNull(id) || !probeCount(segments) || !probePoints3(points) || !probePoint3(origin) || !probePoint3(orientationDeg)) return null;
    if (!probeColor(color) || !probeFinite(widthPx) || widthPx <= 0) return null;
    outlines.push({ id, segments, points: points.map(point3), origin: point3(origin), orientationDeg: point3(orientationDeg), color, widthPx });
  }
  return outlines;
}

/** プレビュー(hideVolume().preview と mask().preview)を確かめる。null はそのまま null、形が合わなければ undefined。 */
function parseHidePreview(value: unknown): HidePreviewProbeValue | null | undefined {
  if (value === null) return null;
  const r = probeRecord(value, PREVIEW_KEYS);
  if (r === null) return undefined;
  const { id, segments, points, origin, orientationDeg, color, widthPx } = r;
  const w = probeRecord(widthPx, ['bottom', 'rest']);
  if (!probeIdOrNull(id) || !probeCount(segments) || !probePoints3(points) || !probePoint3(origin) || !probePoint3(orientationDeg) || !probeColor(color) || w === null || !probeFinite(w['bottom']) || !probeFinite(w['rest'])) return undefined;
  return { id, segments, points: points.map(point3), origin: point3(origin), orientationDeg: point3(orientationDeg), color, widthPx: { bottom: w['bottom'], rest: w['rest'] } };
}

/** hideVolume の戻りを確かめる。形が合わない・キーが欠ける・未知のキー・名前の列にない値は null。 */
export function parseHideVolumeProbe(value: unknown): HideVolumeProbe | null {
  const v = probeRecord(value, PROBE_KEYS);
  if (v === null) return null;
  const outlines = parseHideOutlines(v['outlines']);
  if (outlines === null) return null;
  const preview = parseHidePreview(v['preview']);
  if (preview === undefined) return null;
  const session = parseHideSessionProbe(v['session']);
  if (session === undefined) return null;
  if (!Array.isArray(v['handles']) || !Array.isArray(v['gizmoHandles'])) return null;
  const handles: HideHandleProbeValue[] = [];
  for (const h of v['handles'] as unknown[]) {
    const r = probeRecord(h, HANDLE_KEYS);
    if (r === null || !probeOneOf(HIDE_PROBE_HANDLE_KINDS, r['kind']) || !probeOneOf(HIDE_PROBE_FACES, r['face']) || !probeCount(r['index']) || !probeFinite(r['x']) || !probeFinite(r['y']) || typeof r['selected'] !== 'boolean') return null;
    handles.push({ kind: r['kind'], face: r['face'], index: r['index'], x: r['x'], y: r['y'], selected: r['selected'] });
  }
  let grip: HideGripProbeValue | null = null;
  if (v['grip'] !== null) {
    const r = probeRecord(v['grip'], ['face', 'index', 'hovered', 'vertical', 'rotate']);
    const px = (q: unknown): { x: number; y: number } | null => {
      const o = probeRecord(q, ['x', 'y']);
      return o !== null && probeFinite(o['x']) && probeFinite(o['y']) ? { x: o['x'], y: o['y'] } : null;
    };
    if (r === null || !probeOneOf(HIDE_PROBE_FACES, r['face']) || !probeCount(r['index']) || !(r['hovered'] === null || probeOneOf(HIDE_PROBE_GRIPS, r['hovered']))) return null;
    const vertical = px(r['vertical']);
    const rotate = px(r['rotate']);
    if (vertical === null || rotate === null) return null;
    grip = { face: r['face'], index: r['index'], hovered: r['hovered'], vertical, rotate };
  }
  const gizmoHandles: { name: string; x: number; y: number }[] = [];
  for (const h of v['gizmoHandles'] as unknown[]) {
    const r = probeRecord(h, ['name', 'x', 'y']);
    if (r === null || typeof r['name'] !== 'string' || !probeFinite(r['x']) || !probeFinite(r['y'])) return null;
    gizmoHandles.push({ name: r['name'], x: r['x'], y: r['y'] });
  }
  const { plate, axes, hoverId } = v;
  if (typeof plate !== 'boolean' || typeof axes !== 'boolean' || !probeIdOrNull(hoverId)) return null;
  let proxy: HideVolumeProbe['proxy'] = null;
  if (v['proxy'] !== null) {
    const r = probeRecord(v['proxy'], ['position', 'orientationDeg']);
    if (r === null || !probePoint3(r['position']) || !probePoint3(r['orientationDeg'])) return null;
    proxy = { position: point3(r['position']), orientationDeg: point3(r['orientationDeg']) };
  }
  const p = probeRecord(v['panel'], PANEL_KEYS);
  if (p === null) return null;
  const { dock, x, y, width, embedHeight, shown } = p;
  if ((dock !== 'embed' && dock !== 'float') || !probeFinite(x) || !probeFinite(y) || !probeFinite(width) || !(embedHeight === null || probeFinite(embedHeight))) return null;
  if (!(shown === null || shown === 'float' || shown === 'embed')) return null;
  const fill = parseHideFillProbe(v['fill']);
  if (fill === null) return null;
  const points = parseHidePointsProbe(v['points']);
  if (points === null) return null;
  return { outlines, preview, session, handles, grip, gizmoHandles, proxy, plate, axes, hoverId, panel: { dock, x, y, width, embedHeight, shown }, fill, points };
}

const MASK_PROBE_KEYS = ['status', 'rows', 'masks2dCount', 'editing', 'hoverId', 'outlines', 'preview', 'service', 'counts', 'panoPreview', 'overlay', 'cloudPreview'] as const;
const MASK_PANO_PREVIEW_KEYS = ['on', 'busy', 'imageId', 'changed'] as const;
const MASK_OVERLAY_KEYS = ['on', 'imageId', 'coarse', 'volumes', 'failed'] as const;
const MASK_CLOUD_PREVIEW_KEYS = ['on', 'busy', 'failed', 'applied'] as const;
const MASK_COUNT_KEYS = ['id', 'kind', 'done', 'total', 'found', 'unreadable'] as const;
const MASK_ROW_KEYS = ['id', 'name', 'summary', 'readable', 'outlined'] as const;
const MASK_PROBE_STATUSES: readonly MaskProbe['status'][] = ['off', 'loading', 'none', 'ready', 'mismatch', 'invalid', 'error'];

/**
 * mask の戻りを確かめる(詳細設計 §73.6.3)。キーの過不足・知らない状態・行の形(要約は文字列 2 つ)・輪郭とプレビューの形
 * (parseHideVolumeProbe と同じ確かめ)が合わなければ null。
 */
export function parseMaskProbe(value: unknown): MaskProbe | null {
  const v = probeRecord(value, MASK_PROBE_KEYS);
  if (v === null || !probeOneOf(MASK_PROBE_STATUSES, v['status']) || !Array.isArray(v['rows'])) return null;
  const rows: MaskProbe['rows'][number][] = [];
  for (const row of v['rows'] as unknown[]) {
    const r = probeRecord(row, MASK_ROW_KEYS);
    if (r === null) return null;
    const { id, name, summary, readable, outlined } = r;
    if (typeof id !== 'string' || typeof name !== 'string' || typeof readable !== 'boolean' || typeof outlined !== 'boolean') return null;
    if (!Array.isArray(summary) || summary.length !== 2 || !summary.every((k) => typeof k === 'string')) return null;
    rows.push({ id, name, summary: [summary[0] as string, summary[1] as string], readable, outlined });
  }
  const { status, masks2dCount, editing, hoverId } = v;
  if (!probeCount(masks2dCount) || typeof editing !== 'boolean' || !probeIdOrNull(hoverId)) return null;
  const outlines = parseHideOutlines(v['outlines']);
  if (outlines === null) return null;
  const preview = parseHidePreview(v['preview']);
  if (preview === undefined) return null;
  if (!probeOneOf(MASK_SERVICE_STATES, v['service']) || !Array.isArray(v['counts'])) return null;
  const counts: MaskCountProbe[] = [];
  for (const row of v['counts'] as unknown[]) {
    const c = probeRecord(row, MASK_COUNT_KEYS);
    if (c === null) return null;
    const { id, kind, done, total, found, unreadable } = c;
    if (typeof id !== 'string' || (kind !== 'counting' && kind !== 'done') || !probeCount(done) || !probeCount(total) || !probeCount(unreadable)) return null;
    if (!Array.isArray(found) || !found.every(probeCount)) return null;
    counts.push({ id, kind, done, total, found: [...found] as number[], unreadable });
  }
  const pano = probeRecord(v['panoPreview'], MASK_PANO_PREVIEW_KEYS);
  if (pano === null || typeof pano['on'] !== 'boolean' || typeof pano['busy'] !== 'boolean') return null;
  const countOrNull = (x: unknown): x is number | null => x === null || probeCount(x);
  if (!countOrNull(pano['imageId']) || !countOrNull(pano['changed'])) return null;
  const panoPreview = { on: pano['on'], busy: pano['busy'], imageId: pano['imageId'], changed: pano['changed'] };
  const o = probeRecord(v['overlay'], MASK_OVERLAY_KEYS);
  if (o === null || typeof o['on'] !== 'boolean' || !countOrNull(o['imageId']) || !(o['coarse'] === null || typeof o['coarse'] === 'boolean') || !probeCount(o['volumes']) || typeof o['failed'] !== 'boolean') return null;
  const overlay = { on: o['on'], imageId: o['imageId'], coarse: o['coarse'], volumes: o['volumes'], failed: o['failed'] };
  const c = probeRecord(v['cloudPreview'], MASK_CLOUD_PREVIEW_KEYS);
  if (c === null || typeof c['on'] !== 'boolean' || typeof c['busy'] !== 'boolean' || typeof c['failed'] !== 'boolean' || typeof c['applied'] !== 'boolean') return null;
  const cloudPreview = { on: c['on'], busy: c['busy'], failed: c['failed'], applied: c['applied'] };
  return { status, rows, masks2dCount, editing, hoverId, outlines, preview, service: v['service'], counts, panoPreview, overlay, cloudPreview };
}

const OVERLAP_PROBE_KEYS = ['on', 'state', 'percent', 'generation', 'resumedLevels', 'levelsTotal', 'applied', 'marked', 'dropped'] as const;

/** overlap の戻りを確かめる(詳細設計 §74.5.4)。キーの過不足・知らない状態・0〜100 でない percent・型の違う値は null。 */
export function parseOverlapProbe(value: unknown): CloudOverlapProbe | null {
  const v = probeRecord(value, OVERLAP_PROBE_KEYS);
  if (v === null) return null;
  const { on, state, percent, generation, resumedLevels, levelsTotal, applied, marked, dropped } = v;
  if (typeof on !== 'boolean' || typeof applied !== 'boolean' || !(state === 'off' || isOverlapState(state))) return null;
  if (!probeCount(percent) || percent > 100 || !probeCount(generation) || !(resumedLevels === null || probeCount(resumedLevels)) || !probeCount(levelsTotal) || !probeCount(marked) || !probeCount(dropped)) return null;
  return { on, state, percent, generation, resumedLevels, levelsTotal, applied, marked, dropped };
}

/** hideVolume().points を確かめる(詳細設計 §62.26.7)。キーの過不足・真偽でない値・知らない理由は null。 */
function parseHidePointsProbe(v: unknown): HidePointsProbe | null {
  const r = probeRecord(v, ['insideOnly', 'highlight', 'blocked', 'applied']);
  if (r === null || typeof r['insideOnly'] !== 'boolean' || typeof r['highlight'] !== 'boolean' || !(r['blocked'] === null || r['blocked'] === 'panorama')) return null;
  const a = probeRecord(r['applied'], ['insideOnly', 'highlight']);
  if (a === null || typeof a['insideOnly'] !== 'boolean' || typeof a['highlight'] !== 'boolean') return null;
  return { insideOnly: r['insideOnly'], highlight: r['highlight'], blocked: r['blocked'], applied: { insideOnly: a['insideOnly'], highlight: a['highlight'] } };
}

/** hideVolume().fill を確かめる(詳細設計 §62.24.9)。形・名前・数の型が合わなければ null。 */
function parseHideFillProbe(v: unknown): HideFillProbe | null {
  const r = probeRecord(v, ['mode', 'faces']);
  if (r === null || !isHideFillMode(r['mode']) || !Array.isArray(r['faces'])) return null;
  const faces: HideFillFaceProbe[] = [];
  for (const f of r['faces'] as unknown[]) {
    const x = probeRecord(f, FILL_FACE_KEYS);
    if (x === null) return null;
    const { id, preview, bottom, top, sides } = x;
    if (!probeIdOrNull(id) || typeof preview !== 'boolean' || !probeCount(bottom) || !probeOneOf(HIDE_PROBE_FILL_TOPS, top) || !probeCount(sides)) return null;
    faces.push({ id, preview, bottom, top, sides });
  }
  return { mode: r['mode'], faces };
}

/** メインの plates() の値(§16.13)。パスは返さない。 */
export interface PlatesProbe {
  /** 実行の状態(none・prepared・committing・committed・failedCommit)と、今の実行の段階の目安。 */
  readonly run: { readonly state: string; readonly stage: string | null };
  /** 推論の口へ投入した数。 */
  readonly submitted: { readonly plateDetect: number; readonly vlm: number; readonly ocr: number };
  /** 通り道ごとの同時の投入の最大。 */
  readonly lanesMax: { readonly gpu: number; readonly cpu: number };
  readonly work: { readonly files: number; readonly bytes: number };
  /** 開いたデータベース(開いていなければ null)。 */
  readonly db: { readonly schema: number; readonly records: number; readonly readings: number; readonly images: number; readonly bytes: number } | null;
  /** 保存のトランザクションの回数。 */
  readonly commits: number;
}

/** 3D モデルの口・AI の口・プレートの口・メッシュ化の口は、その部品を配線したときだけ足す。 */
/** パノラマの表示の試験の口(詳細設計 §21.4.8)。座標は canvas の CSS px。 */
/** 写真・地図の、IVION への要求の数・本文のバイト数・メモリ・PIN・ディスクキャッシュから引いた数(main の試験の口 viewerStats。詳細設計 §43.4.2)。 */
export interface ViewerStats {
  readonly pano: { requests: number; bytes: number; memory: number; pin: number; disk: number };
  readonly map: { requests: number; bytes: number; memory: number; pin: number; disk: number };
}

export interface PanoViewProbe {
  readonly kind: 'cloud' | 'pano';
  readonly currentId: number | null;
  readonly stage: 'coarse' | 'medium' | 'fine' | null;
  /** 先読みした絵の画像 ID(古い順。詳細設計 §43.5.3)。 */
  readonly prefetched: readonly number[];
  readonly loading: boolean;
  readonly panos: number;
  readonly reason: string | null;
  readonly look: { readonly yaw: number; readonly pitch: number; readonly fov: number } | null;
  readonly position: readonly number[] | null;
  readonly camera: { readonly yaw: number; readonly pitch: number; readonly fov: number } | null;
  readonly cloudVisible: boolean;
  /** 今の表示のグループの円盤(imageId はグループの最初のパノラマ。r は画面の半径 px)。 */
  readonly markers: readonly { readonly imageId: number; readonly x: number; readonly y: number; readonly r: number }[];
  /** ホバーの円盤と、飾り(球・カメラのアイコン・垂線)を出しているか。 */
  readonly hover: number | null;
  /** 3D 表示に出しているグループ(base の画像 ID。近い順。画面の外のものも含む。機能設計 §20.5.11)。 */
  readonly shown: readonly number[];
  /** 遮蔽で丸ごと隠したグループ(base の画像 ID。どちらの表示も画素ごとに隠すので、いつも空。詳細設計 §21.4.16)と、奥行きの画像を持っているパノラマ。 */
  readonly occluded: readonly number[];
  readonly depthImageId: number | null;
  /** パノラマの表示で奥行きの球(画素ごとの遮蔽の深度)を描いているか。 */
  readonly depthSphere: boolean;
  /** パノラマの表示で、3D 表示のシーンに奥行きの球を描いて 3D モデルなどを奥行きの画像で隠しているか(詳細設計 §21.4.19)。 */
  readonly modelDepth: boolean;
  /** 点群の表示で、印を点群の深度で画素ごとに隠しているか(3D 表示の canvas へ合成して描く)。 */
  readonly cloudDepth: boolean;
  /** ホバーしているサブマーカーの画像 ID。 */
  readonly hoverSub: number | null;
  readonly decor: boolean;
  /** 展開中のサブマーカーごとの円盤・球・カメラのアイコンの位置(サイト座標)と帯の色。 */
  readonly decors: readonly { readonly imageId: number; readonly sphere: readonly number[]; readonly icon: readonly number[]; readonly disc: readonly number[]; readonly color: string }[];
  /** 展開中のサブマーカー(r は画面の半径 px)。 */
  readonly subs: readonly { readonly imageId: number; readonly x: number; readonly y: number; readonly r: number }[];
  /** ホバーの遅れ(ms。[入力 → 判定, 入力 → 描き終わり, 入力 → 次のフレーム])。古いものから 200 件。 */
  readonly hoverTimes: readonly (readonly [number, number, number])[];
  /** 描くのに掛かった時間(ms)。古いものから 400 件。 */
  readonly renderTimes: readonly number[];
  /** パノラマ → パノラマの切り替わりの割合 0〜1(途中でなければ null。詳細設計 §31.3.3)。 */
  readonly wipe: number | null;
  /** 切り替わりの所要(ms)。 */
  readonly wipeMs: number;
  /** 計測の拡大鏡の中心(3D 表示の左上からの CSS px。出していなければ null。詳細設計 §13.15.3)。 */
  readonly magnifier: { readonly x: number; readonly y: number } | null;
}

/** フロアマップの試験の口(詳細設計 §21.4.7)。drawn の座標は地図の canvas の CSS px。 */
export interface FloorMapProbe {
  readonly open: boolean;
  readonly state: string;
  readonly reason: string | null;
  readonly floor: number | null;
  readonly auto: boolean;
  readonly floors: number;
  /** 地図の回転(度。画面の中心のまわりに反時計回り。0 でサイト座標の +y が上)と、北を上にする回転(詳細設計 §21.4.7)。 */
  readonly rotation: number;
  readonly northUp: number;
  readonly drawn: {
    readonly view: { readonly cx: number; readonly cy: number; readonly height: number } | null;
    /** 描いた(間引いていない)パノラマの印。r は画面の半径 px。 */
    readonly panos: readonly { readonly imageId: number; readonly x: number; readonly y: number; readonly r: number }[];
    /** 間引いた印の数。 */
    readonly hidden: number;
    readonly camera: { readonly x: number; readonly y: number; readonly outside: boolean; readonly heading: number } | null;
    readonly poi: { readonly x: number; readonly y: number } | null;
    /** 描いたグリッドマップの数。 */
    readonly maps: number;
    /** 描いたカラーの地図のタイルの数。 */
    readonly tiles: number;
    /** 選んだ段の見えているノードのうち、自分の画像で描けていない数(詳細設計 §37.4.2)。 */
    readonly pending: number;
    /** canvas の CSS px の [幅, 高さ]。 */
    readonly size: readonly [number, number];
    /** ホバーの印。 */
    readonly hover: number | null;
    /** 描いた POI の印(描く順。最後が最も上。size は一辺 px、icon は絵で描いたか。詳細設計 §41.4)。 */
    readonly pois: readonly { readonly id: number; readonly x: number; readonly y: number; readonly size: number; readonly icon: boolean }[];
    /** 地図でホバーしている POI。 */
    readonly poiHover: number | null;
    /** クロップの箱(クロップ中だけ。corners は 4 隅の px、handles は取っ手の識別と px、hover はホバー・ドラッグ中の取っ手。詳細設計 §10.12.5)。 */
    readonly crop: { readonly corners: readonly (readonly [number, number])[]; readonly handles: readonly { readonly id: string; readonly x: number; readonly y: number }[]; readonly hover: string | null } | null;
    /** 作成・編集中のスペースクリア(置いた後だけ。level は水平か、outline は輪郭の px、handles は隅・頂点・中点、rotate は回転の取っ手、drag は地図のドラッグの種類。詳細設計 §62.27.5)。 */
    readonly hide: {
      readonly level: boolean;
      readonly outline: readonly (readonly [number, number])[];
      readonly handles: readonly { readonly kind: 'corner' | 'vertex' | 'mid'; readonly index: number; readonly x: number; readonly y: number; readonly selected: boolean }[];
      readonly rotate: { readonly x: number; readonly y: number; readonly base: readonly [number, number] } | null;
      readonly gripHover: boolean;
      readonly drag: 'corner' | 'vertex' | 'mid' | 'rotate' | 'inside' | 'gizmo' | null;
    } | null;
    /** 地図に描いた計測(ids は描いた計測、markers は点の印、labels はラベルの中心と文字列、candidate は候補の輪、placeable は選んでいる種類を地図で置けるか。詳細設計 §13.17.5)。 */
    readonly measure: {
      readonly ids: readonly string[];
      readonly markers: readonly { readonly id: string; readonly index: number; readonly x: number; readonly y: number }[];
      readonly labels: readonly { readonly id: string; readonly x: number; readonly y: number; readonly text: string }[];
      readonly candidate: readonly [number, number] | null;
      readonly placeable: boolean;
      /** ホバーの道具を出している計測(出していなければ null)。 */
      readonly tools: string | null;
    };
    /** 地図に描いたギズモ(target は対象の種類、id は対象の ID、origin は原点の px、parts は部品の掴む点の px、hover・drag は載せている・ドラッグ中の部品。詳細設計 §71.5)。 */
    readonly gizmos: readonly {
      readonly target: 'model3d' | 'hide' | 'measure';
      readonly id: string | null;
      readonly origin: readonly [number, number];
      readonly parts: readonly { readonly part: 'x' | 'y' | 'rz'; readonly x: number; readonly y: number }[];
      readonly hover: 'x' | 'y' | 'rz' | null;
      readonly drag: 'x' | 'y' | 'rz' | null;
    }[];
  } | null;
}

export interface PanoMapRendererProbe {
  panoView(): PanoViewProbe | null;
  floorMap(): FloorMapProbe | null;
  /** パノラマ → パノラマの切り替わりの所要(ms)を替える(試験だけ。0 で即座。詳細設計 §31.3.3)。 */
  setPanoWipeMs(ms: number): void;
  /** 先読みする件数を替える(試験だけ。0 で先読みしない。詳細設計 §43.6)。 */
  setPanoPrefetchCount(count: number): void;
}

/** 点群の表示の設定の口(詳細設計 §47.6)。 */
export interface CloudDisplayProbe {
  readonly colorMode: 'rgb' | 'dataset' | 'mono';
  /** データセットの色(ID と各成分 0〜1)。 */
  readonly datasetColors: readonly { readonly id: number; readonly rgb: readonly number[] }[];
  readonly opacity: number;
  /** 混ぜて描いているノードの数。 */
  readonly translucent: number;
  /** ViewEngine へエッジの強調を渡しているか。 */
  readonly edl: boolean;
  readonly maxDepth: number;
  readonly minNodePixels: number;
  readonly range: number;
  /** 遠い面に範囲を当てているか。 */
  readonly rangeApplied: boolean;
  /** 透視のカメラの遠い面(m)。 */
  readonly far: number;
  /** 選んだノードの最も深い段(選んでいなければ −1)。 */
  readonly maxSelectedDepth: number;
}

export interface CloudDisplayRendererProbe {
  /** 3D 表示ができる前は null。 */
  cloudDisplay(): CloudDisplayProbe | null;
}

/** 中央パネルのレイアウトの口(詳細設計 §58.12)。 */
export interface LayoutProbe {
  /** 設定 center の形(bridge-api の CenterLayout)。 */
  readonly layout: unknown;
  /** 出ているペイン(画面の CSS px)。 */
  readonly panes: readonly { readonly slot: string; readonly kind: string; readonly facing: string; readonly crop: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
  /** プライマリビューで線だけで描いている他のペインの箱の数(詳細設計 §58.15)。 */
  readonly paneOutlines: number;
}

/** プライマリ以外の 3D 表示のペインの口(詳細設計 §58.16。2026-11-06 の段階 ③ で elevation() の立面の口から改めた)。 */
export interface Pane3dProbe {
  readonly slot: string;
  readonly facing: string;
  readonly crop: string;
  /** 3D 表示の選択肢(bridge-api の PaneView3dSetting)。 */
  readonly view: { readonly source: string; readonly projection: string; readonly nav: string; readonly dollhouse: boolean; readonly viewLock: string; readonly markers: boolean };
  /** ペインの CSS px の [幅, 高さ]。 */
  readonly size: readonly [number, number];
  /** 描いた回数。 */
  readonly renders: number;
  /** 開いているパノラマ(点群の表示なら null)。 */
  readonly panoId: number | null;
  /** ペインの視点。 */
  readonly camera: { readonly position: readonly number[]; readonly yaw: number; readonly pitch: number; readonly fov: number; readonly orthoMpp: number | null } | null;
  /** サイドの固定の中心(効いているクロップの箱の中心か、サイトの箱の中心)。 */
  readonly center: readonly number[] | null;
  /** 切り取りに当てている箱(切り取らなければ null)。 */
  readonly box: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number } | null;
  /** own の箱の取っ手(ペインの CSS px)。 */
  readonly handles: readonly { readonly id: string; readonly x: number; readonly y: number }[];
  /** 線だけで描いている箱の数(off のとき)。 */
  readonly outlines: number;
  /** 描いたロケーションマーカー(ペインの CSS px)。 */
  readonly markers: readonly { readonly imageId: number; readonly x: number; readonly y: number }[];
  /** プライマリの視点の四角錐の頂点と底面の 4 隅(ペインの CSS px。描いていなければ null)。 */
  readonly frustum: { readonly apex: { readonly x: number; readonly y: number }; readonly base: readonly { readonly x: number; readonly y: number }[] } | null;
}

export interface CenterLayoutRendererProbe {
  layout(): LayoutProbe | null;
  panes3d(): Pane3dProbe[];
}

export interface RendererProbe extends Partial<Model3dRendererProbe>, Partial<AiRendererProbe>, Partial<PlateRendererProbe>, Partial<MeshRendererProbe>, Partial<MeshTiledRendererProbe>, Partial<BimRendererProbe>, Partial<HideVolumeRendererProbe>, Partial<MaskRendererProbe>, Partial<MaskPanoRendererProbe>, Partial<CloudOverlapRendererProbe>, Partial<CadConvertRendererProbe>, Partial<PanoMapRendererProbe>, Partial<CloudDisplayRendererProbe>, Partial<CenterLayoutRendererProbe> {
  /** 3D 表示ができる前は null。 */
  memoryBudget(): RendererBudget | null;
  /** 3D 表示ができる前は null。 */
  crop(): ProbeCrop | null;
  /** 3D 表示ができる前は null。 */
  dollhouse(): ProbeDollhouse | null;
  /** 体積の計測の状態(計測の部品ができる前は null)。 */
  volumeResult(): VolumeProbe | null;
  /** 平面図のサイト座標の x・y を中央パネルの画面の位置(px)へ(平面図でなければ null。E2E が頂点を置く位置を求める)。 */
  planToScreen(x: number, y: number): readonly [number, number] | null;
  /** 計測の列と値・各点の画面の px・道具の状態・断面の数。3D 表示ができる前は null。 */
  measure(): MeasureProbeState | null;
  /** 指定した px(描く面の左上からの CSS の px)のピック。3D 表示の前と当たりが無いときは null。 */
  measurePick(x: number, y: number): { readonly point: MeasurePoint; readonly depth: number } | null;
  /** 描いている POI の印(重なりの順で手前ほど後)。3D 表示ができる前は null。E2E が印を押すのに使う。 */
  poiMarkers(): PoiMarkerPosition[] | null;
}

/** 取っ手を掴む位置: 点の取っ手はその点、円弧は真ん中の折れ線の中点、軸の線は中心から + の側の面へ 3/4 の所(3 本が交わる中心を避ける)。 */
export function handleGrabPoint(h: PlacedCropHandle): { readonly x: number; readonly y: number } | null {
  if (h.point !== undefined) return { x: h.point.px[0], y: h.point.px[1] };
  const segments = h.segments ?? [];
  if (segments.length === 0) return null;
  if (h.handle.kind === 'axis') {
    const s = segments[segments.length - 1]!;
    return { x: s.pa[0] + (s.pb[0] - s.pa[0]) * 0.75, y: s.pa[1] + (s.pb[1] - s.pa[1]) * 0.75 };
  }
  const s = segments[Math.floor(segments.length / 2)]!;
  return { x: (s.pa[0] + s.pb[0]) / 2, y: (s.pa[1] + s.pb[1]) / 2 };
}

/** 体積の口が読む値。 */
export interface VolumeProbeSource {
  probe(): VolumeProbe;
  planToScreen(x: number, y: number): readonly [number, number] | null;
}

/** 口が読む CloudView の値。 */
export type RendererBudgetSource = Pick<CloudView, 'inFlightBytes' | 'retainedBytes' | 'evictedNodes' | 'deferredRequests'>;

/** 口が読む CropController の値。 */
export type RendererCropSource = Pick<CropController, 'box' | 'editable' | 'handles' | 'viewSize'>;

/** 口が読むドールハウスの値(表示の状態はサービス、オービットはナビゲータ)。 */
export interface RendererDollhouseSource {
  readonly service: Pick<DollhouseService, 'mode' | 'camera' | 'floors'>;
  readonly navigator: Pick<CloudNavigator, 'state' | 'camera'> & Partial<Pick<CloudNavigator, 'ortho' | 'viewLock'>>;
  readonly view: Pick<CloudView, 'cullNodes'>;
}

/** view・crop・dollhouse は 3D 表示ができるまで null を返す。volume は計測の部品ができるまで null を返す。measure は 3D 表示ができるまで null を返す。pois は描いている印の位置を返す口(3D 表示ができるまで null)。 */
export function createRendererProbe(view: () => RendererBudgetSource | null, crop: () => RendererCropSource | null = () => null, dollhouse: () => RendererDollhouseSource | null = () => null, volume: () => VolumeProbeSource | null = () => null, measure: () => MeasureProbeSource | null = () => null, pois: () => readonly PoiMarkerPosition[] | null = () => null): RendererProbe {
  return {
    dollhouse: () => {
      const d = dollhouse();
      if (d === null) return null;
      const state = d.navigator.state;
      const orbit = state?.kind === 'orbit' ? { target: state.orbit.target, distance: state.orbit.distance, yaw: state.orbit.yaw, pitch: state.orbit.pitch } : null;
      const eye = d.navigator.camera?.position ?? null;
      const cam = d.navigator.camera;
      const view = cam === null ? null : { position: cam.position, yaw: cam.yaw, pitch: cam.pitch };
      const counts = eye === null ? { withNormals: 0, backfacing: 0 } : countBackfacing(d.view.cullNodes(), eye);
      return { mode: d.service.mode(), camera: d.service.camera().value, orbit, floors: d.service.floors()?.length ?? 0, ...counts, view, projection: d.navigator.ortho === true ? 'ortho' : 'perspective', orthoMpp: cam?.orthoMpp ?? null, viewLock: d.navigator.viewLock ?? 'none' };
    },
    measure: () => {
      const m = measure();
      if (m === null) return null;
      const tool = m.controller.snapshot();
      const section = m.controller.section;
      return {
        items: m.measurements().map((x) => ({ id: x.id, kind: x.kind, name: x.name, visible: x.visible, points: x.points, value: m.values(x), screen: m.controller.screenOf(x.points), color: x.color ?? null, note: x.note ?? null, folder: x.folder ?? null })),
        selectedId: m.selectedId(),
        tool: { mode: tool.mode, kind: tool.kind, placing: tool.placing?.points ?? null },
        section:
          section === null
            ? null
            : section.status === 'done'
              ? { id: section.id, status: 'done', total: section.result.total, drawn: section.result.t.length, stale: section.stale, truncated: section.result.truncated }
              : { id: section.id, status: 'scanning', total: null, drawn: null, stale: false, truncated: false },
        hoverTools: m.hoverTools?.() ?? null,
        gizmo: m.gizmo?.() ?? null,
      };
    },
    measurePick: (x, y) => {
      const hit = measure()?.controller.pickAt(x, y) ?? null;
      return hit === null ? null : { point: hit.point, depth: hit.depth };
    },
    memoryBudget: () => {
      const v = view();
      return v === null ? null : { inFlightBytes: v.inFlightBytes, retainedBytes: v.retainedBytes, evictedNodes: v.evictedNodes, deferredRequests: v.deferredRequests };
    },
    crop: () => {
      const c = crop();
      if (c === null) return null;
      const handles: ProbeCropHandle[] = [];
      const { width, height } = c.viewSize();
      for (const h of c.handles()) {
        const p = handleGrabPoint(h);
        if (p !== null) handles.push({ kind: h.handle.kind, id: cropHandleId(h.handle), x: p.x, y: p.y, onScreen: p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height });
      }
      return { box: c.box, edit: c.editable, handles };
    },
    volumeResult: () => volume()?.probe() ?? null,
    planToScreen: (x, y) => volume()?.planToScreen(x, y) ?? null,
    poiMarkers: () => {
      const list = pois();
      return list === null ? null : list.map((p) => ({ id: p.id, x: p.x, y: p.y }));
    },
  };
}

export function installRendererProbe(target: object, probe: RendererProbe): void {
  (target as Record<string, unknown>)[RENDERER_PROBE_GLOBAL] = probe;
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isCountOrNull = (v: unknown): v is number | null => v === null || isCount(v);

/** E2E がレンダラから読んだ印の位置を確かめる。配列でなければ null。形の合わない項目は捨て、余分な項目は落とす。 */
export function parsePoiMarkers(value: unknown): PoiMarkerPosition[] | null {
  if (!Array.isArray(value)) return null;
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const out: PoiMarkerPosition[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const v = item as Record<string, unknown>;
    if (finite(v['id']) && finite(v['x']) && finite(v['y'])) out.push({ id: v['id'], x: v['x'], y: v['y'] });
  }
  return out;
}

/** executeJavaScript の戻りを確かめる。形が合わなければ null。 */
export function parseRendererBudget(value: unknown): RendererBudget | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!isCount(v['inFlightBytes']) || !isCountOrNull(v['retainedBytes']) || !isCountOrNull(v['evictedNodes']) || !isCountOrNull(v['deferredRequests'])) return null;
  return { inFlightBytes: v['inFlightBytes'], retainedBytes: v['retainedBytes'], evictedNodes: v['evictedNodes'], deferredRequests: v['deferredRequests'] };
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** volumeResult の戻りを確かめる。形が合わなければ null。 */
export function parseVolumeProbe(value: unknown): VolumeProbe | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!(VOLUME_PROBE_STATES as readonly unknown[]).includes(v['state']) || !isCount(v['vertices'])) return null;
  if (v['failure'] !== null && typeof v['failure'] !== 'string') return null;
  if (v['vertex'] !== null && !isCount(v['vertex'])) return null;
  let result: VolumeProbeResult | null = null;
  if (v['result'] !== null) {
    const r = v['result'] as Record<string, unknown> | undefined;
    if (typeof r !== 'object' || r === null) return null;
    const keys = ['fill', 'cut', 'area', 'maxHeight', 'points', 'excluded', 'filledRatio'] as const;
    if (!keys.every((k) => isNum(r[k]))) return null;
    result = { fill: r['fill'] as number, cut: r['cut'] as number, area: r['area'] as number, maxHeight: r['maxHeight'] as number, points: r['points'] as number, excluded: r['excluded'] as number, filledRatio: r['filledRatio'] as number };
  }
  return { state: v['state'] as VolumeProbeState, vertices: v['vertices'], result, failure: v['failure'] as string | null, vertex: v['vertex'] as number | null };
}

const isCountMap = (v: unknown): v is Record<string, number> => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every(isCount);

/** aiRun の戻りを確かめる。形が合わなければ null。 */
export function parseAiRunProbe(value: unknown): AiRunProbe | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v['state'] !== 'string' || !isCount(v['done']) || !isCount(v['total']) || !isCountMap(v['skipped'])) return null;
  if (!isCount(v['shrunk']) || !isCount(v['candidates']) || !isCountOrNull(v['pointCount']) || !isCount(v['workerBytesMax'])) return null;
  const sha = v['pointsSha256'];
  if (sha !== null && (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha))) return null;
  return {
    state: v['state'],
    done: v['done'],
    total: v['total'],
    skipped: { ...v['skipped'] },
    shrunk: v['shrunk'],
    candidates: v['candidates'],
    pointCount: v['pointCount'],
    pointsSha256: sha,
    workerBytesMax: v['workerBytesMax'],
  };
}

/** frameTimes の戻りを確かめる。数の配列でなければ null。 */
export function parseFrameTimes(value: unknown): number[] | null {
  return Array.isArray(value) && value.every(isCount) ? [...(value as number[])] : null;
}

/** aiWorkFiles の戻りを確かめる。形が合わなければ null。 */
export function parseAiWorkFiles(value: unknown): AiWorkFilesProbe | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  return isCount(v['files']) && isCount(v['bytes']) ? { files: v['files'], bytes: v['bytes'] } : null;
}

const hasOnlyKeys = (v: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []): boolean =>
  keys.every((k) => Object.hasOwn(v, k)) && Object.keys(v).every((k) => keys.includes(k) || optional.includes(k));

/** meshRun の戻りを確かめる。形が合わない・未知のキー・負の数は null。 */
export function parseMeshRunProbe(value: unknown): MeshRunProbe | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!hasOnlyKeys(v, ['state', 'stage', 'readPoints', 'representatives', 'plan'])) return null;
  if (typeof v['state'] !== 'string' || !(v['stage'] === null || typeof v['stage'] === 'string') || !isCount(v['readPoints']) || !isCount(v['representatives'])) return null;
  const plan = v['plan'];
  if (!Array.isArray(plan)) return null;
  const items: MeshRunProbe['plan'][number][] = [];
  for (const p of plan) {
    if (typeof p !== 'object' || p === null || Array.isArray(p)) return null;
    const o = p as Record<string, unknown>;
    if (!hasOnlyKeys(o, ['stage', 'state'], ['reason']) || typeof o['stage'] !== 'string' || (o['state'] !== 'run' && o['state'] !== 'skip')) return null;
    if (o['reason'] !== undefined && typeof o['reason'] !== 'string') return null;
    items.push(o['reason'] === undefined ? { stage: o['stage'], state: o['state'] } : { stage: o['stage'], state: o['state'], reason: o['reason'] as string });
  }
  return { state: v['state'], stage: v['stage'] as string | null, readPoints: v['readPoints'], representatives: v['representatives'], plan: items };
}

/** meshLayer の戻りを確かめる。形が合わない・未知のキー・負の数は null。 */
export function parseMeshLayerProbe(value: unknown): MeshLayerProbe | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!hasOnlyKeys(v, ['faces', 'marks']) || !isCount(v['faces'])) return null;
  const m = v['marks'];
  if (typeof m !== 'object' || m === null || Array.isArray(m)) return null;
  const k = m as Record<string, unknown>;
  const keys = ['far', 'filled', 'suspect', 'pointed'];
  if (!hasOnlyKeys(k, keys) || !keys.every((x) => isCount(k[x]))) return null;
  return { faces: v['faces'], marks: { far: k['far'] as number, filled: k['filled'] as number, suspect: k['suspect'] as number, pointed: k['pointed'] as number } };
}

const TILE_NAME = /^[A-Z]{1,4}[1-9][0-9]{0,5}$/;

/** meshTiledRun の戻りを確かめる。形が合わない・未知のキー・負の数は null。 */
export function parseMeshTiledRunProbe(value: unknown): MeshTiledRunProbe | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!hasOnlyKeys(v, ['state', 'counts', 'n', 'running']) || typeof v['state'] !== 'string' || v['state'].length > 32) return null;
  const c = v['counts'];
  if (typeof c !== 'object' || c === null || Array.isArray(c)) return null;
  const k = c as Record<string, unknown>;
  const keys = ['wait', 'done', 'failed', 'skipped'];
  if (!hasOnlyKeys(k, keys) || !keys.every((x) => isCount(k[x]))) return null;
  if (!(v['n'] === null || (isCount(v['n']) && (v['n'] as number) >= 1))) return null;
  const running = v['running'];
  if (!Array.isArray(running) || !running.every((r) => typeof r === 'string' && TILE_NAME.test(r))) return null;
  return { state: v['state'], counts: { wait: k['wait'] as number, done: k['done'] as number, failed: k['failed'] as number, skipped: k['skipped'] as number }, n: v['n'] as number | null, running: [...(running as string[])] };
}

/** meshTiledLayer の戻りを確かめる。形が合わない・未知のキー・負の数は null。 */
export function parseMeshTiledLayerProbe(value: unknown): MeshTiledLayerProbe | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!hasOnlyKeys(v, ['tiles', 'faces', 'gpuBytes']) || !isCount(v['faces']) || !isCount(v['gpuBytes'])) return null;
  const tiles = v['tiles'];
  if (!Array.isArray(tiles)) return null;
  const out: MeshTiledLayerProbe['tiles'][number][] = [];
  for (const t of tiles) {
    if (typeof t !== 'object' || t === null || Array.isArray(t)) return null;
    const o = t as Record<string, unknown>;
    if (!hasOnlyKeys(o, ['name', 'level', 'faces']) || typeof o['name'] !== 'string' || !TILE_NAME.test(o['name']) || !isCount(o['faces'])) return null;
    if (!(o['level'] === null || o['level'] === 0 || o['level'] === 1 || o['level'] === 2)) return null;
    out.push({ name: o['name'], level: o['level'] as 0 | 1 | 2 | null, faces: o['faces'] });
  }
  return { tiles: out, faces: v['faces'], gpuBytes: v['gpuBytes'] };
}

/** plateRun の戻りを確かめる。形が合わなければ null。 */
export function parsePlateRunProbe(value: unknown): PlateRunProbe | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const p = v['progress'];
  if (typeof p !== 'object' || p === null) return null;
  const g = p as Record<string, unknown>;
  if (!(PLATE_RUN_STAGES as readonly unknown[]).includes(g['stage']) || !isCountMap(g['skipped'])) return null;
  const counts = ['panosDone', 'panosTotal', 'clustersRead', 'clustersTotal', 'placeMismatch', 'readFailed'] as const;
  if (!counts.every((k) => isCount(g[k])) || !isCount(v['sightings']) || !isCount(v['clusters']) || !isCount(v['heldBytesMax'])) return null;
  return {
    progress: {
      stage: g['stage'] as PlateRunProbe['progress']['stage'],
      panosDone: g['panosDone'] as number,
      panosTotal: g['panosTotal'] as number,
      clustersRead: g['clustersRead'] as number,
      clustersTotal: g['clustersTotal'] as number,
      skipped: { ...(g['skipped'] as Record<string, number>) },
      placeMismatch: g['placeMismatch'] as number,
      readFailed: g['readFailed'] as number,
    },
    sightings: v['sightings'],
    clusters: v['clusters'],
    heldBytesMax: v['heldBytesMax'],
  };
}
