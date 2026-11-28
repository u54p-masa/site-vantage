// 候補と合算の 2 回(詳細設計 §15.7.3、機能設計 §14.9.4)。ラベルの worker の中で使い、Angular と worker の口を知らない。
// 1 回目(パノラマごと): 保持している点を分類し、見えて当たった点を候補に足す(ノードごとの点の数の長さのビット列で重複を除く)。
// 2 回目(全パノラマの後): 済んだパノラマを外側に回し、作業のファイルを 1 回だけ読んで、p から 0.5 m 以上 r 以内の候補を分類して数える。
import type { LabelBounds } from '../../shared/ai-api.ts';
import type { BitGrid } from '../../shared/bit-grid.ts';
import type { LabelDatasetPoints, LabelPoints } from '../../shared/label-codec.ts';
import type { Vec3 } from '../../shared/pano-geometry.ts';
import { DepthGrid, Projector, VIS_HIDDEN, VIS_HIT, VIS_MISS, addPositions, classifyProjected, type DepthCells } from './depth-grid.ts';
import type { LabelClassCounts } from './label-protocol.ts';

/** 候補 1 点のバイト数(番号と位置 16 バイトとノードの指し 4 バイト。機能設計 §14.9.2)。 */
export const CANDIDATE_BYTES = 20;
/** 2 回目の束の一辺(m)。 */
export const BUCKET_SIZE_M = 4;
/** 2 回目の 1 候補あたりの作業のバイト数(当たりと全体の Uint32 と束の並びの Uint32)。 */
export const TALLY_BYTES_PER_CANDIDATE = 12;

/** 写しに使う保持のノード(点は O からの単精度、元の番号)。 */
export interface HeldPoints {
  readonly dataset: number;
  readonly name: string;
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

interface CandidateNode {
  readonly dataset: number;
  readonly name: string;
  /** 点の並びの番号のビット列(重複を除く)。 */
  readonly seen: Uint8Array;
}

/** 伸びる型付き配列。 */
class Grow<T extends Float32Array | Uint32Array> {
  data: T;
  readonly #make: (n: number) => T;
  constructor(make: (n: number) => T) {
    this.#make = make;
    this.data = make(1024);
  }
  ensure(n: number): void {
    if (n <= this.data.length) return;
    let size = this.data.length;
    while (size < n) size *= 2;
    const next = this.#make(size);
    next.set(this.data);
    this.data = next;
  }
}

/** 1 回目に集めた候補。 */
export class Candidates {
  readonly #nodes: CandidateNode[] = [];
  readonly #nodeIds = new Map<string, number>();
  readonly #xyz = new Grow((n) => new Float32Array(n));
  readonly #orig = new Grow((n) => new Uint32Array(n));
  readonly #node = new Grow((n) => new Uint32Array(n));
  #count = 0;
  #seenBytes = 0;

  get count(): number {
    return this.#count;
  }

  /** 持つバイト数(1 点 20 バイトとビット列)。 */
  get bytes(): number {
    return this.#count * CANDIDATE_BYTES + this.#seenBytes;
  }

  #nodeId(dataset: number, name: string, points: number): number {
    const key = `${dataset}/${name}`;
    let id = this.#nodeIds.get(key);
    if (id === undefined) {
      id = this.#nodes.length;
      this.#nodes.push({ dataset, name, seen: new Uint8Array(Math.ceil(points / 8)) });
      this.#nodeIds.set(key, id);
      this.#seenBytes += Math.ceil(points / 8);
    }
    return id;
  }

  /** ノードの点 i を候補に足す。既にあれば偽。 */
  add(node: HeldPoints, i: number): boolean {
    const id = this.#nodeId(node.dataset, node.name, node.indices.length);
    const seen = this.#nodes[id]!.seen;
    const bit = 0x80 >> (i & 7);
    if (i >> 3 >= seen.length || (seen[i >> 3]! & bit) !== 0) return false;
    seen[i >> 3] = seen[i >> 3]! | bit;
    const k = this.#count;
    this.#xyz.ensure((k + 1) * 3);
    this.#orig.ensure(k + 1);
    this.#node.ensure(k + 1);
    this.#xyz.data[k * 3] = node.positions[i * 3]!;
    this.#xyz.data[k * 3 + 1] = node.positions[i * 3 + 1]!;
    this.#xyz.data[k * 3 + 2] = node.positions[i * 3 + 2]!;
    this.#orig.data[k] = node.indices[i]!;
    this.#node.data[k] = id;
    this.#count = k + 1;
    return true;
  }

  /** 候補 k の位置(O からの相対)。 */
  x(k: number): number {
    return this.#xyz.data[k * 3]!;
  }
  y(k: number): number {
    return this.#xyz.data[k * 3 + 1]!;
  }
  z(k: number): number {
    return this.#xyz.data[k * 3 + 2]!;
  }
  origOf(k: number): number {
    return this.#orig.data[k]!;
  }
  nodeIdOf(k: number): number {
    return this.#node.data[k]!;
  }
  get nodeCount(): number {
    return this.#nodes.length;
  }
  nodeAt(id: number): { readonly dataset: number; readonly name: string } {
    return this.#nodes[id]!;
  }
}

/** 1 枚のパノラマの写しの入力。position は O からの相対。 */
export interface PanoInput {
  readonly position: Vec3;
  readonly quaternion: readonly [number, number, number, number];
  readonly radius: number;
  readonly union: BitGrid;
  readonly edge: BitGrid;
}

/** 1 回目の結果。grid は作業のファイルへ書く。 */
export interface FirstPassResult {
  readonly grid: DepthGrid;
  readonly counts: LabelClassCounts;
}

/** 1 回目: 保持のノードの点で奥行きの格子を作り、分類して、見えて当たった点を候補に足す。 */
export function firstPass(nodes: Iterable<HeldPoints>, pano: PanoInput, candidates: Candidates): FirstPassResult {
  const projector = new Projector(pano.position, pano.quaternion, pano.radius);
  const grid = new DepthGrid();
  const list = [...nodes];
  for (const node of list) addPositions(grid, projector, node.positions);
  grid.finish();
  const counts = { hit: 0, miss: 0, hidden: 0, unknown: 0 };
  for (const node of list) {
    const p = node.positions;
    const n = Math.min(node.indices.length, Math.floor(p.length / 3));
    for (let i = 0; i < n; i++) {
      if (!projector.project(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!)) continue;
      const v = classifyProjected(grid, projector, pano.union, pano.edge);
      if (v === VIS_HIT) {
        counts.hit++;
        candidates.add(node, i);
      } else if (v === VIS_MISS) counts.miss++;
      else if (v === VIS_HIDDEN) counts.hidden++;
      else counts.unknown++;
    }
  }
  return { grid, counts };
}

/** 束の座標の鍵(各軸 17 ビット。O から ±262 km まで)。 */
const BUCKET_OFFSET = 65_536;
const BUCKET_SPAN = 131_072;
const bucketIndex = (v: number): number => Math.floor(v / BUCKET_SIZE_M);
const bucketKey = (bx: number, by: number, bz: number): number => ((bx + BUCKET_OFFSET) * BUCKET_SPAN + (by + BUCKET_OFFSET)) * BUCKET_SPAN + (bz + BUCKET_OFFSET);

/** 2 回目の数え。候補を 4 m の束で並べ、パノラマごとに球と交わる束だけを見る。 */
export class Tally {
  readonly #c: Candidates;
  readonly hits: Uint32Array;
  readonly totals: Uint32Array;
  /** 束の鍵 → 並びの [始め, 終わり)。 */
  readonly #buckets = new Map<number, readonly [number, number]>();
  /** 束の順に並べた候補の番号。 */
  readonly #order: Uint32Array;

  constructor(candidates: Candidates) {
    this.#c = candidates;
    const n = candidates.count;
    this.hits = new Uint32Array(n);
    this.totals = new Uint32Array(n);
    // 束ごとの数を数えてから詰める(並べ替えを使わない)。
    const keyOf = (k: number): number => bucketKey(bucketIndex(candidates.x(k)), bucketIndex(candidates.y(k)), bucketIndex(candidates.z(k)));
    const sizes = new Map<number, number>();
    for (let k = 0; k < n; k++) {
      const key = keyOf(k);
      sizes.set(key, (sizes.get(key) ?? 0) + 1);
    }
    const cursor = new Map<number, number>();
    let at = 0;
    for (const [key, size] of sizes) {
      this.#buckets.set(key, [at, at + size]);
      cursor.set(key, at);
      at += size;
    }
    this.#order = new Uint32Array(n);
    for (let k = 0; k < n; k++) {
      const key = keyOf(k);
      const i = cursor.get(key)!;
      this.#order[i] = k;
      cursor.set(key, i + 1);
    }
  }

  /** 作業のバイト数(1 候補 12 バイト)。 */
  static bytesFor(candidates: number): number {
    return candidates * TALLY_BYTES_PER_CANDIDATE;
  }

  /** 1 枚の済んだパノラマで、球と交わる束の候補を分類して数える。 */
  addPano(pano: PanoInput & { readonly cells: DepthCells }): void {
    const projector = new Projector(pano.position, pano.quaternion, pano.radius);
    const [px, py, pz] = pano.position;
    const r = pano.radius;
    const s = BUCKET_SIZE_M;
    for (let bx = bucketIndex(px - r); bx <= bucketIndex(px + r); bx++) {
      const dx = Math.max(bx * s - px, 0, px - (bx + 1) * s);
      for (let by = bucketIndex(py - r); by <= bucketIndex(py + r); by++) {
        const dy = Math.max(by * s - py, 0, py - (by + 1) * s);
        for (let bz = bucketIndex(pz - r); bz <= bucketIndex(pz + r); bz++) {
          const dz = Math.max(bz * s - pz, 0, pz - (bz + 1) * s);
          if (dx * dx + dy * dy + dz * dz > r * r) continue;
          const range = this.#buckets.get(bucketKey(bx, by, bz));
          if (range === undefined) continue;
          for (let i = range[0]; i < range[1]; i++) this.#count(this.#order[i]!, projector, pano);
        }
      }
    }
  }

  #count(k: number, projector: Projector, pano: PanoInput & { readonly cells: DepthCells }): void {
    if (!projector.project(this.#c.x(k), this.#c.y(k), this.#c.z(k))) return;
    const v = classifyProjected(pano.cells, projector, pano.union, pano.edge);
    if (v === VIS_HIT) {
      this.hits[k] = this.hits[k]! + 1;
      this.totals[k] = this.totals[k]! + 1;
    } else if (v === VIS_MISS) this.totals[k] = this.totals[k]! + 1;
  }

  /** 全体が 1 以上で 当たり ÷ 全体 ≧ 割合 の候補か。割合ちょうどはラベル。 */
  isLabel(k: number, ratio: number): boolean {
    const total = this.totals[k]!;
    return total > 0 && this.hits[k]! + 1e-9 * total >= ratio * total;
  }
}

/** 2 回目の結果(符号化の前の点の指し・点数・範囲)。 */
export interface TallyResult {
  readonly points: LabelPoints;
  readonly pointCount: number;
  readonly bounds: LabelBounds | null;
}

/**
 * ラベルの点を、データセットの ID の昇順・ノードの名前の昇順(文字列の比較)・番号の昇順に並べ、
 * サイト座標の範囲(O を倍精度で足し戻す)を求める。
 */
export function tallyResult(candidates: Candidates, tally: Tally, ratio: number, origin: Vec3): TallyResult {
  const perNode = new Map<number, number[]>();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let pointCount = 0;
  for (let k = 0; k < candidates.count; k++) {
    if (!tally.isLabel(k, ratio)) continue;
    const id = candidates.nodeIdOf(k);
    let list = perNode.get(id);
    if (list === undefined) {
      list = [];
      perNode.set(id, list);
    }
    list.push(candidates.origOf(k));
    const p = [candidates.x(k), candidates.y(k), candidates.z(k)];
    for (let a = 0; a < 3; a++) {
      if (p[a]! < min[a]!) min[a] = p[a]!;
      if (p[a]! > max[a]!) max[a] = p[a]!;
    }
    pointCount++;
  }
  const byDataset = new Map<number, { name: string; indices: Uint32Array }[]>();
  for (const [id, list] of perNode) {
    const node = candidates.nodeAt(id);
    const indices = Uint32Array.from(list).sort();
    let nodes = byDataset.get(node.dataset);
    if (nodes === undefined) {
      nodes = [];
      byDataset.set(node.dataset, nodes);
    }
    nodes.push({ name: node.name, indices });
  }
  const points: LabelDatasetPoints[] = [...byDataset.keys()]
    .sort((a, b) => a - b)
    .map((dataset) => ({ dataset, nodes: byDataset.get(dataset)!.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) }));
  const bounds: LabelBounds | null =
    pointCount === 0
      ? null
      : {
          min: [origin[0] + min[0]!, origin[1] + min[1]!, origin[2] + min[2]!],
          max: [origin[0] + max[0]!, origin[1] + max[1]!, origin[2] + max[2]!],
        };
  return { points, pointCount, bounds };
}
