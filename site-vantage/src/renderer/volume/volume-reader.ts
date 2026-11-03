// 全解像度の読み取り(詳細設計 §11.4)。階層の展開・読むノードの選択と見積もり・読み込みの待ち行列と予算・進捗。Angular を知らない。
// 読み取りは表示と同じ口(SiteService の nodeLoader.loadProxy と readNodeBytes)を通し、表示の木を共有して広げる。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { nodeBox, type Box3, type Vec3 } from '../../shared/node-box.ts';
import type { ResultError, Result } from '../../shared/result.ts';
import type { NodeLoader } from '../view/cloud-view.ts';
import { nodeLoadBytes } from '../view/load-budget.ts';
import type { DecodedNode, NodeDecodeInput, PointAttribute } from '../view/node-decode.ts';
import type { NodePlan, NodeTree } from '../view/node-tree.ts';
import { affineMatrix, siteBox } from '../view/site-fit.ts';
import { rectFractionInPolygon, rectIntersectsPolygon, translate, type Vec2 } from './polygon.ts';
import { HELD_BYTES_PER_POINT, MAX_HELD_BYTES, MAX_VOLUME_REQUESTS, VERTEX_RADIUS_M, VOLUME_BUDGET_RETRY_MS, VOLUME_BUSY_RETRY_MS, VOLUME_IN_FLIGHT_BYTES } from './volume-constants.ts';

/** 計算に使うデータセットの写し(SiteService.volumeSources)。 */
export interface VolumeSource {
  readonly id: number;
  readonly name: string;
  readonly tree: NodeTree;
  readonly rootBox: Box3;
  readonly matrix: AffineMatrix12;
  readonly attributes: readonly PointAttribute[];
  readonly scale: Vec3;
  readonly offset: Vec3;
  readonly colorDivisor: number;
  /** 1 点の実サイズの和。 */
  readonly pointBytes: number;
}

export type ReadPlan = Extract<NodePlan, { kind: 'read' }>;

/** 読んだノードのバイト列(解凍済み。マスクは部分可視のときだけ)。 */
export interface NodeBytes {
  readonly bytes: Uint8Array;
  readonly mask: Uint8Array | null;
}

/** 体積の worker へ渡す 1 ノード。 */
export interface VolumeNodeData {
  readonly node: number;
  readonly dataset: number;
  readonly nodeMin: Vec3;
  readonly points: number;
  readonly positions: Float32Array;
}

/** 予算の口(LoadBudget)。 */
export interface BudgetPort {
  reserve(bytes: number): boolean;
  release(bytes: number): void;
}

export interface VolumeReaderDeps {
  readonly loadProxy: NodeLoader['loadProxy'];
  readNodeBytes(dataset: number, name: string, plan: ReadPlan, signal: AbortSignal): Promise<Result<NodeBytes>>;
  decode(input: NodeDecodeInput, signal: AbortSignal): Promise<Result<DecodedNode>>;
  /** 表示が保持しているノードの位置の写し(無ければ null)。 */
  retained(dataset: number, name: string): Float32Array | null;
  /** 表示と共有の読み込み途中の予算。 */
  readonly budget: BudgetPort;
  /** worker へ渡し、受け取りを返したら解決する。取り消されたら偽。 */
  sink(node: VolumeNodeData): Promise<boolean>;
  progress(p: ReaderProgress): void;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

export interface ReaderProgress {
  readonly stage: 'hierarchy' | 'points';
  /** 読んだ塊の数と見つけた塊の数(階層の段階)。 */
  readonly chunksDone: number;
  readonly chunksTotal: number;
  /** 渡した点の数と見積もり(点の段階)。 */
  readonly pointsSent: number;
  readonly estimate: number;
}

export interface ReaderInput {
  /** サイト座標の頂点。 */
  readonly polygon: readonly Vec2[];
  /** 読む前に決まる上限の高さ(サイト座標)。決まらなければ null(柱を切らない)。 */
  readonly ceilingZ: number | null;
  /** 見積もりの上限(既定は 2 GiB)。 */
  readonly maxBytes?: number;
  /** 体積だけの予算(既定は 256 MiB)。 */
  readonly volumeBudgetBytes?: number;
}

export type ReaderOutcome =
  | { readonly ok: true; readonly nodes: number; readonly estimate: number; readonly sentPoints: number }
  | { readonly ok: false; readonly reason: 'tooLarge' | 'invalid' | 'aborted' }
  | { readonly ok: false; readonly reason: 'read'; readonly error: ResultError };

/** 読む一覧の 1 行。 */
export interface PlannedNode {
  readonly source: number;
  readonly name: string;
  readonly plan: ReadPlan;
  readonly fraction: number;
}

class Failure {
  readonly outcome: Exclude<ReaderOutcome, { ok: true }>;
  constructor(outcome: Exclude<ReaderOutcome, { ok: true }>) {
    this.outcome = outcome;
  }
}

/** 計算の世代ごとに 1 つ作る。 */
export class VolumeReader {
  readonly #sources: readonly VolumeSource[];
  readonly #input: ReaderInput;
  readonly #deps: VolumeReaderDeps;
  readonly #signal: AbortSignal;
  /** 交わりの判定は頂点の 1 つを原点にした相対で行う(サイト座標は大きい)。 */
  readonly #ox: number;
  readonly #oy: number;
  readonly #poly: Vec2[];
  readonly #volumeBudget: { used: number; readonly limit: number };

  constructor(sources: readonly VolumeSource[], input: ReaderInput, deps: VolumeReaderDeps, signal: AbortSignal) {
    this.#sources = sources;
    this.#input = input;
    this.#deps = deps;
    this.#signal = signal;
    this.#ox = input.polygon[0]?.[0] ?? 0;
    this.#oy = input.polygon[0]?.[1] ?? 0;
    this.#poly = translate(input.polygon, this.#ox, this.#oy);
    this.#volumeBudget = { used: 0, limit: input.volumeBudgetBytes ?? VOLUME_IN_FLIGHT_BYTES };
  }

  /** 全部を読む。 */
  async run(): Promise<ReaderOutcome> {
    try {
      const planned = await this.plan();
      const estimate = planned.reduce((s, n) => s + n.plan.points * n.fraction, 0);
      if (estimate * HELD_BYTES_PER_POINT > (this.#input.maxBytes ?? MAX_HELD_BYTES)) return { ok: false, reason: 'tooLarge' };
      const sent = await this.#readAll(planned, estimate);
      return { ok: true, nodes: planned.length, estimate, sentPoints: sent };
    } catch (e) {
      if (e instanceof Failure) return e.outcome;
      if (this.#signal.aborted) return { ok: false, reason: 'aborted' };
      return { ok: false, reason: 'invalid' };
    }
  }

  #check(): void {
    if (this.#signal.aborted) throw new Failure({ ok: false, reason: 'aborted' });
  }

  /** ノードのサイト座標の箱の x・y(相対)。 */
  #rect(source: number, name: string, matrix: ReturnType<typeof affineMatrix>, grow: number): { x0: number; y0: number; x1: number; y1: number; zMin: number } {
    const b = siteBox(nodeBox(this.#sources[source]!.rootBox, name), matrix);
    return { x0: b.min[0] - this.#ox - grow, y0: b.min[1] - this.#oy - grow, x1: b.max[0] - this.#ox + grow, y1: b.max[1] - this.#oy + grow, zMin: b.min[2] };
  }

  /** 階層の段階: 柱に交わるノードを根から辿り、proxy を読んで広げ、読む一覧を作る(段の浅い順・同じ段は見つけた順)。 */
  async plan(): Promise<PlannedNode[]> {
    const out: { node: PlannedNode; depth: number; order: number }[] = [];
    let order = 0;
    let chunksDone = 0;
    let chunksTotal = 0;
    const report = (): void => this.#deps.progress({ stage: 'hierarchy', chunksDone, chunksTotal, pointsSent: 0, estimate: 0 });
    const ceilingZ = this.#input.ceilingZ;
    for (let si = 0; si < this.#sources.length; si++) {
      const source = this.#sources[si]!;
      const matrix = affineMatrix(source.matrix);
      let frontier = ['r'];
      while (frontier.length > 0) {
        this.#check();
        const next: string[] = [];
        const proxies: string[] = [];
        for (const name of frontier) {
          const node = source.tree.nodes.get(name);
          if (node === undefined) continue;
          const r = this.#rect(si, name, matrix, VERTEX_RADIUS_M);
          if (!rectIntersectsPolygon(r, this.#poly)) continue;
          // 上限の高さが読む前に決まるなら、箱の全体が上限より上のノードとその子孫を辿らない。
          if (ceilingZ !== null && r.zMin > ceilingZ) continue;
          if (node.proxy) {
            proxies.push(name);
            continue;
          }
          const plan = source.tree.planNode(name);
          if (plan.kind === 'invalid') throw new Failure({ ok: false, reason: 'invalid' });
          if (plan.kind === 'read') {
            out.push({ node: { source: si, name, plan, fraction: rectFractionInPolygon(r, this.#poly) }, depth: name.length, order: order++ });
          }
          for (let c = 0; c < 8; c++) if (source.tree.nodes.has(`${name}${c}`)) next.push(`${name}${c}`);
        }
        if (proxies.length > 0) {
          chunksTotal += proxies.length;
          report();
          await this.#pool(proxies, (name) => (source.tree.planProxy(name).kind === 'read' && (source.tree.planProxy(name) as { visibility: unknown }).visibility !== null ? 2 : 1), async (name) => {
            // 表示が先に広げていれば読まない。
            if (source.tree.nodes.get(name)?.proxy === true) {
              const plan = source.tree.planProxy(name);
              if (plan.kind === 'invalid') throw new Failure({ ok: false, reason: 'invalid' });
              const result = await this.#retryBusy(() => this.#deps.loadProxy(source.id, name, plan, this.#signal));
              this.#check();
              if (!result.ok) throw this.#readFailure(result.error);
              if (source.tree.nodes.get(name)?.proxy === true) source.tree.insert(result.value.cloud, result.value.visibility);
            }
            chunksDone++;
            report();
          });
          // 広げた proxy は同じ名前を辿り直す(実ノードに置き換わっている)。
          next.unshift(...proxies);
        }
        frontier = next;
      }
    }
    report();
    out.sort((a, b) => a.depth - b.depth || a.order - b.order);
    return out.map((o) => o.node);
  }

  #readFailure(error: ResultError): Failure {
    return new Failure(error.kind === 'aborted' ? { ok: false, reason: 'aborted' } : { ok: false, reason: 'read', error });
  }

  /** busy は 1 秒待って出し直し、失敗に数えない。 */
  async #retryBusy<T>(call: () => Promise<Result<T>>): Promise<Result<T>> {
    for (;;) {
      const result = await call();
      if (result.ok || result.error.kind !== 'busy') return result;
      await this.#deps.sleep(VOLUME_BUSY_RETRY_MS, this.#signal);
      this.#check();
    }
  }

  /** 要求の本数を MAX_VOLUME_REQUESTS までに抑えて順に走らせる。最初の失敗で残りを待たずに投げる。 */
  async #pool<T>(items: readonly T[], requests: (item: T) => number, work: (item: T) => Promise<void>, before?: (item: T) => Promise<void>): Promise<void> {
    const active = new Set<Promise<void>>();
    let inUse = 0;
    let failure: unknown = null;
    for (const item of items) {
      const n = requests(item);
      while (active.size > 0 && inUse + n > MAX_VOLUME_REQUESTS && failure === null) await Promise.race(active);
      if (failure !== null) break;
      this.#check();
      if (before !== undefined) await before(item);
      inUse += n;
      const p: Promise<void> = work(item)
        .catch((e: unknown) => {
          failure ??= e;
        })
        .finally(() => {
          inUse -= n;
          active.delete(p);
        });
      active.add(p);
    }
    while (active.size > 0 && failure === null) await Promise.race(active);
    if (failure !== null) throw failure;
    this.#check();
  }

  /** 点の段階: 予算を予約して読み、復号して worker へ渡す。受け取りを返したら予約を返す。 */
  async #readAll(planned: readonly PlannedNode[], estimate: number): Promise<number> {
    let sent = 0;
    const report = (): void => this.#deps.progress({ stage: 'points', chunksDone: 0, chunksTotal: 0, pointsSent: sent, estimate });
    report();
    /** 予約したノード → バイト数と、共有の予算から予約したか(読み込みが 0 本のときに超えて出したノードは共有の予算に数えない)。 */
    const reserved = new Map<number, { readonly bytes: number; readonly shared: boolean }>();
    const bytesOf = (n: PlannedNode): number => {
      const s = this.#sources[n.source]!;
      const expected = n.plan.points * s.pointBytes;
      return nodeLoadBytes(n.plan.cloud.size, expected, n.plan.points) + (n.plan.mask === null ? 0 : nodeLoadBytes(n.plan.mask.size, n.plan.points, 0));
    };
    const release = (i: number): void => {
      const r = reserved.get(i);
      if (r === undefined) return;
      reserved.delete(i);
      this.#volumeBudget.used -= r.bytes;
      if (r.shared) this.#deps.budget.release(r.bytes);
    };
    const reserve = async ({ n, i }: { n: PlannedNode; i: number }): Promise<void> => {
      const b = bytesOf(n);
      for (;;) {
        this.#check();
        // 体積の読み込みが 1 本も無ければ、体積の予算も共有の予算も超えて 1 本は出す(予算より大きなノードで止まらないよう。§11.4)。
        const idle = reserved.size === 0;
        if (idle || this.#volumeBudget.used + b <= this.#volumeBudget.limit) {
          const shared = this.#deps.budget.reserve(b);
          if (shared || idle) {
            this.#volumeBudget.used += b;
            reserved.set(i, { bytes: b, shared });
            return;
          }
        }
        await this.#deps.sleep(VOLUME_BUDGET_RETRY_MS, this.#signal);
      }
    };
    try {
      await this.#pool(
        planned.map((n, i) => ({ n, i })),
        ({ n }) => (n.plan.mask === null ? 1 : 2),
        async ({ n, i }) => {
          try {
            const positions = await this.#positions(n);
            const s = this.#sources[n.source]!;
            const points = positions.length / 3;
            const ok = await this.#deps.sink({ node: i, dataset: n.source, nodeMin: nodeBox(s.rootBox, n.name).min, points, positions });
            if (!ok) throw new Failure({ ok: false, reason: 'aborted' });
            sent += points;
            report();
          } finally {
            release(i);
          }
        },
        reserve,
      );
    } finally {
      for (const i of [...reserved.keys()]) release(i);
    }
    return sent;
  }

  /** ノードの位置(マスクの後)。表示が保持していれば読まずに写しを使う。 */
  async #positions(n: PlannedNode): Promise<Float32Array> {
    const s = this.#sources[n.source]!;
    const retained = this.#deps.retained(s.id, n.name);
    if (retained !== null) return retained;
    const read = await this.#retryBusy(() => this.#deps.readNodeBytes(s.id, n.name, n.plan, this.#signal));
    this.#check();
    if (!read.ok) throw this.#readFailure(read.error);
    const decoded = await this.#deps.decode(
      { points: n.plan.points, bytes: read.value.bytes, mask: read.value.mask, attributes: s.attributes, scale: s.scale, offset: s.offset, origin: nodeBox(s.rootBox, n.name).min, colorDivisor: s.colorDivisor, colors: false },
      this.#signal,
    );
    this.#check();
    if (!decoded.ok) throw this.#readFailure(decoded.error.kind === 'aborted' ? decoded.error : { kind: 'invalid' });
    return decoded.value.positions;
  }
}
