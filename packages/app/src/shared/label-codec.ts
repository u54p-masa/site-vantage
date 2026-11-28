// ラベルの点の指しのファイル points.svl の符号化と復号(詳細設計 §15.8.2)。符号化と復号はこの 1 か所に置く。
// 圧縮は deflate-raw。renderer は CompressionStream・DecompressionStream(streamZip)、main は zlib の同じ形式(label-repository.ts の zlibZip)を渡す。
// 見出し: 印 'SVL1'・データセットの数(u32 LE)。データセットごと: ID(u32 LE)・ノードの数(u32 LE)。
// ノードごと: 名前の長さ(u8、1〜32)・名前(ASCII の r と 0〜7)・点数(u32 LE)・本体の長さ(u32 LE)・本体(昇順の番号の差の LEB128 を deflate-raw したもの)。
import { AI_LIMITS } from './ai-api.ts';

/** 1 ノードの点の指し(元の番号の昇順)。 */
export interface LabelNodePoints {
  readonly name: string;
  readonly indices: Uint32Array;
}

/** 1 データセットの点の指し(ノードの名前の昇順)。 */
export interface LabelDatasetPoints {
  readonly dataset: number;
  readonly nodes: readonly LabelNodePoints[];
}

/** 点の指し(データセットの ID の昇順)。 */
export type LabelPoints = readonly LabelDatasetPoints[];

/** deflate-raw の圧縮と展開。inflate は展開の後が maxBytes を超える・形が壊れているとき null(例外を出さない)。 */
export interface LabelZip {
  deflate(data: Uint8Array): Promise<Uint8Array>;
  inflate(data: Uint8Array, maxBytes: number): Promise<Uint8Array | null>;
}

export type LabelDecodeResult = { readonly ok: true; readonly points: LabelPoints; readonly pointCount: number } | { readonly ok: false };

export const SVL_MAGIC = 'SVL1';
const MAGIC_BYTES = [0x53, 0x56, 0x4c, 0x31] as const;
const NAME_MAX = 32;
const NODE_NAME = /^r[0-7]{0,31}$/;
/** u32 の番号の LEB128 の最長(5 バイト)。 */
const LEB_MAX_BYTES = 5;
const U32_MAX = 0xffff_ffff;

export const isLabelNodeName = (name: string): boolean => NODE_NAME.test(name);

/** ファイルの大きさの上限(128 MiB)を超えないか。labels:save と読みの前に見る。 */
export const isLabelFileSize = (bytes: number): boolean => Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= AI_LIMITS.labelFileBytesMax;

/** 点数の合計。 */
export function countLabelPoints(points: LabelPoints): number {
  let n = 0;
  for (const d of points) for (const node of d.nodes) n += node.indices.length;
  return n;
}

const isU32 = (v: number): boolean => Number.isInteger(v) && v >= 0 && v <= U32_MAX;

/** 昇順の番号の差を LEB128 にする(先頭は番号そのもの)。 */
function encodeDeltas(indices: Uint32Array): Uint8Array {
  const out = new Uint8Array(indices.length * LEB_MAX_BYTES);
  let at = 0;
  let prev = 0;
  for (let i = 0; i < indices.length; i++) {
    const value = indices[i]!;
    if (i > 0 && value <= prev) throw new RangeError('label indices must be strictly ascending');
    // 32 ビットを超える演算を避けるため、ビット演算でなく割り算で 7 ビットずつ取る。
    let delta = i === 0 ? value : value - prev;
    while (delta >= 0x80) {
      out[at++] = (delta % 0x80) | 0x80;
      delta = Math.floor(delta / 0x80);
    }
    out[at++] = delta;
    prev = value;
  }
  return out.subarray(0, at);
}

/** LEB128 の差の列を count 個の番号へ戻す。形が崩れていれば null。 */
function decodeDeltas(body: Uint8Array, count: number): Uint32Array | null {
  const out = new Uint32Array(count);
  let at = 0;
  let prev = 0;
  for (let i = 0; i < count; i++) {
    let value = 0;
    let scale = 1;
    let bytes = 0;
    for (;;) {
      if (at >= body.length || bytes >= LEB_MAX_BYTES) return null;
      const b = body[at++]!;
      value += (b & 0x7f) * scale;
      scale *= 0x80;
      bytes++;
      if ((b & 0x80) === 0) break;
    }
    const index = i === 0 ? value : prev + value;
    // 2 つ目からの差 0 は重複、u32 を超えるものは形の誤り。
    if ((i > 0 && value === 0) || index > U32_MAX) return null;
    out[i] = index;
    prev = index;
  }
  return at === body.length ? out : null;
}

/**
 * 点の指しを points.svl のバイト列にする。番号が昇順でない・名前の形が違う・点数が上限を超えるときは RangeError(呼び手の誤り)。
 * 並びは受けたまま書く(並べるのは worker の結果の側。§15.7.3)。
 */
export async function encodeLabelPoints(points: LabelPoints, zip: LabelZip): Promise<Uint8Array> {
  if (countLabelPoints(points) > AI_LIMITS.labelPointsMax) throw new RangeError('too many label points');
  const parts: Uint8Array[] = [];
  const head = new Uint8Array(8);
  head.set(MAGIC_BYTES, 0);
  new DataView(head.buffer).setUint32(4, points.length, true);
  parts.push(head);
  for (const d of points) {
    if (!isU32(d.dataset)) throw new RangeError('dataset id must be u32');
    const dh = new Uint8Array(8);
    const dv = new DataView(dh.buffer);
    dv.setUint32(0, d.dataset, true);
    dv.setUint32(4, d.nodes.length, true);
    parts.push(dh);
    for (const node of d.nodes) {
      if (!isLabelNodeName(node.name)) throw new RangeError('invalid node name');
      const body = await zip.deflate(encodeDeltas(node.indices));
      const nh = new Uint8Array(1 + node.name.length + 8);
      nh[0] = node.name.length;
      for (let i = 0; i < node.name.length; i++) nh[1 + i] = node.name.charCodeAt(i);
      const nv = new DataView(nh.buffer);
      nv.setUint32(1 + node.name.length, node.indices.length, true);
      nv.setUint32(5 + node.name.length, body.length, true);
      parts.push(nh, body);
    }
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * points.svl を読む。印・長さ・名前の形・番号が昇順で重複しないこと・点数の上限・点数の合計(expectedCount が数のとき)を確かめ、
 * 外れたら { ok: false }(記録を読めない)。例外を外へ出さない。
 */
export async function decodeLabelPoints(bytes: Uint8Array, zip: LabelZip, expectedCount: number | null): Promise<LabelDecodeResult> {
  const fail = { ok: false } as const;
  try {
    if (!isLabelFileSize(bytes.length) || bytes.length < 8) return fail;
    for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC_BYTES[i]) return fail;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 4;
    const need = (n: number): boolean => at + n <= bytes.length;
    const datasetCount = view.getUint32(at, true);
    at += 4;
    const datasets: LabelDatasetPoints[] = [];
    let total = 0;
    for (let d = 0; d < datasetCount; d++) {
      if (!need(8)) return fail;
      const dataset = view.getUint32(at, true);
      const nodeCount = view.getUint32(at + 4, true);
      at += 8;
      const nodes: LabelNodePoints[] = [];
      for (let k = 0; k < nodeCount; k++) {
        if (!need(1)) return fail;
        const nameLength = bytes[at]!;
        at += 1;
        if (nameLength < 1 || nameLength > NAME_MAX || !need(nameLength + 8)) return fail;
        let name = '';
        for (let i = 0; i < nameLength; i++) name += String.fromCharCode(bytes[at + i]!);
        at += nameLength;
        if (!isLabelNodeName(name)) return fail;
        const count = view.getUint32(at, true);
        const bodyLength = view.getUint32(at + 4, true);
        at += 8;
        total += count;
        // 展開の前に点数の上限を見る(大きな点数を名乗るファイルで展開しない)。
        if (total > AI_LIMITS.labelPointsMax || !need(bodyLength)) return fail;
        const raw = await zip.inflate(bytes.subarray(at, at + bodyLength), count * LEB_MAX_BYTES);
        at += bodyLength;
        if (raw === null) return fail;
        const indices = decodeDeltas(raw, count);
        if (indices === null) return fail;
        nodes.push({ name, indices });
      }
      datasets.push({ dataset, nodes });
    }
    if (at !== bytes.length) return fail;
    if (expectedCount !== null && total !== expectedCount) return fail;
    return { ok: true, points: datasets, pointCount: total };
  } catch {
    return fail;
  }
}

async function readAll(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function streamOf(data: Uint8Array): ReadableStream<BufferSource> {
  return new ReadableStream<BufferSource>({
    start(controller) {
      // SharedArrayBuffer の上の配列は BufferSource にならないので写す。
      controller.enqueue(data.buffer instanceof ArrayBuffer ? (data as Uint8Array<ArrayBuffer>) : new Uint8Array(data));
      controller.close();
    },
  });
}

/** renderer の圧縮(CompressionStream・DecompressionStream の deflate-raw)。 */
export const streamZip: LabelZip = {
  async deflate(data) {
    const out = await readAll(streamOf(data).pipeThrough(new CompressionStream('deflate-raw')), Number.POSITIVE_INFINITY);
    return out ?? new Uint8Array(0);
  },
  async inflate(data, maxBytes) {
    try {
      return await readAll(streamOf(data).pipeThrough(new DecompressionStream('deflate-raw')), maxBytes);
    } catch {
      return null;
    }
  },
};
