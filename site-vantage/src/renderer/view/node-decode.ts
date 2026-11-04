// ノードの復号の純関数(詳細設計 §2.4・§5.6)と worker の取り決め。BROTLI の位置 16 バイト・色 8 バイトの Morton だけを読み、他の属性は読み飛ばす。
// 語の読み方は bundle-editor/packages/core/src/potree/morton.ts の readWord と同じ(1 語 = u64 little-endian、上位 16 ビットは捨てる)。
// 上位を足す条件は MM の decodeMortonPosition と同じ(mc1・mc2 がどちらも 0 なら足さない)。
// 法線(詳細設計 §12.12.1)は normal_oct16(八面体の 2 バイト。Potree の NORMAL_OCT16 と同じ符号化)か normal(float × 3)を点の順のまま読み、Int8 × 127 で返す。
import { readHierarchyChunk, type HierarchyChunk } from '../../shared/potree-hierarchy.ts';

export const POSITION_BYTES = 16;
export const COLOR_BYTES = 8;

export interface PointAttribute {
  readonly name: string;
  readonly size: number;
}

export interface NodeDecodeInput {
  readonly points: number;
  /** 解凍済みのノード全体(attributes の順の属性の連続配置)。 */
  readonly bytes: Uint8Array;
  /** 長さ points。0 が可視。部分可視でなければ null。 */
  readonly mask: Uint8Array | null;
  readonly attributes: readonly PointAttribute[];
  readonly scale: readonly [number, number, number];
  readonly offset: readonly [number, number, number];
  /** ノードの箱の最小の角。 */
  readonly origin: readonly [number, number, number];
  readonly colorDivisor: number;
  /** 偽なら色を作らない(体積の計算。詳細設計 §11.1)。colors は長さ 0 になる。位置の計算は変えない。 */
  readonly colors?: boolean;
  /** 真なら法線の属性を読んで normals を返す(表示のノードだけ。詳細設計 §12.12.1)。 */
  readonly normals?: boolean;
}

export interface DecodedNode {
  /** マスクの後の点数。 */
  readonly points: number;
  /** x, y, z の繰り返し(ノードの箱の最小の角からの相対)。 */
  readonly positions: Float32Array;
  /** r, g, b の繰り返し(0〜255)。 */
  readonly colors: Uint8Array;
  /**
   * マスクで点を落としたときの残した点の元の番号(昇順。詳細設計 §15.1.4)。落とさなければ null(点の並びの番号が元の番号)。
   * ラベルの色の置き換え(§15.10.3)と写し(§15.7.1)が使う。復号の前の値を作る試験の偽が持たなくてよいよう省けるものとし、無ければ null とみなす。
   */
  readonly indices?: Uint32Array | null;
  /** x, y, z の繰り返し(データセット座標の向き、成分 × 127)。法線を求めない・属性が無ければ null。(0, 0, 0) は法線なし。 */
  readonly normals?: Int8Array | null;
}

/** 属性の 1 点の実サイズ(BROTLI は position 16・rgb 8・他は size)。 */
export function attributeBytes(a: PointAttribute): number {
  const name = a.name.toLowerCase();
  return name === 'position' ? POSITION_BYTES : name === 'rgb' ? COLOR_BYTES : a.size;
}

/** 1 点の実サイズの和。 */
export function pointBytes(attributes: readonly PointAttribute[]): number {
  return attributes.reduce((sum, a) => sum + attributeBytes(a), 0);
}

/**
 * 24 ビットの morton の 1 バイト(バイトの位置 j = 0・1・2)から、3 つの値の 8 ビットずつの寄与を引く表。
 * 値は a | b << 8 | c << 16(a は morton のビット 3i、b は 3i + 1、c は 3i + 2 から来るもの)。
 */
const GATHER = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const;
GATHER.forEach((table, j) => {
  for (let v = 0; v < 256; v++) {
    let packed = 0;
    for (let k = 0; k < 8; k++) {
      if (((v >>> k) & 1) === 0) continue;
      const bit = 8 * j + k;
      packed |= 1 << (8 * (bit % 3) + Math.floor(bit / 3));
    }
    table[v] = packed;
  }
});

function deinterleave24(m: number): number {
  return GATHER[0][m & 0xff]! | GATHER[1][(m >>> 8) & 0xff]! | GATHER[2][(m >>> 16) & 0xff]!;
}

/** buf の offset の 1 語を読み、3 つの 16 ビットの値に戻して out の outOffset から書く。 */
function readWord(buf: Uint8Array, offset: number, out: Uint32Array, outOffset: number): void {
  const low32 = (buf[offset]! | (buf[offset + 1]! << 8) | (buf[offset + 2]! << 16) | (buf[offset + 3]! << 24)) >>> 0;
  const high16 = buf[offset + 4]! | (buf[offset + 5]! << 8);
  const lo = deinterleave24(low32 & 0xffffff);
  const hi = deinterleave24(((low32 >>> 24) | (high16 << 8)) >>> 0);
  out[outOffset] = (lo & 0xff) | ((hi & 0xff) << 8);
  out[outOffset + 1] = ((lo >>> 8) & 0xff) | (hi & 0xff00);
  out[outOffset + 2] = ((lo >>> 16) & 0xff) | ((hi >>> 8) & 0xff00);
}

/** 法線の 1 成分の量子化の倍率。 */
export const NORMAL_SCALE = 127;

/** 八面体の 2 バイト(u, v)を長さ 1 の法線へ戻す(Potree の NORMAL_OCT16 の復号の考え方。sgn は 0 を正とする)。 */
export function decodeOct16(u: number, v: number): [number, number, number] {
  let x = (u / 255) * 2 - 1;
  let y = (v / 255) * 2 - 1;
  const z = 1 - Math.abs(x) - Math.abs(y);
  if (z < 0) {
    const ox = x;
    x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1);
    y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1);
  }
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

/** 法線の属性の位置と形(normal_oct16 を優先)。無ければ null。 */
function findNormal(attributes: readonly PointAttribute[], points: number): { readonly at: number; readonly oct: boolean } | null {
  let at = 0;
  let float: number | null = null;
  for (const a of attributes) {
    const name = a.name.toLowerCase();
    if (name === 'normal_oct16' && a.size === 2) return { at, oct: true };
    if ((name === 'normal' || name === 'normals') && a.size === 12 && float === null) float = at;
    at += attributeBytes(a) * points;
  }
  return float === null ? null : { at: float, oct: false };
}

/** 1 点の法線を out の o から書く(量子化して丸める)。 */
function writeNormal(bytes: Uint8Array, view: DataView, normal: { readonly at: number; readonly oct: boolean }, i: number, out: Int8Array, o: number): void {
  let n: readonly number[];
  if (normal.oct) {
    n = decodeOct16(bytes[normal.at + i * 2]!, bytes[normal.at + i * 2 + 1]!);
  } else {
    const p = normal.at + i * 12;
    const x = view.getFloat32(p, true);
    const y = view.getFloat32(p + 4, true);
    const z = view.getFloat32(p + 8, true);
    const l = Math.hypot(x, y, z);
    if (!Number.isFinite(l) || l === 0) return;
    n = [x / l, y / l, z / l];
  }
  out[o] = Math.round(n[0]! * NORMAL_SCALE);
  out[o + 1] = Math.round(n[1]! * NORMAL_SCALE);
  out[o + 2] = Math.round(n[2]! * NORMAL_SCALE);
}

/** 長さが契約に合わなければ例外(呼び手が invalid として扱い、その点は描かない。REQ-12)。 */
export function decodeNode(input: NodeDecodeInput): DecodedNode {
  const { points, bytes, mask, attributes, scale, offset, origin, colorDivisor } = input;
  const withColors = input.colors !== false;
  if (!Number.isInteger(points) || points < 0) throw new Error('points');
  if (bytes.byteLength !== points * pointBytes(attributes)) throw new Error('bytes');
  if (mask !== null && mask.byteLength !== points) throw new Error('mask');
  let positionAt = -1;
  let rgbAt = -1;
  let at = 0;
  for (const a of attributes) {
    const name = a.name.toLowerCase();
    if (name === 'position') positionAt = at;
    else if (name === 'rgb') rgbAt = at;
    at += attributeBytes(a) * points;
  }
  if (positionAt < 0) throw new Error('position');
  if (rgbAt < 0) throw new Error('rgb');

  let visible = points;
  if (mask !== null) {
    visible = 0;
    for (let i = 0; i < points; i++) if (mask[i] === 0) visible++;
  }
  const positions = new Float32Array(visible * 3);
  const colors = new Uint8Array(withColors ? visible * 3 : 0);
  const indices = mask === null ? null : new Uint32Array(visible);
  const normal = input.normals === true ? findNormal(attributes, points) : null;
  const normals = normal === null ? null : new Int8Array(visible * 3);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = new Uint32Array(6);
  let out = 0;
  for (let i = 0; i < points; i++) {
    if (mask !== null && mask[i] !== 0) continue;
    if (indices !== null) indices[out] = i;
    const p = positionAt + i * POSITION_BYTES;
    // mc1 はバイト 0〜3、mc2 はバイト 12〜15。どちらも 0 なら mc0 が立っていても上位 16 ビットは 0 とする。
    const hasUpper = (bytes[p]! | bytes[p + 1]! | bytes[p + 2]! | bytes[p + 3]! | bytes[p + 12]! | bytes[p + 13]! | bytes[p + 14]! | bytes[p + 15]!) !== 0;
    if (hasUpper) readWord(bytes, p, word, 0);
    else word.fill(0, 0, 3);
    readWord(bytes, p + 8, word, 3);
    // 整数は符号なし 32 ビット。倍精度のまま計算し、Float32 へ入れるときに 1 回だけ丸める(§5.6)。
    positions[out * 3] = (word[0]! * 65536 + word[3]!) * scale[0] + offset[0] - origin[0];
    positions[out * 3 + 1] = (word[1]! * 65536 + word[4]!) * scale[1] + offset[1] - origin[1];
    positions[out * 3 + 2] = (word[2]! * 65536 + word[5]!) * scale[2] + offset[2] - origin[2];
    if (normals !== null) writeNormal(bytes, view, normal!, i, normals, out * 3);
    if (!withColors) {
      out++;
      continue;
    }
    readWord(bytes, rgbAt + i * COLOR_BYTES, word, 0);
    colors[out * 3] = Math.min(255, Math.floor(word[0]! / colorDivisor));
    colors[out * 3 + 1] = Math.min(255, Math.floor(word[1]! / colorDivisor));
    colors[out * 3 + 2] = Math.min(255, Math.floor(word[2]! / colorDivisor));
    out++;
  }
  return { points: visible, positions, colors, indices, normals };
}

/** worker との取り決め。 */
export type WorkerTask =
  | { readonly type: 'decode'; readonly input: NodeDecodeInput }
  | { readonly type: 'hierarchy'; readonly bytes: Uint8Array; readonly rootName: string; readonly visibility: boolean };

export interface WorkerRequest {
  readonly id: number;
  /** サイトの世代(古ければ処理を始めない。機能設計 §4.7)。 */
  readonly generation: number;
  readonly task: WorkerTask;
}

/** サイトの世代が進んだことを worker へ知らせる。 */
export interface WorkerGeneration {
  readonly setGeneration: number;
}

export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly value: DecodedNode | HierarchyChunk }
  | { readonly id: number; readonly ok: false; readonly stale?: true };

/** 1 要求を処理して応答と転送するバッファを返す(worker の入口はこれを呼ぶだけ)。 */
export function handleWorkerRequest(request: WorkerRequest, currentGeneration: number): { readonly response: WorkerResponse; readonly transfer: ArrayBuffer[] } {
  if (request.generation < currentGeneration) return { response: { id: request.id, ok: false, stale: true }, transfer: [] };
  try {
    const { id, task } = request;
    if (task.type === 'hierarchy') return { response: { id, ok: true, value: readHierarchyChunk(task.bytes, task.rootName, task.visibility) }, transfer: [] };
    const node = decodeNode(task.input);
    const transfer = [node.positions.buffer as ArrayBuffer, node.colors.buffer as ArrayBuffer];
    if (node.indices != null) transfer.push(node.indices.buffer as ArrayBuffer);
    if (node.normals != null) transfer.push(node.normals.buffer as ArrayBuffer);
    return { response: { id, ok: true, value: node }, transfer };
  } catch {
    return { response: { id: request.id, ok: false }, transfer: [] };
  }
}
