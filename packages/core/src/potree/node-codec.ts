// ノードの解凍後の中身と点の相互変換(詳細設計 §2.4・§4.5)。中身は属性ごとの連続配置で、並びは attributes の順。
// 1 点の大きさは position 16・rgb 8・その他は size。整数のまま持ち、再符号化で丸めの誤差を生まない。
import { brotliCompressSync, brotliDecompressSync, constants as zlibConstants } from 'node:zlib';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import { COLOR_BYTES, decodeColor, decodePosition, encodeColor, encodePosition, POSITION_BYTES } from './morton.ts';

/** metadata.json の attributes の 1 つ(使うのは名前と size だけ)。 */
export interface PotreeAttribute {
  readonly name: string;
  readonly size: number;
}

/** 位置・色以外の属性(属性名と 点数 × size のバイト列)。 */
export interface OtherAttributeData {
  readonly name: string;
  readonly data: Buffer;
}

export interface DecodedNode {
  readonly pointCount: number;
  /** 整数座標(u32 の x, y, z の並び。長さ pointCount × 3)。 */
  readonly positions: Uint32Array;
  /** 色(u16 の r, g, b の並び。長さ pointCount × 3)。rgb の属性が無ければ null。 */
  readonly colors: Uint16Array | null;
  /** その他の属性(attributes の順)。 */
  readonly others: readonly OtherAttributeData[];
}

/** 属性 1 つの 1 点の大きさ(position 16・rgb 8・その他は size)。 */
export function attributeByteSize(attribute: PotreeAttribute): number {
  if (attribute.name === 'position') return POSITION_BYTES;
  if (attribute.name === 'rgb') return COLOR_BYTES;
  return attribute.size;
}

/** 1 点の大きさの合計。 */
export function pointByteSize(attributes: readonly PotreeAttribute[]): number {
  let total = 0;
  for (const a of attributes) total += attributeByteSize(a);
  return total;
}

/** 解凍後の中身を復号する。長さが pointCount × 1 点の大きさと違えば POTREE_NODE(params にノード名)。 */
export function decodeNode(
  raw: Uint8Array,
  attributes: readonly PotreeAttribute[],
  pointCount: number,
  nodeName: string,
): DecodedNode {
  if (raw.length !== pointCount * pointByteSize(attributes)) {
    throw new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: '', node: nodeName });
  }
  let positions = new Uint32Array(0);
  let colors: Uint16Array | null = null;
  const others: OtherAttributeData[] = [];
  let at = 0;
  for (const a of attributes) {
    const size = attributeByteSize(a);
    if (a.name === 'position') {
      positions = new Uint32Array(pointCount * 3);
      for (let i = 0; i < pointCount; i++) decodePosition(raw, at + i * POSITION_BYTES, positions, i * 3);
    } else if (a.name === 'rgb') {
      colors = new Uint16Array(pointCount * 3);
      for (let i = 0; i < pointCount; i++) decodeColor(raw, at + i * COLOR_BYTES, colors, i * 3);
    } else {
      others.push({ name: a.name, data: Buffer.from(raw.subarray(at, at + size * pointCount)) });
    }
    at += size * pointCount;
  }
  return { pointCount, positions, colors, others };
}

/** 点を解凍後の中身へ符号化する。 */
export function encodeNode(node: DecodedNode, attributes: readonly PotreeAttribute[]): Buffer {
  const n = node.pointCount;
  const out = Buffer.alloc(n * pointByteSize(attributes));
  let at = 0;
  for (const a of attributes) {
    const size = attributeByteSize(a);
    if (a.name === 'position') {
      requireLength('position', node.positions.length, n * 3);
      const p = node.positions;
      for (let i = 0; i < n; i++) encodePosition(out, at + i * POSITION_BYTES, p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
    } else if (a.name === 'rgb') {
      const c = node.colors;
      if (c === null) throw internal('rgb の色が無い');
      requireLength('rgb', c.length, n * 3);
      for (let i = 0; i < n; i++) encodeColor(out, at + i * COLOR_BYTES, c[i * 3]!, c[i * 3 + 1]!, c[i * 3 + 2]!);
    } else {
      const other = node.others.find((o) => o.name === a.name);
      if (other === undefined) throw internal(`属性 ${a.name} が無い`);
      requireLength(a.name, other.data.length, n * size);
      other.data.copy(out, at);
    }
    at += size * n;
  }
  return out;
}

/** Brotli で圧縮する(品質 11・入力の大きさの見込みを渡す)。 */
export function compressNode(raw: Uint8Array): Buffer {
  return brotliCompressSync(raw, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length,
    },
  });
}

/** Brotli を解凍する。解凍できなければ POTREE_NODE(params にノード名)。 */
export function decompressNode(compressed: Uint8Array, nodeName: string): Buffer {
  // 点 0 のノードは中身 0 バイト(詳細設計 §4.5)。空の入力は Brotli として読めないので先に返す。
  if (compressed.length === 0) return Buffer.alloc(0);
  try {
    return brotliDecompressSync(compressed);
  } catch (cause) {
    throw new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: '', node: nodeName }, { cause });
  }
}

/** 符号化に渡された点の長さの食い違い(呼び手の誤り)は INTERNAL。 */
function requireLength(name: string, actual: number, expected: number): void {
  if (actual !== expected) throw internal(`属性 ${name} の長さ ${actual} が ${expected} でない`);
}

function internal(message: string): BundleEditorError {
  return new BundleEditorError(ERROR_CODES.INTERNAL, { message: `encodeNode: ${message}` });
}
