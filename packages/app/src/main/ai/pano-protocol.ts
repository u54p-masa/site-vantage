// パノラマの worker thread との受け渡しと 1 通の処理(詳細設計 §15.6.2・§16.5.5)。入口 pano-worker.ts は handlePanoMessage を呼ぶだけ。
// 正距円筒と面の画像は worker の中だけで持ち、faces を返したら捨てる(merge に要るのは面の幾何だけなので持ち越さない)。
// 世代が今と違う通知は捨てる。worker は段の間で世代を見て、新しい世代を受けていれば黙ってやめる。
// プレート(§16.5.5): .nvr のバイト列は plateFaces から plateCrop の済みか release まで持つ(切り出しは点の後になるため)。
// 持つのは今と先読みの 2 枚までで、3 枚目の plateFaces は最も古いものを捨ててから受ける。世代が進めば古い世代のものを捨てる。
// メッシュ化(§17.4.2): meshGrid・meshDepth・meshFaces は .nvr を持たず、1 通で済ませる。
// パノラマの表示(§21.3.3): viewPano は段を選んで復号し、指定の横幅の正距円筒の JPEG にして返す。.nvr を持ち越さない。
import type { AiSkipReason, QuatTuple } from '../../shared/ai-api.ts';
import { GRID_HEIGHT, GRID_WIDTH, MESH_FACE_PIXELS, gridPosition, meshFaceDirection } from '../../shared/mesh-grid.ts';
import type { PlateShape, PlateStorageReason } from '../../shared/plate-api.ts';
import { EQUIRECT_HEIGHT, EQUIRECT_WIDTH, FACE_COUNT, FINE_EQUIRECT_WIDTH } from '../../shared/pano-geometry.ts';
import { minDepthToSiteAxes, remapDepthToSiteAxes, remapRgbToSiteAxes, resizeEquirect } from './axis-grid.ts';
import { cutFaces, cutFineFaces } from './cube-faces.ts';
import { buildEquirect, sampleEquirect } from './equirect.ts';
import { mergeFaces, mergePlates, type FaceMasks, type PlateFaceMasks, type PlateSighting } from './face-merge.ts';
import { JPEG_OPTIONS, type JpegEncoder, type TileDecoder } from './image-decode.ts';
import { PHOTO_JPEG_OPTIONS } from './jpeg-encode.ts';
import { readNvrDepth } from './nvr-depth.ts';
import { LEVEL_ENTRIES, decodeLevel, parseNvr, readNvrLevel, selectLevel, type LevelReplacement, type NvrArchive } from './nvr.ts';
import { cropPlates, type PlateCropItem, type PlateCropResult } from './plate-crop.ts';

/** 面ごとの物のマスクと確からしさ(推論の応答の塊のまま。mask は FACE_SIZE² / 8 バイト)。 */
export interface PanoMergeFace {
  readonly face: number;
  readonly objects: readonly { readonly score: number; readonly mask: Uint8Array }[];
}

/** 面ごとのプレートのマスクとグループの候補(plateMerge。mask は FACE_SIZE² / 8 バイト、face は 6 面の 0〜5 か細かく探す 24 面の 0〜23)。 */
export type PanoPlateMergeFace = PlateFaceMasks;

/** 切り出しの 1 件(plateCrop)。 */
export type PanoPlateCropItem = PlateCropItem;

/**
 * main → worker。cancel は返事を持たず、今の世代を進めるだけ(進行中の処理は次の段の間でやめる)。release も返事を持たない。
 * plateFaces・plateMerge・plateCrop・release はプレートの読み取り(詳細設計 §16.5.5)。
 * meshGrid・meshDepth・meshFaces はメッシュ化のパノラマの準備(詳細設計 §17.4.2)。quaternion は PanoImage.quaternion(局所 → サイト)。
 */
export type PanoRequest =
  | { readonly type: 'faces'; readonly generation: number; readonly requestId: number; readonly nvr: Uint8Array }
  | { readonly type: 'merge'; readonly generation: number; readonly requestId: number; readonly faces: readonly PanoMergeFace[] }
  | {
      readonly type: 'meshGrid';
      readonly generation: number;
      readonly requestId: number;
      readonly nvr: Uint8Array;
      readonly quaternion: QuatTuple;
      /** 穴の補完を行う(写真の色の格子と深度推定の入力を返す)。 */
      readonly holes: boolean;
      /** 写り込みのマスクが予定にある(cutFaces の 6 面を返す)。 */
      readonly mask: boolean;
    }
  | { readonly type: 'meshDepth'; readonly generation: number; readonly requestId: number; readonly depth: Float32Array; readonly width: number; readonly height: number; readonly quaternion: QuatTuple }
  | { readonly type: 'meshFaces'; readonly generation: number; readonly requestId: number; readonly photo: { readonly kind: 'jpeg' | 'rgb'; readonly bytes: Uint8Array } }
  | { readonly type: 'cancel'; readonly generation: number }
  | { readonly type: 'plateFaces'; readonly generation: number; readonly requestId: number; readonly nvr: Uint8Array; readonly fine: boolean }
  | { readonly type: 'plateMerge'; readonly generation: number; readonly requestId: number; readonly faces: readonly PanoPlateMergeFace[] }
  | {
      readonly type: 'plateCrop';
      readonly generation: number;
      readonly requestId: number;
      readonly items: readonly PanoPlateCropItem[];
      /** 真なら済んだ後も .nvr を持ち続ける(1 枚の切り出しを PLATE_LIMITS.cropsPerCall ごとに分けて送るとき。最後の 1 通は偽か省く)。 */
      readonly keep?: boolean;
    }
  | { readonly type: 'release'; readonly generation: number; readonly requestId: number }
  /**
   * パノラマの表示の写真(§21.3.3)。width は正距円筒の横(縦はその半分)。
   * replace はマスクのプレビュー(§73.14.5。キューブの型だけ main が添える): 一番細かい段の差し替えのタイル(region は段の中の 0〜47)。
   */
  | { readonly type: 'viewPano'; readonly generation: number; readonly requestId: number; readonly nvr: Uint8Array; readonly width: number; readonly replace?: readonly LevelReplacement[] };


/**
 * failure の理由。panoCorrupt は .nvr・タイルの壊れ、responseShape は merge・plateMerge のマスクの長さ・形の不正、
 * workFile は切り出しの符号化の失敗(実行を止める。§15.9.2)、notHeld は持っていない(済み・release・捨てた)要求 ID への plateMerge・plateCrop、
 * badRequest は plateCrop の列の形の不正。
 */
export type PanoFailureReason = Extract<AiSkipReason, 'panoCorrupt' | 'responseShape'> | Extract<PlateStorageReason, 'workFile'> | 'notHeld' | 'badRequest';

/**
 * worker → main。faces は面の番号の順の 6 枚(各 FACE_SIZE² × 3 バイト)、union・edge は 4,096 × 2,048 の 1 ビットの格子(各 1 MiB)。
 * meshGrid の photo はサイトの軸の 4,096 × 2,048 の JPEG、faces はパノラマの向きの 6 面(マスクの予定があるときだけ)、color はサイトの軸の
 * 格子 2,048 × 1,024 × 3(双線形)、rgb はパノラマの向きの 2,048 × 1,024 × 3(深度推定の入力。color・rgb は穴の補完を行うときだけ)、
 * tile は奥行きのタイルを格子へ写したもの(無ければ null)。meshDepth の depth は格子 2,048 × 1,024、meshFaces の faces はサイトの軸の 6 面。
 * plateFaces の faces は 6 枚か細かく探す 24 枚、plateMerged の sightings は写りの列(4,096 × 2,048 の基準)、plateCropped の crops は切り出しの順。
 */
export type PanoResponse =
  | { readonly type: 'faces'; readonly requestId: number; readonly faces: readonly Uint8Array[] }
  | { readonly type: 'merged'; readonly requestId: number; readonly union: Uint8Array; readonly edge: Uint8Array; readonly objects: number }
  | {
      readonly type: 'meshGrid';
      readonly requestId: number;
      readonly photo: Uint8Array;
      readonly faces: readonly Uint8Array[] | null;
      readonly color: Uint8Array | null;
      readonly rgb: Uint8Array | null;
      readonly tile: { readonly depth: Float32Array; readonly count: Uint8Array } | null;
    }
  | { readonly type: 'meshDepth'; readonly requestId: number; readonly depth: Float32Array }
  | { readonly type: 'meshFaces'; readonly requestId: number; readonly faces: readonly Uint8Array[] }
  | { readonly type: 'plateFaces'; readonly requestId: number; readonly faces: readonly Uint8Array[] }
  | { readonly type: 'plateMerged'; readonly requestId: number; readonly sightings: readonly PlateSighting[] }
  | { readonly type: 'plateCropped'; readonly requestId: number; readonly crops: readonly PlateCropResult[] }
  | { readonly type: 'viewPano'; readonly requestId: number; readonly jpeg: Uint8Array; readonly width: number; readonly height: number }
  | { readonly type: 'failure'; readonly requestId: number; readonly reason: PanoFailureReason };

/** 返す通知と、transfer するバッファ。 */
export type PanoPost = (message: PanoResponse, transfer: ArrayBuffer[]) => void;

/** プレートの .nvr を持つ数(今と先読み)。 */
export const PLATE_HELD_MAX = 2;

/** 持っているプレートのパノラマ。 */
export interface HeldPano {
  readonly generation: number;
  readonly archive: NvrArchive;
  readonly fine: boolean;
}

export interface PanoWorkerState {
  /** 受けた最も新しい世代。 */
  generation: number;
  /** 復号器(最初の faces で作り、以後は使い回す)。 */
  decoder: Promise<TileDecoder> | null;
  readonly loadDecoder: () => Promise<TileDecoder>;
  /** JPEG の符号化器(最初の plateCrop か meshGrid で作り、以後は使い回す)。 */
  encoder: Promise<JpegEncoder> | null;
  readonly loadEncoder: () => Promise<JpegEncoder>;
  /** 要求 ID → 持っているプレートのパノラマ(受けた順)。 */
  readonly held: Map<number, HeldPano>;
  /** 1 通ずつ順に処理する鎖。 */
  queue: Promise<void>;
}

const noEncoder = (): Promise<JpegEncoder> => Promise.reject(new Error('符号化器が無い'));

export function createPanoWorkerState(loadDecoder: () => Promise<TileDecoder>, loadEncoder: () => Promise<JpegEncoder> = noEncoder): PanoWorkerState {
  return { generation: -1, decoder: null, loadDecoder, encoder: null, loadEncoder, held: new Map(), queue: Promise.resolve() };
}

/** 段の間で他の通知(取り消しの世代)を受けられるよう、一度だけ手放す。 */
const yieldTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function isRequest(m: unknown): m is PanoRequest {
  if (typeof m !== 'object' || m === null) return false;
  const r = m as Record<string, unknown>;
  if (typeof r['generation'] !== 'number' || !Number.isSafeInteger(r['generation'])) return false;
  if (r['type'] === 'cancel') return true;
  if (typeof r['requestId'] !== 'number') return false;
  switch (r['type']) {
    case 'faces':
      return r['nvr'] instanceof Uint8Array;
    case 'merge':
    case 'plateMerge':
      return Array.isArray(r['faces']);
    case 'plateFaces':
      return r['nvr'] instanceof Uint8Array && typeof r['fine'] === 'boolean';
    case 'plateCrop':
      return Array.isArray(r['items']) && (r['keep'] === undefined || typeof r['keep'] === 'boolean');
    case 'release':
      return true;
    case 'meshGrid':
      return r['nvr'] instanceof Uint8Array && isQuat(r['quaternion']) && typeof r['holes'] === 'boolean' && typeof r['mask'] === 'boolean';
    case 'meshDepth':
      return r['depth'] instanceof Float32Array && isCount(r['width']) && isCount(r['height']) && isQuat(r['quaternion']);
    case 'viewPano':
      return r['nvr'] instanceof Uint8Array && isCount(r['width']) && (r['width'] as number) % 2 === 0 && (r['replace'] === undefined || isReplace(r['replace']));
    case 'meshFaces': {
      const p = r['photo'] as Record<string, unknown> | null;
      return typeof p === 'object' && p !== null && (p['kind'] === 'jpeg' || p['kind'] === 'rgb') && p['bytes'] instanceof Uint8Array;
    }
    default:
      return false;
  }
}

const isFiniteTuple = (v: unknown, n: number): boolean => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** 切り出しの形の大まかな確かめ(値の範囲の検証は main の plates:crop の口が済ませている)。 */
function isShape(v: unknown): v is PlateShape {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  if (!isFiniteTuple(s['center'], 3) || !isFiniteTuple(s['n'], 3)) return false;
  if (s['kind'] === 'plane') return isFiniteTuple(s['e1'], 3) && isFiniteTuple(s['e2'], 3) && typeof s['w'] === 'number' && typeof s['h'] === 'number' && (s['w'] as number) > 0 && (s['h'] as number) > 0;
  if (s['kind'] === 'cylinder') {
    return isFiniteTuple(s['axis'], 3) && isFiniteTuple(s['axisPoint'], 3) && typeof s['radius'] === 'number' && (s['radius'] as number) > 0 && isFiniteTuple(s['tRange'], 2) && isFiniteTuple(s['phiRange'], 2);
  }
  return false;
}

function isCropItem(v: unknown): v is PlateCropItem {
  if (typeof v !== 'object' || v === null) return false;
  const c = v as Record<string, unknown>;
  return typeof c['cropId'] === 'string' && isShape(c['shape']) && isFiniteTuple(c['panoPosition'], 3) && isFiniteTuple(c['q'], 4);
}

/** viewPano の差し替えの列の形(§73.14.5): 要素は region が 0〜47(キューブの段の項目の数の内)の整数、bytes が Uint8Array。 */
function isReplace(v: unknown): v is readonly LevelReplacement[] {
  if (!Array.isArray(v)) return false;
  return v.every((p) => {
    if (typeof p !== 'object' || p === null) return false;
    const e = p as Record<string, unknown>;
    return Number.isInteger(e['region']) && (e['region'] as number) >= 0 && (e['region'] as number) < LEVEL_ENTRIES.cubemap && e['bytes'] instanceof Uint8Array;
  });
}

const isQuat = (v: unknown): v is QuatTuple => Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/** バッファを transfer の並びへ(同じものを 2 度並べない)。 */
function buffersOf(views: readonly Uint8Array[]): ArrayBuffer[] {
  return [...new Set(views.map((v) => v.buffer as ArrayBuffer))];
}

/**
 * 1 通の処理。世代は受けた時点ですぐ進め(取り消しを待たせない)、重い処理は鎖で 1 通ずつ行う。
 * 世代が今より古い通知と形の合わない通知は何も返さずに捨てる(形の崩れた viewPano だけは failure を返す)。
 */
export function handlePanoMessage(state: PanoWorkerState, message: unknown, post: PanoPost): Promise<void> {
  if (!isRequest(message)) {
    // 形の崩れた viewPano(奇数の幅・差し替えの列の誤りなど)は、main の待ちを残さないよう failure を返す(詳細設計 §73.14.5)。
    const requestId = malformedViewPanoId(message, state.generation);
    if (requestId !== null) post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
    return Promise.resolve();
  }
  if (message.generation < state.generation) return Promise.resolve();
  state.generation = message.generation;
  // 世代が進めば、古い世代のプレートの .nvr を捨てる。
  for (const [id, held] of state.held) if (held.generation < state.generation) state.held.delete(id);
  if (message.type === 'cancel') return Promise.resolve();
  const run = state.queue.then(() => runRequest(state, message, post));
  state.queue = run.catch(() => undefined);
  return run;
}

/** 形の崩れた viewPano の requestId(世代と requestId が読め、世代が今より古くないときだけ。ほかは null)。 */
function malformedViewPanoId(m: unknown, generation: number): number | null {
  if (typeof m !== 'object' || m === null) return null;
  const r = m as Record<string, unknown>;
  if (r['type'] !== 'viewPano' || !Number.isSafeInteger(r['generation']) || (r['generation'] as number) < generation) return null;
  return Number.isSafeInteger(r['requestId']) ? (r['requestId'] as number) : null;
}

/** 復号器を得る。作れなければ(wasm の欠け・壊れ)次の要求で作り直すよう控えを消して null。 */
async function getDecoder(state: PanoWorkerState): Promise<TileDecoder | null> {
  state.decoder ??= state.loadDecoder();
  try {
    return await state.decoder;
  } catch {
    state.decoder = null;
    return null;
  }
}

async function getEncoder(state: PanoWorkerState): Promise<JpegEncoder | null> {
  state.encoder ??= state.loadEncoder();
  try {
    return await state.encoder;
  } catch {
    state.encoder = null;
    return null;
  }
}

async function runRequest(state: PanoWorkerState, message: Exclude<PanoRequest, { type: 'cancel' }>, post: PanoPost): Promise<void> {
  const current = (): boolean => state.generation === message.generation;
  if (!current()) return;
  const { requestId } = message;
  if (message.type === 'meshGrid') return runMeshGrid(state, message, post, current);
  if (message.type === 'meshDepth') return runMeshDepth(message, post, current);
  if (message.type === 'meshFaces') return runMeshFaces(state, message, post, current);
  if (message.type === 'viewPano') return runViewPano(state, message, post, current);
  if (message.type === 'plateFaces' || message.type === 'plateMerge' || message.type === 'plateCrop' || message.type === 'release') {
    await runPlateRequest(state, message, post, current);
    return;
  }
  if (message.type === 'faces') {
    state.decoder ??= state.loadDecoder();
    let decoder: TileDecoder;
    try {
      decoder = await state.decoder;
    } catch {
      // 復号器を作れない(wasm の欠け・壊れ)。待ち手を残さないようそのパノラマを飛ばし、次の要求で作り直す。
      state.decoder = null;
      post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
      return;
    }
    let level;
    try {
      level = await readNvrLevel(message.nvr, decoder);
    } catch {
      level = null;
    }
    if (!current()) return;
    if (level === null) {
      post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
      return;
    }
    await yieldTurn();
    if (!current()) return;
    const equirect = buildEquirect(level);
    await yieldTurn();
    if (!current()) return;
    const faces = cutFaces(equirect);
    if (!current()) return;
    post({ type: 'faces', requestId, faces }, buffersOf(faces));
    return;
  }
  const input: FaceMasks[] = [];
  for (const f of message.faces) {
    if (typeof f !== 'object' || f === null || !Array.isArray(f.objects) || !f.objects.every((o) => typeof o === 'object' && o !== null && o.mask instanceof Uint8Array)) {
      post({ type: 'failure', requestId, reason: 'responseShape' }, []);
      return;
    }
    input.push({ face: f.face, masks: f.objects.map((o) => o.mask) });
  }
  await yieldTurn();
  if (!current()) return;
  const merged = mergeFaces(input);
  if (!current()) return;
  if (merged === null) {
    post({ type: 'failure', requestId, reason: 'responseShape' }, []);
    return;
  }
  post({ type: 'merged', requestId, union: merged.union.bits, edge: merged.edge.bits, objects: merged.objects }, buffersOf([merged.union.bits, merged.edge.bits]));
}

/** 段の間で手放し、世代が今のままか。 */
async function stillCurrent(current: () => boolean): Promise<boolean> {
  await yieldTurn();
  return current();
}

/** プレートの通知(§16.5.5)。 */
async function runPlateRequest(
  state: PanoWorkerState,
  message: Extract<PanoRequest, { type: 'plateFaces' | 'plateMerge' | 'plateCrop' | 'release' }>,
  post: PanoPost,
  current: () => boolean,
): Promise<void> {
  const { requestId } = message;
  if (message.type === 'release') {
    state.held.delete(requestId);
    return;
  }
  if (message.type === 'plateFaces') {
    // 3 枚目は最も古いものを捨ててから受ける(同じ要求 ID の送り直しは置き換える)。
    state.held.delete(requestId);
    while (state.held.size >= PLATE_HELD_MAX) state.held.delete(state.held.keys().next().value as number);
    const decoder = await getDecoder(state);
    if (decoder === null) {
      post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
      return;
    }
    const archive = parseNvr(message.nvr);
    const levelIndex = archive === null ? null : selectLevel(archive, message.fine ? FINE_EQUIRECT_WIDTH : undefined);
    let level = null;
    try {
      level = archive === null || levelIndex === null ? null : await decodeLevel(archive, levelIndex, decoder);
    } catch {
      level = null;
    }
    if (!current()) return;
    if (archive === null || level === null) {
      post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
      return;
    }
    state.held.set(requestId, { generation: message.generation, archive, fine: message.fine });
    if (!(await stillCurrent(current))) return;
    const equirect = buildEquirect(level, message.fine ? FINE_EQUIRECT_WIDTH : undefined);
    if (!(await stillCurrent(current))) return;
    const faces = message.fine ? cutFineFaces(equirect) : cutFaces(equirect);
    if (!current()) return;
    post({ type: 'plateFaces', requestId, faces }, buffersOf(faces));
    return;
  }
  const held = state.held.get(requestId);
  if (held === undefined) {
    post({ type: 'failure', requestId, reason: 'notHeld' }, []);
    return;
  }
  if (message.type === 'plateMerge') {
    if (!(await stillCurrent(current))) return;
    const sightings = mergePlates(message.faces, held.fine);
    if (!current()) return;
    if (sightings === null) {
      post({ type: 'failure', requestId, reason: 'responseShape' }, []);
      return;
    }
    post({ type: 'plateMerged', requestId, sightings }, []);
    return;
  }
  if (!message.items.every(isCropItem)) {
    post({ type: 'failure', requestId, reason: 'badRequest' }, []);
    return;
  }
  const decoder = await getDecoder(state);
  if (decoder === null) {
    post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
    return;
  }
  const encoder = await getEncoder(state);
  if (encoder === null) {
    post({ type: 'failure', requestId, reason: 'workFile' }, []);
    return;
  }
  const outcome = await cropPlates(held.archive, message.items, decoder, encoder, () => stillCurrent(current));
  if (outcome === null || !current()) return;
  if (message.keep !== true) state.held.delete(requestId);
  if (!outcome.ok) {
    post({ type: 'failure', requestId, reason: outcome.reason }, []);
    return;
  }
  const images = outcome.crops.flatMap((c) => [c.crop, c.context]).filter((b): b is Uint8Array => b !== null);
  post({ type: 'plateCropped', requestId, crops: outcome.crops }, buffersOf(images));
}

// ---- メッシュ化(詳細設計 §17.4.2) ----

const PHOTO_W = EQUIRECT_WIDTH;
const PHOTO_H = EQUIRECT_HEIGHT;

async function runMeshGrid(state: PanoWorkerState, message: Extract<PanoRequest, { type: 'meshGrid' }>, post: PanoPost, current: () => boolean): Promise<void> {
  const { requestId } = message;
  const decoder = await getDecoder(state);
  if (!current()) return;
  if (decoder === null) {
    post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
    return;
  }
  let level;
  try {
    // .nvr の復号はこの 1 回だけ(面・写真・色・深度推定の入力をここから作る)。
    level = await readNvrLevel(message.nvr, decoder);
  } catch {
    level = null;
  }
  if (!current()) return;
  if (level === null) {
    post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
    return;
  }
  await yieldTurn();
  if (!current()) return;
  const equirect = buildEquirect(level);
  await yieldTurn();
  if (!current()) return;
  const q = message.quaternion;
  const photoRgb = remapRgbToSiteAxes(equirect, PHOTO_W, PHOTO_H, q, PHOTO_W, PHOTO_H);
  await yieldTurn();
  if (!current()) return;
  const encoder = await getEncoder(state);
  if (!current()) return;
  if (encoder === null) {
    post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
    return;
  }
  const photo = await encoder.encode(photoRgb, PHOTO_W, PHOTO_H, PHOTO_JPEG_OPTIONS).catch(() => null);
  if (!current()) return;
  if (photo === null) {
    post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
    return;
  }
  await yieldTurn();
  if (!current()) return;
  const faces = message.mask ? cutFaces(equirect) : null;
  if (!current()) return;
  const color = message.holes ? remapRgbToSiteAxes(equirect, PHOTO_W, PHOTO_H, q, GRID_WIDTH, GRID_HEIGHT) : null;
  const rgb = message.holes ? resizeEquirect(equirect, PHOTO_W, PHOTO_H, GRID_WIDTH, GRID_HEIGHT) : null;
  const tileRead = readNvrDepth(message.nvr);
  const tile = tileRead === null ? null : minDepthToSiteAxes(tileRead.depth, tileRead.width, tileRead.height, q);
  if (!current()) return;
  const views: Uint8Array[] = [photo, ...(faces ?? []), ...(color === null ? [] : [color]), ...(rgb === null ? [] : [rgb])];
  const transfer = buffersOf(views);
  if (tile !== null) transfer.push(tile.depth.buffer as ArrayBuffer, tile.count.buffer as ArrayBuffer);
  post({ type: 'meshGrid', requestId, photo, faces, color, rgb, tile }, transfer);
}

function runMeshDepth(message: Extract<PanoRequest, { type: 'meshDepth' }>, post: PanoPost, current: () => boolean): void {
  const { requestId, depth, width, height } = message;
  if (depth.length !== width * height) {
    post({ type: 'failure', requestId, reason: 'responseShape' }, []);
    return;
  }
  const out = remapDepthToSiteAxes(depth, width, height, message.quaternion);
  if (!current()) return;
  post({ type: 'meshDepth', requestId, depth: out }, [out.buffer as ArrayBuffer]);
}

async function runMeshFaces(state: PanoWorkerState, message: Extract<PanoRequest, { type: 'meshFaces' }>, post: PanoPost, current: () => boolean): Promise<void> {
  const { requestId, photo } = message;
  let rgb: Uint8Array | null = null;
  if (photo.kind === 'rgb') {
    rgb = photo.bytes.byteLength === PHOTO_W * PHOTO_H * 3 ? photo.bytes : null;
  } else {
    const decoder = await getDecoder(state);
    const tile = decoder === null ? null : await decoder.decode(photo.bytes).catch(() => null);
    rgb = tile !== null && tile.width === PHOTO_W && tile.height === PHOTO_H ? tile.rgb : null;
  }
  if (!current()) return;
  if (rgb === null) {
    post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
    return;
  }
  await yieldTurn();
  if (!current()) return;
  const S = MESH_FACE_PIXELS;
  const faces: Uint8Array[] = [];
  for (let f = 0; f < FACE_COUNT; f++) {
    const out = new Uint8Array(S * S * 3);
    for (let b = 0; b < S; b++) {
      for (let a = 0; a < S; a++) {
        // 写真はサイトの軸の約束(mesh-grid.ts の式を 4,096 × 2,048 へ広げたもの)。
        const [gy, gx] = gridPosition(meshFaceDirection(f, a + 0.5, b + 0.5));
        sampleEquirect(rgb, PHOTO_W, PHOTO_H, (gx * PHOTO_W) / GRID_WIDTH, (gy * PHOTO_H) / GRID_HEIGHT, out, (b * S + a) * 3);
      }
    }
    faces.push(out);
    await yieldTurn();
    if (!current()) return;
  }
  post({ type: 'meshFaces', requestId, faces }, buffersOf(faces));
}

/**
 * パノラマの表示の写真(§21.3.3): 横 width 以上の最も浅い段を復号し、横 width の正距円筒の JPEG にする。読めなければ panoCorrupt。
 * replace が空でなければ、一番細かい段を差し替えて復号してから横 width にする(マスクのプレビュー。§73.14.5)。
 */
async function runViewPano(state: PanoWorkerState, message: Extract<PanoRequest, { type: 'viewPano' }>, post: PanoPost, current: () => boolean): Promise<void> {
  const { requestId, width } = message;
  const fail = (): void => post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
  const decoder = await getDecoder(state);
  if (decoder === null) return fail();
  let level;
  try {
    level = await readNvrLevel(message.nvr, decoder, width, message.replace);
  } catch {
    level = null;
  }
  if (!current()) return;
  if (level === null) return fail();
  const rgb = buildEquirect(level, width);
  const encoder = await getEncoder(state);
  if (encoder === null) return fail();
  let jpeg: Uint8Array;
  try {
    jpeg = await encoder.encode(rgb, width, width / 2, JPEG_OPTIONS);
  } catch {
    return fail();
  }
  if (!current()) return;
  post({ type: 'viewPano', requestId, jpeg, width, height: width / 2 }, buffersOf([jpeg]));
}
