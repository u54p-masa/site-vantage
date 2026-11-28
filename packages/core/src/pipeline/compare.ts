// 作り直したものと元の比較(詳細設計 §3.6 の location の形)。
// 元は正しい形式で、作り直した側は壊れていてもよい。箇所は元の配置で、最初に食い違ったバイト位置から決める。
import { open } from 'node:fs/promises';
import { NVR_ENTRY_COUNT, slotOf, type NvrFormat, type NvrTileType } from '../nvr/layout.ts';
import { NVR_FOOTER_SIZE, NVR_MAGIC } from '../nvr/nvr-archive.ts';
import { PlyCloud } from '../ply/ply-cloud.ts';

export type NvrMismatchLocation =
  | {
      readonly part: 'entry';
      readonly index: number;
      readonly type: NvrTileType;
      readonly level: number | null;
      readonly face: number | null;
      readonly row: number;
      readonly col: number;
    }
  | { readonly part: 'magic' | 'sizeTable' | 'footer' };

export type OctreeFileName = 'metadata.json' | 'hierarchy.bin' | 'octree.bin';

export type OctreeMismatchLocation =
  | { readonly node: string; readonly byteOffset: number }
  | { readonly file: OctreeFileName; readonly byteOffset: number };

export type PlyMismatchLocation =
  | { readonly part: 'header' | 'trailer'; readonly byteOffset: number }
  | { readonly part: 'vertex'; readonly vertex: number };

export interface CopiedMismatchLocation {
  /** 最初に食い違った解凍後のバイト位置。 */
  readonly byteOffset: number;
}

export type MismatchKind = 'nvr' | 'octree' | 'ply' | 'copied';

/** roundtrip の不一致 1 件(--json の mismatches[] の要素)。 */
export type Mismatch =
  | { readonly kind: 'nvr'; readonly entry: string; readonly location: NvrMismatchLocation }
  | { readonly kind: 'octree'; readonly entry: string; readonly location: OctreeMismatchLocation }
  | { readonly kind: 'ply'; readonly entry: string; readonly location: PlyMismatchLocation }
  | { readonly kind: 'copied'; readonly entry: string; readonly location: CopiedMismatchLocation };

/** 一度に比べる塊の大きさ(Buffer.compare で塊ごとに比べ、違う塊だけ 1 バイトずつ見る)。 */
const BLOCK_SIZE = 64 * 1024;
/** ファイルの比較で一度に読む大きさ。 */
const FILE_CHUNK_SIZE = 1024 * 1024;

function viewOf(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** 最初に食い違ったバイト位置。同一なら null。長さだけ違えば短い方の長さ。 */
export function firstDifference(a: Uint8Array, b: Uint8Array): number | null {
  const x = viewOf(a);
  const y = viewOf(b);
  const common = Math.min(x.length, y.length);
  for (let start = 0; start < common; start += BLOCK_SIZE) {
    const end = Math.min(start + BLOCK_SIZE, common);
    if (x.compare(y, start, end, start, end) === 0) continue;
    for (let i = start; i < end; i++) if (x[i] !== y[i]) return i;
  }
  return x.length === y.length ? null : common;
}

/** 2 つのファイルを前から読んで最初に食い違ったバイト位置を返す。同一なら null。 */
export async function firstDifferenceInFiles(pathA: string, pathB: string): Promise<number | null> {
  const fa = await open(pathA, 'r');
  try {
    const fb = await open(pathB, 'r');
    try {
      const bufA = Buffer.alloc(FILE_CHUNK_SIZE);
      const bufB = Buffer.alloc(FILE_CHUNK_SIZE);
      let position = 0;
      for (;;) {
        const [ra, rb] = await Promise.all([readFull(fa, bufA, position), readFull(fb, bufB, position)]);
        const diff = firstDifference(bufA.subarray(0, ra), bufB.subarray(0, rb));
        if (diff !== null) return position + diff;
        // 塊が同じで短ければ両方とも終わり(片方だけ終わったなら長さが違い、上で見つかる)。
        if (ra < FILE_CHUNK_SIZE) return null;
        position += ra;
      }
    } finally {
      await fb.close();
    }
  } finally {
    await fa.close();
  }
}

/** position から buffer が埋まるかファイルの終わりまで読む。読んだバイト数を返す。 */
async function readFull(file: Awaited<ReturnType<typeof open>>, buffer: Buffer, position: number): Promise<number> {
  let filled = 0;
  while (filled < buffer.length) {
    const { bytesRead } = await file.read(buffer, filled, buffer.length - filled, position + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return filled;
}

/** nvr の比較。元は正しい nvr。食い違いをエントリの位置か印・サイズ表・フッタで示す。一致なら null。 */
export function compareNvr(original: Uint8Array, rebuilt: Uint8Array, format: NvrFormat): NvrMismatchLocation | null {
  const diff = firstDifference(original, rebuilt);
  if (diff === null) return null;
  const view = viewOf(original);
  const footerOffset = view.length - NVR_FOOTER_SIZE;
  const count = NVR_ENTRY_COUNT[format];
  const tableOffset = footerOffset - count * 4;
  if (diff < NVR_MAGIC.length) return { part: 'magic' };
  if (diff >= footerOffset) return { part: 'footer' };
  if (diff >= tableOffset) return { part: 'sizeTable' };
  // 本体: 元のサイズ表でエントリの範囲をたどる。
  let end = NVR_MAGIC.length;
  for (let index = 0; index < count; index++) {
    end += view.readUInt32BE(tableOffset + index * 4);
    if (diff < end) return { part: 'entry', index, ...slotOf(format, index) };
  }
  // 元が正しい nvr なら本体はエントリで埋まるので来ない。
  throw new RangeError(`compareNvr: 元の nvr のサイズ表が本体と合わない(位置 ${diff})`);
}

/** 八分木のノードの解凍後の中身の比較。一致なら null。 */
export function compareNode(node: string, original: Uint8Array, rebuilt: Uint8Array): OctreeMismatchLocation | null {
  const byteOffset = firstDifference(original, rebuilt);
  return byteOffset === null ? null : { node, byteOffset };
}

/** 八分木のファイル(metadata.json・hierarchy.bin・octree.bin)の比較。一致なら null。 */
export function compareOctreeFile(
  file: OctreeFileName,
  original: Uint8Array,
  rebuilt: Uint8Array,
): OctreeMismatchLocation | null {
  const byteOffset = firstDifference(original, rebuilt);
  return byteOffset === null ? null : { file, byteOffset };
}

/**
 * PLY の比較(ヘッダ・頂点・後ろの要素)。元は正しい PLY。一致なら null。
 * 頂点の記録より前(ヘッダと頂点より前の要素)は header でファイルの先頭からの位置、頂点は番号、
 * 頂点より後ろは trailer で頂点の記録の終わりからの位置で示す。
 */
export function comparePly(original: Uint8Array, rebuilt: Uint8Array): PlyMismatchLocation | null {
  const diff = firstDifference(original, rebuilt);
  if (diff === null) return null;
  const view = viewOf(original);
  const cloud = PlyCloud.parse(view);
  const records = cloud.vertexRecords;
  const vertexStart = records.byteOffset - view.byteOffset;
  const vertexEnd = vertexStart + records.length;
  if (diff < vertexStart) return { part: 'header', byteOffset: diff };
  if (diff < vertexEnd) return { part: 'vertex', vertex: Math.floor((diff - vertexStart) / cloud.vertexRecordSize) };
  return { part: 'trailer', byteOffset: diff - vertexEnd };
}
