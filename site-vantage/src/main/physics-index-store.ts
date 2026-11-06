// 簡易物理の索引のキャッシュのファイル(詳細設計 §65.5.2・§65.5.3)。<userData>/model-physics/<インスタンス ID>/<サイトの鍵>.bin(サイトの鍵は volume-store.ts の siteKey)に、組ごとに最後に書いた索引だけを置く。
// ファイルは識別 SVPI・版・鍵の長さ・鍵の JSON(renderer の鍵に main が点群の版を足したもの)・4 バイト境界の詰め・本体。本体の並びは renderer の index-cache.ts が決め、ここは解かない。
// 点群もトークンも見ない。IVION から届く値(サイト ID)はハッシュにしてからパスに入れる。読み書きの失敗は事象名だけをログに残し、null・偽を返す。
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PhysicsIndexKey } from '../shared/model-physics.ts';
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

/** ファイルを解く。識別・版・長さが合わなければ null。 */
export function decodePhysicsFile(bytes: Buffer): { readonly keyJson: string; readonly body: Uint8Array } | null {
  if (bytes.byteLength < HEADER_BYTES || bytes.toString('ascii', 0, 4) !== PHYSICS_FILE_MAGIC || bytes.readUInt32LE(4) !== PHYSICS_FILE_VERSION) return null;
  const len = bytes.readUInt32LE(8);
  const pad = (4 - ((HEADER_BYTES + len) % 4)) % 4;
  const start = HEADER_BYTES + len + pad;
  if (start > bytes.byteLength) return null;
  return { keyJson: bytes.toString('utf8', HEADER_BYTES, HEADER_BYTES + len), body: new Uint8Array(bytes.buffer, bytes.byteOffset + start, bytes.byteLength - start) };
}

export class PhysicsIndexStore {
  readonly #root: string;
  readonly #limit: number;

  /** userData は <userData>。limitBytes は全体の上限。 */
  constructor(userData: string, limitBytes: number = PHYSICS_CACHE_LIMIT_BYTES) {
    this.#root = join(userData, PHYSICS_INDEX_DIR);
    this.#limit = limitBytes;
  }

  /** そのサイトのファイル(インスタンスの ID の形が違えば null)。 */
  #path(instanceId: string, siteId: number): string | null {
    return SAFE_ID.test(instanceId) ? join(this.#root, instanceId, `${siteKey(instanceId, siteId)}.bin`) : null;
  }

  /** 一致する索引の本体(無い・鍵か版が違う・壊れていれば null)。版が 1 つでも求まっていなければ null。壊れたファイルは消す。 */
  get(instanceId: string, siteId: number, key: PhysicsIndexKey, versions: readonly (string | null)[]): ArrayBuffer | null {
    const path = this.#path(instanceId, siteId);
    if (path === null || versions.some((v) => v === null)) return null;
    let bytes: Buffer;
    try {
      if (!existsSync(path)) return null;
      bytes = readFileSync(path);
    } catch {
      safeLog('physicsIndexReadFailed');
      return null;
    }
    const file = decodePhysicsFile(bytes);
    if (file === null) {
      this.#remove(path);
      return null;
    }
    if (file.keyJson !== storedKeyJson(key, versions as readonly string[])) return null;
    return file.body.slice().buffer as ArrayBuffer;
  }

  /** 本体を書く(一時のファイルに書いて名前を替える。前のファイルを置き換える)。版が求まっていなければ書かない。書けたら真。 */
  put(instanceId: string, siteId: number, key: PhysicsIndexKey, versions: readonly (string | null)[], body: Uint8Array): boolean {
    const path = this.#path(instanceId, siteId);
    if (path === null || versions.some((v) => v === null)) return false;
    const tmp = `${path}.tmp`;
    try {
      mkdirSync(join(this.#root, instanceId), { recursive: true });
      writeFileSync(tmp, encodePhysicsFile(storedKeyJson(key, versions as readonly string[]), body));
      renameSync(tmp, path);
    } catch {
      safeLog('physicsIndexWriteFailed');
      this.#remove(tmp);
      return false;
    }
    this.#trim(path);
    return true;
  }

  /** そのサイトの索引を消す(index-delete と、キャッシュの削除のサイト単位)。 */
  removeSite(instanceId: string, siteId: number): void {
    const path = this.#path(instanceId, siteId);
    if (path !== null) this.#remove(path);
  }

  /** そのインスタンスの索引を全部消す(インスタンスの削除・キャッシュの削除のインスタンス単位)。 */
  removeInstance(instanceId: string): void {
    if (!SAFE_ID.test(instanceId)) return;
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

  /** 全体が上限を超えていれば、書いた時刻の古いファイルから消す(書いたばかりの keep は残す)。 */
  #trim(keep: string): void {
    try {
      const files: { readonly path: string; readonly size: number; readonly mtime: number }[] = [];
      for (const dir of readdirSync(this.#root)) {
        const d = join(this.#root, dir);
        if (!statSync(d).isDirectory()) continue;
        for (const name of readdirSync(d)) {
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
