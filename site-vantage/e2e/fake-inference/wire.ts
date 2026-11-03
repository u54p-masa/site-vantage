// 偽の推論の部品の口の形(詳細設計 §15.2.1・§15.2.3)。HMAC の正規の文字列と署名、本文の枠の形 SVF1、マスクの 1 ビットの格子。
// 製品のコード(src/main/ai/hmac.ts・frames.ts)を読み込まずに書き、本物との一致は試験ベクトル inference/tests/vectors/hmac.json と
// e2e/fake-inference.spec.ts の自己試験で確かめる(片側だけの思い違いを互いの試験で見つけるため)。
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const FRAMES_CONTENT_TYPE = 'application/x-sv-frames';
export const JSON_TYPE = 'application/json';
const MAGIC = Buffer.from('SVF1', 'ascii');
const PREFIX = 8;
const SIGNATURE_RE = /^[0-9a-f]{64}$/;

export const sha256Hex = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex');

/** 要求の正規の文字列(7 つを改行でつなぎ、末尾に改行を付けない)。 */
export function requestCanonical(method: string, path: string, host: string, time: string, nonce: string, bodySha: string): Buffer {
  return Buffer.from(['SV1-REQ', method, path, host, time, nonce, bodySha].join('\n'), 'utf8');
}

/** 応答の正規の文字列(状態のコードは 3 桁の 10 進)。 */
export function responseCanonical(nonce: string, status: number, bodySha: string): Buffer {
  return Buffer.from(['SV1-RES', nonce, String(status).padStart(3, '0'), bodySha].join('\n'), 'utf8');
}

export const sign = (key: Uint8Array, canonical: Uint8Array): string => createHmac('sha256', key).update(canonical).digest('hex');

/** 16 進の形と長さが違えば比べる前に不一致。合うものだけを時間の一定な比較で照合する。 */
export function signatureMatches(key: Uint8Array, canonical: Uint8Array, signature: unknown): boolean {
  if (typeof signature !== 'string' || !SIGNATURE_RE.test(signature)) return false;
  return timingSafeEqual(Buffer.from(sign(key, canonical), 'hex'), Buffer.from(signature, 'hex'));
}

/** 見出しに blobs を足して枠を組み立てる。 */
export function buildFrames(header: Readonly<Record<string, unknown>>, blobs: readonly Uint8Array[]): Buffer {
  let offset = 0;
  const entries = blobs.map((b) => {
    const e = { offset, length: b.byteLength };
    offset += b.byteLength;
    return e;
  });
  const head = Buffer.from(JSON.stringify({ ...header, blobs: entries }), 'utf8');
  const prefix = Buffer.alloc(PREFIX);
  MAGIC.copy(prefix, 0);
  prefix.writeUInt32LE(head.byteLength, 4);
  return Buffer.concat([prefix, head, ...blobs]);
}

export type FramesRead = { readonly ok: true; readonly header: Record<string, unknown>; readonly blobs: Buffer[] } | { readonly ok: false };

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** 枠を読む。印・長さ・並びが合わなければ ok: false。 */
export function readFrames(body: Buffer): FramesRead {
  if (body.byteLength < PREFIX || !body.subarray(0, 4).equals(MAGIC)) return { ok: false };
  const headLength = body.readUInt32LE(4);
  if (headLength === 0 || headLength > body.byteLength - PREFIX) return { ok: false };
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(PREFIX, PREFIX + headLength)));
  } catch {
    return { ok: false };
  }
  if (typeof header !== 'object' || header === null || Array.isArray(header)) return { ok: false };
  const h = header as Record<string, unknown>;
  const entries = h['blobs'];
  if (!Array.isArray(entries)) return { ok: false };
  const data = body.subarray(PREFIX + headLength);
  const blobs: Buffer[] = [];
  let expected = 0;
  for (const e of entries as unknown[]) {
    if (typeof e !== 'object' || e === null || Array.isArray(e)) return { ok: false };
    const keys = Object.keys(e);
    const { offset, length } = e as Record<string, unknown>;
    if (keys.length !== 2 || !isIndex(offset) || !isIndex(length) || offset !== expected || offset + length > data.byteLength) return { ok: false };
    blobs.push(data.subarray(offset, offset + length));
    expected = offset + length;
  }
  if (expected !== data.byteLength) return { ok: false };
  return { ok: true, header: h, blobs };
}

/** 真偽の格子(行優先)を 1 ビットの格子(上位ビットが先・1 が物)にする。 */
export function packMask(mask: Uint8Array): Buffer {
  const out = Buffer.alloc(Math.ceil(mask.byteLength / 8));
  for (let i = 0; i < mask.byteLength; i++) if (mask[i] !== 0) out[i >> 3] = (out[i >> 3] ?? 0) | (0x80 >> (i & 7));
  return out;
}
