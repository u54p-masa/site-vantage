// パノラマの worker thread との受け渡しと 1 通の処理(詳細設計 §15.6.2)。入口 pano-worker.ts は handlePanoMessage を呼ぶだけ。
// 正距円筒と面の画像は worker の中だけで持ち、faces を返したら捨てる(merge に要るのは面の幾何だけなので持ち越さない)。
// 世代が今と違う通知は捨てる。worker は段の間で世代を見て、新しい世代を受けていれば黙ってやめる。
import type { AiSkipReason } from '../../shared/ai-api.ts';
import { cutFaces } from './cube-faces.ts';
import { buildEquirect } from './equirect.ts';
import { mergeFaces, type FaceMasks } from './face-merge.ts';
import type { TileDecoder } from './image-decode.ts';
import { readNvrLevel } from './nvr.ts';

/** 面ごとの物のマスクと確からしさ(推論の応答の塊のまま。mask は FACE_SIZE² / 8 バイト)。 */
export interface PanoMergeFace {
  readonly face: number;
  readonly objects: readonly { readonly score: number; readonly mask: Uint8Array }[];
}

/** main → worker。cancel は返事を持たず、今の世代を進めるだけ(進行中の処理は次の段の間でやめる)。 */
export type PanoRequest =
  | { readonly type: 'faces'; readonly generation: number; readonly requestId: number; readonly nvr: Uint8Array }
  | { readonly type: 'merge'; readonly generation: number; readonly requestId: number; readonly faces: readonly PanoMergeFace[] }
  | { readonly type: 'cancel'; readonly generation: number };

/** worker → main。faces は面の番号の順の 6 枚(各 FACE_SIZE² × 3 バイト)、union・edge は 4,096 × 2,048 の 1 ビットの格子(各 1 MiB)。 */
export type PanoResponse =
  | { readonly type: 'faces'; readonly requestId: number; readonly faces: readonly Uint8Array[] }
  | { readonly type: 'merged'; readonly requestId: number; readonly union: Uint8Array; readonly edge: Uint8Array; readonly objects: number }
  | { readonly type: 'failure'; readonly requestId: number; readonly reason: Extract<AiSkipReason, 'panoCorrupt' | 'responseShape'> };

/** 返す通知と、transfer するバッファ。 */
export type PanoPost = (message: PanoResponse, transfer: ArrayBuffer[]) => void;

export interface PanoWorkerState {
  /** 受けた最も新しい世代。 */
  generation: number;
  /** 復号器(最初の faces で作り、以後は使い回す)。 */
  decoder: Promise<TileDecoder> | null;
  readonly loadDecoder: () => Promise<TileDecoder>;
  /** 1 通ずつ順に処理する鎖。 */
  queue: Promise<void>;
}

export function createPanoWorkerState(loadDecoder: () => Promise<TileDecoder>): PanoWorkerState {
  return { generation: -1, decoder: null, loadDecoder, queue: Promise.resolve() };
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
  return r['type'] === 'merge' && Array.isArray(r['faces']);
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
