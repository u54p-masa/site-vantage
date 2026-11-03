// 既知の形(e2e/fake-ivion/shapes.ts)を製品の階層の読み取りと復号に通し、VolumeAccumulator へ直接渡す(詳細設計 §11.13・§11.16)。
import { brotliDecompressSync } from 'node:zlib';
import { nodeBox } from '../../../src/shared/node-box.ts';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { decodeNode, type PointAttribute } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import { readHierarchyChunk } from '../../../src/renderer/view/potree-hierarchy.ts';
import type { BaseCondition, Ceiling } from '../../../src/renderer/volume/base-surface.ts';
import { translate, type Vec2 } from '../../../src/renderer/volume/polygon.ts';
import { VolumeAccumulator, type VolumeOutcome } from '../../../src/renderer/volume/volume-accumulator.ts';
import { MAX_HELD_BYTES } from '../../../src/renderer/volume/volume-constants.ts';
import { computeOrigin, gridSpec } from '../../../src/renderer/volume/volume-grid.ts';
import type { ShapeCloud } from '../../../e2e/fake-ivion/shapes.ts';

export interface DecodedShapeNode {
  readonly name: string;
  readonly nodeMin: readonly [number, number, number];
  readonly points: number;
  readonly positions: Float32Array;
}

interface CloudMeta {
  readonly hierarchy: { readonly firstChunkSize: number };
  readonly scale: [number, number, number];
  readonly offset: [number, number, number];
  readonly attributes: PointAttribute[];
}

/** 全段のノードを読み、可視性のマスクを当てて復号する(proxy は塊を読んで木を広げる)。mask を偽にするとマスクを当てない。 */
export function decodeShape(sc: ShapeCloud, options: { readonly mask?: boolean } = {}): DecodedShapeNode[] {
  const meta = sc.cloud.metadata as unknown as CloudMeta;
  const hier = sc.cloud.file('cloud', 'hierarchy.bin')!;
  const octree = sc.cloud.file('cloud', 'octree.bin')!;
  const vHier = sc.cloud.file('visibility', 'hierarchy.bin');
  const vOctree = sc.cloud.file('visibility', 'octree.bin');
  const first = meta.hierarchy.firstChunkSize;
  const tree = new NodeTree(readHierarchyChunk(hier.read(0, first), 'r', false), vHier === null ? null : readHierarchyChunk(vHier.read(0, first), 'r', true));
  const out: DecodedShapeNode[] = [];
  const queue = ['r'];
  for (let i = 0; i < queue.length; i++) {
    const name = queue[i]!;
    const node = tree.nodes.get(name);
    if (node === undefined) continue;
    if (node.proxy) {
      const plan = tree.planProxy(name);
      if (plan.kind !== 'read') throw new Error(`proxy ${name}`);
      tree.insert(readHierarchyChunk(hier.read(plan.cloud.offset, plan.cloud.size), name, false), plan.visibility === null ? null : readHierarchyChunk(vHier!.read(plan.visibility.offset, plan.visibility.size), name, true));
      queue.push(name);
      continue;
    }
    for (let c = 0; c < 8; c++) if (tree.nodes.has(`${name}${c}`)) queue.push(`${name}${c}`);
    const plan = tree.planNode(name);
    if (plan.kind === 'invalid') throw new Error(`node ${name}`);
    const useMask = options.mask !== false;
    // マスクを当てないときは全不可視のノードも読む(実物は読まないので、狂い方を確かめるだけに使う)。
    const range = plan.kind === 'read' ? plan.cloud : useMask ? null : sc.cloud.nodeRange('cloud', name);
    if (range === null || range.size === 0) continue;
    const points = plan.kind === 'read' ? plan.points : (sc.nodes.get(name) ?? 0);
    if (points === 0) continue;
    const bytes = brotliDecompressSync(octree.read(range.offset, range.size));
    const mask = useMask && plan.kind === 'read' && plan.mask !== null ? new Uint8Array(brotliDecompressSync(vOctree!.read(plan.mask.offset, plan.mask.size))) : null;
    const nodeMin = nodeBox(sc.rootBox, name).min;
    const decoded = decodeNode({ points, bytes: new Uint8Array(bytes), mask, attributes: meta.attributes, scale: meta.scale, offset: meta.offset, origin: nodeMin, colorDivisor: 256, colors: false });
    out.push({ name, nodeMin, points: decoded.points, positions: decoded.positions });
  }
  return out;
}

export interface RunOptions {
  readonly cellSize?: number;
  readonly base?: BaseCondition;
  readonly ceiling?: Ceiling;
  readonly maxBytes?: number;
  readonly mask?: boolean;
}

export interface RunResult {
  readonly outcome: VolumeOutcome;
  readonly origin: readonly [number, number, number];
  readonly nodes: number;
  readonly points: number;
}

/** 形を復号して集計し、確定する。原点は §11.2 の決め方(仮の高さは 0 とする)。 */
export function runShape(sc: ShapeCloud, polygon: readonly Vec2[], o: RunOptions = {}): RunResult {
  const cellSize = o.cellSize ?? 0.1;
  const origin = computeOrigin(polygon, cellSize, polygon.map(() => sc.matrix[11]), 0);
  const rel = translate(polygon, origin[0], origin[1]);
  const acc = new VolumeAccumulator({ origin, polygon: rel, grid: gridSpec(rel, cellSize), base: o.base ?? { kind: 'surface' }, ceiling: o.ceiling ?? null, matrices: [sc.matrix as unknown as AffineMatrix12], maxBytes: o.maxBytes ?? MAX_HELD_BYTES });
  const nodes = decodeShape(sc, o.mask === undefined ? {} : { mask: o.mask });
  let points = 0;
  for (const n of nodes) {
    acc.addNode(0, n.nodeMin, n.points, n.positions);
    points += n.points;
  }
  return { outcome: acc.finish(), origin, nodes: nodes.length, points };
}
