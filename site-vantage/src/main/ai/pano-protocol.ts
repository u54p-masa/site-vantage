// パノラマの worker thread との受け渡しと 1 通の処理(詳細設計 §15.6.2)。入口 pano-worker.ts は handlePanoMessage を呼ぶだけ。
// 正距円筒と面の画像は worker の中だけで持ち、faces を返したら捨てる(merge に要るのは面の幾何だけなので持ち越さない)。
// 世代が今と違う通知は捨てる。worker は段の間で世代を見て、新しい世代を受けていれば黙ってやめる。
import type { AiSkipReason, QuatTuple } from '../../shared/ai-api.ts';
import { GRID_HEIGHT, GRID_WIDTH, MESH_FACE_PIXELS, gridPosition, meshFaceDirection } from '../../shared/mesh-grid.ts';
import { EQUIRECT_HEIGHT, EQUIRECT_WIDTH, FACE_COUNT } from '../../shared/pano-geometry.ts';
import { minDepthToSiteAxes, remapDepthToSiteAxes, remapRgbToSiteAxes, resizeEquirect } from './axis-grid.ts';
import { cutFaces } from './cube-faces.ts';
import { buildEquirect, sampleEquirect } from './equirect.ts';
import { mergeFaces, type FaceMasks } from './face-merge.ts';
import type { TileDecoder } from './image-decode.ts';
import type { JpegEncoder } from './jpeg-encode.ts';
import { readNvrDepth } from './nvr-depth.ts';
import { readNvrLevel } from './nvr.ts';

/** 面ごとの物のマスクと確からしさ(推論の応答の塊のまま。mask は FACE_SIZE² / 8 バイト)。 */
export interface PanoMergeFace {
  readonly face: number;
  readonly objects: readonly { readonly score: number; readonly mask: Uint8Array }[];
}

/**
 * main → worker。cancel は返事を持たず、今の世代を進めるだけ(進行中の処理は次の段の間でやめる)。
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
  | { readonly type: 'cancel'; readonly generation: number };

/**
 * worker → main。faces は面の番号の順の 6 枚(各 FACE_SIZE² × 3 バイト)、union・edge は 4,096 × 2,048 の 1 ビットの格子(各 1 MiB)。
 * meshGrid の photo はサイトの軸の 4,096 × 2,048 の JPEG、faces はパノラマの向きの 6 面(マスクの予定があるときだけ)、color はサイトの軸の
 * 格子 2,048 × 1,024 × 3(双線形)、rgb はパノラマの向きの 2,048 × 1,024 × 3(深度推定の入力。color・rgb は穴の補完を行うときだけ)、
 * tile は奥行きのタイルを格子へ写したもの(無ければ null)。meshDepth の depth は格子 2,048 × 1,024、meshFaces の faces はサイトの軸の 6 面。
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
  | { readonly type: 'failure'; readonly requestId: number; readonly reason: Extract<AiSkipReason, 'panoCorrupt' | 'responseShape'> };

/** 返す通知と、transfer するバッファ。 */
export type PanoPost = (message: PanoResponse, transfer: ArrayBuffer[]) => void;

export interface PanoWorkerState {
  /** 受けた最も新しい世代。 */
  generation: number;
  /** 復号器(最初の faces で作り、以後は使い回す)。 */
  decoder: Promise<TileDecoder> | null;
  readonly loadDecoder: () => Promise<TileDecoder>;
  /** JPEG の符号化器(最初の meshGrid で作る)。 */
  encoder: Promise<JpegEncoder> | null;
  readonly loadEncoder: () => Promise<JpegEncoder>;
  /** 1 通ずつ順に処理する鎖。 */
  queue: Promise<void>;
}

const noEncoder = (): Promise<JpegEncoder> => Promise.reject(new Error('no encoder'));

export function createPanoWorkerState(loadDecoder: () => Promise<TileDecoder>, loadEncoder: () => Promise<JpegEncoder> = noEncoder): PanoWorkerState {
  return { generation: -1, decoder: null, loadDecoder, encoder: null, loadEncoder, queue: Promise.resolve() };
}

/** 段の間で他の通知(取り消しの世代)を受けられるよう、一度だけ手放す。 */
const yieldTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function isRequest(m: unknown): m is PanoRequest {
  if (typeof m !== 'object' || m === null) return false;
  const r = m as Record<string, unknown>;
  if (typeof r['generation'] !== 'number' || !Number.isSafeInteger(r['generation'])) return false;
  if (r['type'] === 'cancel') return true;
  if (typeof r['requestId'] !== 'number') return false;
  if (r['type'] === 'faces') return r['nvr'] instanceof Uint8Array;
  if (r['type'] === 'meshGrid') return r['nvr'] instanceof Uint8Array && isQuat(r['quaternion']) && typeof r['holes'] === 'boolean' && typeof r['mask'] === 'boolean';
  if (r['type'] === 'meshDepth') return r['depth'] instanceof Float32Array && isCount(r['width']) && isCount(r['height']) && isQuat(r['quaternion']);
  if (r['type'] === 'meshFaces') {
    const p = r['photo'] as Record<string, unknown> | null;
    return typeof p === 'object' && p !== null && (p['kind'] === 'jpeg' || p['kind'] === 'rgb') && p['bytes'] instanceof Uint8Array;
  }
  return r['type'] === 'merge' && Array.isArray(r['faces']);
}

const isQuat = (v: unknown): v is QuatTuple => Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/** 復号器を受ける(作れなければ null にして次の要求で作り直す)。 */
async function decoderOf(state: PanoWorkerState): Promise<TileDecoder | null> {
  state.decoder ??= state.loadDecoder();
  try {
    return await state.decoder;
  } catch {
    state.decoder = null;
    return null;
  }
}

async function encoderOf(state: PanoWorkerState): Promise<JpegEncoder | null> {
  state.encoder ??= state.loadEncoder();
  try {
    return await state.encoder;
  } catch {
    state.encoder = null;
    return null;
  }
}

/** バッファを transfer の並びへ(同じものを 2 度並べない)。 */
function buffersOf(views: readonly Uint8Array[]): ArrayBuffer[] {
  return [...new Set(views.map((v) => v.buffer as ArrayBuffer))];
}

/**
 * 1 通の処理。世代は受けた時点ですぐ進め(取り消しを待たせない)、重い処理は鎖で 1 通ずつ行う。
 * 世代が今より古い通知と形の合わない通知は何も返さずに捨てる。
 */
export function handlePanoMessage(state: PanoWorkerState, message: unknown, post: PanoPost): Promise<void> {
  if (!isRequest(message)) return Promise.resolve();
  if (message.generation < state.generation) return Promise.resolve();
  state.generation = message.generation;
  if (message.type === 'cancel') return Promise.resolve();
  const run = state.queue.then(() => runRequest(state, message, post));
  state.queue = run.catch(() => undefined);
  return run;
}

async function runRequest(state: PanoWorkerState, message: Exclude<PanoRequest, { type: 'cancel' }>, post: PanoPost): Promise<void> {
  const current = (): boolean => state.generation === message.generation;
  if (!current()) return;
  const { requestId } = message;
  if (message.type === 'meshGrid') return runMeshGrid(state, message, post, current);
  if (message.type === 'meshDepth') return runMeshDepth(message, post, current);
  if (message.type === 'meshFaces') return runMeshFaces(state, message, post, current);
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

// ---- メッシュ化(詳細設計 §17.4.2) ----

const PHOTO_W = EQUIRECT_WIDTH;
const PHOTO_H = EQUIRECT_HEIGHT;

async function runMeshGrid(state: PanoWorkerState, message: Extract<PanoRequest, { type: 'meshGrid' }>, post: PanoPost, current: () => boolean): Promise<void> {
  const { requestId } = message;
  const decoder = await decoderOf(state);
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
  const encoder = await encoderOf(state);
  if (!current()) return;
  if (encoder === null) {
    post({ type: 'failure', requestId, reason: 'panoCorrupt' }, []);
    return;
  }
  const photo = encoder.encode(photoRgb, PHOTO_W, PHOTO_H);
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
    const decoder = await decoderOf(state);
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
