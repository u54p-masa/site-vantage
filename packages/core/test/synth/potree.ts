// 合成の Potree 2.0(詳細設計 §2.4・§5.7)。metadata.json の文字列・hierarchy.bin・octree.bin を作る。
// ノードの木を指定でき、プロキシを含められる。位置と色の morton は素朴な実装(synth/morton.ts)で組む。
import { brotliCompressSync } from 'node:zlib';
import { naiveColorBytes, naivePositionBytes } from './morton.ts';
import { createRandom, seedOf } from './util.ts';

export type SynthAttributeName = 'position' | 'rgb' | 'normal_oct16' | 'intensity';

/** 属性の 1 点の大きさ(詳細設計 §2.4: position 16・rgb 8・その他は size)。 */
export const SYNTH_POINT_BYTES: Record<SynthAttributeName, number> = {
  position: 16,
  rgb: 8,
  normal_oct16: 2,
  intensity: 2,
};

/** metadata.json に書く属性の値(position・rgb の size は Potree の慣例の 12・6 で、1 点の大きさとは違う)。 */
const ATTRIBUTE_JSON: Record<SynthAttributeName, Record<string, unknown>> = {
  position: { name: 'position', description: '', size: 12, numElements: 3, elementSize: 4, type: 'int32' },
  rgb: { name: 'rgb', description: '', size: 6, numElements: 3, elementSize: 2, type: 'uint16' },
  normal_oct16: { name: 'normal_oct16', description: '', size: 2, numElements: 2, elementSize: 1, type: 'uint8' },
  intensity: { name: 'intensity', description: '', size: 2, numElements: 1, elementSize: 2, type: 'uint16' },
};

/** metadata.json の hash(2^63 を超える 64 ビットの整数)。 */
export const SYNTH_HASH = '18446744073709551557';

export interface SynthPoint {
  /** 整数座標(u32)。 */
  readonly position: readonly [number, number, number];
  /** 色(u16)。 */
  readonly color: readonly [number, number, number];
  /** その他の属性の 1 点分のバイト列。 */
  readonly others: Readonly<Record<string, Buffer>>;
}

export interface SynthTreeNode {
  /** r・r0・r03 の形(子の名前は親の名前 + ビット番号)。 */
  readonly name: string;
  /** 点数(既定 5)。points を渡せばその長さ。 */
  readonly pointCount?: number;
  readonly points?: readonly SynthPoint[];
  readonly children?: readonly SynthTreeNode[];
  /** true なら親のチャンクにはプロキシの記録を置き、このノードを根とする別のチャンクに実ノードを置く。 */
  readonly proxy?: boolean;
  /** 実ノードの記録の type のバイト(既定は子があれば 0、無ければ 1)。 */
  readonly typeByte?: number;
  /** プロキシの記録の type のバイト(既定 2)。 */
  readonly proxyTypeByte?: number;
}

/** 木 T(test-unit/potree.yml の冒頭): 第 1 チャンクに r・r0(プロキシ)・r1(葉)、第 2 チャンクに r0 の実ノードと r03(葉)。 */
export const TREE_T: SynthTreeNode = {
  name: 'r',
  children: [{ name: 'r0', proxy: true, children: [{ name: 'r03' }] }, { name: 'r1' }],
};

export interface MakePotreeOptions {
  /** 既定は TREE_T。 */
  readonly tree?: SynthTreeNode;
  /** 既定は position・rgb・normal_oct16。 */
  readonly attributes?: readonly SynthAttributeName[];
  /** 既定は BROTLI。 */
  readonly encoding?: string;
  /** octree.bin の上のノードの並び(既定は記録の順)。 */
  readonly octreeOrder?: readonly string[];
  /** ノードの前に置く隙間のバイト数(0xEE で埋める)。 */
  readonly gapsBefore?: Readonly<Record<string, number>>;
  /** ノードの範囲外の変種: そのノードの offset + size を octree.bin の長さ + 1 にする。 */
  readonly outOfRange?: string;
  /** 解凍できないノードの変種: そのノードの圧縮済みのバイト列を Brotli として読めないものにする。 */
  readonly undecompressable?: string;
  /** 大きさの合わないノードの変種: そのノードの解凍後の中身を 1 点分短くする(記録の pointCount はそのまま)。 */
  readonly shortByOnePoint?: string;
  /** 語の上位ビットに値がある点の変種: そのノードのその点の位置の語にビットを立てる。 */
  readonly highBit?: { readonly node: string; readonly point: number; readonly word: 'high' | 'low'; readonly bit: number };
  /** metadata の firstChunkSize を上書きする。 */
  readonly firstChunkSize?: number;
  /** metadata の points を上書きする(既定は実ノードの点数の合計)。 */
  readonly points?: number;
  /** metadata から position の属性を除く(POTREE_FORMAT の変種)。 */
  readonly omitPositionAttribute?: boolean;
  readonly scale?: readonly [number, number, number];
  readonly offset?: readonly [number, number, number];
  /** metadata の boundingBox(既定は min [0,0,0]・max [1,1,1])。null は書かない。 */
  readonly boundingBox?: { readonly min: readonly number[]; readonly max: readonly number[] } | null;
  /** metadata の rgb の属性に書く max(既定は書かない)。 */
  readonly rgbMax?: readonly number[];
  /** metadata の spacing(既定は 1。null は書かない)。 */
  readonly spacing?: number | null;
}

export interface SynthPotreeNode {
  readonly name: string;
  readonly recordOffset: number;
  readonly typeByte: number;
  readonly childMask: number;
  readonly pointCount: number;
  /** octree.bin の中の範囲(記録に書いた値)。 */
  readonly offset: number;
  readonly size: number;
  readonly points: readonly SynthPoint[];
  /** 解凍後の中身。 */
  readonly raw: Buffer;
  /** 圧縮済みのバイト列(octree.bin に置いたもの)。 */
  readonly compressed: Buffer;
}

export interface SynthPotreeProxy {
  readonly name: string;
  readonly recordOffset: number;
  readonly typeByte: number;
  readonly childMask: number;
  readonly pointCount: number;
  readonly chunkOffset: number;
  readonly chunkSize: number;
}

export interface SynthPotree {
  readonly metadataText: string;
  readonly hierarchy: Buffer;
  readonly octree: Buffer;
  readonly attributes: readonly SynthAttributeName[];
  /** 実ノード(記録の順)。 */
  readonly nodes: readonly SynthPotreeNode[];
  readonly proxies: readonly SynthPotreeProxy[];
  readonly firstChunkSize: number;
  /** metadata.json の points。 */
  readonly points: number;
  /** 名前で実ノードを引く。 */
  node(name: string): SynthPotreeNode;
}

/** 名前から決まる点を作る。 */
export function synthPoints(name: string, count: number, attributes: readonly SynthAttributeName[]): SynthPoint[] {
  const rnd = createRandom(seedOf(name));
  const u32 = (): number => Math.floor(rnd() * 0x100000000) >>> 0;
  const u16 = (): number => Math.floor(rnd() * 0x10000);
  const points: SynthPoint[] = [];
  for (let i = 0; i < count; i++) {
    const others: Record<string, Buffer> = {};
    for (const a of attributes) {
      if (a === 'position' || a === 'rgb') continue;
      others[a] = Buffer.from([u16() & 0xff, u16() & 0xff]);
    }
    points.push({ position: [u32(), u32(), u32()], color: [u16(), u16(), u16()], others });
  }
  return points;
}

/** 点を解凍後の中身へ素朴に符号化する(属性ごとの連続配置、並びは attributes の順)。 */
export function encodeSynthNode(points: readonly SynthPoint[], attributes: readonly SynthAttributeName[]): Buffer {
  const parts: Buffer[] = [];
  for (const a of attributes) {
    for (const p of points) {
      if (a === 'position') parts.push(naivePositionBytes(p.position[0], p.position[1], p.position[2]));
      else if (a === 'rgb') parts.push(naiveColorBytes(p.color[0], p.color[1], p.color[2]));
      else parts.push(p.others[a] ?? Buffer.alloc(SYNTH_POINT_BYTES[a]));
    }
  }
  return Buffer.concat(parts);
}

/** Brotli で圧縮する(合成データ用。本体の compressNode を使わない)。 */
export function compressSynth(raw: Uint8Array): Buffer {
  return brotliCompressSync(raw);
}

const bitOf = (child: SynthTreeNode): number => Number(child.name.slice(-1));

const childMaskOf = (node: SynthTreeNode): number =>
  (node.children ?? []).reduce((m, c) => m | (1 << bitOf(c)), 0);

const sortedChildren = (node: SynthTreeNode): SynthTreeNode[] =>
  [...(node.children ?? [])].sort((a, b) => bitOf(a) - bitOf(b));

interface PlannedRecord {
  readonly node: SynthTreeNode;
  readonly proxy: boolean;
}

/** チャンクの記録をチャンクの根から幅優先に並べる。プロキシの先は降りない。 */
function chunkRecords(root: SynthTreeNode): PlannedRecord[] {
  const out: PlannedRecord[] = [];
  const queue: SynthTreeNode[] = [root];
  while (queue.length > 0) {
    const n = queue.shift() as SynthTreeNode;
    const proxy = n !== root && n.proxy === true;
    out.push({ node: n, proxy });
    if (!proxy) queue.push(...sortedChildren(n));
  }
  return out;
}

export function makePotree(options: MakePotreeOptions = {}): SynthPotree {
  const tree = options.tree ?? TREE_T;
  const attributes = options.attributes ?? ['position', 'rgb', 'normal_oct16'];

  // チャンクを根から幅優先に見つけて並べる。
  const chunks: { root: SynthTreeNode; records: PlannedRecord[]; offset: number }[] = [];
  const pending: SynthTreeNode[] = [tree];
  let chunkPos = 0;
  while (pending.length > 0) {
    const root = pending.shift() as SynthTreeNode;
    const records = chunkRecords(root);
    chunks.push({ root, records, offset: chunkPos });
    chunkPos += records.length * 22;
    for (const r of records) if (r.proxy) pending.push(r.node);
  }
  const chunkOf = new Map(chunks.map((c) => [c.root, c]));

  // 実ノードの中身を作る。
  interface Built {
    node: SynthTreeNode;
    recordOffset: number;
    points: SynthPoint[];
    raw: Buffer;
    compressed: Buffer;
    offset: number;
    size: number;
  }
  const built: Built[] = [];
  for (const c of chunks) {
    c.records.forEach((r, i) => {
      if (r.proxy) return;
      const count = r.node.points?.length ?? r.node.pointCount ?? 5;
      const points = r.node.points ? [...r.node.points] : synthPoints(r.node.name, count, attributes);
      const encodedPoints = options.shortByOnePoint === r.node.name ? points.slice(0, -1) : points;
      const raw = encodeSynthNode(encodedPoints, attributes);
      const hb = options.highBit;
      if (hb && hb.node === r.node.name) {
        let base = 0;
        for (const a of attributes) {
          if (a === 'position') break;
          base += SYNTH_POINT_BYTES[a] * encodedPoints.length;
        }
        const at = base + hb.point * 16 + (hb.word === 'high' ? 0 : 8);
        raw.writeBigUInt64LE(raw.readBigUInt64LE(at) | (1n << BigInt(hb.bit)), at);
      }
      let compressed = count === 0 ? Buffer.alloc(0) : compressSynth(raw);
      if (options.undecompressable === r.node.name) compressed = Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
      built.push({ node: r.node, recordOffset: c.offset + i * 22, points, raw, compressed, offset: 0, size: 0 });
    });
  }

  // octree.bin に並べる。
  const order = options.octreeOrder ?? built.map((b) => b.node.name);
  if (order.length !== built.length) throw new Error('makePotree: octreeOrder は実ノードを全部並べる');
  const octreeParts: Buffer[] = [];
  let octPos = 0;
  for (const name of order) {
    const b = built.find((x) => x.node.name === name);
    if (!b) throw new Error(`makePotree: octreeOrder の ${name} が木に無い`);
    const gap = options.gapsBefore?.[name] ?? 0;
    if (gap > 0) {
      octreeParts.push(Buffer.alloc(gap, 0xee));
      octPos += gap;
    }
    b.offset = octPos;
    b.size = b.compressed.length;
    octreeParts.push(b.compressed);
    octPos += b.compressed.length;
  }
  const octree = Buffer.concat(octreeParts);
  if (options.outOfRange) {
    const b = built.find((x) => x.node.name === options.outOfRange);
    if (b) b.size = octree.length - b.offset + 1;
  }

  // hierarchy.bin を書く。
  const hierarchy = Buffer.alloc(chunkPos);
  const nodes: SynthPotreeNode[] = [];
  const proxies: SynthPotreeProxy[] = [];
  for (const c of chunks) {
    c.records.forEach((r, i) => {
      const at = c.offset + i * 22;
      const childMask = childMaskOf(r.node);
      if (r.proxy) {
        const target = chunkOf.get(r.node);
        if (!target) throw new Error('makePotree: プロキシの先のチャンクが無い');
        const realCount = built.find((b) => b.node === r.node)?.points.length ?? 0;
        const typeByte = r.node.proxyTypeByte ?? 2;
        const chunkSize = target.records.length * 22;
        hierarchy.writeUInt8(typeByte, at);
        hierarchy.writeUInt8(childMask, at + 1);
        hierarchy.writeUInt32LE(realCount, at + 2);
        hierarchy.writeBigUInt64LE(BigInt(target.offset), at + 6);
        hierarchy.writeBigUInt64LE(BigInt(chunkSize), at + 14);
        proxies.push({ name: r.node.name, recordOffset: at, typeByte, childMask, pointCount: realCount, chunkOffset: target.offset, chunkSize });
        return;
      }
      const b = built.find((x) => x.node === r.node && x.recordOffset === at);
      if (!b) throw new Error('makePotree: 実ノードが無い');
      const typeByte = r.node.typeByte ?? (childMask === 0 ? 1 : 0);
      hierarchy.writeUInt8(typeByte, at);
      hierarchy.writeUInt8(childMask, at + 1);
      hierarchy.writeUInt32LE(b.points.length, at + 2);
      hierarchy.writeBigUInt64LE(BigInt(b.offset), at + 6);
      hierarchy.writeBigUInt64LE(BigInt(b.size), at + 14);
      nodes.push({
        name: r.node.name,
        recordOffset: at,
        typeByte,
        childMask,
        pointCount: b.points.length,
        offset: b.offset,
        size: b.size,
        points: b.points,
        raw: b.raw,
        compressed: b.compressed,
      });
    });
  }

  const firstChunkSize = options.firstChunkSize ?? (chunks[0]?.records.length ?? 0) * 22;
  const points = options.points ?? nodes.reduce((s, n) => s + n.pointCount, 0);
  const metadataText = buildMetadataText({
    points,
    firstChunkSize,
    encoding: options.encoding ?? 'BROTLI',
    attributes: options.omitPositionAttribute ? attributes.filter((a) => a !== 'position') : attributes,
    scale: options.scale ?? [0.001, 0.001, 0.001],
    offset: options.offset ?? [-10, -20, -3],
    ...(options.boundingBox === undefined ? {} : { boundingBox: options.boundingBox }),
    ...(options.rgbMax === undefined ? {} : { rgbMax: options.rgbMax }),
    ...(options.spacing === undefined ? {} : { spacing: options.spacing }),
  });

  return {
    metadataText,
    hierarchy,
    octree,
    attributes,
    nodes,
    proxies,
    firstChunkSize,
    points,
    node(name) {
      const n = nodes.find((x) => x.name === name);
      if (!n) throw new Error(`makePotree: ノード ${name} が無い`);
      return n;
    },
  };
}

/**
 * metadata.json の文字列(字下げ 4)。最上位の points は属性より前にあり、position の属性の中に入れ子の "points": 7 を持ち、
 * 最後に hash(SYNTH_HASH)を数として持つ。
 */
export function buildMetadataText(m: {
  readonly points: number;
  readonly firstChunkSize: number;
  readonly encoding: string;
  readonly attributes: readonly SynthAttributeName[];
  readonly scale: readonly [number, number, number];
  readonly offset: readonly [number, number, number];
  /** 既定は min [0,0,0]・max [1,1,1]。null は書かない。 */
  readonly boundingBox?: { readonly min: readonly number[]; readonly max: readonly number[] } | null;
  /** rgb の属性に書く min [0,0,0] と max(既定は書かない)。 */
  readonly rgbMax?: readonly number[];
  /** spacing(既定は 1。null は書かない)。 */
  readonly spacing?: number | null;
}): string {
  const attributes = m.attributes.map((a) =>
    a === 'position'
      ? { ...ATTRIBUTE_JSON[a], stats: { points: 7 } }
      : a === 'rgb' && m.rgbMax !== undefined
        ? { ...ATTRIBUTE_JSON[a], min: [0, 0, 0], max: m.rgbMax }
        : ATTRIBUTE_JSON[a],
  );
  const body = {
    version: '2.0',
    name: 'synth',
    description: '',
    points: m.points,
    projection: '',
    hierarchy: { firstChunkSize: m.firstChunkSize, stepSize: 4, depth: 3 },
    offset: m.offset,
    scale: m.scale,
    ...(m.spacing === null ? {} : { spacing: m.spacing ?? 1 }),
    ...(m.boundingBox === null ? {} : { boundingBox: m.boundingBox ?? { min: [0, 0, 0], max: [1, 1, 1] } }),
    encoding: m.encoding,
    attributes,
    hash: '__HASH__',
  };
  return JSON.stringify(body, null, 4).replace('"__HASH__"', SYNTH_HASH);
}
