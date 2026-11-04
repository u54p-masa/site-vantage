// 点群 1 つ分のファイル(metadata・hierarchy.bin・octree.bin・可視性)を作る。
// MaterializedCloud は全ノードを先に作って本物の Brotli で圧縮する。ProceduralCloud は完全な八分木のノードを要求の時点で決まった内容で作り(無圧縮の Brotli)、大きなデータセットに使う。
import { HIERARCHY_RECORD_BYTES, NODE_LEAF, NODE_NORMAL, NODE_PROXY, POINT_BYTES, POSITION_BYTES, VISIBILITY_FULL, VISIBILITY_NONE, VISIBILITY_PARTIAL, brotli, seededRandom, storedBrotli, storedBrotliSize, writeColor, writeHierarchyRecord, writePosition } from './potree-encode.ts';

export type Vec3 = readonly [number, number, number];
export type Rgb = readonly [number, number, number];
export interface Box {
  readonly min: Vec3;
  readonly max: Vec3;
}
export type Layer = 'cloud' | 'visibility';
export type CloudFile = 'hierarchy.bin' | 'octree.bin';

export interface ByteSource {
  readonly size: number;
  read(start: number, length: number): Buffer;
}

export interface Cloud {
  /** metadata.json の中身。 */
  readonly metadata: Record<string, unknown>;
  /** 可視性の metadata.json の中身。無ければ null(404)。 */
  readonly visibilityMetadata: Record<string, unknown> | null;
  file(layer: Layer, file: CloudFile): ByteSource | null;
  /** ノードの octree.bin の範囲(手順 S のノードの指定と、試験の判定に使う)。 */
  nodeRange(layer: Layer, name: string): { readonly offset: number; readonly size: number } | null;
}

/** ノードの箱(子の番号のビット 2 が x、ビット 1 が y、ビット 0 が z の上半分)。 */
export function nodeBox(root: Box, name: string): Box {
  const min = [...root.min] as [number, number, number];
  const max = [...root.max] as [number, number, number];
  for (const ch of name.slice(1)) {
    const child = Number(ch);
    for (let axis = 0; axis < 3; axis++) {
      const mid = (min[axis]! + max[axis]!) / 2;
      if ((child >> (2 - axis)) & 1) min[axis] = mid;
      else max[axis] = mid;
    }
  }
  return { min, max };
}

interface Encoding {
  readonly box: Box;
  readonly scale: number;
}

/** 箱の中に一様に count 点を置いたノードの本文(解凍後)。 */
function encodeUniform(enc: Encoding, name: string, count: number, seed: string, color: (i: number) => Rgb, overrides?: (i: number) => Vec3 | null): Buffer {
  const box = nodeBox(enc.box, name);
  const random = seededRandom(`${seed}:${name}`);
  const out = Buffer.alloc(count * POINT_BYTES);
  const colorStart = count * POSITION_BYTES;
  const axis = (a: 0 | 1 | 2): number => {
    const value = box.min[a] + random() * (box.max[a] - box.min[a]);
    return Math.floor((value - enc.box.min[a]) / enc.scale);
  };
  for (let i = 0; i < count; i++) {
    const fixed = overrides?.(i) ?? null;
    const x = axis(0);
    const y = axis(1);
    const z = axis(2);
    if (fixed === null) writePosition(out, i * POSITION_BYTES, x, y, z);
    else writePosition(out, i * POSITION_BYTES, Math.round((fixed[0] - enc.box.min[0]) / enc.scale), Math.round((fixed[1] - enc.box.min[1]) / enc.scale), Math.round((fixed[2] - enc.box.min[2]) / enc.scale));
    const [r, g, b] = color(i);
    writeColor(out, colorStart + i * 8, r, g, b);
  }
  return out;
}

export interface MetadataOptions {
  readonly name: string;
  readonly box: Box;
  readonly scale: number;
  readonly points: number;
  readonly rgbMax: Rgb;
  readonly firstChunkSize: number;
  readonly depth: number;
  readonly encoding?: string;
  /** 省く属性(非対応の形式のデータセット)。 */
  readonly omitAttribute?: 'position' | 'rgb';
  /** 真なら属性 normal_oct16(本物の kke と同じ形。機能設計 §11.10.1)を足す。 */
  readonly normals?: boolean;
}

/** 八面体の符号化(Potree の NORMAL_OCT16。製品のコードは読み込まないので逆の式をここに置く)。 */
export function encodeOct16(n: Vec3): readonly [number, number] {
  const l = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]);
  let x = n[0] / l;
  let y = n[1] / l;
  if (n[2] < 0) {
    const ox = x;
    x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1);
    y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1);
  }
  return [Math.round(((x + 1) / 2) * 255), Math.round(((y + 1) / 2) * 255)];
}

function buildMetadata(o: MetadataOptions): Record<string, unknown> {
  const size = Math.max(o.box.max[0] - o.box.min[0], o.box.max[1] - o.box.min[1], o.box.max[2] - o.box.min[2]);
  const attributes = [
    { name: 'position', description: '', size: 12, numElements: 3, elementSize: 4, type: 'int32', min: o.box.min, max: o.box.max },
    { name: 'rgb', description: '', size: 6, numElements: 3, elementSize: 2, type: 'uint16', min: [0, 0, 0], max: o.rgbMax },
    ...(o.normals === true ? [{ name: 'normal_oct16', description: '', size: 2, numElements: 2, elementSize: 1, type: 'uint8', min: [0, 0], max: [255, 255], scale: [1, 1], offset: [0, 0] }] : []),
  ].filter((a) => a.name !== o.omitAttribute);
  return {
    version: '2.0',
    name: o.name,
    description: '',
    points: o.points,
    projection: '',
    hierarchy: { firstChunkSize: o.firstChunkSize, stepSize: 4, depth: o.depth },
    offset: o.box.min,
    scale: [o.scale, o.scale, o.scale],
    spacing: size / 128,
    boundingBox: { min: o.box.min, max: o.box.max },
    encoding: o.encoding ?? 'BROTLI',
    attributes,
  };
}

const bufferSource = (buffer: Buffer): ByteSource => ({ size: buffer.byteLength, read: (start, length) => buffer.subarray(start, start + length) });

export interface NodeSpec {
  readonly name: string;
  readonly count: number;
  readonly color: Rgb | ((i: number) => Rgb);
  /** 可視性の階層の種別(可視性を持つデータセットだけ)。 */
  readonly visibility?: typeof VISIBILITY_PARTIAL | typeof VISIBILITY_FULL | typeof VISIBILITY_NONE;
  /** 部分可視の点ごとの隠す判定。 */
  readonly hidden?: (i: number) => boolean;
  /** 箱の中の一様でなく固定の位置に置く点(データセット座標)。 */
  readonly position?: (i: number) => Vec3 | null;
  /** 点の法線(データセット座標。MaterializedOptions.normals が真のときだけ使う)。 */
  readonly normal?: (i: number) => Vec3;
}

export interface MaterializedOptions {
  readonly name: string;
  readonly box: Box;
  readonly scale?: number;
  /** 同じ種は同じ点の配置になる。 */
  readonly seed: string;
  readonly rgbMax: Rgb;
  readonly nodes: readonly NodeSpec[];
  /** 親の塊では指し示しだけにして、別の塊に置くノード。 */
  readonly proxies?: readonly string[];
  readonly encoding?: string;
  readonly omitAttribute?: 'position' | 'rgb';
  readonly visibilityEncoding?: string;
  /** 真なら全ノードに normal_oct16 を置く(NodeSpec.normal が無い点は +z)。 */
  readonly normals?: boolean;
}

interface ChunkPlan {
  readonly root: string;
  readonly records: readonly string[];
  offset: number;
}

/** 根と proxy ごとの塊へノードを分ける。 */
function planChunks(names: ReadonlySet<string>, proxies: ReadonlySet<string>): ChunkPlan[] {
  const walk = (root: string): string[] => {
    const records = [root];
    for (let i = 0; i < records.length; i++) {
      const name = records[i]!;
      if (name !== root && proxies.has(name)) continue;
      for (let child = 0; child < 8; child++) if (names.has(`${name}${child}`)) records.push(`${name}${child}`);
    }
    return records;
  };
  const roots = ['r', ...[...proxies].sort()];
  let offset = 0;
  return roots.map((root) => {
    const records = walk(root);
    const plan = { root, records, offset };
    offset += records.length * HIERARCHY_RECORD_BYTES;
    return plan;
  });
}

function childMaskOf(name: string, names: ReadonlySet<string>): number {
  let mask = 0;
  for (let child = 0; child < 8; child++) if (names.has(`${name}${child}`)) mask |= 1 << child;
  return mask;
}

export class MaterializedCloud implements Cloud {
  readonly metadata: Record<string, unknown>;
  readonly visibilityMetadata: Record<string, unknown> | null;
  readonly #files: Record<Layer, { hierarchy: Buffer; octree: Buffer; ranges: Map<string, { offset: number; size: number }> } | null>;

  constructor(o: MaterializedOptions) {
    const scale = o.scale ?? 0.001;
    const names = new Set(o.nodes.map((n) => n.name));
    const proxies = new Set(o.proxies ?? []);
    const plans = planChunks(names, proxies);
    const hasVisibility = o.nodes.some((n) => n.visibility !== undefined);

    const parts: Buffer[] = [];
    const ranges = new Map<string, { offset: number; size: number }>();
    let at = 0;
    const encoding = { box: o.box, scale };
    for (const node of o.nodes) {
      const paint = typeof node.color === 'function' ? node.color : (): Rgb => node.color as Rgb;
      let body = encodeUniform(encoding, node.name, node.count, o.seed, paint, node.position);
      if (o.normals === true) {
        // 法線は位置と色の後に点の順の 2 バイトで並ぶ(本物の kke と同じ。Morton でない)。
        const extra = Buffer.alloc(node.count * 2);
        for (let i = 0; i < node.count; i++) extra.set(encodeOct16(node.normal?.(i) ?? [0, 0, 1]), i * 2);
        body = Buffer.concat([body, extra]);
      }
      const compressed = brotli(body);
      ranges.set(node.name, { offset: at, size: compressed.byteLength });
      parts.push(compressed);
      at += compressed.byteLength;
    }
    const spec = new Map(o.nodes.map((n) => [n.name, n]));
    const buildHierarchy = (rows: Map<string, { offset: number; size: number }>, typeHigh: (name: string) => number): Buffer => {
      const total = plans.reduce((sum, p) => sum + p.records.length * HIERARCHY_RECORD_BYTES, 0);
      const out = Buffer.alloc(total);
      for (const plan of plans) {
        plan.records.forEach((name, i) => {
          const pos = plan.offset + i * HIERARCHY_RECORD_BYTES;
          const count = spec.get(name)!.count;
          if (name !== plan.root && proxies.has(name)) {
            const target = plans.find((p) => p.root === name)!;
            writeHierarchyRecord(out, pos, NODE_PROXY | (typeHigh(name) << 4), 0, count, target.offset, target.records.length * HIERARCHY_RECORD_BYTES);
            return;
          }
          const mask = childMaskOf(name, names);
          const range = rows.get(name) ?? { offset: 0, size: 0 };
          writeHierarchyRecord(out, pos, (mask === 0 ? NODE_LEAF : NODE_NORMAL) | (typeHigh(name) << 4), mask, count, range.offset, range.size);
        });
      }
      return out;
    };
    const cloud = { hierarchy: buildHierarchy(ranges, () => 0), octree: Buffer.concat(parts), ranges };

    let visibility: { hierarchy: Buffer; octree: Buffer; ranges: Map<string, { offset: number; size: number }> } | null = null;
    if (hasVisibility) {
      const maskParts: Buffer[] = [];
      const maskRanges = new Map<string, { offset: number; size: number }>();
      let maskAt = 0;
      for (const node of o.nodes) {
        if ((node.visibility ?? VISIBILITY_FULL) !== VISIBILITY_PARTIAL) continue;
        const mask = Buffer.alloc(node.count);
        for (let i = 0; i < node.count; i++) mask[i] = node.hidden?.(i) === true ? 1 : 0;
        const compressed = brotli(mask);
        maskRanges.set(node.name, { offset: maskAt, size: compressed.byteLength });
        maskParts.push(compressed);
        maskAt += compressed.byteLength;
      }
      visibility = { hierarchy: buildHierarchy(maskRanges, (name) => spec.get(name)!.visibility ?? VISIBILITY_FULL), octree: Buffer.concat(maskParts), ranges: maskRanges };
    }
    this.#files = { cloud, visibility };
    const firstChunkSize = plans[0]!.records.length * HIERARCHY_RECORD_BYTES;
    this.metadata = buildMetadata({
      name: o.name,
      box: o.box,
      scale,
      points: o.nodes.reduce((sum, n) => sum + n.count, 0),
      rgbMax: o.rgbMax,
      firstChunkSize,
      depth: Math.max(...o.nodes.map((n) => n.name.length - 1)),
      ...(o.encoding === undefined ? {} : { encoding: o.encoding }),
      ...(o.omitAttribute === undefined ? {} : { omitAttribute: o.omitAttribute }),
      ...(o.normals === true ? { normals: true } : {}),
    });
    this.visibilityMetadata = hasVisibility ? { version: '2.0', encoding: o.visibilityEncoding ?? 'BROTLI', hierarchy: { firstChunkSize, stepSize: 4, depth: this.metadata['hierarchy'] === undefined ? 0 : (this.metadata['hierarchy'] as { depth: number }).depth } } : null;
  }

  file(layer: Layer, file: CloudFile): ByteSource | null {
    const f = this.#files[layer];
    if (f === null) return null;
    return bufferSource(file === 'hierarchy.bin' ? f.hierarchy : f.octree);
  }

  nodeRange(layer: Layer, name: string): { readonly offset: number; readonly size: number } | null {
    return this.#files[layer]?.ranges.get(name) ?? null;
  }
}

export interface ProceduralOptions {
  readonly name: string;
  readonly box: Box;
  readonly scale?: number;
  readonly seed: string;
  readonly points: number;
  /** 最も深い段(根が 0)。 */
  readonly maxLevel: number;
  /** この段数ごとに proxy の塊へ分ける。 */
  readonly step?: number;
  readonly color: Rgb;
  readonly rgbMax: Rgb;
  /** octree.bin の見かけの大きさの下限。ノードの間を 0 で埋める。 */
  readonly minOctreeBytes?: number;
  /** 根の先頭の 8 点を箱の 8 隅の白にする(ST-34)。 */
  readonly cornerMarkers?: boolean;
}

/** 箱の 8 隅の目印(ST-34)の色(白)。 */
export const CORNER_MARKER_COLOR: Rgb = [65280, 65280, 65280];

const pow8 = (n: number): number => 8 ** n;

/** 完全な八分木。段 l の先頭の通番は (8^l - 1) / 7。 */
export class ProceduralCloud implements Cloud {
  readonly metadata: Record<string, unknown>;
  readonly visibilityMetadata = null;
  readonly #o: ProceduralOptions;
  readonly #scale: number;
  readonly #step: number;
  readonly #nodes: number;
  readonly #base: number;
  readonly #extra: number;
  readonly #stride: number;
  /** 同じ位置を続けて読むときのため 1 本だけ控える。 */
  #last: { index: number; bytes: Buffer } | null = null;
  readonly #chunkOffsets = new Map<number, number>();
  readonly #hierarchySize: number;

  constructor(o: ProceduralOptions) {
    this.#o = o;
    this.#scale = o.scale ?? 0.001;
    this.#step = o.step ?? 3;
    this.#nodes = (pow8(o.maxLevel + 1) - 1) / 7;
    this.#base = Math.floor(o.points / this.#nodes);
    if (this.#base === 0) throw new Error('points too small for the tree');
    this.#extra = o.points - this.#base * this.#nodes;
    const largest = storedBrotliSize((this.#base + 1) * POINT_BYTES);
    this.#stride = Math.max(largest, Math.ceil((o.minOctreeBytes ?? 0) / this.#nodes));
    let offset = 0;
    for (let level = 0; level <= o.maxLevel; level += this.#step) {
      this.#chunkOffsets.set(level, offset);
      offset += pow8(level) * this.#chunkRecords(level) * HIERARCHY_RECORD_BYTES;
    }
    this.#hierarchySize = offset;
    this.metadata = buildMetadata({
      name: o.name,
      box: o.box,
      scale: this.#scale,
      points: o.points,
      rgbMax: o.rgbMax,
      firstChunkSize: this.#chunkRecords(0) * HIERARCHY_RECORD_BYTES,
      depth: o.maxLevel,
    });
  }

  /** 段 level を根とする塊のレコード数。 */
  #chunkRecords(level: number): number {
    let count = 0;
    for (let k = 0; k <= this.#step && level + k <= this.#o.maxLevel; k++) count += pow8(k);
    return count;
  }

  #index(name: string): number {
    const level = name.length - 1;
    return (pow8(level) - 1) / 7 + (level === 0 ? 0 : Number.parseInt(name.slice(1), 8));
  }

  #nameOf(index: number): string {
    let level = 0;
    let start = 0;
    while (start + pow8(level) <= index) {
      start += pow8(level);
      level++;
    }
    return level === 0 ? 'r' : `r${(index - start).toString(8).padStart(level, '0')}`;
  }

  #count(index: number): number {
    return this.#base + (index < this.#extra ? 1 : 0);
  }

  #nodeBytes(index: number): Buffer {
    if (this.#last?.index === index) return this.#last.bytes;
    const name = this.#nameOf(index);
    const count = this.#count(index);
    const { box, color, seed, cornerMarkers } = this.#o;
    const corners = cornerMarkers === true && index === 0;
    const corner = (i: number): Vec3 | null => (corners && i < 8 ? [i & 4 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 1 ? box.max[2] : box.min[2]] : null);
    const raw = encodeUniform({ box, scale: this.#scale }, name, count, seed, (i) => (corners && i < 8 ? CORNER_MARKER_COLOR : color), corner);
    const bytes = storedBrotli(raw);
    this.#last = { index, bytes };
    return bytes;
  }

  #octreeSource(): ByteSource {
    const size = this.#stride * this.#nodes;
    return {
      size,
      read: (start, length) => {
        const out = Buffer.alloc(length);
        for (let at = 0; at < length; ) {
          const position = start + at;
          const index = Math.floor(position / this.#stride);
          const within = position - index * this.#stride;
          const take = Math.min(length - at, this.#stride - within);
          const bytes = this.#nodeBytes(index);
          if (within < bytes.byteLength) bytes.copy(out, at, within, Math.min(bytes.byteLength, within + take));
          at += take;
        }
        return out;
      },
    };
  }

  #chunkAt(position: number): { readonly level: number; readonly ordinal: number; readonly offset: number; readonly size: number } {
    let found: { level: number; offset: number } | null = null;
    for (const [level, offset] of this.#chunkOffsets) if (offset <= position) found = { level, offset };
    const level = found!.level;
    const size = this.#chunkRecords(level) * HIERARCHY_RECORD_BYTES;
    const ordinal = Math.floor((position - found!.offset) / size);
    return { level, ordinal, offset: found!.offset + ordinal * size, size };
  }

  #chunkBytes(level: number, ordinal: number): Buffer {
    const records = this.#chunkRecords(level);
    const out = Buffer.alloc(records * HIERARCHY_RECORD_BYTES);
    const root = level === 0 ? 'r' : `r${ordinal.toString(8).padStart(level, '0')}`;
    const queue = [root];
    for (let i = 0; i < records; i++) {
      const name = queue[i]!;
      const nodeLevel = name.length - 1;
      const index = this.#index(name);
      const pos = i * HIERARCHY_RECORD_BYTES;
      if (nodeLevel === level + this.#step) {
        const chunkSize = this.#chunkRecords(nodeLevel) * HIERARCHY_RECORD_BYTES;
        const ordinalChild = Number.parseInt(name.slice(1), 8);
        writeHierarchyRecord(out, pos, NODE_PROXY, 0, this.#count(index), this.#chunkOffsets.get(nodeLevel)! + ordinalChild * chunkSize, chunkSize);
        continue;
      }
      const leaf = nodeLevel === this.#o.maxLevel;
      writeHierarchyRecord(out, pos, leaf ? NODE_LEAF : NODE_NORMAL, leaf ? 0 : 0xff, this.#count(index), index * this.#stride, storedBrotliSize(this.#count(index) * POINT_BYTES));
      if (!leaf) for (let child = 0; child < 8; child++) queue.push(`${name}${child}`);
    }
    return out;
  }

  #hierarchySource(): ByteSource {
    return {
      size: this.#hierarchySize,
      read: (start, length) => {
        const out = Buffer.alloc(length);
        for (let at = 0; at < length; ) {
          const chunk = this.#chunkAt(start + at);
          const within = start + at - chunk.offset;
          const take = Math.min(length - at, chunk.size - within);
          this.#chunkBytes(chunk.level, chunk.ordinal).copy(out, at, within, within + take);
          at += take;
        }
        return out;
      },
    };
  }

  file(layer: Layer, file: CloudFile): ByteSource | null {
    if (layer !== 'cloud') return null;
    return file === 'octree.bin' ? this.#octreeSource() : this.#hierarchySource();
  }

  nodeRange(layer: Layer, name: string): { readonly offset: number; readonly size: number } | null {
    if (layer !== 'cloud') return null;
    const index = this.#index(name);
    return { offset: index * this.#stride, size: storedBrotliSize(this.#count(index) * POINT_BYTES) };
  }
}
