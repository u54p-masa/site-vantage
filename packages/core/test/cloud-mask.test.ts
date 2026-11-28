// 点群のマスク(詳細設計 §4.17・§4.19)。ノードの仕事は InlinePool で workers/tasks.ts の octreeNodeMask・plyMask を呼び、
// 返った圧縮済みのバイト列は Brotli で解凍して decodeNode で点に戻して比べる(test-unit/mask-cloud.yml の冒頭)。
// 重なりの規則は test-unit/per-volume-settings.yml の UT-1105。垂直のボリュームは test-unit/core-vertical-volume.yml の UT-1171。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Mat3, Vec3 } from '../src/bundle/transform.ts';
import { averageColor, collectOctreeNode, GRAY_RGB, maskOctreeNode } from '../src/mask/cloud-mask.ts';
import { BundleEditorError, ERROR_CODES } from '../src/errors.ts';
import { boundingSphere, prismBox } from '../src/mask/geometry.ts';
import type { CloudMaskContext, CloudProcess, CloudProcessValues, PlannedVolume, Rgb8, SiteTransformValues, VolumeColors, VolumePaints } from '../src/mask/types.ts';
import { buildVoxelColorTable, VoxelSumTable, type VoxelColorTable } from '../src/mask/voxel.ts';
import { normalizeVolume } from '../src/mask/normalize.ts';
import type { Volume } from '../src/project/schema.ts';
import { PlyCloud } from '../src/ply/ply-cloud.ts';
import { decodeNode, decompressNode, type DecodedNode, type PotreeAttribute } from '../src/potree/node-codec.ts';
import { parsePotreeMetadata } from '../src/potree/potree-cloud.ts';
import { InlinePool } from '../src/workers/pool.ts';
import type { OctreeNodeMaskTaskResult, PlyMaskTaskResult } from '../src/workers/tasks.ts';
import {
  makeMaskPotree,
  makePly,
  makeTempDir,
  type MaskPoint,
  type SynthAttributeName,
  type SynthPlyVertex,
  type TempDir,
} from './synth/index.ts';
import { H1, V1 } from './synth/vertical.ts';

let dir: TempDir;
const pool = new InlinePool();

beforeEach(async () => {
  dir = await makeTempDir('be-cloud-mask-');
});

afterEach(async () => {
  await dir.dispose();
});

const IDENTITY: SiteTransformValues = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] };
/** z 軸まわり +90° と並進 (10, 0, 0)。 */
const ROT90: SiteTransformValues = { rotation: [0, -1, 0, 1, 0, 0, 0, 0, 1] as Mat3, translation: [10, 0, 0] };

/** 柱 [x0,x1] × [y0,y1] z a〜b(サイト座標)の計画済みのボリューム。 */
function prism(
  id: string,
  pointCloud: CloudProcess | CloudProcessValues,
  x: readonly [number, number],
  y: readonly [number, number],
  z: readonly [number, number],
): PlannedVolume {
  const polygon = [
    [x[0], y[0]],
    [x[1], y[0]],
    [x[1], y[1]],
    [x[0], y[1]],
  ] as const;
  const box = prismBox(polygon, z[0], z[1]);
  const cloud: CloudProcessValues = typeof pointCloud === 'string' ? { method: pointCloud, strengthCm: 5, fillColor: '#808080' } : pointCloud;
  return {
    id,
    name: id,
    pointCloud: cloud,
    panorama: { method: 'none', strengthDeg: 1, fillColor: '#808080' },
    polygon,
    zBottom: z[0],
    zTop: z[1],
    box,
    sphere: boundingSphere(box),
  };
}

/** 1 色の塗り方の並び(null は塗らない)。fill のボリュームに色を渡す形。 */
const paintsOf = (colors: VolumeColors): VolumePaints => colors.map((c) => (c === null ? null : { kind: 'color' as const, rgb: c }));

/** 整数座標 → データセット座標(× 0.125 − 5)。 */
const fromInt = (p: readonly [number, number, number]): Vec3 => [p[0] * 0.125 - 5, p[1] * 0.125 - 5, p[2] * 0.125 - 5];

interface NodeRun {
  readonly original: DecodedNode;
  readonly result: OctreeNodeMaskTaskResult;
  readonly attributes: readonly PotreeAttribute[];
  /** 返ったバイト列を復号した点(返らなければ null)。 */
  readonly decoded: DecodedNode | null;
}

/** 根 1 つのノードに点を置いて octreeNodeMask を回す。 */
async function runNode(options: {
  readonly points: readonly MaskPoint[];
  readonly volumes: readonly PlannedVolume[];
  readonly colors: VolumeColors;
  readonly siteTransform?: SiteTransformValues;
  readonly colorScale?: 1 | 256;
  readonly attributes?: readonly SynthAttributeName[];
}): Promise<NodeRun> {
  const potree = makeMaskPotree({
    nodes: { r: options.points },
    depth: 0,
    ...(options.attributes === undefined ? {} : { attributes: options.attributes }),
  });
  const attributes = parsePotreeMetadata(potree.metadataText).attributes;
  const octreePath = await dir.write('octree.bin', potree.octree);
  const node = potree.node('r');
  const context: CloudMaskContext = {
    siteTransform: options.siteTransform ?? IDENTITY,
    volumes: options.volumes,
    scale: [0.125, 0.125, 0.125],
    offset: [-5, -5, -5],
    colorScale: options.colorScale ?? 1,
  };
  const result = (await pool.run({
    kind: 'octreeNodeMask',
    entry: 'd0/cloud/octree.bin',
    octreePath,
    node: 'r',
    offset: node.offset,
    size: node.size,
    pointCount: node.pointCount,
    attributes,
    context,
    paints: paintsOf(options.colors),
  })) as OctreeNodeMaskTaskResult;
  const original = decodeNode(node.raw, attributes, node.pointCount, 'r');
  const decoded = result.compressed === null ? null : decodeNode(decompressNode(result.compressed, 'r'), attributes, result.pointCount, 'r');
  return { original, result, attributes, decoded };
}

/** 復号した点 i の [位置 3 つ, 色 3 つ(無ければ空), 他の属性のバイト列] の並び。 */
function pointOf(node: DecodedNode, i: number): unknown[] {
  const others = node.others.map((o) => {
    const size = o.data.length / node.pointCount;
    return [...o.data.subarray(i * size, (i + 1) * size)];
  });
  return [[...node.positions.subarray(i * 3, i * 3 + 3)], node.colors === null ? [] : [...node.colors.subarray(i * 3, i * 3 + 3)], others];
}

/** 元の点 indices をこの順に並べたものか。 */
function expectPoints(actual: DecodedNode | null, original: DecodedNode, indices: readonly number[]): void {
  expect(actual).not.toBeNull();
  const a = actual as DecodedNode;
  expect(a.pointCount).toBe(indices.length);
  expect(Array.from({ length: a.pointCount }, (_, i) => pointOf(a, i))).toEqual(indices.map((i) => pointOf(original, i)));
}

const gray = (v: number): readonly [number, number, number] => [v, v, v];
const g8: Rgb8 = [9, 9, 9];

describe('UT-280 点のサイト座標は整数座標 × scale + offset を site_transform で写して求め、柱の境界の上の点は落とす', () => {
  it('UT-280 P3・P5 だけが残り、新しい点数 2・中 4・切り取り 4', async () => {
    const ints: readonly (readonly [number, number, number])[] = [
      [48, 40, 40],
      [40, 48, 40],
      [40, 49, 40],
      [56, 40, 48],
      [56, 40, 49],
      [48, 40, 32],
    ];
    const run = await runNode({
      points: ints.map((p) => ({ position: fromInt(p) })),
      volumes: [prism('V', 'cut', [9, 11], [0, 2], [-1, 1])],
      colors: [null],
      siteTransform: ROT90,
    });
    expectPoints(run.decoded, run.original, [2, 4]);
    expect(run.result.pointCount).toBe(2);
    expect(run.result.counts).toEqual([{ inside: 4, removed: 4, painted: 0 }]);
    expect(run.result.keptOne).toBe(false);
  });
});

describe('UT-281 切り取りが塗りに勝ち、同じ方式の塗りは並びの後ろの色で、数は帰属で、中の点の数は優先によらずボリュームごとに数える', () => {
  it('UT-281 残る点・色・塗り・切り取り・中の点の数', async () => {
    const xs = [0.5, 1.5, 2.25, 3, 3.25, 4];
    const cs = [10, 20, 30, 41, 50, 60];
    const run = await runNode({
      points: xs.map((x, i) => ({ position: [x, 0.5, 0.5], color: gray(cs[i] as number) })),
      volumes: [prism('B1', 'fill', [0, 2], [0, 1], [0, 1]), prism('B2', 'fill', [1, 3], [0, 1], [0, 1]), prism('C1', 'cut', [2.5, 3.5], [0, 1], [0, 1])],
      colors: [gray(15), gray(30), null],
    });
    const d = run.decoded as DecodedNode;
    expect(d.pointCount).toBe(4);
    expect(Array.from({ length: 4 }, (_, i) => d.positions[i * 3])).toEqual([0.5, 1.5, 2.25, 4].map((x) => (x + 5) / 0.125));
    expect(Array.from({ length: 4 }, (_, i) => [...(d.colors as Uint16Array).subarray(i * 3, i * 3 + 3)])).toEqual([15, 30, 30, 60].map((c) => [c, c, c]));
    expect(run.result.counts.map((c) => c.painted)).toEqual([1, 2, 0]);
    expect(run.result.counts.map((c) => c.removed)).toEqual([0, 0, 2]);
    expect(run.result.counts.map((c) => c.inside)).toEqual([2, 3, 2]);
  });
});

/** UT-282・UT-287 の PLY の頂点(色・法線・曲率は頂点ごとに違う値)。 */
function plyVertices(positions: readonly Vec3[]): SynthPlyVertex[] {
  return positions.map((position, i) => ({ position, color: [10 + i, 20 + i, 30 + i], normal: [0, 0, 1], curvature: 0.25 * (i + 1) }));
}

async function runPly(bytes: Buffer, volumes: readonly PlannedVolume[], colors: VolumeColors, siteTransform: SiteTransformValues = IDENTITY): Promise<PlyMaskTaskResult> {
  return (await pool.run({ kind: 'plyMask', entry: 'd0/pointcloud-pcs.ply', bytes, context: { siteTransform, volumes }, paints: paintsOf(colors) })) as PlyMaskTaskResult;
}

describe('UT-282 塗る値は八分木には 8 ビットの色 × 色の倍率、PLY には 8 ビットの色のまま書く', () => {
  const V = prism('V', 'fill', [0, 1], [0, 1], [0, 1]);
  const color: Rgb8 = [128, 30, 255];
  it('UT-282 a 色の倍率 1 の八分木は (128, 30, 255)', async () => {
    const run = await runNode({ points: [{ position: [0.5, 0.5, 0.5] }], volumes: [V], colors: [color], colorScale: 1 });
    expect([...((run.decoded as DecodedNode).colors as Uint16Array)]).toEqual([128, 30, 255]);
  });
  it('UT-282 b 色の倍率 256 の八分木は (32768, 7680, 65280)', async () => {
    const run = await runNode({ points: [{ position: [0.5, 0.5, 0.5] }], volumes: [V], colors: [color], colorScale: 256 });
    expect([...((run.decoded as DecodedNode).colors as Uint16Array)]).toEqual([32768, 7680, 65280]);
  });
  it('UT-282 c PLY の頂点は (128, 30, 255)', async () => {
    const result = await runPly(makePly({ vertices: plyVertices([[0.5, 0.5, 0.5]]) }).bytes, [V], [color]);
    expect(PlyCloud.parse(result.bytes as Buffer).getColor(0)).toEqual([128, 30, 255]);
  });
});

describe('UT-284 切り取りで空になるノードは元の並びの先頭の 1 点を元のまま残し keptOne にして、残した 1 点は切り取りに数えない', () => {
  const B = prism('B', 'fill', [0, 4], [0, 4], [0, 4]);
  const C = prism('C', 'cut', [1, 3], [1, 3], [1, 3]);
  const colors: VolumeColors = [gray(77), null];
  it('UT-284 a 3 点がすべて C の中なら先頭の 1 点を塗らずに残す', async () => {
    const run = await runNode({ points: [{ position: [2, 2, 2] }, { position: [1.5, 2, 2] }, { position: [2.5, 2, 2] }], volumes: [B, C], colors });
    expectPoints(run.decoded, run.original, [0]);
    expect(run.result.pointCount).toBe(1);
    expect(run.result.keptOne).toBe(true);
    expect(run.result.counts.map((c) => c.removed)).toEqual([0, 2]);
    expect(run.result.counts.map((c) => c.painted)).toEqual([0, 0]);
  });
  it('UT-284 b 点が 1 つのノードでその点が C の中なら、変えたノードとして 1 点を返す', async () => {
    const run = await runNode({ points: [{ position: [2, 2, 2] }], volumes: [B, C], colors });
    expect(run.result.compressed).not.toBeNull();
    expectPoints(run.decoded, run.original, [0]);
    expect(run.result.pointCount).toBe(1);
    expect(run.result.keptOne).toBe(true);
    expect(run.result.counts.map((c) => c.removed)).toEqual([0, 0]);
  });
  it('UT-284 c 先頭の点だけ C の外で B の中なら、その点を B の色で残す', async () => {
    const run = await runNode({ points: [{ position: [0.5, 2, 2] }, { position: [1.5, 2, 2] }, { position: [2.5, 2, 2] }], volumes: [B, C], colors });
    const d = run.decoded as DecodedNode;
    expect(d.pointCount).toBe(1);
    expect([...d.positions]).toEqual([...run.original.positions.subarray(0, 3)]);
    expect([...(d.colors as Uint16Array)]).toEqual([77, 77, 77]);
    expect(run.result.keptOne).toBe(false);
    expect(run.result.counts.map((c) => c.removed)).toEqual([0, 2]);
    expect(run.result.counts.map((c) => c.painted)).toEqual([1, 0]);
  });
});

describe('UT-285 切り取るか塗る点が無いノードは圧縮済みのバイト列を返さず、あれば残りの点を符号化して Brotli で返す', () => {
  const attributes: readonly SynthAttributeName[] = ['position', 'rgb', 'intensity'];
  const V = prism('V', 'cut', [0, 1], [0, 1], [0, 1]);
  it('UT-285 a 箱は交わるが点はどれも V の外なら返さない', async () => {
    const run = await runNode({ points: [2, 3, 4, 5, 6].map((x) => ({ position: [x, 0.5, 0.5] })), volumes: [V], colors: [null], attributes });
    expect(run.result.compressed).toBeNull();
    expect(run.result.pointCount).toBe(5);
    expect(run.result.counts).toEqual([{ inside: 0, removed: 0, painted: 0 }]);
    expect(run.result.keptOne).toBe(false);
  });
  it('UT-285 b 2 番目と 4 番目が V の中なら 1・3・5 番目を intensity とも元のまま返す', async () => {
    const run = await runNode({ points: [2, 0.5, 3, 0.25, 4].map((x) => ({ position: [x, 0.5, 0.5] })), volumes: [V], colors: [null], attributes });
    expectPoints(run.decoded, run.original, [0, 2, 4]);
    expect(run.result.pointCount).toBe(3);
  });
});

describe('UT-286 rgb の属性が無い点群では塗らず、切り取りだけを当てる', () => {
  it('UT-286 B の中の 2 点と外の 1 点が残り、切り取り 1・塗り 0・B の中 2', async () => {
    const C = prism('C', 'cut', [0, 1], [0, 1], [0, 1]);
    const B = prism('B', 'fill', [2, 4], [0, 1], [0, 1]);
    const run = await runNode({
      points: [0.5, 2.5, 3.5, 6].map((x) => ({ position: [x, 0.5, 0.5] })),
      volumes: [C, B],
      colors: [null, gray(99)],
      attributes: ['position', 'intensity'],
    });
    expect(run.decoded?.colors).toBeNull();
    expectPoints(run.decoded, run.original, [1, 2, 3]);
    expect(run.result.counts.map((c) => c.removed)).toEqual([1, 0]);
    expect(run.result.counts.map((c) => c.painted)).toEqual([0, 0]);
    expect(run.result.counts[1]?.inside).toBe(2);
  });
});

describe('UT-287 PLY にも同じ判定を当て、全部落ちるときは先頭の 1 頂点を残し、変えなければバイト列を返さない', () => {
  // UT-280 の P1・P3・P4・P5 と同じデータセット座標。
  const positions = [fromInt([48, 40, 40]), fromInt([40, 49, 40]), fromInt([56, 40, 48]), fromInt([56, 40, 49])];
  const ply = makePly({ vertices: plyVertices(positions) });
  const original = PlyCloud.parse(ply.bytes);
  const headerCount = (bytes: Buffer): string => /element vertex (\d+)/.exec(bytes.toString('latin1'))?.[1] ?? '';
  const cameraBytes = (bytes: Buffer): Buffer => bytes.subarray(bytes.length - 12);
  const recordOf = (cloud: PlyCloud, i: number): Buffer => cloud.vertexRecord(i);

  it('UT-287 a cut の V は P3・P5 を残し、件数 0000000002・camera は元のまま・切り取り 2', async () => {
    const result = await runPly(ply.bytes, [prism('V', 'cut', [9, 11], [0, 2], [-1, 1])], [null], ROT90);
    const out = result.bytes as Buffer;
    expect(headerCount(out)).toBe('0000000002');
    expect(cameraBytes(out).equals(cameraBytes(ply.bytes))).toBe(true);
    const cloud = PlyCloud.parse(out);
    expect([recordOf(cloud, 0), recordOf(cloud, 1)]).toEqual([recordOf(original, 1), recordOf(original, 3)]);
    expect(result.counts[0]?.removed).toBe(2);
    expect([result.verticesBefore, result.verticesAfter]).toEqual([4, 2]);
  });
  it('UT-287 b fill の V は P1・P4 の色だけを (1, 2, 3) にし、法線・曲率は元のまま', async () => {
    const result = await runPly(ply.bytes, [prism('V', 'fill', [9, 11], [0, 2], [-1, 1])], [[1, 2, 3]], ROT90);
    const cloud = PlyCloud.parse(result.bytes as Buffer);
    expect([0, 1, 2, 3].map((i) => cloud.getColor(i))).toEqual([[1, 2, 3], original.getColor(1), [1, 2, 3], original.getColor(3)]);
    for (let i = 0; i < 4; i++) {
      // 色(12〜14 バイト目)の他は元の記録のまま。
      const a = Buffer.from(recordOf(cloud, i));
      const b = Buffer.from(recordOf(original, i));
      a.fill(0, 12, 15);
      b.fill(0, 12, 15);
      expect(a.equals(b)).toBe(true);
    }
    expect(result.counts[0]?.painted).toBe(2);
  });
  it('UT-287 c 全部を囲む cut は先頭の頂点だけを残し、件数 0000000001・切り取り 3', async () => {
    const result = await runPly(ply.bytes, [prism('V', 'cut', [-100, 100], [-100, 100], [-100, 100])], [null], ROT90);
    const out = result.bytes as Buffer;
    expect(headerCount(out)).toBe('0000000001');
    expect(recordOf(PlyCloud.parse(out), 0).equals(recordOf(original, 0))).toBe(true);
    expect(result.counts[0]?.removed).toBe(3);
  });
  it('UT-287 d どの頂点も含まない cut はバイト列を返さない', async () => {
    const result = await runPly(ply.bytes, [prism('V', 'cut', [50, 60], [50, 60], [0, 1])], [null], ROT90);
    expect(result.bytes).toBeNull();
    expect(result.counts).toEqual([{ inside: 0, removed: 0, painted: 0 }]);
  });
});

describe('cloud-mask の分岐(averageColor・点 0 のノード)', () => {
  it('averageColor は点 0 なら灰色、倍率ごとの和を整数で平均して四捨五入し、255 で抑える', () => {
    expect(averageColor([])).toEqual(GRAY_RGB);
    expect(
      averageColor([
        { colorScale: 256, sum: { r: 25600 + 25728, g: 25600 + 25728, b: 25600 + 25728, points: 2 } },
        { colorScale: 1, sum: { r: 101, g: 101, b: 101, points: 1 } },
      ]),
    ).toEqual([101, 101, 101]);
    expect(averageColor([{ colorScale: 256, sum: { r: 65535, g: 0, b: 128, points: 1 } }])).toEqual([255, 0, 1]);
  });
  it('切り取りは点を含む最初の cut のボリュームに数え、全部落ちたときはその数から残した 1 点を引く', async () => {
    const C1 = prism('C1', 'cut', [0, 2], [0, 1], [0, 1]);
    const C2 = prism('C2', 'cut', [1, 3], [0, 1], [0, 1]);
    const run = await runNode({ points: [{ position: [1.5, 0.5, 0.5] }, { position: [2.5, 0.5, 0.5] }, { position: [1.25, 0.5, 0.5] }], volumes: [C1, C2], colors: [null, null] });
    expect(run.result.keptOne).toBe(true);
    expect(run.result.counts.map((c) => [c.inside, c.removed])).toEqual([
      [2, 1],
      [3, 1],
    ]);
  });
  it('解凍できないノードは POTREE_NODE(entry・node はこの仕事の値)、塗り方の渡されない塗るボリュームは INTERNAL', () => {
    const potree = makeMaskPotree({ nodes: { r: [{ position: [0.5, 0.5, 0.5] }] }, depth: 0 });
    const input = {
      entry: 'd0/cloud/octree.bin',
      node: 'r',
      pointCount: 1,
      attributes: parsePotreeMetadata(potree.metadataText).attributes,
      context: { siteTransform: IDENTITY, volumes: [prism('B', 'fill', [0, 1], [0, 1], [0, 1])], scale: [0.125, 0.125, 0.125] as Vec3, offset: [-5, -5, -5] as Vec3, colorScale: 1 as const },
    };
    for (const call of [() => maskOctreeNode(Buffer.from([1, 2, 3]), input, paintsOf([g8])), () => collectOctreeNode(Buffer.from([1, 2, 3]), input, [{ grid: null }])]) {
      const error = (() => {
        try {
          call();
        } catch (e) {
          return e;
        }
        return null;
      })();
      expect(error).toBeInstanceOf(BundleEditorError);
      expect((error as BundleEditorError).params).toEqual({ entry: 'd0/cloud/octree.bin', node: 'r' });
    }
    expect(() => maskOctreeNode(potree.node('r').compressed, input, [null])).toThrow(expect.objectContaining({ code: ERROR_CODES.INTERNAL }));
  });
  it('点 0 のノードは変えない', async () => {
    const potree = makeMaskPotree({ nodes: { r0: [{ position: [0, 0, 0] }] }, depth: 1 });
    const octreePath = await dir.write('octree.bin', potree.octree);
    const node = potree.node('r');
    const result = (await pool.run({
      kind: 'octreeNodeMask',
      entry: 'e',
      octreePath,
      node: 'r',
      offset: node.offset,
      size: node.size,
      pointCount: 0,
      attributes: parsePotreeMetadata(potree.metadataText).attributes,
      context: { siteTransform: IDENTITY, volumes: [prism('V', 'cut', [-9, 9], [-9, 9], [-9, 9])], scale: [0.125, 0.125, 0.125], offset: [-5, -5, -5], colorScale: 1 },
      paints: [null],
    })) as OctreeNodeMaskTaskResult;
    expect(result).toMatchObject({ compressed: null, pointCount: 0, keptOne: false });
  });
});

// ---- ボクセルの色の表で塗る(UT-894・UT-W323。詳細設計 §4.17・§4.17.1) ----

/** 範囲 (2, 1, 1)・s 0.25 の格子(柱 [0.01, 0.49] × [0.01, 0.24] z 0.01〜0.24 の外接箱を区切ったもの)。鍵はボクセル 0 が 0、1 が 1。 */
const GRID2 = { size: 0.25, bx: 0, by: 0, bz: 0, nx: 2, ny: 1, nz: 1 } as const;
const VOXEL_V = prism('V', 'mosaic', [0.01, 0.49], [0.01, 0.24], [0.01, 0.24]);

/** 鍵 → 8 ビットの色の表(和の表に 1 点ずつ 16 ビットの単位で入れて mosaic の色の表にする。値は入れた色そのもの)。 */
function colorTable(entries: readonly (readonly [number, Rgb8])[]): VoxelColorTable {
  const sums = new VoxelSumTable();
  for (const [key, c] of entries) sums.add(key, c[0] * 256, c[1] * 256, c[2] * 256, 1);
  return buildVoxelColorTable(sums, GRID2, 'mosaic');
}

const voxelPaints = (table: VoxelColorTable): VolumePaints => [{ kind: 'voxel', grid: GRID2, table }];
const FULL_TABLE: readonly (readonly [number, Rgb8])[] = [
  [0, [10, 20, 30]],
  [1, [40, 50, 60]],
];
/** ボクセル 0 に 2 点(1 つは元の色が (10, 20, 30))、ボクセル 1 に 1 点。 */
const voxelPoints = (scale: 1 | 256): MaskPoint[] => [
  { position: [0.125, 0.125, 0.125], color: [10 * scale, 20 * scale, 30 * scale] },
  { position: [0.125, 0.125, 0.125], color: [99 * scale, 99 * scale, 99 * scale] },
  { position: [0.375, 0.125, 0.125], color: [7 * scale, 7 * scale, 7 * scale] },
];

async function runVoxelNode(scale: 1 | 256, table: VoxelColorTable): Promise<OctreeNodeMaskTaskResult> {
  const potree = makeMaskPotree({ nodes: { r: voxelPoints(scale) }, depth: 0, rgbMax: scale === 1 ? [255, 255, 255] : [65535, 65535, 65535] });
  const octreePath = await dir.write(`octree-${scale}.bin`, potree.octree);
  const node = potree.node('r');
  return (await pool.run({
    kind: 'octreeNodeMask',
    entry: 'd0/cloud/octree.bin',
    octreePath,
    node: 'r',
    offset: node.offset,
    size: node.size,
    pointCount: node.pointCount,
    attributes: parsePotreeMetadata(potree.metadataText).attributes,
    context: { siteTransform: IDENTITY, volumes: [VOXEL_V], scale: [0.125, 0.125, 0.125], offset: [-5, -5, -5], colorScale: scale },
    paints: voxelPaints(table),
  })) as OctreeNodeMaskTaskResult;
}

async function runVoxelPly(table: VoxelColorTable): Promise<PlyMaskTaskResult> {
  const vertices: SynthPlyVertex[] = voxelPoints(1).map((p) => ({ position: p.position, color: p.color as Rgb8, normal: [0, 0, 1], curvature: 0.5 }));
  return (await pool.run({
    kind: 'plyMask',
    entry: 'd0/pointcloud-pcs.ply',
    bytes: makePly({ vertices }).bytes,
    context: { siteTransform: IDENTITY, volumes: [VOXEL_V] },
    paints: voxelPaints(table),
  })) as PlyMaskTaskResult;
}

describe('UT-894 blur・mosaic の塗り方はボクセルの色の表を引いて点ごとに塗り、八分木には色 × 倍率、PLY には色を書き、元と同じ色でも塗った点に数える', () => {
  it('UT-894 1・2. a(倍率 1)・b(倍率 256)・c(PLY)の色と、塗り 3・切り取り 0', async () => {
    const table = colorTable(FULL_TABLE);
    const want = [10, 20, 30, 10, 20, 30, 40, 50, 60];
    const a = await runVoxelNode(1, table);
    const b = await runVoxelNode(256, table);
    const colorsOf = (r: OctreeNodeMaskTaskResult): number[] => {
      const attrs = parsePotreeMetadata(makeMaskPotree({ nodes: { r: voxelPoints(1) }, depth: 0 }).metadataText).attributes;
      return [...(decodeNode(decompressNode(r.compressed as Uint8Array, 'r'), attrs, r.pointCount, 'r').colors as Uint16Array)];
    };
    expect(colorsOf(a)).toEqual(want);
    expect(colorsOf(b)).toEqual(want.map((v) => v * 256));
    const c = await runVoxelPly(table);
    const cloud = PlyCloud.parse(c.bytes as Buffer);
    expect([0, 1, 2].flatMap((i) => cloud.getColor(i))).toEqual(want);
    for (const r of [a, b, c]) expect(r.counts).toEqual([{ inside: 3, removed: 0, painted: 3 }]);
  });
});

describe('UT-W323 塗るボリュームの中の点の鍵が色の表に無ければ INTERNAL', () => {
  it('UT-W323 1・2. 鍵 1 を除いた表は a(octreeNodeMask)・b(plyMask)とも INTERNAL、c(除かない表)は誤りにならない', async () => {
    const missing = colorTable([FULL_TABLE[0]!]);
    for (const run of [() => runVoxelNode(1, missing), () => runVoxelPly(missing)]) {
      const error = await run().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BundleEditorError);
      expect((error as BundleEditorError).code).toBe(ERROR_CODES.INTERNAL);
    }
    const full = colorTable(FULL_TABLE);
    await expect(runVoxelNode(1, full)).resolves.toBeDefined();
    await expect(runVoxelPly(full)).resolves.toBeDefined();
  });
});

describe('UT-1105 点を含む塗るボリュームが重なると、方式の強さ → 強さ(cm)の大きさ → 並びの後ろの順で 1 つを選び、cut はどれにも勝つ', () => {
  const v = (id: string, method: 'cut' | 'blur' | 'mosaic' | 'fill', strengthCm: number, x: readonly [number, number]) =>
    prism(id, { method, strengthCm, fillColor: '#808080' }, x, [0, 1], [0, 1]);
  const volumes = [
    v('A', 'blur', 5, [0, 6]),
    v('B', 'mosaic', 5, [1, 6]),
    v('C', 'fill', 5, [2, 6]),
    v('D', 'fill', 30, [3, 6]),
    v('E', 'blur', 10, [0, 1]),
    v('F', 'mosaic', 10, [1, 2]),
    v('G', 'cut', 1, [5, 6]),
  ];
  // 塗り方は A〜F が 1 色ずつ(10・20・…・60)、G は cut。
  const colors: VolumeColors = [gray(10), gray(20), gray(30), gray(40), gray(50), gray(60), null];
  const points = [0.5, 1.5, 2.5, 3.5, 5.5].map((x) => ({ position: [x, 0.5, 0.5] as Vec3, color: gray(1) }));

  it('UT-1105 1. 並びのとおりなら色は E・F・C・D の色、塗りは C・D・E・F に 1 つずつ、切り取りは G に 1', async () => {
    const run = await runNode({ points, volumes, colors });
    const d = run.decoded as DecodedNode;
    expect(d.pointCount).toBe(4);
    expect(Array.from({ length: 4 }, (_, i) => (d.colors as Uint16Array)[i * 3])).toEqual([50, 60, 30, 40]);
    expect(run.result.counts.map((c) => c.painted)).toEqual([0, 0, 1, 1, 1, 1, 0]);
    expect(run.result.counts.map((c) => c.removed)).toEqual([0, 0, 0, 0, 0, 0, 1]);
    expect(run.result.counts.map((c) => c.inside)).toEqual([5, 4, 3, 2, 1, 1, 1]);
  });

  it('UT-1105 2. 並びを逆にすると、fill どうしの x = 3.5 だけが並びの後ろの C の色になる', async () => {
    const run = await runNode({ points, volumes: [...volumes].reverse(), colors: [...colors].reverse() });
    const d = run.decoded as DecodedNode;
    expect(Array.from({ length: 4 }, (_, i) => (d.colors as Uint16Array)[i * 3])).toEqual([50, 60, 30, 30]);
    expect(run.result.counts.map((c) => c.painted).reverse()).toEqual([0, 0, 2, 0, 1, 1, 0]);
  });
});

// ---- 垂直のボリューム(詳細設計 §4.55。単体試験仕様 test-unit/core-vertical-volume.yml の UT-1171) ----

describe('UT-1171 点群のマスクで垂直のボリュームが切り取る点・中の点の数は、同じ範囲の水平のボリュームと一致し、範囲を外せば変わる', () => {
  const grid: Vec3[] = [];
  for (const x of [1.5, 1.75, 2, 2.125, 2.22]) for (const y of [-0.5, 0, 1, 2, 2.5]) for (const z of [0.5, 1, 1.5, 2, 2.5]) grid.push([x, y, z]);
  /** 復号した点の位置の集合(サイト座標。site_transform は恒等)。 */
  const positionsOf = (node: DecodedNode): Set<string> =>
    new Set(Array.from({ length: node.pointCount }, (_, i) => [0, 1, 2].map((a) => (node.positions[i * 3 + a] as number) * 0.125 - 5).join(',')));
  const removedOf = (run: NodeRun): Set<string> => {
    const kept = positionsOf(run.decoded as DecodedNode);
    return new Set([...positionsOf(run.original)].filter((p) => !kept.has(p)));
  };
  const cutOf = (v: Volume): PlannedVolume => normalizeVolume(v);
  const run = (v: Volume): Promise<NodeRun> => runNode({ points: grid.map((position) => ({ position })), volumes: [cutOf(v)], colors: [null] });

  it('UT-1171 1〜3. 切り取る点の集合と中の点の数', async () => {
    const expected = new Set<string>();
    for (const x of [1.75, 2, 2.125]) for (const y of [0, 1, 2]) for (const z of [1, 1.5, 2]) expected.add([x, y, z].join(','));
    const a = await run(V1);
    const b = await run(H1);
    expect(removedOf(a)).toEqual(expected);
    expect(removedOf(b)).toEqual(expected);
    expect(a.result.counts[0]?.inside).toBe(b.result.counts[0]?.inside);

    const c = await run({ ...V1, zTop: 0.25 });
    const wider = new Set(expected);
    // x = 2.22 は格子(0.125)へ丸めて 2.25 に置かれ、手前の厚み 0.25 の面の上に乗る。
    for (const y of [0, 1, 2]) for (const z of [1, 1.5, 2]) wider.add([2.25, y, z].join(','));
    expect(removedOf(c)).toEqual(wider);

    const fill: Volume = { ...V1, pointCloud: { method: 'fill', strengthCm: 5, fillColor: 'average' } };
    const potree = makeMaskPotree({ nodes: { r: grid.map((position) => ({ position })) }, depth: 0 });
    const input = {
      entry: 'd0/cloud/octree.bin',
      node: 'r',
      pointCount: potree.node('r').pointCount,
      attributes: parsePotreeMetadata(potree.metadataText).attributes,
      context: { siteTransform: IDENTITY, volumes: [normalizeVolume(fill)], scale: [0.125, 0.125, 0.125] as Vec3, offset: [-5, -5, -5] as Vec3, colorScale: 1 as const },
    };
    const d = collectOctreeNode(potree.node('r').compressed, input, [{ grid: null }]);
    expect(d.sums[0]?.points).toBe(a.result.counts[0]?.inside);
  });
});
