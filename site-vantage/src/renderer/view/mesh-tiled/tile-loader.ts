// タイルの GLB の読み込みと入れ替え TileLoader(詳細設計 §19.5.4・§19.9、機能設計 §18.6.3)。three を知らない。
// 取り寄せの待ち行列(初めは済んだタイルの段 2 を全部、続けて r の小さい順)・同時の数(2)・点群の読み込みの待ちの間は始めない・worker での解析・
// 1 フレームに新しく描き始める配列の量の上限(32 MB。1 つだけで超えるものはそのフレームにそれだけ)・外した段の配列の保持(予算の半分まで、新しく使った順)・
// 段 0 の削った面の添字・失敗したタイルの印を持つ。描くのは sink(tiled-layer.ts)で、show は前の段を同じ呼び出しで外す(消える間を作らない)。
import type { MeshTiledTileGlb } from '../../../shared/mesh-tiled-api.ts';
import type { Result } from '../../../shared/result.ts';
import { visibleFaces } from '../../mesh/mesh-marks.ts';
import { tileArraysBytes, type TileArrays } from './tile-glb-parse.ts';
import { LOD_GPU_BUDGET_BYTES, type LodChoice, type TileLevel } from './tile-lod.ts';

/** 取り寄せの同時の数と 1 フレームの GPU の量(§19.9)。 */
export const TILE_FETCH_CONCURRENCY = 2;
export const TILE_FRAME_BYTES = 32 * 1024 * 1024;

/** worker との受け渡し。 */
export interface TileGlbRequest {
  readonly id: number;
  readonly bytes: Uint8Array;
}
export interface TileGlbResponse {
  readonly id: number;
  readonly arrays: TileArrays | null;
}

export type TileGlbFetch = (tile: string, level: TileLevel) => Promise<Result<MeshTiledTileGlb>>;
export type TileGlbParse = (bytes: Uint8Array) => Promise<TileArrays | null>;
export type TileGlbWorkerPort = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

/** 描く側(tiled-layer.ts)。 */
export interface TileLoaderSink {
  /** タイルの描く段を入れ替える(前の段は同じ呼び出しで外し、その GPU の配列を捨てる)。段 0 の indices は削った面を除いたもの。 */
  show(tile: string, level: TileLevel, arrays: TileArrays): void;
  /** タイルを描かない(GPU の配列を捨てる)。 */
  hide(tile: string): void;
  /** 取り寄せ・解析に失敗した(枠だけを出す)。 */
  unreadable?(tile: string): void;
  /**
   * 描き始める配列が待っている(解析が済んだ・1 フレームに入れ切れなかった)。表示はカメラが止まっていると描かず frame() も呼ばれないので、
   * 描く側は次のフレームを求める。
   */
  pending?(): void;
}

export interface TileLoaderDeps {
  readonly fetch: TileGlbFetch;
  readonly parse: TileGlbParse;
  readonly sink: TileLoaderSink;
  /** 点群の表示の読み込みが待っているか(待っている間は新しく始めない)。 */
  cloudLoading(): boolean;
  /** GPU の量の予算(外した段の配列はその半分まで持つ)。 */
  readonly budgetBytes?: number;
  readonly frameBytes?: number;
  readonly concurrency?: number;
}

/** worker の口を解析の関数にする(要求の番号で応答を結ぶ)。 */
export function workerParser(port: TileGlbWorkerPort): { readonly parse: TileGlbParse; dispose(): void } {
  let seq = 0;
  const waiting = new Map<number, (a: TileArrays | null) => void>();
  port.addEventListener('message', (event) => {
    const m = (event as MessageEvent<TileGlbResponse>).data;
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    w?.(m.arrays);
  });
  port.addEventListener('error', () => {
    for (const w of waiting.values()) w(null);
    waiting.clear();
  });
  return {
    parse: (bytes) =>
      new Promise((resolve) => {
        const id = ++seq;
        waiting.set(id, resolve);
        const request: TileGlbRequest = { id, bytes };
        port.postMessage(request, [bytes.buffer as ArrayBuffer]);
      }),
    dispose: () => {
      for (const w of waiting.values()) w(null);
      waiting.clear();
      port.terminate();
    },
  };
}

const key = (tile: string, level: TileLevel): string => `${tile}:${level}`;

interface Job {
  readonly tile: string;
  readonly level: TileLevel;
  cancelled: boolean;
}

interface Ready {
  readonly tile: string;
  readonly level: TileLevel;
  readonly arrays: TileArrays;
  readonly bytes: number;
}

export class TileLoader {
  readonly #deps: TileLoaderDeps;
  readonly #frameBytes: number;
  readonly #heldMax: number;
  readonly #concurrency: number;
  #choices = new Map<string, LodChoice>();
  /** 済んだタイル(取り寄せの対象)。 */
  #tiles: readonly string[] = [];
  readonly #drawn = new Map<string, Ready>();
  readonly #unreadable = new Set<string>();
  readonly #deleted = new Map<string, Uint8Array>();
  /** 取り寄せの待ち(まだ始めていない)。 */
  #pending: { tile: string; level: TileLevel }[] = [];
  readonly #inFlight = new Map<string, Job>();
  #ready: Ready[] = [];
  /** 外した段の配列(挿入の順 = 使った順)。 */
  readonly #held = new Map<string, Ready>();
  #heldBytes = 0;
  #disposed = false;

  constructor(deps: TileLoaderDeps) {
    this.#deps = deps;
    this.#frameBytes = deps.frameBytes ?? TILE_FRAME_BYTES;
    this.#heldMax = (deps.budgetBytes ?? LOD_GPU_BUDGET_BYTES) / 2;
    this.#concurrency = deps.concurrency ?? TILE_FETCH_CONCURRENCY;
  }

  /** 済んだタイルの名前の列。外れたタイルは描くのをやめる。 */
  setTiles(names: readonly string[]): void {
    this.#tiles = [...names];
    const set = new Set(names);
    for (const t of [...this.#drawn.keys()]) if (!set.has(t)) this.#hide(t);
    this.#replan();
  }

  /** 段の選び(tile-lod.ts の出力)。 */
  select(choices: ReadonlyMap<string, LodChoice>): void {
    this.#choices = new Map(choices);
    for (const [t, c] of this.#choices) if (c.level === null && this.#drawn.has(t)) this.#hide(t);
    this.#replan();
  }

  /** 削った面(細かい段の面の番号)。段 0 を描いていれば添字を書き換える。 */
  setDeleted(tile: string, deleted: readonly number[]): void {
    this.#setDeleted(tile, deleted);
    const d = this.#drawn.get(tile);
    if (d !== undefined && d.level === 0) this.#deps.sink.show(tile, 0, this.#forSink(d));
  }

  /** 読めない印のタイル。 */
  unreadable(): ReadonlySet<string> {
    return this.#unreadable;
  }

  /** 描いている段。 */
  drawn(): ReadonlyMap<string, TileLevel> {
    return new Map([...this.#drawn].map(([t, d]) => [t, d.level]));
  }

  stats(): {
    readonly gpuBytes: number;
    readonly heldBytes: number;
    readonly held: readonly string[];
    readonly inFlight: readonly string[];
    readonly pending: readonly string[];
    readonly ready: readonly string[];
  } {
    return {
      gpuBytes: [...this.#drawn.values()].reduce((n, d) => n + d.bytes, 0),
      heldBytes: this.#heldBytes,
      held: [...this.#held.keys()],
      inFlight: [...this.#inFlight.keys()],
      pending: this.#pending.map((p) => key(p.tile, p.level)),
      ready: this.#ready.map((r) => key(r.tile, r.level)),
    };
  }

  /** 1 フレームの入れ替え。解析の済んだ配列を、合計が上限を超えないだけ描き始める(最初の 1 つは上限を超えても入れる)。 */
  frame(): void {
    if (this.#disposed) return;
    let total = 0;
    const rest: Ready[] = [];
    let stopped = false;
    for (const r of this.#ready) {
      if (!this.#wanted(r.tile, r.level)) {
        this.#hold(r);
        continue;
      }
      if (stopped || (total > 0 && total + r.bytes > this.#frameBytes)) {
        stopped = true;
        rest.push(r);
        continue;
      }
      total += r.bytes;
      this.#show(r);
    }
    this.#ready = rest;
    this.#pump();
    if (rest.length > 0) this.#deps.sink.pending?.();
  }

  /** 取り寄せを始める(点群の読み込みが待っていれば始めない)。 */
  pump(): void {
    this.#pump();
  }

  /** 全部を外して捨てる(結果を閉じる・サイトの切り替え)。 */
  dispose(): void {
    this.#disposed = true;
    for (const t of [...this.#drawn.keys()]) this.#deps.sink.hide(t);
    this.#drawn.clear();
    for (const j of this.#inFlight.values()) j.cancelled = true;
    this.#inFlight.clear();
    this.#pending = [];
    this.#ready = [];
    this.#held.clear();
    this.#heldBytes = 0;
    this.#deleted.clear();
  }

  // ---- 内側 ----

  /** 描きたい段か。何も描いていないタイルは段 2 も描きたい(初めの段 2)。 */
  #wanted(tile: string, level: TileLevel): boolean {
    if (this.#unreadable.has(tile) || !this.#tiles.includes(tile)) return false;
    const c = this.#choices.get(tile);
    if (c === undefined || c.level === null) return false;
    if (c.level === level) return this.#drawn.get(tile)?.level !== level;
    return level === 2 && !this.#drawn.has(tile) && !this.#readyFor(tile);
  }

  #readyFor(tile: string): boolean {
    return this.#ready.some((r) => r.tile === tile && this.#choices.get(tile)?.level === r.level);
  }

  #replan(): void {
    if (this.#disposed) return;
    const ratio = (t: string): number => this.#choices.get(t)?.r ?? Infinity;
    const byNear = (a: string, b: string): number => ratio(a) - ratio(b) || (a < b ? -1 : a > b ? 1 : 0);
    const has = (t: string, l: TileLevel): boolean => this.#inFlight.has(key(t, l)) || this.#ready.some((r) => r.tile === t && r.level === l) || this.#drawn.get(t)?.level === l;
    const first: { tile: string; level: TileLevel }[] = [];
    const second: { tile: string; level: TileLevel }[] = [];
    const tiles = [...this.#tiles].filter((t) => !this.#unreadable.has(t) && (this.#choices.get(t)?.level ?? null) !== null).sort(byNear);
    // 初めの段 2(何も描いていないタイル)。
    for (const t of tiles) if (!this.#drawn.has(t) && !has(t, 2)) first.push({ tile: t, level: 2 });
    for (const t of tiles) {
      const level = this.#choices.get(t)!.level!;
      if (has(t, level) || (level === 2 && !this.#drawn.has(t))) continue;
      second.push({ tile: t, level });
    }
    const next = [...first, ...second];
    // 保持している配列は取り寄せずに待ちへ戻す。
    this.#pending = [];
    for (const p of next) {
      const h = this.#held.get(key(p.tile, p.level));
      if (h !== undefined) {
        this.#held.delete(key(p.tile, p.level));
        this.#heldBytes -= h.bytes;
        this.#ready.push(h);
      } else this.#pending.push(p);
    }
    // もう要らない取り寄せを取り消す。
    for (const [k, j] of this.#inFlight) {
      if (this.#wanted(j.tile, j.level)) continue;
      j.cancelled = true;
      this.#inFlight.delete(k);
    }
    this.#pump();
  }

  #pump(): void {
    if (this.#disposed || this.#deps.cloudLoading()) return;
    while (this.#inFlight.size < this.#concurrency && this.#pending.length > 0) {
      const p = this.#pending.shift()!;
      const job: Job = { tile: p.tile, level: p.level, cancelled: false };
      this.#inFlight.set(key(p.tile, p.level), job);
      void this.#run(job);
    }
  }

  async #run(job: Job): Promise<void> {
    let arrays: TileArrays | null = null;
    try {
      const r = await this.#deps.fetch(job.tile, job.level);
      if (job.cancelled) return;
      if (r.ok) {
        if ('deleted' in r.value && job.level === 0) this.#setDeleted(job.tile, r.value.deleted);
        arrays = await this.#deps.parse(r.value.glb);
      }
    } catch {
      arrays = null;
    }
    if (job.cancelled) return;
    this.#inFlight.delete(key(job.tile, job.level));
    if (arrays === null) {
      this.#markUnreadable(job.tile);
    } else {
      this.#ready.push({ tile: job.tile, level: job.level, arrays, bytes: tileArraysBytes(arrays) });
      this.#deps.sink.pending?.();
    }
    this.#pump();
  }

  #markUnreadable(tile: string): void {
    this.#unreadable.add(tile);
    this.#hide(tile);
    this.#pending = this.#pending.filter((p) => p.tile !== tile);
    for (const [k, j] of this.#inFlight) {
      if (j.tile !== tile) continue;
      j.cancelled = true;
      this.#inFlight.delete(k);
    }
    this.#ready = this.#ready.filter((r) => r.tile !== tile);
    this.#deps.sink.unreadable?.(tile);
  }

  #setDeleted(tile: string, deleted: readonly number[]): void {
    if (deleted.length === 0) {
      this.#deleted.delete(tile);
      return;
    }
    const max = deleted.reduce((m, f) => Math.max(m, f), 0);
    const mask = new Uint8Array(max + 1);
    for (const f of deleted) mask[f] = 1;
    this.#deleted.set(tile, mask);
  }

  /** sink へ渡す配列(段 0 は削った面を除いた添字)。 */
  #forSink(r: Ready): TileArrays {
    const mask = r.level === 0 ? this.#deleted.get(r.tile) : undefined;
    return mask === undefined ? r.arrays : { ...r.arrays, indices: visibleFaces(r.arrays.indices, mask).index };
  }

  #show(r: Ready): void {
    const prev = this.#drawn.get(r.tile);
    this.#drawn.set(r.tile, r);
    this.#deps.sink.show(r.tile, r.level, this.#forSink(r));
    if (prev !== undefined && prev.level !== r.level) this.#hold(prev);
  }

  #hide(tile: string): void {
    const prev = this.#drawn.get(tile);
    if (prev === undefined) return;
    this.#drawn.delete(tile);
    this.#deps.sink.hide(tile);
    if (!this.#unreadable.has(tile)) this.#hold(prev);
  }

  /** 外した段の配列を持つ(予算の半分まで、古いものから捨てる)。 */
  #hold(r: Ready): void {
    const k = key(r.tile, r.level);
    const old = this.#held.get(k);
    if (old !== undefined) {
      this.#held.delete(k);
      this.#heldBytes -= old.bytes;
    }
    if (r.bytes > this.#heldMax) return;
    this.#held.set(k, r);
    this.#heldBytes += r.bytes;
    for (const [hk, h] of this.#held) {
      if (this.#heldBytes <= this.#heldMax) break;
      this.#held.delete(hk);
      this.#heldBytes -= h.bytes;
    }
  }
}
