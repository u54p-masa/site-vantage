// 版と全階層のハッシュ(詳細設計 §8.2.3)。各要素を「有無の 1 バイト・長さの 8 バイト(リトルエンディアン)・中身」で区切って連ねた SHA-256。
// SHA-256 は crypto.subtle.digest で求め、メインのイベントループを止めない。
import type { Layer } from '../../shared/bridge-api.ts';

/** ファイルの大きさと ETag(HEAD か Range 0-0 の GET)。 */
export interface FileProbe {
  readonly size: number;
  readonly etag: string | null;
}

export interface VersionInput {
  readonly cloudMetadata: Uint8Array;
  readonly visibilityMetadata: Uint8Array | null;
  readonly cloudRoot: Uint8Array;
  readonly visibilityRoot: Uint8Array | null;
  readonly cloudHierarchy: FileProbe;
  readonly cloudOctree: FileProbe;
  /** 可視性が無ければ null。 */
  readonly visibilityHierarchy: FileProbe | null;
  readonly visibilityOctree: FileProbe | null;
}

const encoder = new TextEncoder();

function u64(value: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(value), true);
  return out;
}

/** 有無・長さ・中身の区切り。 */
function framed(parts: readonly (Uint8Array | null)[]): Uint8Array<ArrayBuffer> {
  const pieces: Uint8Array[] = [];
  for (const p of parts) {
    pieces.push(Uint8Array.of(p === null ? 0 : 1), u64(p?.byteLength ?? 0));
    if (p !== null) pieces.push(p);
  }
  const total = pieces.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of pieces) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
}

const probeParts = (p: FileProbe | null): (Uint8Array | null)[] => [p?.etag == null ? null : encoder.encode(p.etag), p === null ? null : u64(p.size)];

/** 版(16 進 64 桁)。 */
export function datasetVersion(input: VersionInput): Promise<string> {
  return sha256Hex(
    framed([
      input.cloudMetadata,
      input.visibilityMetadata,
      input.cloudRoot,
      input.visibilityRoot,
      ...probeParts(input.cloudHierarchy),
      ...probeParts(input.cloudOctree),
      ...probeParts(input.visibilityHierarchy),
      ...probeParts(input.visibilityOctree),
    ]),
  );
}

export interface DigestChunk {
  readonly layer: Layer;
  readonly offset: number;
  readonly size: number;
  readonly bytes: Uint8Array;
}

const LAYER_ORDER: Readonly<Record<Layer, number>> = { cloud: 0, visibility: 1 };

/** 全階層のハッシュ。塊を層・offset の順に並べ、各塊を層・offset・size・中身で区切って連ねる。 */
export function hierarchyDigest(chunks: readonly DigestChunk[]): Promise<string> {
  const sorted = [...chunks].sort((a, b) => LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer] || a.offset - b.offset);
  return sha256Hex(framed(sorted.flatMap((c) => [encoder.encode(c.layer), u64(c.offset), u64(c.size), c.bytes])));
}
