// サイト地図のタイルの要求と ImageBitmap の持ち方(詳細設計 §4.24・§4.62・§5.16)。判定は site-map-plan.ts。
// 復号した ImageBitmap を「階 / ノード」の鍵で階をまたいで最近に使った 256 枚まで持ち、追い出すときに close する。要求は全階で同時に 1 本まで、1 回に 32 ノードまで。
import { APP_WARNING_CODES, type SiteMapTile } from '../../shared/protocol.ts';
import type { ProtocolError } from '../../shared/summary.ts';

/** 持つ ImageBitmap の数。 */
export const SITE_MAP_BITMAP_LIMIT = 256;
/** 1 回の siteMapTiles に入れるノードの数。 */
export const SITE_MAP_REQUEST_NODES = 32;

export interface SiteMapLayerDeps {
  /** siteMapTiles を求める(取り消しは signal)。 */
  request(floor: number, nodes: readonly number[], signal: AbortSignal): Promise<readonly SiteMapTile[]>;
  decode(png: Uint8Array): Promise<ImageBitmap>;
  /** 中断(取り消し)による失敗か。 */
  isAborted(error: unknown): boolean;
  /** タイルが届いた(描き直す)。 */
  changed(): void;
  /** 要求中かどうかが変わった(地図の枠の読み込みの表示に使う)。 */
  busy?(busy: boolean): void;
  /** その階のサイト地図を諦めた(siteMapTiles の失敗。占有図へ切り替える)。1 階 1 回。 */
  gaveUp(floor: number): void;
  /** 階の表示名(警告の floor)。 */
  floorName(floor: number): string;
  /** 警告の一覧へ足す。 */
  addWarning(warning: ProtocolError): void;
}

/** 求めたい階 1 つと、描く対象(要求の順に並べたもの)。 */
export interface SiteMapWant {
  readonly floor: number;
  readonly nodes: readonly number[];
}

const keyOf = (floor: number, node: number): string => `${floor}/${node}`;

export class SiteMapLayer {
  readonly #deps: SiteMapLayerDeps;
  readonly #limit: number;
  /** 挿入の順 = 使った順(古い順)。 */
  readonly #bitmaps = new Map<string, ImageBitmap>();
  readonly #failed = new Set<string>();
  readonly #pending = new Set<string>();
  readonly #gaveUp = new Set<number>();
  /** SITE_MAP_UNREADABLE を足した階(諦めとタイルの復号の失敗を合わせて 1 階 1 回)。 */
  readonly #warned = new Set<number>();
  #inflight: { readonly floor: number; readonly abort: AbortController } | null = null;
  /** 次に求めたい対象(要求が済んだら続ける)。 */
  #wanted: readonly SiteMapWant[] = [];
  /** 前に求めた階(次はこの次の階から見る。§4.62)。 */
  #lastFloor: number | null = null;
  #disposed = false;
  #busy = false;

  constructor(deps: SiteMapLayerDeps, limit = SITE_MAP_BITMAP_LIMIT) {
    this.#deps = deps;
    this.#limit = limit;
  }

  /** その階のサイト地図を諦めたか。 */
  isGivenUp(floor: number): boolean {
    return this.#gaveUp.has(floor);
  }

  /** 持っている画像(使ったことにする)。 */
  bitmap(floor: number, node: number): ImageBitmap | undefined {
    const k = keyOf(floor, node);
    const b = this.#bitmaps.get(k);
    if (b !== undefined) {
      this.#bitmaps.delete(k);
      this.#bitmaps.set(k, b);
    }
    return b;
  }

  /** 画像を持っているか(順は変えない)。 */
  has(floor: number, node: number): boolean {
    return this.#bitmaps.has(keyOf(floor, node));
  }

  /** 持っている鍵(古い順。試験用)。 */
  keys(): string[] {
    return [...this.#bitmaps.keys()];
  }

  /**
   * 階と描く対象の組の配列を渡す(空なら何も求めない)。走っている要求の階が配列に無ければ取り消し、諦めた階は配列から除く。
   * 画像も要求中も失敗も無いものを、最大 32 ノードずつ 1 回の siteMapTiles にまとめて求める(全階で同時に 1 本まで)。
   */
  want(wants: readonly SiteMapWant[]): void {
    if (this.#inflight !== null && !wants.some((w) => w.floor === this.#inflight!.floor)) {
      this.#inflight.abort.abort();
      this.#inflight = null;
    }
    this.#wanted = wants.filter((w) => !this.#gaveUp.has(w.floor));
    this.#pump();
    this.#syncBusy();
  }

  /** 要求の有無が変わったときだけ知らせる。 */
  #syncBusy(): void {
    const busy = this.#inflight !== null;
    if (busy === this.#busy) return;
    this.#busy = busy;
    this.#deps.busy?.(busy);
  }

  /** 足りないノード(最大 32)。 */
  #missing({ floor, nodes }: SiteMapWant): number[] {
    return nodes
      .filter((n) => {
        const k = keyOf(floor, n);
        return !this.#bitmaps.has(k) && !this.#pending.has(k) && !this.#failed.has(k);
      })
      .slice(0, SITE_MAP_REQUEST_NODES);
  }

  /** 前に求めた階の次の階から順に見て、足りないノードのある最初の階を求める(前に求めた階が配列から外れたら先頭から。§4.62)。 */
  #pump(): void {
    if (this.#disposed || this.#inflight !== null) return;
    const wanted = this.#wanted;
    const start = wanted.findIndex((w) => w.floor === this.#lastFloor) + 1;
    for (let i = 0; i < wanted.length; i++) {
      const want = wanted[(start + i) % wanted.length]!;
      const nodes = this.#missing(want);
      if (nodes.length > 0) {
        this.#request(want.floor, nodes);
        return;
      }
    }
  }

  #request(floor: number, nodes: readonly number[]): void {
    this.#lastFloor = floor;
    const abort = new AbortController();
    const inflight = { floor, abort };
    this.#inflight = inflight;
    this.#syncBusy();
    for (const n of nodes) this.#pending.add(keyOf(floor, n));
    void this.#deps
      .request(floor, nodes, abort.signal)
      .then(
        async (tiles) => {
          await this.#receive(floor, tiles, abort.signal);
          this.#settle(inflight, floor, nodes);
          // 続きを求める(取り消し・失敗のときは続けず、次の描き直しで求め直す)。
          this.#pump();
          this.#syncBusy();
        },
        (error: unknown) => {
          this.#settle(inflight, floor, nodes);
          this.#syncBusy();
          if (abort.signal.aborted || this.#deps.isAborted(error)) return;
          this.#giveUp(floor, error);
        },
      );
  }

  #settle(inflight: { readonly floor: number; readonly abort: AbortController }, floor: number, nodes: readonly number[]): void {
    for (const n of nodes) this.#pending.delete(keyOf(floor, n));
    if (this.#inflight === inflight) this.#inflight = null;
  }

  async #receive(floor: number, tiles: readonly SiteMapTile[], signal: AbortSignal): Promise<void> {
    for (const tile of tiles) {
      const k = keyOf(floor, tile.node);
      let bitmap: ImageBitmap;
      try {
        bitmap = await this.#deps.decode(tile.png);
      } catch {
        // そのタイルだけを諦め(祖先で代える)、その階で最初の 1 回だけ TILE_FORMAT で知らせる(§5.16)。
        this.#failed.add(k);
        this.#warn(floor, 'TILE_FORMAT');
        continue;
      }
      if (this.#disposed || signal.aborted) {
        bitmap.close();
        continue;
      }
      this.#bitmaps.get(k)?.close();
      this.#bitmaps.delete(k);
      this.#bitmaps.set(k, bitmap);
      this.#evict();
    }
    if (!this.#disposed) this.#deps.changed();
  }

  #evict(): void {
    while (this.#bitmaps.size > this.#limit) {
      const [k, b] = this.#bitmaps.entries().next().value as [string, ImageBitmap];
      this.#bitmaps.delete(k);
      b.close();
    }
  }

  #giveUp(floor: number, error: unknown): void {
    if (this.#gaveUp.has(floor)) return;
    this.#gaveUp.add(floor);
    this.#wanted = this.#wanted.filter((w) => w.floor !== floor);
    const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'INTERNAL';
    this.#warn(floor, code);
    this.#deps.gaveUp(floor);
  }

  #warn(floor: number, code: string): void {
    if (this.#warned.has(floor)) return;
    this.#warned.add(floor);
    this.#deps.addWarning({ code: APP_WARNING_CODES.SITE_MAP_UNREADABLE, params: { floor: this.#deps.floorName(floor), code } });
  }

  /** 要求を取り消し、画像を全部解放する(別の bundle を開いた・部品を捨てた)。 */
  clear(): void {
    this.#inflight?.abort.abort();
    this.#inflight = null;
    this.#syncBusy();
    this.#wanted = [];
    this.#lastFloor = null;
    for (const b of this.#bitmaps.values()) b.close();
    this.#bitmaps.clear();
    this.#failed.clear();
    this.#pending.clear();
    this.#gaveUp.clear();
    this.#warned.clear();
  }

  dispose(): void {
    this.clear();
    this.#disposed = true;
  }
}
