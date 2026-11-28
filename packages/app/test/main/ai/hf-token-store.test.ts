// hf-token-store.ts(詳細設計 §15.5.3、機能設計 §14.2.5)と、点検の分岐(install-check.ts)。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HF_TOKEN_FILE, HfTokenStore } from '../../../src/main/ai/hf-token-store.ts';
import { type CheckDeps, checkWslGpu, parseNvidiaSmi, runInstallCheck } from '../../../src/main/ai/install-check.ts';
import { createLocalAdmin } from '../../../src/main/ai/install-job.ts';
import { fakeSafeStorage } from '../fake-electron.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const MARK = 'hf_MARKtoken9';

describe('HfTokenStore', () => {
  it('UT-1685 token は暗号化して hf-token.json に置き、暗号化できなければメモリだけ', () => {
    // a
    const a = tmp();
    const storage = fakeSafeStorage();
    const s1 = new HfTokenStore(a, storage);
    expect(s1.saved).toBe(false);
    s1.set(MARK);
    const text = readFileSync(join(a, HF_TOKEN_FILE), 'utf8');
    expect(JSON.parse(text)).toEqual({ version: 1, token: storage.encryptString(MARK).toString('base64') });
    expect(text).not.toContain(MARK);
    const s2 = new HfTokenStore(a, storage);
    expect(s2.saved).toBe(true);
    expect(s2.get()).toBe(MARK);

    // b
    const b = tmp();
    writeFileSync(join(b, HF_TOKEN_FILE), JSON.stringify({ version: 1, token: storage.encryptString('old').toString('base64') }));
    const decrypt = vi.fn(storage.decryptString);
    const plain = new HfTokenStore(b, fakeSafeStorage({ isEncryptionAvailable: () => false, decryptString: decrypt }));
    expect(decrypt).not.toHaveBeenCalled();
    expect(existsSync(join(b, HF_TOKEN_FILE))).toBe(false);
    expect(plain.saved).toBe(false);
    plain.set(MARK);
    expect(existsSync(join(b, HF_TOKEN_FILE))).toBe(false);
    expect(plain.get()).toBe(MARK);
    expect(plain.saved).toBe(true);

    // c
    for (const s of [s2, plain]) {
      s.clear();
      expect(s.saved).toBe(false);
      expect(s.get()).toBeNull();
    }
    expect(existsSync(join(a, HF_TOKEN_FILE))).toBe(false);

    // d: ai:status の元(LocalAdmin の info)は tokenSaved だけ。
    const s3 = new HfTokenStore(a, storage);
    s3.set(MARK);
    const admin = createLocalAdmin({ root: join(tmp(), 'inference'), tokens: s3, selectPackage: async () => null, stopInference: async () => undefined });
    const info = admin.info();
    expect(info.tokenSaved).toBe(true);
    expect(JSON.stringify(info)).not.toContain(MARK);
    expect(JSON.stringify(info)).not.toContain(storage.encryptString(MARK).toString('base64'));
  });
});

describe('hf-token-store と install-check の分岐', () => {
  it('UT-W924 hf-token.json の壊れ・version の違い・復号の例外', () => {
    const storage = fakeSafeStorage();
    const enc = storage.encryptString(MARK).toString('base64');
    for (const text of ['{', '[]', 'null', JSON.stringify({ version: 2, token: enc }), JSON.stringify({ version: 1, token: '' }), JSON.stringify({ version: 1, token: 5 }), JSON.stringify({ version: 1, token: Buffer.from('plain').toString('base64') })]) {
      const d = tmp();
      writeFileSync(join(d, HF_TOKEN_FILE), text);
      const s = new HfTokenStore(d, storage);
      expect(s.saved, text).toBe(false);
      expect(s.get()).toBeNull();
    }
    // 保存の後に復号が壊れる・暗号化が投げる・書けない。
    const d = tmp();
    let broken = false;
    const s = new HfTokenStore(d, fakeSafeStorage({ decryptString: (b) => (broken ? (() => { throw new Error('x'); })() : storage.decryptString(b)) }));
    s.set(MARK);
    broken = true;
    expect(s.get()).toBeNull();
    const t = new HfTokenStore(tmp(), fakeSafeStorage({ encryptString: () => { throw new Error('x'); } }));
    t.set(MARK);
    expect(t.saved).toBe(false);
    const u = new HfTokenStore(join(tmp(), 'missing-dir'), storage);
    u.set(MARK);
    expect(u.saved).toBe(true);
    expect(new HfTokenStore(tmp(), storage, { forceNoEncryption: true }).saved).toBe(false);
    expect(new HfTokenStore(tmp(), fakeSafeStorage({ getSelectedStorageBackend: () => 'basic_text' })).saved).toBe(false);
  });

  it('UT-W924 点検の各命令の失敗と読めない出力', async () => {
    const ok: CheckDeps = {
      run: async () => ({ status: 0, stdout: 'GPU, 8.6, 12288, 566.03\n' }),
      system32: '/sys',
      uv: '/res/uv/uv.exe',
      platform: 'win32',
      arch: 'x64',
      release: '10.0.22631',
      totalMemBytes: () => 32 * 1024 ** 3,
      freeDiskBytes: () => 1e12,
    };
    const input = { form: 'wsl' as const, root: '/r', requiredDiskBytes: 1 };
    expect((await runInstallCheck(ok, input)).ok).toBe(true);
    const reasonOf = async (deps: Partial<CheckDeps>, item: string) => (await runInstallCheck({ ...ok, ...deps }, input)).rows.find((r) => r.item === item)?.reason;
    expect(await reasonOf({ run: async () => { throw new Error('ENOENT'); } }, 'gpu')).toBe('noGpu');
    expect(await reasonOf({ run: async () => ({ status: 9, stdout: '' }) }, 'gpu')).toBe('noGpu');
    expect(await reasonOf({ run: async () => ({ status: 0, stdout: 'garbage\nGPU, x, 1, 2\nGPU, 8.6, 1, old\n' }) }, 'gpu')).toBe('noGpu');
    expect(await reasonOf({ run: async () => ({ status: 0, stdout: 'GPU, 8.6, 12288, 552.44\n' }) }, 'gpu')).toBe('oldDriver');
    expect(await reasonOf({ totalMemBytes: () => { throw new Error('x'); } }, 'memory')).toBe('lowMemory');
    expect(await reasonOf({ totalMemBytes: () => Number.NaN }, 'memory')).toBe('lowMemory');
    expect(await reasonOf({ freeDiskBytes: () => { throw new Error('x'); } }, 'disk')).toBe('noDisk');
    expect(await reasonOf({ release: 'garbage' }, 'os')).toBe('unsupportedOs');
    expect(await reasonOf({ release: '10.0.19044' }, 'os')).toBe('unsupportedOs');
    expect(await reasonOf({ platform: 'linux' }, 'os')).toBe('unsupportedOs');
    expect(await reasonOf({ run: async (c) => (c.endsWith('wsl.exe') ? { status: 1, stdout: '' } : { status: 0, stdout: 'GPU, 8.6, 1, 566\n' }) }, 'wsl')).toBe('noWsl');
    expect((await runInstallCheck(ok, { ...input, form: 'native' })).rows.map((r) => r.item)).toEqual(['os', 'gpu', 'memory', 'disk', 'uv']);
    expect(parseNvidiaSmi('A, 7.5, 6144, 560\r\nB, 12.0, 1, 580.1.2\n')).toEqual([{ capability: 7.5, driver: 560 }, { capability: 12, driver: 580 }]);
    expect(await checkWslGpu({ run: async () => ({ status: 0, stdout: 'GPU 0: RTX (UUID: x)\n' }), system32: '/sys' })).toEqual({ item: 'wslGpu', ok: true });
    expect(await checkWslGpu({ run: async () => ({ status: 0, stdout: 'No devices were found\n' }), system32: '/sys' })).toEqual({ item: 'wslGpu', ok: false, reason: 'wslNoGpu' });
    expect(await checkWslGpu({ run: async () => { throw new Error('x'); }, system32: '/sys' })).toMatchObject({ ok: false });
  });
});
