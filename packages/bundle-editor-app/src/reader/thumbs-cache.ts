// マスクのサムネイルのキャッシュ `.thumbs.bin`(機能設計 §2.33.5・詳細設計 §2.33)。作りは `.overlap.bin` と同じ。読めないファイルは投げずに空を返す(呼び手は作り直す)。
import { crc32 } from 'node:zlib';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { ThumbEntry } from '../shared/protocol.ts';
import type { OverlapSourceId } from './overlap-cache.ts';

const MAGIC = Buffer.from('BETHUMB\n', 'latin1');
export const THUMBS_CACHE_VERSION = 1;

/** プロジェクトファイルのパス → キャッシュのパス。 */
export function thumbsCachePath(projectPath: string): string {
  return projectPath.endsWith('.mask.json') ? `${projectPath.slice(0, -'.mask.json'.length)}.thumbs.bin` : `${projectPath}.thumbs.bin`;
}

export function encodeThumbsCache(source: OverlapSourceId, entries: readonly ThumbEntry[]): Buffer {
  const bodies = entries.map((e) => Buffer.from(e.bytes.buffer, e.bytes.byteOffset, e.bytes.byteLength));
  const header = Buffer.from(
    JSON.stringify({
      version: THUMBS_CACHE_VERSION,
      source: { fileName: source.fileName, size: source.size, serial: source.serial },
      entries: entries.map((e, i) => ({ id: e.id, key: e.key, bytes: bodies[i]!.length, crc32: crc32(bodies[i]!) })),
    }),
    'utf8',
  );
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length, 0);
  return Buffer.concat([MAGIC, length, header, ...bodies]);
}

interface Header {
  readonly version: number;
  readonly source: OverlapSourceId;
  readonly entries: readonly { readonly id: string; readonly key: string; readonly bytes: number; readonly crc32: number }[];
}

/** 読む。印・版・識別が合わない、壊れているなら null。 */
export function decodeThumbsCache(bytes: Uint8Array, source: OverlapSourceId): ThumbEntry[] | null {
  try {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (buffer.length < MAGIC.length + 4 || !buffer.subarray(0, MAGIC.length).equals(MAGIC)) return null;
    let at = MAGIC.length + 4 + buffer.readUInt32LE(MAGIC.length);
    const header = JSON.parse(buffer.subarray(MAGIC.length + 4, at).toString('utf8')) as Header;
    if (header.version !== THUMBS_CACHE_VERSION) return null;
    const s = header.source;
    if (s.fileName !== source.fileName || s.size !== source.size || s.serial !== source.serial) return null;
    const entries: ThumbEntry[] = [];
    for (const e of header.entries) {
      const body = buffer.subarray(at, at + e.bytes);
      at += e.bytes;
      if (typeof e.id !== 'string' || typeof e.key !== 'string' || body.length !== e.bytes || crc32(body) !== e.crc32) return null;
      entries.push({ id: e.id, key: e.key, bytes: new Uint8Array(body) });
    }
    return at === buffer.length ? entries : null;
  } catch {
    return null;
  }
}

/** 隣の .thumbs.bin を読む(無い・読めない・合わないなら空)。 */
export async function readThumbsCache(projectPath: string, source: OverlapSourceId): Promise<ThumbEntry[]> {
  try {
    return decodeThumbsCache(await readFile(thumbsCachePath(projectPath)), source) ?? [];
  } catch {
    return [];
  }
}

/** 隣の .thumbs.bin へ書く(一時ファイルへ書いてから名前を替える)。 */
export async function writeThumbsCache(projectPath: string, source: OverlapSourceId, entries: readonly ThumbEntry[]): Promise<void> {
  const path = thumbsCachePath(projectPath);
  const temp = `${path}.tmp`;
  try {
    await writeFile(temp, encodeThumbsCache(source, entries));
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}
