// 保存先の資格情報の置き場(詳細設計 §14.3.7、機能設計 §13.4)。tokens.json の storageCredentials(接続の鍵 → 暗号化した値の base64)に置く。
// 規則は refresh token(詳細設計 §2.2)と同じ: 暗号化できない環境ではメモリにだけ持ってファイルへ書かず、復号できない値は捨てて authRequired にする。
// 保存先の種類か接続の情報が変わったら前の接続の値を消す。IVION のログアウト・インスタンスの削除では触らない。ローカルは資格情報を持たないので、今は口と規則だけ。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from '../json-file.ts';
import { safeLog } from '../safe-log.ts';
import { TOKENS_FILE, canEncrypt, type SafeStorageLike } from '../token-store.ts';

export const STORAGE_CREDENTIALS_KEY = 'storageCredentials';

export type CredentialRead = { readonly state: 'ready'; readonly value: string } | { readonly state: 'none' } | { readonly state: 'authRequired' };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 鍵を並べ替えた JSON(接続の情報の同じ中身を同じ鍵にする)。 */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (isObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/** 接続の鍵: 種類と接続の情報(資格情報を除く)のハッシュ。接続の情報の原文を tokens.json に出さない。 */
export function connectionKey(type: string, options: unknown): string {
  return `${type}:${createHash('sha256').update(stableJson(options ?? {})).digest('hex').slice(0, 32)}`;
}

export class StorageCredentials {
  readonly #path: string;
  readonly #storage: SafeStorageLike;
  readonly #encrypt: boolean;
  /** 暗号化できるとき: 鍵 → 暗号化した値の base64。できないとき: 鍵 → 平文(メモリだけ)。 */
  readonly #values = new Map<string, string>();

  constructor(dir: string, storage: SafeStorageLike, options: { readonly forceNoEncryption?: boolean } = {}) {
    this.#path = join(dir, TOKENS_FILE);
    this.#storage = storage;
    this.#encrypt = options.forceNoEncryption !== true && canEncrypt(storage);
    if (this.#encrypt) this.#load();
  }

  get encryptionAvailable(): boolean {
    return this.#encrypt;
  }

  #readFile(): Record<string, unknown> {
    if (!existsSync(this.#path)) return {};
    try {
      const parsed = JSON.parse(readFileSync(this.#path, 'utf8')) as unknown;
      return isObject(parsed) ? parsed : {};
    } catch {
      safeLog('tokensDecryptFailed');
      return {};
    }
  }

  #load(): void {
    const stored = this.#readFile()[STORAGE_CREDENTIALS_KEY];
    if (!isObject(stored)) return;
    for (const [key, value] of Object.entries(stored)) if (typeof value === 'string') this.#values.set(key, value);
  }

  /** 復号した値。無ければ none、復号できなければ値を捨てて authRequired。 */
  load(key: string): CredentialRead {
    const value = this.#values.get(key);
    if (value === undefined) return { state: 'none' };
    if (!this.#encrypt) return { state: 'ready', value };
    try {
      return { state: 'ready', value: this.#storage.decryptString(Buffer.from(value, 'base64')) };
    } catch {
      safeLog('tokensDecryptFailed');
      this.remove(key);
      return { state: 'authRequired' };
    }
  }

  save(key: string, secret: string): void {
    if (!this.#encrypt) {
      this.#values.set(key, secret);
      return;
    }
    try {
      this.#values.set(key, this.#storage.encryptString(secret).toString('base64'));
    } catch {
      safeLog('tokensWriteFailed');
      return;
    }
    this.#write();
  }

  remove(key: string): void {
    if (!this.#values.delete(key)) return;
    this.#write();
  }

  has(key: string): boolean {
    return this.#values.has(key);
  }

  /** 保存先の種類か接続の情報が変わったとき: 今の接続(null なら無し)以外の値を消す。 */
  retainOnly(key: string | null): void {
    let changed = false;
    for (const k of [...this.#values.keys()]) {
      if (k === key) continue;
      this.#values.delete(k);
      changed = true;
    }
    if (changed) this.#write();
  }

  /** tokens.json の他の項目(refreshTokens など)は読んだまま残し、storageCredentials だけを替える。 */
  #write(): void {
    if (!this.#encrypt) return;
    try {
      const current = this.#readFile();
      writeJsonAtomic(this.#path, { version: 1, ...current, [STORAGE_CREDENTIALS_KEY]: Object.fromEntries(this.#values) });
    } catch {
      safeLog('tokensWriteFailed');
    }
  }
}
