// Hugging Face の token(詳細設計 §15.5.3、機能設計 §14.2.5)。safeStorage で暗号化して hf-token.json に置く。
// 暗号化できない環境では書かずメモリにだけ持ち、すでにあるファイルは読まずに消す(§2.2 の tokens.json と同じ扱い)。
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from '../json-file.ts';
import { safeLog } from '../safe-log.ts';
import { type SafeStorageLike, canEncrypt } from '../token-store.ts';

export const HF_TOKEN_FILE = 'hf-token.json';
const HF_TOKEN_VERSION = 1;

export class HfTokenStore {
  readonly #path: string;
  readonly #storage: SafeStorageLike;
  readonly #encrypt: boolean;
  /** 暗号化できるときは暗号文の base64、できないときは平文(メモリだけ)。 */
  #value: string | null = null;

  constructor(dir: string, storage: SafeStorageLike, options: { readonly forceNoEncryption?: boolean } = {}) {
    this.#path = join(dir, HF_TOKEN_FILE);
    this.#storage = storage;
    this.#encrypt = options.forceNoEncryption !== true && canEncrypt(storage);
    if (!this.#encrypt) {
      rmSync(this.#path, { force: true });
      return;
    }
    this.#load();
  }

  #load(): void {
    if (!existsSync(this.#path)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.#path, 'utf8')) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      const { version, token } = parsed as Record<string, unknown>;
      if (version !== HF_TOKEN_VERSION || typeof token !== 'string' || token === '') return;
      // 復号できるものだけを保存済みとする。
      this.#storage.decryptString(Buffer.from(token, 'base64'));
      this.#value = token;
    } catch {
      safeLog('tokensDecryptFailed');
    }
  }

  /** 保存してあるか(ai:status の tokenSaved。値は返さない)。 */
  get saved(): boolean {
    return this.#value !== null;
  }

  /** 平文の token。無い・復号できなければ null。取得の子プロセスの標準入力へ渡すときだけ使う。 */
  get(): string | null {
    if (this.#value === null) return null;
    if (!this.#encrypt) return this.#value;
    try {
      return this.#storage.decryptString(Buffer.from(this.#value, 'base64'));
    } catch {
      safeLog('tokensDecryptFailed');
      return null;
    }
  }

  set(token: string): void {
    if (!this.#encrypt) {
      this.#value = token;
      return;
    }
    let encrypted: string;
    try {
      encrypted = this.#storage.encryptString(token).toString('base64');
    } catch {
      safeLog('tokensWriteFailed');
      return;
    }
    this.#value = encrypted;
    try {
      writeJsonAtomic(this.#path, { version: HF_TOKEN_VERSION, token: encrypted });
    } catch {
      safeLog('tokensWriteFailed');
    }
  }

  clear(): void {
    this.#value = null;
    rmSync(this.#path, { force: true });
  }
}
