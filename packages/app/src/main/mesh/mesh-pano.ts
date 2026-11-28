// 1 枚のパノラマの準備(詳細設計 §17.4.2、機能設計 §16.5.2・§16.5.6・§16.5.7)。1 つの作業(実行)ごとに 1 つ作る。
// .nvr の読み → パノラマの worker thread の meshGrid(写真・6 面・色・深度推定の入力・奥行きのタイル)→ 写り込みのマスク(語ごとの segment と merge)
// → 深度推定(panoDepth と meshDepth)→ 格子のファイル pano-<n>.grid と写真 pano-<n>.jpg、の順に行う。gpu の要求は 1 つずつ順に投入する。
// 格子のファイルは同じ作業の中で画像 ID ごとに 1 つで、2 回目は書いた格子を使い回して同じ答えを返す。
import { randomUUID } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MeshPanoPrepared, MeshReason, MeshUseState } from '../../shared/mesh-api.ts';
import { GRID_HEIGHT, GRID_PIXELS, GRID_WIDTH } from '../../shared/mesh-grid.ts';
import { FACE_COUNT, FACE_SIZE } from '../../shared/pano-geometry.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import type { PanoWorkerPort } from '../ai/ai-service.ts';
import { dilateGridMask, orBits, remapMaskToSiteAxes } from '../ai/axis-grid.ts';
import { buildFrames, readFrames } from '../ai/frames.ts';
import type { PanoMergeFace, PanoRequest, PanoResponse } from '../ai/pano-protocol.ts';
import { fetchNvr as defaultFetchNvr, type PanoImage, type PanoSourcePort } from '../ai/pano-source.ts';
import { type Capabilities, type InferenceProvider, type JobEvent, type JobRequest, type JobResult, checkRequest } from '../ai/provider/inference-provider.ts';

/** 写り込みの語(機能設計 §16.5.6。§16.11 の照合で決め直す)。 */
export const MASK_WORDS: readonly string[] = ['person', 'glass', 'cardboard box', 'ladder', 'cart', 'bucket'];
/** 写り込みの切り出しの確からしさ。 */
export const MASK_THRESHOLD = 0.5;
/** マスクを格子へ写した後に広げる画素。 */
export const MASK_DILATE_PX = 2;
/** 取り消しの後に worker の次の通知を待つ猶予(ai-service.ts と同じ 2 秒)。 */
export const PANO_WORKER_GRACE_MS = 2_000;

const EQ_W = 4096;
const EQ_H = 2048;
const MASK_BYTES = GRID_PIXELS / 8;
const FACE_RGB_BYTES = FACE_SIZE * FACE_SIZE * 3;
const TERMINAL = new Set<JobEvent['state']>(['done', 'failed', 'cancelled']);
/** 面の状態 → そのパノラマのその使い道を飛ばす理由。 */
const FACE_SKIP: Readonly<Record<string, MeshReason>> = { badFormat: 'faceFormat', timeout: 'faceTimeout', modelFailed: 'faceModel' };

/** 使う推論の口。 */
export type MeshPanoProvider = Pick<InferenceProvider, 'submit' | 'onJob' | 'cancel' | 'result'>;

export interface MeshPanoDeps {
  /** 作業の置き場(§17.2.5)。 */
  readonly workDir: string;
  readonly provider: MeshPanoProvider;
  /** 投入の前に checkRequest に渡す能力。 */
  readonly caps: Pick<Capabilities, 'requestKinds' | 'methods' | 'limits'>;
  /** gpu の要求の段。 */
  readonly tier: number;
  /** .nvr の取得の口(SiteSession の PinSource)。 */
  readonly source: PanoSourcePort;
  /** パノラマの worker thread を作る(最初の要求で作り、error・exit・猶予の切れで捨てて次の要求で作り直す)。 */
  readonly createWorker: () => PanoWorkerPort;
  /** 段階の予定(写り込みのマスク・穴の補完の深度推定)。 */
  readonly plan: { readonly mask: boolean; readonly depthEstimate: boolean };
  readonly words?: readonly string[];
  readonly uuid?: () => string;
  /** 既定は pano-source.ts の fetchNvr。 */
  readonly fetchNvr?: typeof defaultFetchNvr;
}

/** 格子のファイルの見出し(pano-<n>.grid。枠の形 §15.2.1 の見出し)。 */
export interface MeshGridHeader {
  readonly format: 'sv-mesh-grid';
  readonly version: 1;
  readonly index: number;
  readonly imageId: number;
  /** 奥行きの出どころ(点群の奥行きを待つ間は null)。 */
  readonly source: 'tile' | 'cloud' | null;
  /** 奥行きが正の画素の数。 */
  readonly depthPixels: number;
  /** マスクを切り出せたか(偽ならマスクの塊は全部 0)。 */
  readonly mask: boolean;
  /** 深度推定と写真の色の塊を持つか。 */
  readonly estimate: boolean;
}

/** 格子の中身。depth・estimate は float32 × 2,048 × 1,024(m、0 は無い)、count は u8、mask は 1 ビット、color は u8 × 3(サイトの軸)。 */
export interface MeshGridData {
  readonly header: MeshGridHeader;
  readonly depth: Float32Array;
  readonly count: Uint8Array;
  readonly mask: Uint8Array;
  readonly estimate: Float32Array | null;
  readonly color: Uint8Array | null;
}

/** 格子のファイルの中の塊の位置(ファイルの先頭からのバイト)。並びは depth・count・mask・estimate?・color?。 */
export interface MeshGridLayout {
  readonly header: MeshGridHeader;
  readonly depth: { readonly offset: number; readonly length: number };
  readonly count: { readonly offset: number; readonly length: number };
  readonly mask: { readonly offset: number; readonly length: number };
  readonly estimate: { readonly offset: number; readonly length: number } | null;
  readonly color: { readonly offset: number; readonly length: number } | null;
}

export const gridFileName = (index: number): string => `pano-${index}.grid`;
export const jpegFileName = (index: number): string => `pano-${index}.jpg`;

const bytesOf = (a: Float32Array | Uint8Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

/** 格子を枠の形に組む。 */
export function encodeGrid(g: MeshGridData): Uint8Array {
  const blobs = [bytesOf(g.depth), g.count, g.mask, ...(g.header.estimate && g.estimate !== null && g.color !== null ? [bytesOf(g.estimate), g.color] : [])];
  return buildFrames({ ...g.header }, blobs);
}

export async function writeGridFile(path: string, g: MeshGridData): Promise<void> {
  await writeFile(path, encodeGrid(g));
}

const isGridHeader = (h: Readonly<Record<string, unknown>>): boolean =>
  h['format'] === 'sv-mesh-grid' && h['version'] === 1 && typeof h['index'] === 'number' && typeof h['mask'] === 'boolean' && typeof h['estimate'] === 'boolean';

/** 格子のファイルを読む。形が合わなければ null。 */
export async function readGridFile(path: string): Promise<MeshGridData | null> {
  const r = readFrames(new Uint8Array(await readFile(path)));
  if (!r.ok || !isGridHeader(r.header)) return null;
  const h = r.header as unknown as MeshGridHeader;
  const want = h.estimate ? 5 : 3;
  if (r.blobs.length !== want) return null;
  const [d, c, m, e, col] = r.blobs as Uint8Array[];
  if (d!.byteLength !== GRID_PIXELS * 4 || c!.byteLength !== GRID_PIXELS || m!.byteLength !== MASK_BYTES) return null;
  const f32 = (b: Uint8Array): Float32Array => new Float32Array(b.slice().buffer);
  return { header: { format: h.format, version: h.version, index: h.index, imageId: h.imageId, source: h.source, depthPixels: h.depthPixels, mask: h.mask, estimate: h.estimate }, depth: f32(d!), count: c!.slice(), mask: m!.slice(), estimate: h.estimate ? f32(e!) : null, color: h.estimate ? col!.slice() : null };
}

/** 格子のファイルの見出しと塊の位置だけを読む(mesh-input.ts の読み出しが使う)。 */
export async function readGridLayout(path: string): Promise<MeshGridLayout | null> {
  const fh = await open(path, 'r');
  try {
    const prefix = new Uint8Array(8);
    await fh.read(prefix, 0, 8, 0);
    const headLength = new DataView(prefix.buffer).getUint32(4, true);
    const head = new Uint8Array(headLength);
    await fh.read(head, 0, headLength, 8);
    let header: Record<string, unknown>;
    try {
      header = JSON.parse(new TextDecoder().decode(head)) as Record<string, unknown>;
    } catch {
      return null;
    }
    if (!isGridHeader(header) || !Array.isArray(header['blobs'])) return null;
    const start = 8 + headLength;
    const blobs = (header['blobs'] as { offset: number; length: number }[]).map((b) => ({ offset: start + b.offset, length: b.length }));
    const h = header as unknown as MeshGridHeader;
    if (blobs.length !== (h.estimate ? 5 : 3)) return null;
    return { header: h, depth: blobs[0]!, count: blobs[1]!, mask: blobs[2]!, estimate: h.estimate ? blobs[3]! : null, color: h.estimate ? blobs[4]! : null };
  } finally {
    await fh.close();
  }
}

/** パノラマごとの状態。ready は奥行きがそろった(タイルか点群)もの。 */
export type MeshPanoState =
  | { readonly index: number; readonly imageId: number; readonly state: 'pending' }
  | { readonly index: number; readonly imageId: number; readonly state: 'skipped'; readonly reason: MeshReason }
  | {
      readonly index: number;
      readonly imageId: number;
      readonly state: 'ready';
      readonly depthSource: 'tile' | 'cloud';
      /** 奥行きの画素が 1 つでもあるか(無ければ膜の判定から noDepthPixels で外す)。 */
      readonly hasDepth: boolean;
      /** 膜の判定の使い方(奥行きの画素が無ければ skipped noDepthPixels)。 */
      readonly membrane: MeshUseState;
      readonly mask: MeshUseState;
      readonly estimate: MeshUseState;
      readonly gridPath: string;
    };

/** 段の状態(写り込みのマスクと穴の補完)。 */
export interface MeshPanoStages {
  /** 写り込みを外したか(予定に無い・GPU のメモリの不足で飛ばしたなら偽と理由。予定に無いときの理由は呼び手が予定から添える)。 */
  readonly mask: { readonly applied: boolean; readonly reason?: MeshReason };
  /** 深度推定の段: notPlanned、run(1 枚以上成り立った)、skip(gpuMemory・noDepthEstimate)。 */
  readonly holes: { readonly state: 'notPlanned' | 'run' | 'skip'; readonly reason?: MeshReason };
}

interface PanoEntry {
  readonly index: number;
  readonly imageId: number;
  /** 準備の答え(2 回目に同じものを返す)。準備の途中は null。 */
  answer: MeshPanoPrepared | null;
  source: 'tile' | 'cloud' | null;
  depthPixels: number;
  mask: MeshUseState;
  estimate: MeshUseState;
}

export class MeshPanoPreparer {
  readonly #deps: MeshPanoDeps;
  readonly #uuid: () => string;
  readonly #fetchNvr: typeof defaultFetchNvr;
  readonly #words: readonly string[];
  readonly #entries = new Map<number, PanoEntry>();
  /** gpu の要求と worker の要求を 1 つずつにする鎖。 */
  #chain: Promise<unknown> = Promise.resolve();
  #maskSkipped: MeshReason | null = null;
  #depthSkipped: MeshReason | null = null;
  #estimates = 0;
  #cancelled = false;
  #inflightJobs = new Set<string>();
  // worker thread。
  #worker: PanoWorkerPort | null = null;
  #generation = 0;
  #nextRequest = 1;
  readonly #waits = new Map<number, (r: PanoResponse | null) => void>();
  #graceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(deps: MeshPanoDeps) {
    this.#deps = deps;
    this.#uuid = deps.uuid ?? randomUUID;
    this.#fetchNvr = deps.fetchNvr ?? defaultFetchNvr;
    this.#words = deps.words ?? MASK_WORDS;
  }

  // ---- 照会 ----

  /** パノラマごとの状態(index の順)。 */
  states(): MeshPanoState[] {
    return [...this.#entries.values()].sort((a, b) => a.index - b.index).map((e) => this.#stateOf(e));
  }

  state(index: number): MeshPanoState | null {
    const e = [...this.#entries.values()].find((x) => x.index === index);
    return e === undefined ? null : this.#stateOf(e);
  }

  #stateOf(e: PanoEntry): MeshPanoState {
    const a = e.answer;
    if (a === null) return { index: e.index, imageId: e.imageId, state: 'pending' };
    if ('skipped' in a) return { index: e.index, imageId: e.imageId, state: 'skipped', reason: a.skipped };
    if (e.source === null) return { index: e.index, imageId: e.imageId, state: 'pending' };
    const hasDepth = e.depthPixels > 0;
    return {
      index: e.index,
      imageId: e.imageId,
      state: 'ready',
      depthSource: e.source,
      hasDepth,
      membrane: hasDepth ? { state: 'ok' } : { state: 'skipped', reason: 'noDepthPixels' },
      mask: e.mask,
      estimate: e.estimate,
      gridPath: join(this.#deps.workDir, gridFileName(e.index)),
    };
  }

  stages(): MeshPanoStages {
    const { plan } = this.#deps;
    const mask = !plan.mask ? { applied: false } : this.#maskSkipped !== null ? { applied: false, reason: this.#maskSkipped } : { applied: true };
    let holes: MeshPanoStages['holes'];
    if (!plan.depthEstimate) holes = { state: 'notPlanned' };
    else if (this.#depthSkipped !== null) holes = { state: 'skip', reason: this.#depthSkipped };
    else if (this.#estimates === 0) holes = { state: 'skip', reason: 'noDepthEstimate' };
    else holes = { state: 'run' };
    return { mask, holes };
  }

  /** 準備した画像の写真の JPEG(mesh:pano-image)。準備していない・飛ばした画像は null。 */
  async readJpeg(imageId: number): Promise<Uint8Array | null> {
    const e = this.#entries.get(imageId);
    if (e === undefined || e.answer === null || 'skipped' in e.answer) return null;
    try {
      return new Uint8Array(await readFile(join(this.#deps.workDir, jpegFileName(e.index))));
    } catch {
      return null;
    }
  }

  /**
   * 指摘の写真の面(mesh:compare-pano。§17.4.1): 準備した写真の JPEG を worker thread の meshFaces でサイトの軸の 6 面にする。
   * 準備していない画像・worker の失敗は null。
   */
  async photoFaces(imageId: number): Promise<readonly Uint8Array[] | null> {
    const jpeg = await this.readJpeg(imageId);
    if (jpeg === null || this.#cancelled) return null;
    const reply = await this.#workerCall({ type: 'meshFaces', generation: this.#generation, requestId: this.#nextRequest++, photo: { kind: 'jpeg', bytes: jpeg } }, [jpeg.buffer as ArrayBuffer]);
    return reply !== null && reply.type === 'meshFaces' && reply.faces.length === FACE_COUNT ? reply.faces : null;
  }

  jpegPath(index: number): string {
    return join(this.#deps.workDir, jpegFileName(index));
  }

  // ---- 準備 ----

  /** mesh:pano。同じ画像の 2 回目は推論の口も pano-source も呼ばずに 1 回目と同じ答え。取り消しは aborted。 */
  prepare(index: number, image: PanoImage, signal: AbortSignal): Promise<Result<MeshPanoPrepared>> {
    const prev = this.#entries.get(image.imageId);
    if (prev !== undefined && prev.answer !== null) return Promise.resolve(ok(prev.answer));
    const run = this.#chain.then(() => this.#prepareOne(index, image, signal));
    this.#chain = run.catch(() => undefined);
    return run;
  }

  async #prepareOne(index: number, image: PanoImage, signal: AbortSignal): Promise<Result<MeshPanoPrepared>> {
    const aborted = (): boolean => this.#cancelled || signal.aborted;
    if (aborted()) return err('aborted');
    const existing = this.#entries.get(image.imageId);
    if (existing !== undefined && existing.answer !== null) return ok(existing.answer);
    const entry: PanoEntry = existing ?? { index, imageId: image.imageId, answer: null, source: null, depthPixels: 0, mask: { state: 'notPlanned' }, estimate: { state: 'notPlanned' } };
    this.#entries.set(image.imageId, entry);
    const skip = (reason: MeshReason): Result<MeshPanoPrepared> => {
      entry.answer = { index, skipped: reason };
      return ok(entry.answer);
    };

    const nvr = await this.#fetchNvr(this.#deps.source, image, signal);
    if (aborted()) return this.#abort(entry);
    if (!nvr.ok) {
      if (nvr.error.kind === 'aborted') return this.#abort(entry);
      return skip((nvr.error.reason as MeshReason | undefined) ?? 'panoNetwork');
    }
    const { plan } = this.#deps;
    const wantMask = plan.mask && this.#maskSkipped === null;
    const wantDepth = plan.depthEstimate && this.#depthSkipped === null;
    const gridReply = await this.#workerCall(
      { type: 'meshGrid', generation: this.#generation, requestId: this.#nextRequest++, nvr: nvr.value, quaternion: image.quaternion, holes: wantDepth, mask: wantMask },
      [nvr.value.buffer as ArrayBuffer],
    );
    if (aborted()) return this.#abort(entry);
    if (gridReply === null) return skip('panoCorrupt');
    if (gridReply.type === 'failure') return skip(gridReply.reason === 'responseShape' ? 'responseShape' : 'panoCorrupt');
    if (gridReply.type !== 'meshGrid') return skip('responseShape');

    // 写り込みのマスク。
    let maskBits: Uint8Array = new Uint8Array(MASK_BYTES);
    let maskState: MeshUseState = { state: 'notPlanned' };
    if (plan.mask) {
      if (!wantMask) maskState = { state: 'skipped', reason: this.#maskSkipped ?? 'gpuMemory' };
      else {
        const m = await this.#maskOf(gridReply.faces, image, signal);
        if (aborted()) return this.#abort(entry);
        if (!m.ok) return m;
        if (m.value.bits !== null) maskBits = m.value.bits;
        maskState = m.value.state;
      }
    }

    // 深度推定。
    let estimate: Float32Array | null = null;
    let estimateState: MeshUseState = { state: 'notPlanned' };
    if (plan.depthEstimate) {
      if (!wantDepth || gridReply.rgb === null) estimateState = { state: 'skipped', reason: this.#depthSkipped ?? 'gpuMemory' };
      else {
        const d = await this.#depthOf(gridReply.rgb, image, signal);
        if (aborted()) return this.#abort(entry);
        if (!d.ok) return d;
        estimate = d.value.depth;
        estimateState = d.value.state;
        if (estimate !== null) this.#estimates++;
      }
    }

    // 格子と写真のファイル。
    const tile = gridReply.tile;
    const depth = tile?.depth ?? new Float32Array(GRID_PIXELS);
    const count = tile?.count ?? new Uint8Array(GRID_PIXELS);
    const depthPixels = tile === null ? 0 : countPositive(depth);
    const withEstimate = estimate !== null && gridReply.color !== null;
    const header: MeshGridHeader = {
      format: 'sv-mesh-grid',
      version: 1,
      index,
      imageId: image.imageId,
      source: tile === null ? null : 'tile',
      depthPixels,
      mask: maskState.state === 'ok',
      estimate: withEstimate,
    };
    await writeGridFile(join(this.#deps.workDir, gridFileName(index)), { header, depth, count, mask: maskBits, estimate: withEstimate ? estimate : null, color: withEstimate ? gridReply.color : null });
    await writeFile(join(this.#deps.workDir, jpegFileName(index)), gridReply.photo);
    if (aborted()) return this.#abort(entry);
    entry.source = header.source;
    entry.depthPixels = depthPixels;
    entry.mask = maskState;
    entry.estimate = withEstimate ? { state: 'ok' } : estimateState.state === 'ok' ? { state: 'skipped', reason: 'responseShape' } : estimateState;
    entry.answer = { index, depthSource: tile === null ? null : 'tile', mask: maskState, depthEstimate: entry.estimate };
    return ok(entry.answer);
  }

  #abort(entry: PanoEntry): Result<never> {
    if (entry.answer === null) this.#entries.delete(entry.imageId);
    return err('aborted');
  }

  /** 語ごとに segment を投入して merge で正距円筒の和にし、語の間の論理和を格子へ最近傍で写して広げる。 */
  async #maskOf(faces: readonly Uint8Array[] | null, image: PanoImage, signal: AbortSignal): Promise<Result<{ bits: Uint8Array | null; state: MeshUseState }>> {
    const skipped = (reason: MeshReason): Result<{ bits: null; state: MeshUseState }> => ok({ bits: null, state: { state: 'skipped', reason } });
    if (faces === null || faces.length !== FACE_COUNT || !faces.every((f) => f.byteLength === FACE_RGB_BYTES)) return skipped('responseShape');
    const caps = this.#deps.caps;
    const per = Math.max(1, Math.floor(caps.limits.facesPerJobMax));
    let union: Uint8Array | null = null;
    for (const word of this.#words) {
      const merged: PanoMergeFace[] = [];
      for (let start = 0; start < faces.length; start += per) {
        const group = faces.slice(start, start + per).map((rgb, i) => ({ face: start + i, rgb }));
        const request: JobRequest = { requestId: this.#uuid(), kind: 'segment', tier: this.#deps.tier, payload: { method: 'word', text: word, threshold: MASK_THRESHOLD, faceSize: FACE_SIZE, faces: group } };
        if (checkRequest(caps, request) !== null) return skipped('noSam');
        const r = await this.#runJob(request, signal);
        if (signal.aborted || this.#cancelled) return err('aborted');
        if (!r.ok) {
          const stop = this.#gpuFailure(r, 'mask');
          if (stop !== null) return stop;
          return skipped('gpuMemory');
        }
        if (r.kind !== 'segment' || r.value.faces.length !== group.length) return skipped('responseShape');
        for (const f of r.value.faces) {
          const reason = FACE_SKIP[f.status];
          if (reason !== undefined) return skipped(reason);
          if (f.status !== 'ok' || !f.objects.every((o) => o.mask instanceof Uint8Array)) return skipped('responseShape');
          merged.push({ face: f.face, objects: f.objects.map((o) => ({ score: o.score, mask: o.mask })) });
        }
      }
      const reply = await this.#workerCall({ type: 'merge', generation: this.#generation, requestId: this.#nextRequest++, faces: merged }, []);
      if (signal.aborted || this.#cancelled) return err('aborted');
      if (reply === null) return skipped('panoCorrupt');
      if (reply.type === 'failure') return skipped(reply.reason === 'responseShape' ? 'responseShape' : 'panoCorrupt');
      if (reply.type !== 'merged') return skipped('responseShape');
      if (union === null) union = reply.union.slice();
      else orBits(union, reply.union);
    }
    if (union === null) return ok({ bits: new Uint8Array(MASK_BYTES), state: { state: 'ok' } });
    const grid = remapMaskToSiteAxes(union, EQ_W, EQ_H, image.quaternion, GRID_WIDTH, GRID_HEIGHT);
    return ok({ bits: dilateGridMask(grid, MASK_DILATE_PX), state: { state: 'ok' } });
  }

  /** panoDepth を投入し、返った奥行きを meshDepth で格子へ写す。 */
  async #depthOf(rgb: Uint8Array, image: PanoImage, signal: AbortSignal): Promise<Result<{ depth: Float32Array | null; state: MeshUseState }>> {
    const skipped = (reason: MeshReason): Result<{ depth: null; state: MeshUseState }> => ok({ depth: null, state: { state: 'skipped', reason } });
    const request: JobRequest = { requestId: this.#uuid(), kind: 'panoDepth', tier: this.#deps.tier, payload: { rgb, width: GRID_WIDTH, height: GRID_HEIGHT } };
    if (checkRequest(this.#deps.caps, request) !== null) return skipped('noDepthModel');
    const r = await this.#runJob(request, signal);
    if (signal.aborted || this.#cancelled) return err('aborted');
    if (!r.ok) {
      const stop = this.#gpuFailure(r, 'depth');
      if (stop !== null) return stop;
      return skipped('gpuMemory');
    }
    if (r.kind !== 'panoDepth') return skipped('responseShape');
    const reason = FACE_SKIP[r.value.status];
    if (reason !== undefined) return skipped(reason);
    const d = r.value.depth;
    if (r.value.status !== 'ok' || d === null || d.length !== GRID_PIXELS) return skipped('responseShape');
    const reply = await this.#workerCall({ type: 'meshDepth', generation: this.#generation, requestId: this.#nextRequest++, depth: d, width: GRID_WIDTH, height: GRID_HEIGHT, quaternion: image.quaternion }, []);
    if (signal.aborted || this.#cancelled) return err('aborted');
    if (reply === null) return skipped('panoCorrupt');
    if (reply.type === 'failure') return skipped(reply.reason === 'responseShape' ? 'responseShape' : 'panoCorrupt');
    if (reply.type !== 'meshDepth') return skipped('responseShape');
    return ok({ depth: reply.depth, state: { state: 'ok' } });
  }

  /**
   * gpu の要求の失敗の写し。GPU のメモリの不足はその段を以後飛ばし(null を返して呼び手が skipped にする)、
   * 取り消しは aborted、推論の部品の使えない・応答の不正は実行を止める(機能設計 §16.10.4)。
   */
  #gpuFailure(r: Extract<JobResult, { ok: false }>, stage: 'mask' | 'depth'): Result<never> | null {
    if (r.failure === 'cancelled') return err('aborted');
    if (r.failure === 'resource') {
      if (stage === 'mask') this.#maskSkipped = 'gpuMemory';
      else this.#depthSkipped = 'gpuMemory';
      return null;
    }
    return err('mesh', { reason: r.failure === 'badResponse' ? 'inferenceResponse' : 'inferenceDown' });
  }

  /** ジョブを 1 つ投入し、終わりを待って結果を受ける。取り消しで切れたら cancelled。 */
  async #runJob(request: JobRequest, signal: AbortSignal): Promise<JobResult> {
    const provider = this.#deps.provider;
    const ended = new Set<string>();
    let wanted: string | null = null;
    let release!: () => void;
    const finished = new Promise<void>((r) => (release = r));
    const off = provider.onJob((e) => {
      if (!TERMINAL.has(e.state)) return;
      ended.add(e.jobId);
      if (e.jobId === wanted) release();
    });
    const onAbort = (): void => release();
    signal.addEventListener('abort', onAbort);
    try {
      const { jobId } = await provider.submit(request);
      this.#inflightJobs.add(jobId);
      try {
        if (signal.aborted || this.#cancelled) {
          await provider.cancel(jobId).catch(() => undefined);
          return { ok: false, failure: 'cancelled' };
        }
        wanted = jobId;
        if (ended.has(jobId)) release();
        await finished;
        if (signal.aborted || this.#cancelled) {
          await provider.cancel(jobId).catch(() => undefined);
          return { ok: false, failure: 'cancelled' };
        }
        return await provider.result(jobId);
      } finally {
        this.#inflightJobs.delete(jobId);
      }
    } catch {
      return { ok: false, failure: 'unavailable' };
    } finally {
      signal.removeEventListener('abort', onAbort);
      off();
    }
  }

  // ---- 点群の奥行き(mesh:pano-depth) ----

  /** 準備の済んだ、奥行きのタイルの無いパノラマの格子へ点群の奥行きを書く。準備していない index・タイルのあるパノラマは aborted。 */
  async addCloudDepth(index: number, depth: Float32Array, count: Uint8Array): Promise<Result<void>> {
    if (this.#cancelled) return err('aborted');
    const e = [...this.#entries.values()].find((x) => x.index === index);
    if (e === undefined || e.answer === null || 'skipped' in e.answer || e.source === 'tile') return err('aborted');
    if (depth.length !== GRID_PIXELS || count.length !== GRID_PIXELS) return err('invalidArgument');
    const path = join(this.#deps.workDir, gridFileName(index));
    const g = await readGridFile(path);
    if (g === null) return err('aborted');
    const depthPixels = countPositive(depth);
    await writeGridFile(path, { ...g, header: { ...g.header, source: 'cloud', depthPixels }, depth, count });
    if (this.#cancelled) return err('aborted');
    e.source = 'cloud';
    e.depthPixels = depthPixels;
    return ok(undefined);
  }

  /** 画像の答えを捨てる(タイル化メッシュで格子を消した後に作り直すため。詳細設計 §19.4.3)。準備の途中の画像は捨てない。 */
  forget(imageId: number): void {
    const e = this.#entries.get(imageId);
    if (e !== undefined && e.answer !== null) this.#entries.delete(imageId);
  }

  // ---- 取り消しと worker ----

  /** 取り消し: 世代を進め、待ち手を解き、投入中のジョブに cancel を呼ぶ。以後の準備は aborted。 */
  cancel(): void {
    this.#cancelled = true;
    for (const jobId of this.#inflightJobs) void this.#deps.provider.cancel(jobId).catch(() => undefined);
    this.#cancelWorker();
  }

  /** worker を止める(作業を捨てたとき)。 */
  dispose(): void {
    this.cancel();
    this.#clearGrace();
    const w = this.#worker;
    this.#worker = null;
    if (w !== null) void w.terminate().catch(() => undefined);
  }

  #ensureWorker(): PanoWorkerPort {
    if (this.#worker !== null) return this.#worker;
    const w = this.#deps.createWorker();
    this.#worker = w;
    w.on('message', (m) => {
      if (this.#worker !== w) return;
      this.#clearGrace();
      const reply = m as PanoResponse;
      const wait = typeof reply === 'object' && reply !== null ? this.#waits.get(reply.requestId) : undefined;
      if (wait === undefined) return;
      this.#waits.delete(reply.requestId);
      wait(reply);
    });
    const dead = (): void => {
      if (this.#worker !== w) return;
      this.#worker = null;
      this.#clearGrace();
      for (const wait of this.#waits.values()) wait(null);
      this.#waits.clear();
    };
    w.on('error', dead);
    w.on('exit', dead);
    return w;
  }

  #workerCall(message: Exclude<PanoRequest, { type: 'cancel' }>, transfer: readonly ArrayBuffer[]): Promise<PanoResponse | null> {
    if (this.#cancelled) return Promise.resolve(null);
    const w = this.#ensureWorker();
    return new Promise((resolve) => {
      this.#waits.set(message.requestId, resolve);
      try {
        w.postMessage(message, transfer);
      } catch {
        this.#waits.delete(message.requestId);
        resolve(null);
      }
    });
  }

  #cancelWorker(): void {
    this.#generation++;
    const w = this.#worker;
    const waiting = this.#waits.size > 0;
    for (const wait of this.#waits.values()) wait(null);
    this.#waits.clear();
    if (w === null) return;
    try {
      w.postMessage({ type: 'cancel', generation: this.#generation }, []);
    } catch {
      // 送れなければ下の猶予で作り直す。
    }
    if (!waiting || this.#graceTimer !== undefined) return;
    this.#graceTimer = setTimeout(() => {
      this.#graceTimer = undefined;
      if (this.#worker !== w) return;
      this.#worker = null;
      void w.terminate().catch(() => undefined);
    }, PANO_WORKER_GRACE_MS);
  }

  #clearGrace(): void {
    if (this.#graceTimer !== undefined) clearTimeout(this.#graceTimer);
    this.#graceTimer = undefined;
  }
}

function countPositive(depth: Float32Array): number {
  let n = 0;
  for (let i = 0; i < depth.length; i++) if ((depth[i] as number) > 0) n++;
  return n;
}

/** 格子の行と列の大きさ(試験と mesh-input.ts が使う)。 */
export const GRID_SIZE = { width: GRID_WIDTH, height: GRID_HEIGHT, pixels: GRID_PIXELS, maskBytes: MASK_BYTES } as const;
