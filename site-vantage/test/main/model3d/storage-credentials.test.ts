// storage-credentials.ts(詳細設計 §14.3.7、機能設計 §13.4)。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_CREDENTIALS_KEY, StorageCredentials, connectionKey } from '../../../src/main/model3d/storage-credentials.ts';
import { TOKENS_FILE, TokenStore } from '../../../src/main/token-store.ts';
import { fakeSafeStorage } from '../fake-electron.ts';
import { useTmp } from './local-helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const MARK = 'storage-secret-MARK-7f3a';
const readTokens = (d: string): Record<string, unknown> => JSON.parse(readFileSync(join(d, TOKENS_FILE), 'utf8')) as Record<string, unknown>;

describe('storage-credentials', () => {
  it('UT-1274 保存先の資格情報は refresh token と同じ規則で tokens.json の storageCredentials に置く', () => {
    const storage = fakeSafeStorage();
    const keyA = connectionKey('box', { folder: 'A' });
    const keyB = connectionKey('box', { folder: 'B' });
    expect(keyA).not.toBe(keyB);
    expect(connectionKey('box', { a: 1, b: 2 })).toBe(connectionKey('box', { b: 2, a: 1 }));
    expect(keyA).not.toContain('folder');

    // a. 暗号化できる
    const d = tmp();
    const tokens = new TokenStore(d, storage);
    tokens.save('i1', 'refresh-1');
    const refreshBefore = readTokens(d)['refreshTokens'];
    const creds = new StorageCredentials(d, storage);
    creds.save(keyA, MARK);
    const text = readFileSync(join(d, TOKENS_FILE), 'utf8');
    expect(text).not.toContain(MARK);
    expect(readTokens(d)[STORAGE_CREDENTIALS_KEY]).toEqual({ [keyA]: storage.encryptString(MARK).toString('base64') });
    expect(new StorageCredentials(d, storage).load(keyA)).toEqual({ state: 'ready', value: MARK });
    // 6. refreshTokens の項目は変わらない
    expect(readTokens(d)['refreshTokens']).toEqual(refreshBefore);

    // e. IVION のログアウト・インスタンスの削除(refresh token を消す)では残る
    tokens.save('i2', 'refresh-2');
    tokens.remove('i1');
    tokens.remove('i2');
    expect(readTokens(d)[STORAGE_CREDENTIALS_KEY]).toEqual({ [keyA]: storage.encryptString(MARK).toString('base64') });
    expect(new StorageCredentials(d, storage).load(keyA)).toEqual({ state: 'ready', value: MARK });

    // d. 保存先の種類か接続の情報を変えると前の接続の値が消える
    const switched = new StorageCredentials(d, storage);
    switched.save(keyB, 'other');
    switched.retainOnly(keyB);
    expect(Object.keys(readTokens(d)[STORAGE_CREDENTIALS_KEY] as object)).toEqual([keyB]);
    expect(new StorageCredentials(d, storage).load(keyA)).toEqual({ state: 'none' });
    switched.retainOnly(null);
    expect(readTokens(d)[STORAGE_CREDENTIALS_KEY]).toEqual({});

    // b. 暗号化できない: メモリだけでファイルに無い
    const d2 = tmp();
    const plain = new StorageCredentials(d2, fakeSafeStorage({ isEncryptionAvailable: () => false }));
    expect(plain.encryptionAvailable).toBe(false);
    plain.save(keyA, MARK);
    expect(plain.load(keyA)).toEqual({ state: 'ready', value: MARK });
    expect(existsSync(join(d2, TOKENS_FILE))).toBe(false);
    const basic = new StorageCredentials(d2, fakeSafeStorage({ getSelectedStorageBackend: () => 'basic_text' }));
    basic.save(keyA, MARK);
    expect(existsSync(join(d2, TOKENS_FILE))).toBe(false);

    // c. 復号に失敗する値は捨てて authRequired
    const d3 = tmp();
    writeFileSync(join(d3, TOKENS_FILE), JSON.stringify({ version: 1, refreshTokens: { i9: 'x' }, [STORAGE_CREDENTIALS_KEY]: { [keyA]: Buffer.from('garbage').toString('base64') } }));
    const broken = new StorageCredentials(d3, storage);
    expect(broken.load(keyA)).toEqual({ state: 'authRequired' });
    expect(broken.has(keyA)).toBe(false);
    expect(readTokens(d3)[STORAGE_CREDENTIALS_KEY]).toEqual({});
    expect(readTokens(d3)['refreshTokens']).toEqual({ i9: 'x' });
  });
});
