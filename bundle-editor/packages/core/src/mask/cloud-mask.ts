// 点群のマスク(詳細設計 §4.17・§5.10)。八分木のノード・PLY の点ごとに柱の内外を判定して、切り取り・塗りを当てる。
// 点のサイト座標は 整数座標 × scale + offset を site_transform の行列で写したもの。判定は geometry.ts の pointInPrism。
// worker の中でも主スレッドでも同じに動く純粋な計算にする(受けるのは計画が作った値だけ。§1.1)。
import type { Vec3 } from '../bundle/transform.ts';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import { PlyCloud } from '../ply/ply-cloud.ts';
import { compressNode, decodeNode, decompressNode, encodeNode, type DecodedNode } from '../potree/node-codec.ts';
import { pointInPrism, toSite } from './geometry.ts';
import type {
  ColorSum,
  MaskVolumesContext,
  OctreeNodeCollectOutcome,
  OctreeNodeInput,
  OctreeNodeMaskOutcome,
  PlannedVolume,
  PlyMaskOutcome,
  Rgb8,
  VolumeColors,
} from './types.ts';

/** 点の無い average のボリュームと gray の色(8 ビット)。 */
export const GRAY_RGB: Rgb8 = [128, 128, 128];

/** 点 1 つの判定の結果。cut・paint は当たったボリュームの位置(無ければ −1)。 */
interface PointVerdict {
  /** その点を含む最初の cut のボリューム。 */
  cut: number;
  /** その点を含む最初の色のぼかしのボリューム(cut が当たれば使わない)。 */
  paint: number;
}

/** ボリュームごとの数を数える器(VolumeCount の書ける形)。 */
interface MutableVolumeCount {
  inside: number;
  removed: number;
  painted: number;
}

/**
 * サイト座標の点をボリュームの並びで判定する。中の点の数は優先によらずボリュームごとに足す(§4.17)。
 * 切り取りは並びの最初の cut、塗りは並びの最初の色のぼかしを返す(切り取りが勝つのは呼び手が決める)。
 */
function judge(volumes: readonly PlannedVolume[], p: Vec3, counts: MutableVolumeCount[], out: PointVerdict): void {
  out.cut = -1;
  out.paint = -1;
  for (let v = 0; v < volumes.length; v++) {
    const volume = volumes[v] as PlannedVolume;
    if (!pointInPrism(volume, p)) continue;
    (counts[v] as MutableVolumeCount).inside++;
    if (volume.pointCloud === 'cut') {
      if (out.cut < 0) out.cut = v;
    } else if (out.paint < 0) out.paint = v;
  }
}

/** 塗る色。色のぼかしのボリュームに色が渡されていなければ呼び手の誤り(INTERNAL)。 */
function paintColor(colors: VolumeColors, v: number): Rgb8 {
  const color = colors[v];
  if (color === null || color === undefined) {
    throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `cloud-mask: 色のぼかしのボリューム ${v} の色が無い` });
  }
  return color;
}

function emptyCounts(n: number): MutableVolumeCount[] {
  return Array.from({ length: n }, () => ({ inside: 0, removed: 0, painted: 0 }));
}

/** ノードを解凍・復号する。node-codec の POTREE_NODE にはこの仕事のエントリ名を入れ直す。 */
function decodeInput(compressed: Uint8Array, input: OctreeNodeInput): DecodedNode {
  try {
    return decodeNode(decompressNode(compressed, input.node), input.attributes, input.pointCount, input.node);
  } catch (error) {
    if (error instanceof BundleEditorError && error.code === ERROR_CODES.POTREE_NODE) {
      throw new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: input.entry, node: input.node }, { cause: error });
    }
    throw error;
  }
}

/** 点 i のサイト座標(整数座標 × scale + offset を site_transform で写す)。 */
function sitePointOf(node: DecodedNode, input: OctreeNodeInput, i: number): Vec3 {
  const { scale, offset, siteTransform } = input.context;
  const p = node.positions;
  return toSite(siteTransform, [
    (p[i * 3] as number) * scale[0] + offset[0],
    (p[i * 3 + 1] as number) * scale[1] + offset[1],
    (p[i * 3 + 2] as number) * scale[2] + offset[2],
  ]);
}

/**
 * octreeNodeMask の本体。compressed は octree.bin から読んだノードの圧縮済みのバイト列(範囲の検査は workers/tasks.ts が済ませる)。
 * 切り取るか塗る点が 1 つでもあれば残った点で encodeNode → compressNode にして返し、残りが 0 なら元の並びの先頭の 1 点を元のまま残す(keptOne)。
 * 塗る値は 8 ビットの色 × context.colorScale。rgb の属性が無い点群では塗らない。
 */
export function maskOctreeNode(compressed: Uint8Array, input: OctreeNodeInput, colors: VolumeColors): OctreeNodeMaskOutcome {
  const volumes = input.context.volumes;
  const counts = emptyCounts(volumes.length);
  // 点 0 のノード(点の無い祖先の実ノード)は変えない。
  if (input.pointCount === 0) return { compressed: null, pointCount: 0, counts, keptOne: false };
  const node = decodeInput(compressed, input);
  const n = node.pointCount;
  const scale = input.context.colorScale;
  const colorsOut = node.colors === null ? null : Uint16Array.from(node.colors);
  const keep = new Uint8Array(n);
  let kept = 0;
  let changed = false;
  /** 先頭の点を切り取ったボリューム(全部落ちたときに数を戻す)。 */
  let firstCut = -1;
  const verdict: PointVerdict = { cut: -1, paint: -1 };
  for (let i = 0; i < n; i++) {
    judge(volumes, sitePointOf(node, input, i), counts, verdict);
    if (verdict.cut >= 0) {
      (counts[verdict.cut] as MutableVolumeCount).removed++;
      if (i === 0) firstCut = verdict.cut;
      changed = true;
      continue;
    }
    keep[i] = 1;
    kept++;
    if (verdict.paint >= 0 && colorsOut !== null) {
      const c = paintColor(colors, verdict.paint);
      colorsOut[i * 3] = c[0] * scale;
      colorsOut[i * 3 + 1] = c[1] * scale;
      colorsOut[i * 3 + 2] = c[2] * scale;
      (counts[verdict.paint] as MutableVolumeCount).painted++;
      changed = true;
    }
  }
  if (!changed) return { compressed: null, pointCount: n, counts, keptOne: false };

  let keptOne = false;
  if (kept === 0) {
    // 全部落ちるときは元の並びの先頭の 1 点を元のまま残す(切り取った点は塗っていないので色も元のまま)。残した 1 点は切り取りに数えない(§3.6)。
    keep[0] = 1;
    kept = 1;
    keptOne = true;
    (counts[firstCut] as MutableVolumeCount).removed--;
  }
  const result = encodeNode(filterPoints({ ...node, colors: colorsOut }, keep, kept), input.attributes);
  return { compressed: compressNode(result), pointCount: kept, counts, keptOne };
}

/** keep が 1 の点だけを元の並びのまま取り出す(位置・色・他の属性とも)。 */
function filterPoints(node: DecodedNode, keep: Uint8Array, kept: number): DecodedNode {
  const n = node.pointCount;
  const positions = new Uint32Array(kept * 3);
  const colors = node.colors === null ? null : new Uint16Array(kept * 3);
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (keep[i] === 0) continue;
    positions.set(node.positions.subarray(i * 3, i * 3 + 3), j * 3);
    colors?.set((node.colors as Uint16Array).subarray(i * 3, i * 3 + 3), j * 3);
    j++;
  }
  const others = node.others.map((o) => {
    const size = o.data.length / n;
    const data = Buffer.alloc(kept * size);
    let k = 0;
    for (let i = 0; i < n; i++) {
      if (keep[i] === 0) continue;
      o.data.copy(data, k * size, i * size, (i + 1) * size);
      k++;
    }
    return { name: o.name, data };
  });
  return { pointCount: kept, positions, colors, others };
}

/**
 * octreeNodeCollect の本体。input.context.volumes(average のものだけ)ごとに、中の点の色の和(16 ビットのまま)と点の数を返す。
 * rgb の属性が無い点群は色を持たないので、和にも点の数にも足さない(平均に含めない)。
 */
export function collectOctreeNode(compressed: Uint8Array, input: OctreeNodeInput): OctreeNodeCollectOutcome {
  const volumes = input.context.volumes;
  const sums = volumes.map(() => ({ r: 0, g: 0, b: 0, points: 0 }));
  if (input.pointCount === 0 || !input.attributes.some((a) => a.name === 'rgb')) return { sums };
  const node = decodeInput(compressed, input);
  const colors = node.colors as Uint16Array;
  for (let i = 0; i < node.pointCount; i++) {
    const p = sitePointOf(node, input, i);
    for (let v = 0; v < volumes.length; v++) {
      if (!pointInPrism(volumes[v] as PlannedVolume, p)) continue;
      const sum = sums[v] as { r: number; g: number; b: number; points: number };
      sum.r += colors[i * 3] as number;
      sum.g += colors[i * 3 + 1] as number;
      sum.b += colors[i * 3 + 2] as number;
      sum.points++;
    }
  }
  return { sums };
}

/** plyMask の本体。同じ判定を PLY に当て、色は 8 ビットのまま書く。全部落ちるときは先頭の 1 頂点を残す。変えなければ bytes は null。 */
export function maskPly(bytes: Uint8Array, entry: string, context: MaskVolumesContext, colors: VolumeColors): PlyMaskOutcome {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const cloud = PlyCloud.parse(buffer, { entry });
  const volumes = context.volumes;
  const counts = emptyCounts(volumes.length);
  const n = cloud.vertexCount;
  const keep = new Uint8Array(n);
  let kept = 0;
  let changed = false;
  let firstCut = -1;
  const verdict: PointVerdict = { cut: -1, paint: -1 };
  for (let i = 0; i < n; i++) {
    judge(volumes, toSite(context.siteTransform, cloud.getPosition(i)), counts, verdict);
    if (verdict.cut >= 0) {
      (counts[verdict.cut] as MutableVolumeCount).removed++;
      if (i === 0) firstCut = verdict.cut;
      changed = true;
      continue;
    }
    keep[i] = 1;
    kept++;
    if (verdict.paint >= 0) {
      const c = paintColor(colors, verdict.paint);
      cloud.setColor(i, c[0], c[1], c[2]);
      (counts[verdict.paint] as MutableVolumeCount).painted++;
      changed = true;
    }
  }
  if (!changed) return { bytes: null, verticesBefore: n, verticesAfter: n, counts };
  if (kept === 0) {
    // 全部落ちるときは先頭の 1 頂点を残す(落ちた頂点は塗らないので元のまま)。残した 1 頂点は切り取りに数えない。
    keep[0] = 1;
    kept = 1;
    (counts[firstCut] as MutableVolumeCount).removed--;
  }
  const size = cloud.vertexRecordSize;
  const records = Buffer.alloc(kept * size);
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (keep[i] === 0) continue;
    cloud.vertexRecord(i).copy(records, j * size);
    j++;
  }
  cloud.replaceVertices(records, kept);
  return { bytes: cloud.serialize(), verticesBefore: n, verticesAfter: kept, counts };
}

/** 色の倍率ごとに分けた色の和(データセットの colorScale)。 */
export interface ScaledColorSum {
  readonly colorScale: 1 | 256;
  readonly sum: ColorSum;
}

/**
 * ボリューム 1 つの平均色: Σ(和 ÷ 倍率)÷ 点の数を四捨五入する。点が 0 なら GRAY_RGB(§4.17)。
 * 集計の順によらず同じ色にするため、Σ(和 × 256 ÷ 倍率)を整数(BigInt)で持ち、割り算と四捨五入も整数で行う。
 * 16 ビットの色の平均は 255.5 以上になりうるので、8 ビットの上限 255 で抑える。
 */
export function averageColor(parts: readonly ScaledColorSum[]): Rgb8 {
  let points = 0n;
  const total = [0n, 0n, 0n];
  for (const { colorScale, sum } of parts) {
    const factor = BigInt(256 / colorScale);
    total[0] = (total[0] as bigint) + BigInt(sum.r) * factor;
    total[1] = (total[1] as bigint) + BigInt(sum.g) * factor;
    total[2] = (total[2] as bigint) + BigInt(sum.b) * factor;
    points += BigInt(sum.points);
  }
  if (points === 0n) return GRAY_RGB;
  const denominator = 256n * points;
  // 四捨五入: ⌊(2N + D) ÷ 2D⌋。
  const channel = (n: bigint): number => Math.min(255, Number((2n * n + denominator) / (2n * denominator)));
  return [channel(total[0] as bigint), channel(total[1] as bigint), channel(total[2] as bigint)];
}
