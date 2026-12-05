// 簡易物理の索引の 1 回の構築の実行(詳細設計 §65.4.1)。Angular を知らない。
// 範囲(箱を広げた有向の箱)の外接箱をタイルに切り、タイルごとに全解像度の読み取り(FullResReader)をタイルの箱と範囲の交わりで走らせ、ノードを worker へ流す。
// 一度に 1 タイルだけ読む。表示の写しと共有の予算は使わない(§61.5 と同じ)。
// 重なりの整理が入のときは、読んだノードから負けの点を除いてから流す(§72.10.5)。
// 読めない・復号できないノードは失敗にせず (データセット, ノードの名) で重ねずに数え、口の包みで点 0 のノードにして流す(collision-run.ts と同じ作り)。
import type { CropBox } from '../../shared/crop.ts';
import { PHYSICS_INDEX_MAX_BYTES, type PhysicsIndexMode } from '../../shared/model-physics.ts';
import type { Result } from '../../shared/result.ts';
import { COLLISION_BUDGET_BYTES, boxFilter, quaternionMatrix, type JudgeBox } from '../model-collision/collision-judge.ts';
import type { OverlapJudge } from '../view/cloud-overlap.ts';
import type { HideShape } from '../view/hide-volume.ts';
import type { DecodedNode } from '../view/node-decode.ts';
import type { Box3 } from '../../shared/node-box.ts';
import { FullResReader, failureOf, type FullResDeps, type FullResSource, type NodeFilter } from '../volume/full-res-reader.ts';
import { withoutOverlapLosers } from '../volume/overlap-drop.ts';
import type { PhysicsTileSpec } from './index-build.ts';
import { type OccupancyIndex, indexRange, rangeVoxels } from './occupancy-index.ts';
import { PHYSICS_POINTS_MAX, PHYSICS_TILE_M, PHYSICS_VOXEL_TABLE_LIMIT_BYTES } from './physics-constants.ts';
import type { PhysicsRequest, PhysicsResponse } from './physics-protocol.ts';

/** worker の口(実物の Worker の一部)。 */
export type PhysicsWorkerPort = Pick<Worker, 'postMessage' | 'addEventListener' | 'removeEventListener'>;

export interface IndexRunInput {
  /** 索引の方式(begin へそのまま渡す)。 */
  readonly mode: PhysicsIndexMode;
  readonly sources: readonly FullResSource[];
  readonly box: CropBox;
  readonly margin: number;
  readonly cell: number;
  readonly voxel: number;
  readonly occupancyMin: number;
  readonly hide: readonly HideShape[];
  /** 重なりの整理の判定(鍵の overlap を求めたのと同じもの。無い・null なら負けの点を除かない。§65.4.1・§72.10.5)。 */
  readonly overlap?: OverlapJudge | null;
  /** worker へ送る世代(呼び手が実行ごとに替える)。 */
  readonly generation: number;
  /** タイルの一辺の目安(m。サービスが持つ値。無ければ PHYSICS_TILE_M)。 */
  readonly tileM?: number;
}

export interface IndexRunStats {
  /** 読んだノード(読めないノードを含まない。タイルの境をまたぐノードは延べ)。 */
  readonly nodes: number;
  /** 読んだ点の数。 */
  readonly points: number;
  /** ボクセルの数(points は代表点の数、bitmap は立っているビットの数)。 */
  readonly representatives: number;
  readonly unreadable: number;
  readonly elapsedMs: number;
}

export type IndexRunFailure = 'hierarchy' | 'invalid' | 'tooMany' | 'tooLarge' | 'memory' | 'aborted';
export type IndexRunOutcome = { readonly ok: true; readonly index: OccupancyIndex; readonly stats: IndexRunStats } | { readonly ok: false; readonly reason: IndexRunFailure };

/** 進み具合。stage・done・total は今のタイルの中の値、tile は終えたタイルの数とタイルの数(voxel の段は持たない)。 */
export interface IndexRunProgress {
  readonly stage: 'hierarchy' | 'points' | 'voxel';
  readonly done: number;
  readonly total: number;
  readonly tile?: { readonly done: number; readonly total: number };
}

export interface IndexRunDeps {
  readonly loadProxy: FullResDeps['loadProxy'];
  readonly readNodeBytes: FullResDeps['readNodeBytes'];
  readonly decode: FullResDeps['decode'];
  readonly sleep: FullResDeps['sleep'];
  readonly now: () => number;
  readonly worker: PhysicsWorkerPort;
  /** 途中の表の上限・代表点の上限・索引のバイト数の上限(試験で差し替える)。 */
  readonly tableLimitBytes?: number;
  readonly pointsMax?: number;
  readonly indexBytesLimit?: number;
}

/** 読めないノードの印(長さ 0 のバイト列。同じ実体で見分ける)。 */
const UNREADABLE = new Uint8Array(0);
const EMPTY_NODE: DecodedNode = { points: 0, positions: new Float32Array(0), colors: new Uint8Array(0), indices: null } as DecodedNode;

/** 索引の範囲を有向の箱の判定の形にする(ノードの交わりは §61.4 の boxFilter と同じ判定)。 */
export function rangeJudgeBox(box: CropBox, margin: number): JudgeBox {
  const h = [box.size[0] / 2 + margin, box.size[1] / 2 + margin, box.size[2] / 2 + margin] as const;
  return {
    origin: box.center,
    rotation: quaternionMatrix([0, 0, Math.sin(box.yaw / 2), Math.cos(box.yaw / 2)]),
    box: { min: [-h[0], -h[1], -h[2]], max: [h[0], h[1], h[2]] },
    groundTop: -Infinity,
  };
}

/** 構築の 1 タイル。spec は worker へ送る値、box は I のタイルの箱(ノードの交わりに使う)。 */
export interface PhysicsTile {
  readonly spec: PhysicsTileSpec;
  readonly box: Box3;
}

export interface PhysicsTilesInput {
  readonly mode: PhysicsIndexMode;
  readonly box: CropBox;
  readonly margin: number;
  readonly cell: number;
  readonly voxel: number;
  readonly tileM: number;
}

/** 浮動小数の割り算が整数を越える分を落とす幅(occupancy-index.ts と同じ)。 */
const DIVIDE_EPS = 1e-9;

/** 外接箱を切ったタイルの箱が有向の箱(範囲)と交わるか(分離軸: 箱の局所の x・y の軸。I の軸では外接箱の中なので必ず重なる)。 */
function tileMeetsRange(t: Box3, box: CropBox, margin: number): boolean {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  const hx = box.size[0] / 2 + margin;
  const hy = box.size[1] / 2 + margin;
  // I の軸はタイルが外接箱を切ったものなので必ず重なる。z も同じ(箱は z に回さない)。
  // 箱の局所の x・y の軸: タイルの 4 隅を局所へ移した幅と比べる(局所 = R(−yaw) · I。insideOrientedBox と同じ)。
  let lxMin = Infinity;
  let lxMax = -Infinity;
  let lyMin = Infinity;
  let lyMax = -Infinity;
  for (let k = 0; k < 4; k++) {
    const x = k & 2 ? t.max[0] : t.min[0];
    const y = k & 1 ? t.max[1] : t.min[1];
    const lx = c * x + s * y;
    const ly = -s * x + c * y;
    lxMin = Math.min(lxMin, lx);
    lxMax = Math.max(lxMax, lx);
    lyMin = Math.min(lyMin, ly);
    lyMax = Math.max(lyMax, ly);
  }
  return !(lxMax < -hx || lxMin > hx || lyMax < -hy || lyMin > hy);
}

/**
 * タイルの切り方(詳細設計 §65.4.1。純関数)。単位 u は points が v、bitmap が cell。一辺のボクセルの数 k = (u / v) × max(1, round(tileM / u))、一辺は k × v。
 * 範囲の I での外接箱を格子の原点からボクセルの番号で切り、範囲(有向の箱)と交わらないタイルを除いて、z・y・x の順(x が最も速く回る)で 0 からの通し番号を振る。
 */
export function physicsTiles(input: PhysicsTilesInput): PhysicsTile[] {
  const { voxel } = input;
  const range = indexRange(input.box, input.margin);
  const unitVoxels = input.mode === 'points' ? 1 : Math.max(1, Math.round(input.cell / voxel - DIVIDE_EPS));
  const unit = unitVoxels * voxel;
  const k = unitVoxels * Math.max(1, Math.round(input.tileM / unit));
  const n = rangeVoxels(range, voxel).map((v) => Math.ceil(v / k));
  const out: PhysicsTile[] = [];
  for (let tz = 0; tz < n[2]!; tz++) {
    for (let ty = 0; ty < n[1]!; ty++) {
      for (let tx = 0; tx < n[0]!; tx++) {
        const lo: [number, number, number] = [tx * k, ty * k, tz * k];
        const box: Box3 = { min: [range.min[0] + lo[0] * voxel, range.min[1] + lo[1] * voxel, range.min[2] + lo[2] * voxel], max: [range.min[0] + (lo[0] + k) * voxel, range.min[1] + (lo[1] + k) * voxel, range.min[2] + (lo[2] + k) * voxel] };
        if (!tileMeetsRange(box, input.box, input.margin)) continue;
        out.push({ spec: { index: out.length, lo, size: k }, box });
      }
    }
  }
  return out;
}

/**
 * タイルごとのノードの交わり(詳細設計 §65.4.1)。ノードの箱(サイト)が、タイルの箱を原点 o でサイトへ移した軸に沿った箱と交わり(境を含む)、
 * かつ範囲の判定 range(boxFilter)を通れば割合 1、どちらかを外れれば null。
 */
export function tileNodeFilter(tile: Box3, origin: readonly [number, number, number], range: NodeFilter): NodeFilter {
  // 境ちょうどが丸めで外れないよう、重なる側へ 1e-9 の許しを置く(§65.3.2 と同じ)。
  const min = [0, 1, 2].map((a) => tile.min[a]! + origin[a]! - DIVIDE_EPS);
  const max = [0, 1, 2].map((a) => tile.max[a]! + origin[a]! + DIVIDE_EPS);
  return (box, source) => {
    for (let a = 0; a < 3; a++) if (box.max[a]! < min[a]! || box.min[a]! > max[a]!) return null;
    return range(box, source) === null ? null : 1;
  };
}

/** worker から今の世代の答えを 1 通待つ。worker の異常終了は memory。 */
function awaitResponse(worker: PhysicsWorkerPort, generation: number, signal: AbortSignal, onAnswer: (r: PhysicsResponse | 'crashed' | 'aborted') => void): { readonly promise: Promise<PhysicsResponse | 'crashed' | 'aborted'>; readonly dispose: () => void } {
  let dispose = (): void => undefined;
  const promise = new Promise<PhysicsResponse | 'crashed' | 'aborted'>((resolve) => {
    // 答えはその場で onAnswer にも渡す(タイルの間の判定が Promise の解決を待たずに見るため)。
    const settle = (r: PhysicsResponse | 'crashed' | 'aborted'): void => {
      dispose();
      onAnswer(r);
      resolve(r);
    };
    const onMessage = (e: Event): void => {
      const m = (e as MessageEvent<PhysicsResponse>).data;
      if (m.generation !== generation) return;
      settle(m);
    };
    const onError = (): void => settle('crashed');
    const onAbort = (): void => settle('aborted');
    dispose = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort);
  });
  return { promise, dispose: () => dispose() };
}

/** 1 回の構築。取り消しは signal(worker へ cancel を送る)。タイルを 1 つずつ読み、取り消しか worker の早い答えがあれば次のタイルへ進まない。 */
export async function runPhysicsIndex(input: IndexRunInput, deps: IndexRunDeps, signal: AbortSignal, progress: (p: IndexRunProgress) => void): Promise<IndexRunOutcome> {
  const started = deps.now();
  const { sources, box, generation } = input;
  const post = (m: PhysicsRequest, transfer: Transferable[] = []): void => deps.worker.postMessage(m, transfer);
  const matrices = Object.fromEntries(sources.map((s, i) => [String(i), s.matrix]));
  // 読み取りを止める信号: 呼び手の取り消しと、worker の早い答え(タイルの途中でも読みを止める)。
  const stop = new AbortController();
  let early: PhysicsResponse | 'crashed' | 'aborted' | null = null;
  // 失敗の答えは finish の前(tileEnd・node の後)にも来うるので、始めから待つ。
  const answer = awaitResponse(deps.worker, generation, signal, (r) => {
    early = r;
    stop.abort();
  });
  post({
    type: 'begin',
    generation,
    mode: input.mode,
    origin: box.center,
    box,
    margin: input.margin,
    cell: input.cell,
    voxel: input.voxel,
    occupancyMin: input.occupancyMin,
    matrices,
    hide: input.hide,
    tableLimitBytes: deps.tableLimitBytes ?? PHYSICS_VOXEL_TABLE_LIMIT_BYTES,
    pointsMax: deps.pointsMax ?? PHYSICS_POINTS_MAX,
    indexBytesLimit: deps.indexBytesLimit ?? PHYSICS_INDEX_MAX_BYTES,
  });
  const onAbort = (): void => stop.abort();
  signal.addEventListener('abort', onAbort);
  if (signal.aborted) stop.abort();
  const tiles = physicsTiles({ mode: input.mode, box, margin: input.margin, cell: input.cell, voxel: input.voxel, tileM: input.tileM ?? PHYSICS_TILE_M });
  const range = boxFilter(rangeJudgeBox(box, input.margin));
  let nodes = 0;
  let points = 0;
  // 読めないノード((データセット, ノードの名) で重ねずに数える)。読めたバイト列 → ノードの鍵(復号の失敗の鍵を引く)。
  const unreadable = new Set<string>();
  const keyOfBytes = new WeakMap<Uint8Array, string>();
  const cancel = (): void => post({ type: 'cancel', generation });
  const finishWith = (outcome: IndexRunOutcome): IndexRunOutcome => {
    signal.removeEventListener('abort', onAbort);
    return outcome;
  };
  for (let t = 0; t < tiles.length; t++) {
    if (signal.aborted) {
      answer.dispose();
      cancel();
      return finishWith({ ok: false, reason: 'aborted' });
    }
    if (early !== null) break;
    const tile = tiles[t]!;
    const tileProgress = { done: t, total: tiles.length };
    post({ type: 'tileBegin', generation, tile: tile.spec });
    const reader = new FullResReader(
      sources,
      tileNodeFilter(tile.box, box.center, range),
      {
        loadProxy: deps.loadProxy,
        readNodeBytes: async (d, n, p, s): Promise<Result<{ bytes: Uint8Array; mask: Uint8Array | null }>> => {
          const r = await deps.readNodeBytes(d, n, p, s);
          if (r.ok) {
            keyOfBytes.set(r.value.bytes, `${d}\n${n}`);
            return r;
          }
          if (r.error.kind === 'aborted' || r.error.kind === 'busy') return r;
          unreadable.add(`${d}\n${n}`);
          return { ok: true, value: { bytes: UNREADABLE, mask: null } };
        },
        decode: async (i, s): Promise<Result<DecodedNode>> => {
          if (i.bytes === UNREADABLE) return { ok: true, value: EMPTY_NODE };
          const r = await deps.decode(i, s);
          if (r.ok || r.error.kind === 'aborted') return r;
          // 復号に渡るバイト列はどれも読み取りの口が返したもの(鍵を控えてある)。
          unreadable.add(keyOfBytes.get(i.bytes) as string);
          return { ok: true, value: EMPTY_NODE };
        },
        retained: () => null,
        budget: { reserve: () => true, release: () => undefined },
        sleep: deps.sleep,
        sink: async (node) => {
          if (early !== null) return true;
          // 読めないノードは点 0 のノードとして流す(点 0 の位置は共有の空の配列なので移さない。読んだノードに数えない)。
          if (node.points === 0) {
            post({ type: 'node', generation, dataset: node.dataset, nodeMin: node.nodeMin, points: 0, positions: new Float32Array(0) });
            return true;
          }
          // 重なりの整理の負けの点を除いてから流す(AI などと同じ helper。読んだ点の数にも負けを数えない。§72.10.5)。
          const kept = withoutOverlapLosers(node, sources[node.dataset]!, input.overlap ?? null);
          post({ type: 'node', generation, dataset: kept.dataset, nodeMin: kept.nodeMin, points: kept.points, positions: kept.positions }, [kept.positions.buffer]);
          nodes++;
          points += kept.points;
          return true;
        },
        progress: (p) => progress(p.stage === 'hierarchy' ? { stage: 'hierarchy', done: p.chunksDone, total: p.chunksTotal, tile: tileProgress } : { stage: 'points', done: p.pointsSent, total: p.estimate, tile: tileProgress }),
      },
      stop.signal,
      { budgetBytes: COLLISION_BUDGET_BYTES },
    );
    try {
      const planned = await reader.plan();
      const estimate = planned.reduce((s, n) => s + n.plan.points * n.fraction, 0);
      await reader.read(planned, estimate);
    } catch (e) {
      if (signal.aborted) {
        answer.dispose();
        cancel();
        return finishWith({ ok: false, reason: 'aborted' });
      }
      // worker の早い答えで読みを止めた: 答えの処理へ。
      if (early !== null) break;
      const f = failureOf(e, stop.signal);
      answer.dispose();
      cancel();
      return finishWith({ ok: false, reason: f.reason === 'read' ? 'hierarchy' : f.reason });
    }
    // 読み終えた後の取り消しは、次のタイルの手前か finish の答えを待つところで受ける。
    post({ type: 'tileEnd', generation });
    // tileEnd への答え(失敗)が先に届く余地を残してから次のタイルを決める。
    await Promise.resolve();
  }
  if (early === null) {
    progress({ stage: 'voxel', done: 0, total: 1 });
    post({ type: 'finish', generation });
  }
  const r = await answer.promise;
  signal.removeEventListener('abort', onAbort);
  if (r === 'aborted') {
    cancel();
    return { ok: false, reason: 'aborted' };
  }
  if (r === 'crashed') return { ok: false, reason: 'memory' };
  if (r.type === 'failure') return { ok: false, reason: r.reason };
  progress({ stage: 'voxel', done: 1, total: 1 });
  const common = { origin: box.center, box, margin: input.margin, grid: r.grid, count: r.count, unreadable: unreadable.size };
  const index: OccupancyIndex = r.kind === 'points' ? { ...common, kind: 'points', cellStart: r.cellStart, positions: r.positions } : { ...common, kind: 'bitmap', voxel: input.voxel, cellBlock: r.cellBlock, bits: r.bits };
  return { ok: true, index, stats: { nodes, points, representatives: r.count, unreadable: unreadable.size, elapsedMs: deps.now() - started } };
}
