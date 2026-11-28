// tokens.json(詳細設計 §2.2、機能設計 §3.3)。refresh token を safeStorage で暗号化した値だけを置く。アクセストークン等は永続化しない。
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { SafeStorage } from 'electron';
import { writeJsonAtomic } from './json-file.ts';
import { safeLog } from './safe-log.ts';

export const TOKENS_FILE = 'tokens.json';
const TOKENS_VERSION = 1;

/** Linux だけにある getSelectedStorageBackend は任意で受ける。 */
export type SafeStorageLike = Pick<SafeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'> & Partial<Pick<SafeStorage, 'getSelectedStorageBackend'>>;

/** 暗号化できるか。basic_text は固定の鍵で、暗号化とみなさない。 */
export function canEncrypt(storage: SafeStorageLike): boolean {
  if (!storage.isEncryptionAvailable()) return false;
  return storage.getSelectedStorageBackend?.() !== 'basic_text';
}

export class TokenStore {
  readonly #path: string;
  readonly #storage: SafeStorageLike;
  readonly #encrypt: boolean;
  /** instanceId → 暗号化した値の base64。 */
  readonly #values = new Map<string, string>();

  constructor(dir: string, storage: SafeStorageLike, options: { readonly forceNoEncryption?: boolean } = {}) {
    this.#path = join(dir, TOKENS_FILE);
    this.#storage = storage;
    this.#encrypt = options.forceNoEncryption !== true && canEncrypt(storage);
    if (!this.#encrypt) {
      // 暗号化できない環境ではファイルを読まず、以前の値が残っていれば消す。
      rmSync(this.#path, { force: true });
      return;
    }
    this.#load();
  }

  get encryptionAvailable(): boolean {
    return this.#encrypt;
  }

  #load(): void {
    if (!existsSync(this.#path)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.#path, 'utf8')) as { refreshTokens?: unknown } | null;
      const tokens = parsed?.refreshTokens;
      if (typeof tokens !== 'object' || tokens === null) return;
      for (const [id, value] of Object.entries(tokens)) if (typeof value === 'string') this.#values.set(id, value);
    } catch {
      safeLog('tokensDecryptFailed');
    }
  }

  /** 復号した refresh token。無い・復号できないときは undefined で、復号できない項目は捨てる。 */
  load(instanceId: string): string | undefined {
    const value = this.#values.get(instanceId);
    if (value === undefined) return undefined;
    try {
      return this.#storage.decryptString(Buffer.from(value, 'base64'));
    } catch {
      safeLog('tokensDecryptFailed');
      this.remove(instanceId);
      return undefined;
    }
  }

  /** 暗号化できない環境では何もしない(メモリの持ち主は IvionClient)。 */
  save(instanceId: string, refreshToken: string): void {
    if (!this.#encrypt) return;
    try {
      this.#values.set(instanceId, this.#storage.encryptString(refreshToken).toString('base64'));
    } catch {
      safeLog('tokensWriteFailed');
      return;
    }
    this.#write();
  }

  remove(instanceId: string): void {
    if (!this.#values.delete(instanceId)) return;
    this.#write();
  }

  has(instanceId: string): boolean {
    return this.#values.has(instanceId);
  }

  /** 同じファイルの storageCredentials。無い・読めなければ空。 */
  #otherEntries(): Record<string, unknown> {
    if (!existsSync(this.#path)) return {};
    try {
      const parsed = JSON.parse(readFileSync(this.#path, 'utf8')) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
      const stored = (parsed as Record<string, unknown>)['storageCredentials'];
      return stored === undefined ? {} : { storageCredentials: stored };
    } catch {
      return {};
    }
  }

  #write(): void {
    if (!this.#encrypt) return;
    try {
      // 同じファイルの保存先の資格情報(詳細設計 §14.3.7)は IVION のログアウト・インスタンスの削除で触らないので、読んだまま残す。
      const kept = this.#otherEntries();
      writeJsonAtomic(this.#path, { version: TOKENS_VERSION, refreshTokens: Object.fromEntries(this.#values), ...kept });
    } catch {
      safeLog('tokensWriteFailed');
    }
  }
}
