// Potree 2.0 の点群(詳細設計 §2.4・§4.5)。ノードの一覧、圧縮済み・解凍後の読み出し、詰め直し。
import { open, type FileHandle } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import {
  HIERARCHY_RECORD_SIZE,
  parseHierarchy,
  rewriteHierarchy,
  type HierarchyNode,
  type NodeUpdate,
  type ParsedHierarchy,
} from './hierarchy.ts';
import { replaceTopLevelPoints } from './metadata-text.ts';
import { decompressNode, pointByteSize, type PotreeAttribute } from './node-codec.ts';

/** metadata.json の使う項目(詳細設計 §2.4)。 */
export interface PotreeMetadata {
  readonly encoding: string;
  readonly attributes: readonly PotreeAttribute[];
  readonly scale: readonly [number, number, number];
  readonly offset: readonly [number, number, number];
  readonly firstChunkSize: number;
  readonly points: number;
}

/** 詰め直しでノードごとに受け取るもの。 */
export type RepackSource =
  /** 元の圧縮済みのバイト列をそのまま(元の octree.bin から範囲を写す)。 */
  | { readonly kind: 'original' }
  /** 新しい圧縮済みのバイト列と点数。 */
  | { readonly kind: 'replaced'; readonly compressed: Uint8Array; readonly pointCount: number };

export interface RepackResult {
  /** 詰め直した octree.bin のパス(repack に渡した outPath)。 */
  readonly octreePath: string;
  readonly octreeSize: number;
  readonly octreeCrc32: number;
  readonly hierarchy: Buffer;
  /** 新しい metadata.json の文字列(点数の合計が変わらなければ元の文字列のまま)。 */
  readonly metadataText: string;
}

/**
 * metadata.json を読む。encoding が BROTLI でない、position の属性が無い、firstChunkSize が 22 の倍数でないときは POTREE_FORMAT。
 * hash は読まない。
 */
export function parsePotreeMetadata(text: string): PotreeMetadata {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (cause) {
    throw new BundleEditorError(ERROR_CODES.POTREE_FORMAT, { entry: '', reason: 'json' }, { cause });
  }
  const fail = (reason: string): BundleEditorError => new BundleEditorError(ERROR_CODES.POTREE_FORMAT, { entry: '', reason });
  if (!isRecord(json)) throw fail('json');
  if (json['encoding'] !== 'BROTLI') throw fail('encoding');
  const rawAttributes = json['attributes'];
  if (!Array.isArray(rawAttributes)) throw fail('attributes');
  const attributes: PotreeAttribute[] = [];
  for (const a of rawAttributes) {
    if (!isRecord(a) || typeof a['name'] !== 'string' || !isCount(a['size'])) throw fail('attributes');
    attributes.push({ name: a['name'], size: a['size'] });
  }
  if (!attributes.some((a) => a.name === 'position')) throw fail('position');
  const scale = vec3(json['scale']);
  if (scale === null) throw fail('scale');
  const offset = vec3(json['offset']);
  if (offset === null) throw fail('offset');
  const hierarchy = json['hierarchy'];
  const firstChunkSize = isRecord(hierarchy) ? hierarchy['firstChunkSize'] : undefined;
  if (!isCount(firstChunkSize) || firstChunkSize % HIERARCHY_RECORD_SIZE !== 0) throw fail('firstChunkSize');
  const points = json['points'];
  if (!isCount(points)) throw fail('points');
  return { encoding: 'BROTLI', attributes, scale, offset, firstChunkSize, points };
}

export class PotreeCloud {
  readonly metadataText: string;
  readonly metadata: PotreeMetadata;
  readonly hierarchyBytes: Buffer;
  readonly hierarchy: ParsedHierarchy;
  /** 作業領域の解凍済みの octree.bin のパス。 */
  readonly octreePath: string;
  #handle: FileHandle | null = null;
  #octreeSize = 0;
  #nodesByName: Map<string, HierarchyNode> | null = null;

  protected constructor(
    metadataText: string,
    metadata: PotreeMetadata,
    hierarchyBytes: Buffer,
    hierarchy: ParsedHierarchy,
    octreePath: string,
  ) {
    this.metadataText = metadataText;
    this.metadata = metadata;
    this.hierarchyBytes = hierarchyBytes;
    this.hierarchy = hierarchy;
    this.octreePath = octreePath;
  }

  /** 開く(metadata と hierarchy の検査を含む)。 */
  static async open(metadataText: string, hierarchyBytes: Buffer, octreePath: string): Promise<PotreeCloud> {
    const metadata = parsePotreeMetadata(metadataText);
    const hierarchy = parseHierarchy(hierarchyBytes, metadata.firstChunkSize);
    const handle = await open(octreePath, 'r');
    try {
      const { size } = await handle.stat();
      const cloud = new PotreeCloud(metadataText, metadata, hierarchyBytes, hierarchy, octreePath);
      cloud.#handle = handle;
      cloud.#octreeSize = size;
      return cloud;
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  /** 実ノードの一覧。 */
  get nodes(): readonly HierarchyNode[] {
    return this.hierarchy.nodes;
  }

  /** 名前で実ノードを引く。 */
  node(name: string): HierarchyNode {
    const found = this.#byName().get(name);
    if (found === undefined) throw new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: '', node: name });
    return found;
  }

  /** ノードの圧縮済みのバイト列を読む。範囲が octree.bin を超えれば POTREE_NODE(params にノード名)。 */
  async readCompressed(node: HierarchyNode | string): Promise<Buffer> {
    const n = typeof node === 'string' ? this.node(node) : node;
    return this.#readRange(n.offset, n.size, n.name);
  }

  /** ノードの解凍後の中身を読む。解凍できない・長さが pointCount × 1 点の大きさと違えば POTREE_NODE。 */
  async readDecompressed(node: HierarchyNode | string): Promise<Buffer> {
    const n = typeof node === 'string' ? this.node(node) : node;
    const raw = decompressNode(await this.readCompressed(n), n.name);
    if (raw.length !== n.pointCount * pointByteSize(this.metadata.attributes)) {
      throw new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: '', node: n.name });
    }
    return raw;
  }

  /**
   * 詰め直す。実ノードを元の offset の昇順(同じ offset は記録の位置の順)に並べ、outPath へ前から詰めて書く。
   * sourceOf はその順に 1 回ずつ呼ばれる(結果を元の順に待つため)。書きながら CRC-32 と大きさを数える。
   */
  async repack(
    outPath: string,
    sourceOf: (node: HierarchyNode) => RepackSource | Promise<RepackSource>,
  ): Promise<RepackResult> {
    const order = [...this.hierarchy.nodes].sort((a, b) => a.offset - b.offset || a.recordOffset - b.recordOffset);
    const updates = new Map<string, NodeUpdate>();
    let crc = 0;
    let position = 0;
    let originalTotal = 0;
    let newTotal = 0;
    const out = await open(outPath, 'w');
    try {
      for (const node of order) {
        const source = await sourceOf(node);
        let bytes: Uint8Array;
        let pointCount: number;
        if (source.kind === 'original') {
          pointCount = node.pointCount;
          bytes = pointCount === 0 ? EMPTY : await this.#readRange(node.offset, node.size, node.name);
        } else {
          pointCount = source.pointCount;
          bytes = pointCount === 0 ? EMPTY : source.compressed;
        }
        updates.set(node.name, { pointCount, offset: position, size: bytes.length });
        if (bytes.length > 0) {
          await writeAll(out, bytes, position);
          crc = crc32(bytes, crc);
          position += bytes.length;
        }
        originalTotal += node.pointCount;
        newTotal += pointCount;
      }
    } finally {
      await out.close();
    }
    const hierarchy = rewriteHierarchy(this.hierarchyBytes, this.hierarchy, updates);
    const delta = newTotal - originalTotal;
    const metadataText = delta === 0 ? this.metadataText : replaceTopLevelPoints(this.metadataText, this.metadata.points + delta);
    return { octreePath: outPath, octreeSize: position, octreeCrc32: crc, hierarchy, metadataText };
  }

  #byName(): Map<string, HierarchyNode> {
    this.#nodesByName ??= new Map(this.hierarchy.nodes.map((n) => [n.name, n]));
    return this.#nodesByName;
  }

  /** octree.bin の範囲を読む。範囲が octree.bin を超えれば POTREE_NODE。 */
  async #readRange(offset: number, size: number, name: string): Promise<Buffer> {
    if (offset + size > this.#octreeSize) throw new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: '', node: name });
    const buf = Buffer.alloc(size);
    if (size === 0) return buf;
    const handle = this.#handle;
    if (handle === null) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: 'PotreeCloud は閉じている' });
    let done = 0;
    while (done < size) {
      const { bytesRead } = await handle.read(buf, done, size - done, offset + done);
      if (bytesRead === 0) throw new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: '', node: name });
      done += bytesRead;
    }
    return buf;
  }

  /** 開いている記述子を閉じる。 */
  async close(): Promise<void> {
    const handle = this.#handle;
    this.#handle = null;
    await handle?.close();
  }
}

const EMPTY = new Uint8Array(0);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function vec3(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const [a, b, c] = value as unknown[];
  if (typeof a !== 'number' || typeof b !== 'number' || typeof c !== 'number') return null;
  return [a, b, c];
}

async function writeAll(handle: FileHandle, bytes: Uint8Array, position: number): Promise<void> {
  let done = 0;
  while (done < bytes.length) {
    const { bytesWritten } = await handle.write(bytes, done, bytes.length - done, position + done);
    done += bytesWritten;
  }
}
