// 画像とマスクを運ぶ本文の枠の形(詳細設計 §15.2.1)。印 SVF1・見出しの長さ(u32 LE)・見出し(UTF-8 の JSON)・塊の連なり。
// 見出しの blobs は塊ごとの {offset, length}(塊の連なりの先頭から)で、重ならず隙間なく並び、本文の終わりで尽きる。
// 読みは例外を外へ出さず、印・長さ・並びが合わなければ形の不正を返す。塊は本文の部分の見方(写さない)で返す。

export const FRAMES_CONTENT_TYPE = 'application/x-sv-frames';
const MAGIC = [0x53, 0x56, 0x46, 0x31] as const; // 'SVF1'
const PREFIX = 8;

export interface FrameBlob {
  readonly offset: number;
  readonly length: number;
}

export type FramesRead =
  | { readonly ok: true; readonly header: Readonly<Record<string, unknown>>; readonly blobs: readonly Uint8Array[] }
  | { readonly ok: false };

const BAD: FramesRead = { ok: false };

/** 見出しに blobs を足して枠を組み立てる。header の blobs は上書きする。 */
export function buildFrames(header: Readonly<Record<string, unknown>>, blobs: readonly Uint8Array[]): Uint8Array {
  let offset = 0;
  const entries: FrameBlob[] = blobs.map((b) => {
    const e = { offset, length: b.byteLength };
    offset += b.byteLength;
    return e;
  });
  const head = Buffer.from(JSON.stringify({ ...header, blobs: entries }), 'utf8');
  const out = new Uint8Array(PREFIX + head.byteLength + offset);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, head.byteLength, true);
  out.set(head, PREFIX);
  let at = PREFIX + head.byteLength;
  for (const b of blobs) {
    out.set(b, at);
    at += b.byteLength;
  }
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** 枠を読む。見出しの長さが残りを超えるときは、その長さのバッファを確保せずに不正とする。 */
export function readFrames(body: Uint8Array): FramesRead {
  if (body.byteLength < PREFIX) return BAD;
  for (let i = 0; i < MAGIC.length; i++) if (body[i] !== MAGIC[i]) return BAD;
  const headLength = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(4, true);
  if (headLength === 0 || headLength > body.byteLength - PREFIX) return BAD;
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(PREFIX, PREFIX + headLength)));
  } catch {
    return BAD;
  }
  if (!isRecord(header)) return BAD;
  const entries = header['blobs'];
  if (!Array.isArray(entries)) return BAD;
  const start = PREFIX + headLength;
  const rest = body.byteLength - start;
  const blobs: Uint8Array[] = [];
  let cursor = 0;
  for (const e of entries) {
    if (!isRecord(e) || Object.keys(e).length !== 2) return BAD;
    const { offset, length } = e;
    // 重なり・隙間・終わりの超えを 1 つの比べで弾く(offset は前の塊の終わりと一致しなければならない)。
    if (!isCount(offset) || !isCount(length) || offset !== cursor || length > rest - cursor) return BAD;
    blobs.push(body.subarray(start + offset, start + offset + length));
    cursor += length;
  }
  if (cursor !== rest) return BAD;
  return { ok: true, header, blobs };
}
