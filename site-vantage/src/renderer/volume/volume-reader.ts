// 全解像度の読み取り(詳細設計 §11.4)の体積の側。柱(多角形と上限の高さ)の交わりの判定と見積もりの上限を持ち、
// 階層の展開・読み込みの待ち行列と予算・進捗は full-res-reader.ts の FullResReader を使う(ラベルの写しと共有。詳細設計 §15.7.1)。Angular を知らない。
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { Result } from '../../shared/result.ts';
import type { NodeLoader } from '../view/cloud-view.ts';
import type { DecodedNode, NodeDecodeInput } from '../view/node-decode.ts';
import {
  FullResReader,
  failureOf,
  type BudgetPort,
  type FullResSource,
  type NodeBytes,
  type NodeFilter,
  type PlannedNode,
  type ReadFailureOutcome,
  type ReadPlan,
  type ReaderProgress,
} from './full-res-reader.ts';
import { rectFractionInPolygon, rectIntersectsPolygon, translate, type Vec2 } from './polygon.ts';
import { HELD_BYTES_PER_POINT, MAX_HELD_BYTES, VERTEX_RADIUS_M } from './volume-constants.ts';

export type { BudgetPort, NodeBytes, PlannedNode, ReadPlan, ReaderProgress };

/** 計算に使うデータセットの写し(SiteService.volumeSources)。 */
export type VolumeSource = FullResSource;

/** 体積の worker へ渡す 1 ノード。 */
export interface VolumeNodeData {
  readonly node: number;
  readonly dataset: number;
  readonly nodeMin: Vec3;
  readonly points: number;
  readonly positions: Float32Array;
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
  | { readonly ok: false; readonly reason: 'tooLarge' }
  | ReadFailureOutcome;

/** 柱の判定。交わりは頂点の 1 つを原点にした相対で行う(サイト座標は大きい)。頂点の誤差の半径だけ箱を広げる。 */
function columnFilter(input: ReaderInput): NodeFilter {
  const ox = input.polygon[0]?.[0] ?? 0;
  const oy = input.polygon[0]?.[1] ?? 0;
  const poly = translate(input.polygon, ox, oy);
  const ceilingZ = input.ceilingZ;
  return (b: Box3) => {
    const grow = VERTEX_RADIUS_M;
    const r = { x0: b.min[0] - ox - grow, y0: b.min[1] - oy - grow, x1: b.max[0] - ox + grow, y1: b.max[1] - oy + grow };
    if (!rectIntersectsPolygon(r, poly)) return null;
    // 上限の高さが読む前に決まるなら、箱の全体が上限より上のノードとその子孫を辿らない。
    if (ceilingZ !== null && b.min[2] > ceilingZ) return null;
    return rectFractionInPolygon(r, poly);
  };
}

/** 計算の世代ごとに 1 つ作る。 */
export class VolumeReader {
  readonly #input: ReaderInput;
  readonly #signal: AbortSignal;
  readonly #reader: FullResReader;

  constructor(sources: readonly VolumeSource[], input: ReaderInput, deps: VolumeReaderDeps, signal: AbortSignal) {
    this.#input = input;
    this.#signal = signal;
    this.#reader = new FullResReader(
      sources,
      columnFilter(input),
      {
        loadProxy: deps.loadProxy.bind(deps),
        readNodeBytes: (dataset, name, plan, s) => deps.readNodeBytes(dataset, name, plan, s),
        decode: (i, s) => deps.decode(i, s),
        retained: (dataset, name) => {
          const positions = deps.retained(dataset, name);
          return positions === null ? null : { positions, indices: null };
        },
        budget: deps.budget,
        sink: (n) => deps.sink({ node: n.node, dataset: n.dataset, nodeMin: n.nodeMin, points: n.points, positions: n.positions }),
        progress: (p) => deps.progress(p),
        sleep: (ms, s) => deps.sleep(ms, s),
      },
      signal,
      input.volumeBudgetBytes === undefined ? {} : { budgetBytes: input.volumeBudgetBytes },
    );
  }

  /** 全部を読む。 */
  async run(): Promise<ReaderOutcome> {
    try {
      const planned = await this.plan();
      const estimate = planned.reduce((s, n) => s + n.plan.points * n.fraction, 0);
      if (estimate * HELD_BYTES_PER_POINT > (this.#input.maxBytes ?? MAX_HELD_BYTES)) return { ok: false, reason: 'tooLarge' };
      const sent = await this.#reader.read(planned, estimate);
      return { ok: true, nodes: planned.length, estimate, sentPoints: sent };
    } catch (e) {
      return failureOf(e, this.#signal);
    }
  }

  /** 階層の段階: 柱に交わるノードを根から辿り、読む一覧を作る。 */
  plan(): Promise<PlannedNode[]> {
    return this.#reader.plan();
  }
}
