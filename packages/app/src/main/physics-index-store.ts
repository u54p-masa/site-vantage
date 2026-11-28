// 簡易物理の索引のキャッシュのファイル(詳細設計 §65.5.2・§65.5.3)。<userData>/model-physics/<インスタンス ID>/<サイトの鍵>.bin(サイトの鍵は volume-store.ts の siteKey)に、組ごとに最後に書いた索引だけを置く。
// ファイルは識別 SVPI・版・鍵の長さ・鍵の JSON(renderer の鍵に main が点群の版を足したもの)・4 バイト境界の詰め・本体。本体の並びは renderer の index-cache.ts が決め、ここは解かない。
// 本体は塊で読み書きする: open で先頭と鍵だけを照合して読みの控えを持ち、read で範囲を読む。書くときは beginPut で一時のファイル(.tmp)に先頭と鍵を書き、putChunk で順に足し、endPut で名前を替えて置き換える。
// 控えは読み・書きそれぞれ 1 つで、組が違う呼び出しは控えが無いのと同じに扱う。点群もトークンも見ない。IVION から届く値(サイト ID)はハッシュにしてからパスに入れる。
// 読み書きの失敗は事象名だけをログに残し、null・偽を返す。口の形の誤り(控えが無い・範囲の外・順の外れ)は INVALID を返し、ipc.ts が invalidArgument にする。
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, readdirSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { PHYSICS_INDEX_MAX_BYTES, type PhysicsIndexKey } from '../shared/model-physics.ts';
import { safeLog } from './safe-log.ts';
import { siteKey } from './volume-store.ts';

export const PHYSICS_INDEX_DIR = 'model-physics';
export const PHYSICS_FILE_MAGIC = 'SVPI';
export const PHYSICS_FILE_VERSION = 1;
const HEADER_BYTES = 12;
/** main のキャッシュの全体の上限(2 GiB。詳細設計 §65.2.2)。 */
export const PHYSICS_CACHE_LIMIT_BYTES = 2 * 1024 ** 3;

/** メインが発番したインスタンスの ID の形(パスに入れる値。volume-store.ts と同じ)。 */
const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;

/** 版を足した鍵の JSON(照合はこの文字列の一致)。 */
export function storedKeyJson(key: PhysicsIndexKey, versions: readonly string[]): string {
  return JSON.stringify({ key, versions });
}

/** ファイルの中身(little-endian)。 */
export function encodePhysicsFile(keyJson: string, body: Uint8Array): Buffer {
  const k = Buffer.from(keyJson, 'utf8');
  const pad = (4 - ((HEADER_BYTES + k.length) % 4)) % 4;
  const out = Buffer.alloc(HEADER_BYTES + k.length + pad + body.byteLength);
  out.write(PHYSICS_FILE_MAGIC, 0, 'ascii');
  out.writeUInt32LE(PHYSICS_FILE_VERSION, 4);
  out.writeUInt32LE(k.length, 8);
  k.copy(out, HEADER_BYTES);
  out.set(body, HEADER_BYTES + k.length + pad);
  return out;
}

/** ファイルの先頭と鍵の長さ(本体の前に置く分。4 バイト境界まで詰める)。 */
function bodyStartOf(keyLength: number): number {
  return HEADER_BYTES + keyLength + ((4 - ((HEADER_BYTES + keyLength) % 4)) % 4);
}

/** 口の形の誤り(控えが無い・範囲の外・順の外れ)。ipc.ts が invalidArgument にする。 */
export const PHYSICS_STORE_INVALID = 'invalid';
export type PhysicsStoreInvalid = typeof PHYSICS_STORE_INVALID;

/** 読みの控え(open で照合したファイル)。 */
interface ReadControl {
  readonly instanceId: string;
  readonly siteId: number;
  readonly path: string;
  readonly bodyStart: number;
  readonly bytes: number;
  readonly size: number;
  readonly mtimeMs: number;
}

/** 書きかけの控え。 */
interface PutControl {
  readonly instanceId: string;
  readonly siteId: number;
  readonly path: string;
  readonly tmp: string;
  readonly fd: number;
  readonly bodyStart: number;
  readonly bytes: number;
  written: number;
}

export class PhysicsIndexStore {
  readonly #root: string;
  readonly #limit: number;
  #read: ReadControl | null = null;
  #put: PutControl | null = null;

  /** userData は <userData>。limitBytes は全体の上限。 */
  constructor(userData: string, limitBytes: number = PHYSICS_CACHE_LIMIT_BYTES) {
    this.#root = join(userData, PHYSICS_INDEX_DIR);
    this.#limit = limitBytes;
  }

  /** そのサイトのファイル(インスタンスの ID の形が違えば null)。 */
  #path(instanceId: string, siteId: number): string | null {
    return SAFE_ID.test(instanceId) ? join(this.#root, instanceId, `${siteKey(instanceId, siteId)}.bin`) : null;
  }

  /**
   * 一致するファイルの本体のバイト数(無い・鍵か版が違う・壊れていれば null)。先頭と鍵だけを読んで照合し、本体の先頭の位置・バイト数・ファイルの大きさと書いた時刻を控える。
   * 本体が PHYSICS_INDEX_MAX_BYTES を超えるか先頭が壊れていればファイルを消す。版が 1 つでも求まっていなければ null。控えは呼ぶたびに替わる(null なら控えも無い)。
   */
  open(instanceId: string, siteId: number, key: PhysicsIndexKey, versions: readonly (string | null)[]): number | null {
    this.#read = null;
    const path = this.#path(instanceId, siteId);
    if (path === null || versions.some((v) => v === null)) return null;
    const expected = Buffer.from(storedKeyJson(key, versions as readonly string[]), 'utf8');
    let fd: number | null = null;
    try {
      if (!existsSync(path)) return null;
      fd = openSync(path, 'r');
      const st = fstatSync(fd);
      const head = Buffer.alloc(HEADER_BYTES);
      const broken = (): null => {
        closeSync(fd!);
        fd = null;
        this.#remove(path);
        return null;
      };
      if (readSync(fd, head, 0, HEADER_BYTES, 0) !== HEADER_BYTES || head.toString('ascii', 0, 4) !== PHYSICS_FILE_MAGIC || head.readUInt32LE(4) !== PHYSICS_FILE_VERSION) return broken();
      const keyLength = head.readUInt32LE(8);
      const bodyStart = bodyStartOf(keyLength);
      const bytes = st.size - bodyStart;
      if (bytes < 0 || bytes > PHYSICS_INDEX_MAX_BYTES) return broken();
      if (keyLength !== expected.byteLength) return null;
      const keyBytes = Buffer.alloc(keyLength);
      if (readSync(fd, keyBytes, 0, keyLength, HEADER_BYTES) !== keyLength || !keyBytes.equals(expected)) return null;
      this.#read = { instanceId, siteId, path, bodyStart, bytes, size: st.size, mtimeMs: st.mtimeMs };
      return bytes;
    } catch {
      safeLog('physicsIndexReadFailed');
      return null;
    } finally {
      if (fd !== null) closeSync(fd);
    }
  }

  /** その組の読みの控えの本体のバイト数(控えが無い・組が違えば null。ipc.ts が -read の範囲を確かめる)。 */
  openedBytes(instanceId: string, siteId: number): number | null {
    const c = this.#read;
    return c !== null && c.instanceId === instanceId && c.siteId === siteId ? c.bytes : null;
  }

  /** その組の書きかけの全体の長さと書いた長さ(書きかけが無い・組が違えば null。ipc.ts が -put-chunk の位置と長さを確かめる)。 */
  putProgress(instanceId: string, siteId: number): { readonly bytes: number; readonly written: number } | null {
    const c = this.#put;
    return c !== null && c.instanceId === instanceId && c.siteId === siteId ? { bytes: c.bytes, written: c.written } : null;
  }

  /**
   * open で控えた本体の [offset, offset + length) を読む。控えが無い・組が違う・範囲が本体の外なら INVALID。
   * 呼ぶたびにファイルを開いて範囲を読み、控えた大きさか時刻が違う(open の後に替わった)・読めなければ null。
   */
  read(instanceId: string, siteId: number, offset: number, length: number): ArrayBuffer | null | PhysicsStoreInvalid {
    const c = this.#read;
    if (c === null || c.instanceId !== instanceId || c.siteId !== siteId || offset < 0 || length < 1 || offset + length > c.bytes) return PHYSICS_STORE_INVALID;
    let fd: number | null = null;
    try {
      fd = openSync(c.path, 'r');
      const st = fstatSync(fd);
      if (st.size !== c.size || st.mtimeMs !== c.mtimeMs) return null;
      const out = new Uint8Array(length);
      let at = 0;
      while (at < length) {
        const n = readSync(fd, out, at, length - at, c.bodyStart + offset + at);
        if (n <= 0) return null;
        at += n;
      }
      return out.buffer;
    } catch {
      safeLog('physicsIndexReadFailed');
      return null;
    } finally {
      if (fd !== null) closeSync(fd);
    }
  }

  /**
   * 本体のバイト数 bytes の書きかけを始める(前の書きかけは捨てる)。一時のファイル(.bin.tmp)に先頭と鍵を書き、書いた長さ 0 の書きかけを控える。
   * 版が求まっていない・インスタンスの ID の形が違う・書けなければ偽。
   */
  beginPut(instanceId: string, siteId: number, key: PhysicsIndexKey, versions: readonly (string | null)[], bytes: number): boolean {
    this.abortPut();
    const path = this.#path(instanceId, siteId);
    if (path === null || versions.some((v) => v === null)) return false;
    const tmp = `${path}.tmp`;
    let fd: number | null = null;
    try {
      mkdirSync(join(this.#root, instanceId), { recursive: true });
      const head = encodePhysicsFile(storedKeyJson(key, versions as readonly string[]), new Uint8Array(0));
      fd = openSync(tmp, 'w');
      writeAll(fd, head, 0);
      this.#put = { instanceId, siteId, path, tmp, fd, bodyStart: head.byteLength, bytes, written: 0 };
      return true;
    } catch {
      safeLog('physicsIndexWriteFailed');
      if (fd !== null) closeQuietly(fd);
      this.#remove(tmp);
      return false;
    }
  }

  /** 書きかけに塊を順に足す。書きかけが無い・組が違う・offset が書いた長さと違う・bytes を超えるなら INVALID。書けなければ書きかけを捨てて偽。 */
  putChunk(instanceId: string, siteId: number, offset: number, chunk: ArrayBuffer): boolean | PhysicsStoreInvalid {
    const c = this.#put;
    if (c === null || c.instanceId !== instanceId || c.siteId !== siteId || offset !== c.written || offset + chunk.byteLength > c.bytes) return PHYSICS_STORE_INVALID;
    try {
      writeAll(c.fd, new Uint8Array(chunk), c.bodyStart + offset);
      c.written += chunk.byteLength;
      return true;
    } catch {
      safeLog('physicsIndexWriteFailed');
      this.abortPut();
      return false;
    }
  }

  /** 書きかけを閉じて名前を替え、前のファイルを置き換える(全体の上限を見る)。書きかけが無い・組が違うなら INVALID、書いた長さが bytes に足りない・置き換えられなければ書きかけを捨てて偽。 */
  endPut(instanceId: string, siteId: number): boolean | PhysicsStoreInvalid {
    const c = this.#put;
    if (c === null || c.instanceId !== instanceId || c.siteId !== siteId) return PHYSICS_STORE_INVALID;
    if (c.written !== c.bytes) {
      this.abortPut();
      return false;
    }
    this.#put = null;
    try {
      closeSync(c.fd);
      renameSync(c.tmp, c.path);
    } catch {
      safeLog('physicsIndexWriteFailed');
      this.#remove(c.tmp);
      return false;
    }
    this.#trim(c.path);
    return true;
  }

  /** 書きかけ(-put-end の来ていない一時のファイル)を消す。次の beginPut・removeSite・サイトを閉じる・アプリの終了で呼ぶ。 */
  abortPut(): void {
    const c = this.#put;
    if (c === null) return;
    this.#put = null;
    closeQuietly(c.fd);
    this.#remove(c.tmp);
  }

  /** そのサイトの索引とその組の書きかけを消す(index-delete と、キャッシュの削除のサイト単位)。 */
  removeSite(instanceId: string, siteId: number): void {
    const put = this.#put;
    if (put !== null && put.instanceId === instanceId && put.siteId === siteId) this.abortPut();
    const path = this.#path(instanceId, siteId);
    if (path !== null) this.#remove(path);
  }

  /** そのインスタンスの索引を全部消す(インスタンスの削除・キャッシュの削除のインスタンス単位)。 */
  removeInstance(instanceId: string): void {
    if (!SAFE_ID.test(instanceId)) return;
    if (this.#put?.instanceId === instanceId) this.abortPut();
    try {
      rmSync(join(this.#root, instanceId), { recursive: true, force: true });
    } catch {
      safeLog('physicsIndexWriteFailed');
    }
  }

  #remove(path: string): void {
    try {
      rmSync(path, { force: true });
    } catch {
      safeLog('physicsIndexWriteFailed');
    }
  }

  /** 全体が上限を超えていれば、書いた時刻の古いファイルから消す(書いたばかりの keep は残す)。書きかけでない .tmp(異常終了の残り)も消す。 */
  #trim(keep: string): void {
    try {
      const files: { readonly path: string; readonly size: number; readonly mtime: number }[] = [];
      for (const dir of readdirSync(this.#root)) {
        const d = join(this.#root, dir);
        if (!statSync(d).isDirectory()) continue;
        for (const name of readdirSync(d)) {
          if (name.endsWith('.bin.tmp') && join(d, name) !== this.#put?.tmp) {
            rmSync(join(d, name), { force: true });
            continue;
          }
          if (!name.endsWith('.bin')) continue;
          const st = statSync(join(d, name));
          files.push({ path: join(d, name), size: st.size, mtime: st.mtimeMs });
        }
      }
      let total = files.reduce((s, f) => s + f.size, 0);
      for (const f of files.sort((a, b) => a.mtime - b.mtime)) {
        if (total <= this.#limit) break;
        if (f.path === keep) continue;
        rmSync(f.path, { force: true });
        total -= f.size;
      }
    } catch {
      safeLog('physicsIndexWriteFailed');
    }
  }
}

/** バッファを全部書く(位置 position から)。 */
function writeAll(fd: number, data: Uint8Array, position: number): void {
  let at = 0;
  while (at < data.byteLength) at += writeSync(fd, data, at, data.byteLength - at, position + at);
}

function closeQuietly(fd: number): void {
  try {
    closeSync(fd);
  } catch {
    // 閉じられなくても続ける。
  }
}
