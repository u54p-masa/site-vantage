// cad-check.ts(詳細設計 §67.1.1・§67.4.1)。導入の前の点検。
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runCadCheck } from '../../../src/main/cad/cad-check.ts';
import { CAD_LIMITS } from '../../../src/shared/cad-api.ts';

const uvOk = async () => ({ status: 0 });
const uvBad = async () => ({ status: 2 });

function deps(over: Partial<Parameters<typeof runCadCheck>[0]> = {}) {
  return { platform: 'win32' as NodeJS.Platform, arch: 'x64', root: '/r/cad', freeDiskBytes: () => CAD_LIMITS.diskBytes, uv: 'uv', run: uvOk, exists: () => true, ...over };
}

describe('UT-7129 点検の OS・ディスクの空き・uv と、外れをすべて項目の列で返す', () => {
  it('a〜f', async () => {
    const ok = [{ item: 'os', ok: true }, { item: 'disk', ok: true }, { item: 'uv', ok: true }];
    expect(await runCadCheck(deps())).toEqual(ok);
    expect(await runCadCheck(deps({ platform: 'linux' }))).toEqual(ok);
    expect((await runCadCheck(deps({ platform: 'darwin' })))[0]).toEqual({ item: 'os', ok: false, reason: 'unsupportedOs' });
    expect((await runCadCheck(deps({ arch: 'arm64' })))[0]).toEqual({ item: 'os', ok: false, reason: 'unsupportedOs' });
    expect((await runCadCheck(deps({ freeDiskBytes: () => CAD_LIMITS.diskBytes - 1 })))[1]).toEqual({ item: 'disk', ok: false, reason: 'noDisk' });
    expect((await runCadCheck(deps({ run: uvBad })))[2]).toEqual({ item: 'uv', ok: false, reason: 'noUv' });
    // f. 導入先がまだ無ければ在る親で測り、3 つの外れが並ぶ。
    const measured: string[] = [];
    const rows = await runCadCheck(
      deps({
        platform: 'darwin',
        root: join('/r', 'a', 'cad'),
        exists: (p) => p === '/r',
        freeDiskBytes: (p) => {
          measured.push(p);
          return 0;
        },
        run: async () => {
          throw new Error('ENOENT');
        },
      }),
    );
    expect(measured).toEqual(['/r']);
    expect(rows).toEqual([
      { item: 'os', ok: false, reason: 'unsupportedOs' },
      { item: 'disk', ok: false, reason: 'noDisk' },
      { item: 'uv', ok: false, reason: 'noUv' },
    ]);
  });
});

describe('UT-W3027 点検の分岐', () => {
  it('導入先が在る・無い(親で測る)・空きが測れない・時間切れ', async () => {
    const at = vi.fn(() => CAD_LIMITS.diskBytes);
    await runCadCheck(deps({ freeDiskBytes: at }));
    expect(at).toHaveBeenCalledWith('/r/cad');
    const throws = await runCadCheck(
      deps({
        freeDiskBytes: () => {
          throw new Error('EIO');
        },
      }),
    );
    expect(throws[1]).toEqual({ item: 'disk', ok: false, reason: 'noDisk' });
    expect((await runCadCheck(deps({ freeDiskBytes: async () => Number.NaN })))[1]!.ok).toBe(false);
    // 根まで無い。
    const rootOnly = vi.fn(() => CAD_LIMITS.diskBytes);
    await runCadCheck(deps({ exists: () => false, freeDiskBytes: rootOnly }));
    expect(rootOnly).toHaveBeenCalledWith('/');
    const hang = await runCadCheck(deps({ run: () => new Promise(() => undefined), uvTimeoutMs: 5 }));
    expect(hang[2]).toEqual({ item: 'uv', ok: false, reason: 'noUv' });
  });
});
