// 全解像度の読み取りの共有(詳細設計 §11.4・§15.7.1)。体積の計測とラベルの写しが使う。Angular を知らない。
// 階層の展開・読むノードの選択と見積もり・読み込みの待ち行列と予算・進捗を持ち、どのノードを読むかは交わりの判定 NodeFilter で受ける。
// 読み取りは表示と同じ口(SiteService の nodeLoader.loadProxy と readNodeBytes)を通し、表示の木を共有して広げる。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { nodeBox, type Box3, type Vec3 } from '../../shared/node-box.ts';
import type { ResultError, Result } from '../../shared/result.ts';
import type { NodeLoader } from '../view/cloud-view.ts';
import { nodeLoadBytes } from '../view/load-budget.ts';
import type { DecodedNode, NodeDecodeInput, PointAttribute } from '../view/node-decode.ts';
import type { NodePlan, NodeTree } from '../view/node-tree.ts';
import { affineMatrix, siteBox } from '../view/site-fit.ts';
import { MAX_VOLUME_REQUESTS, VOLUME_BUDGET_RETRY_MS, VOLUME_BUSY_RETRY_MS, VOLUME_IN_FLIGHT_BYTES } from './volume-constants.ts';

/** 読み取りに使うデータセットの写し(SiteService.volumeSources)。 */
export interface FullResSource {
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

/** 読んだ 1 ノード。dataset は sources の番号。 */
export interface FullResNode {
  readonly node: number;
  readonly dataset: number;
  readonly name: string;
  readonly nodeMin: Vec3;
  readonly points: number;
  readonly positions: Float32Array;
  /** マスクで点を落としたときの残した点の元の番号(落とさなければ null)。 */
  readonly indices: Uint32Array | null;
  /** 元の色の R・G・B(表示の色付けではない。options.colors のときだけ。詳細設計 §20.5.2)。 */
  readonly colors?: Uint8Array | null;
}

/** 表示が保持しているノードの写し。 */
export interface RetainedNode {
  readonly positions: Float32Array;
  readonly indices: Uint32Array | null;
}

/** 予算の口(LoadBudget)。 */
export interface BudgetPort {
  reserve(bytes: number): boolean;
  release(bytes: number): void;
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

export interface FullResDeps {
  readonly loadProxy: NodeLoader['loadProxy'];
  readNodeBytes(dataset: number, name: string, plan: ReadPlan, signal: AbortSignal): Promise<Result<NodeBytes>>;
  decode(input: NodeDecodeInput, signal: AbortSignal): Promise<Result<DecodedNode>>;
  /** 表示が保持しているノードの写し(無ければ null)。 */
  retained(dataset: number, name: string): RetainedNode | null;
  /** 表示と共有の読み込み途中の予算。 */
  readonly budget: BudgetPort;
  /** 受け手へ渡し、受け取りを返したら解決する。取り消されたら偽。 */
  sink(node: FullResNode): Promise<boolean>;
  progress(p: ReaderProgress): void;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

/**
 * 交わりの判定。ノードの箱をサイトへ移した外接箱を受け、読む対象(と辿る対象)でなければ null、
 * 対象なら見積もりに掛ける点の割合(0〜1)を返す。source は sources の番号。
 */
export type NodeFilter = (siteBox: Box3, source: number) => number | null;

/** 読む一覧の 1 行。 */
export interface PlannedNode {
  readonly source: number;
  readonly name: string;
  readonly plan: ReadPlan;
  readonly fraction: number;
}

export type ReadFailureOutcome =
  | { readonly ok: false; readonly reason: 'invalid' | 'aborted' }
  | { readonly ok: false; readonly reason: 'read'; readonly error: ResultError };

/** 読み取りの失敗(plan・read が投げる)。 */
export class ReadFailure {
  readonly outcome: ReadFailureOutcome;
  constructor(outcome: ReadFailureOutcome) {
    this.outcome = outcome;
  }
}

/** 予期しない例外を含めて失敗の形にする(取り消されていれば aborted)。 */
export function failureOf(e: unknown, signal: AbortSignal): ReadFailureOutcome {
  if (e instanceof ReadFailure) return e.outcome;
  if (signal.aborted) return { ok: false, reason: 'aborted' };
  return { ok: false, reason: 'invalid' };
}

/**
 * 球の判定(ラベルの写し。詳細設計 §15.7.1)。ノードの外接箱が、center(サイト座標)を中心とする半径 radius の球と交われば割合 1。
 * 交わりは箱の最も近い点との距離で見る(大きな座標の引き算は倍精度)。
 */
export function sphereFilter(center: Vec3, radius: number): NodeFilter {
  return (box) => {
    let d2 = 0;
    for (let a = 0; a < 3; a++) {
      const c = center[a]!;
      const gap = Math.max(box.min[a]! - c, 0, c - box.max[a]!);
      d2 += gap * gap;
    }
    return d2 <= radius * radius ? 1 : null;
  };
}

export interface FullResOptions {
  /** この読み取りだけの読み込み途中の予算(既定は 256 MiB)。 */
  readonly budgetBytes?: number;
  /** 元の色を復号してノードに添える(オブジェクト化。表示の写しは色付けが替わりうるので使わずに読む。詳細設計 §20.5.2)。 */
  readonly colors?: boolean;
}

const positions3 = (d: DecodedNode): number => d.positions.length;

/** 読み取りの世代ごとに 1 つ作る。 */
export class FullResReader {
  readonly #sources: readonly FullResSource[];
  readonly #filter: NodeFilter;
  readonly #deps: FullResDeps;
  readonly #signal: AbortSignal;
  readonly #colors: boolean;
  readonly #budget: { used: number; readonly limit: number };

  constructor(sources: readonly FullResSource[], filter: NodeFilter, deps: FullResDeps, signal: AbortSignal, options: FullResOptions = {}) {
    this.#sources = sources;
    this.#filter = filter;
    this.#deps = deps;
    this.#signal = signal;
    this.#budget = { used: 0, limit: options.budgetBytes ?? VOLUME_IN_FLIGHT_BYTES };
    this.#colors = options.colors === true;
  }

  #check(): void {
    if (this.#signal.aborted) throw new ReadFailure({ ok: false, reason: 'aborted' });
  }

  /** 階層の段階: 判定に通るノードを根から辿り、proxy を読んで広げ、読む一覧を作る(段の浅い順・同じ段は見つけた順)。失敗は ReadFailure。 */
  async plan(): Promise<PlannedNode[]> {
    const out: { node: PlannedNode; depth: number; order: number }[] = [];
    let order = 0;
    let chunksDone = 0;
    let chunksTotal = 0;
    const report = (): void => this.#deps.progress({ stage: 'hierarchy', chunksDone, chunksTotal, pointsSent: 0, estimate: 0 });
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
          const fraction = this.#filter(siteBox(nodeBox(source.rootBox, name), matrix), si);
          if (fraction === null) continue;
          if (node.proxy) {
            proxies.push(name);
            continue;
          }
          const plan = source.tree.planNode(name);
          if (plan.kind === 'invalid') throw new ReadFailure({ ok: false, reason: 'invalid' });
          if (plan.kind === 'read') out.push({ node: { source: si, name, plan, fraction }, depth: name.length, order: order++ });
          for (let c = 0; c < 8; c++) if (source.tree.nodes.has(`${name}${c}`)) next.push(`${name}${c}`);
        }
        if (proxies.length > 0) {
          chunksTotal += proxies.length;
          report();
          await this.#pool(proxies, (name) => (source.tree.planProxy(name).kind === 'read' && (source.tree.planProxy(name) as { visibility: unknown }).visibility !== null ? 2 : 1), async (name) => {
            // 表示が先に広げていれば読まない。
            if (source.tree.nodes.get(name)?.proxy === true) {
              const plan = source.tree.planProxy(name);
              if (plan.kind === 'invalid') throw new ReadFailure({ ok: false, reason: 'invalid' });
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

  #readFailure(error: ResultError): ReadFailure {
    return new ReadFailure(error.kind === 'aborted' ? { ok: false, reason: 'aborted' } : { ok: false, reason: 'read', error });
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

  /** 点の段階: 予算を予約して読み、復号して受け手へ渡す。受け取りを返したら予約を返す。渡した点の数を返す。失敗は ReadFailure。 */
  async read(planned: readonly PlannedNode[], estimate: number): Promise<number> {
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
      this.#budget.used -= r.bytes;
      if (r.shared) this.#deps.budget.release(r.bytes);
    };
    const reserve = async ({ n, i }: { n: PlannedNode; i: number }): Promise<void> => {
      const b = bytesOf(n);
      for (;;) {
        this.#check();
        // 読み込みが 1 本も無ければ、この読み取りの予算も共有の予算も超えて 1 本は出す(予算より大きなノードで止まらないよう。§11.4)。
        const idle = reserved.size === 0;
        if (idle || this.#budget.used + b <= this.#budget.limit) {
          const shared = this.#deps.budget.reserve(b);
          if (shared || idle) {
            this.#budget.used += b;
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
            const { positions, indices, colors } = await this.#points(n);
            const s = this.#sources[n.source]!;
            const points = positions.length / 3;
            const ok = await this.#deps.sink({ node: i, dataset: n.source, name: n.name, nodeMin: nodeBox(s.rootBox, n.name).min, points, positions, indices, ...(this.#colors ? { colors } : {}) });
            if (!ok) throw new ReadFailure({ ok: false, reason: 'aborted' });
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

  /** ノードの位置(マスクの後)と元の番号。表示が保持していれば読まずに写しを使う。 */
  async #points(n: PlannedNode): Promise<RetainedNode & { readonly colors?: Uint8Array | null }> {
    const s = this.#sources[n.source]!;
    const retained = this.#colors ? null : this.#deps.retained(s.id, n.name);
    if (retained !== null) return retained;
    const read = await this.#retryBusy(() => this.#deps.readNodeBytes(s.id, n.name, n.plan, this.#signal));
    this.#check();
    if (!read.ok) throw this.#readFailure(read.error);
    const decoded = await this.#deps.decode(
      { points: n.plan.points, bytes: read.value.bytes, mask: read.value.mask, attributes: s.attributes, scale: s.scale, offset: s.offset, origin: nodeBox(s.rootBox, n.name).min, colorDivisor: s.colorDivisor, colors: this.#colors },
      this.#signal,
    );
    this.#check();
    if (!decoded.ok) throw this.#readFailure(decoded.error.kind === 'aborted' ? decoded.error : { kind: 'invalid' });
    // indices は node-decode.ts の DecodedNode に足す値(詳細設計 §15.1.4)。足す前の型でも読めるよう、無ければ null とする。
    const indices = (decoded.value as DecodedNode & { readonly indices?: Uint32Array | null }).indices ?? null;
    return this.#colors ? { positions: decoded.value.positions, indices, colors: decoded.value.colors.length === positions3(decoded.value) ? decoded.value.colors : null } : { positions: decoded.value.positions, indices };
  }
}
