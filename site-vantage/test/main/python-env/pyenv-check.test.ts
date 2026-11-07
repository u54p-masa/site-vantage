// python-env/pyenv-check.ts(詳細設計 §66.4)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UV_CHECK_TIMEOUT_MS, type UvCheckRun, checkUv } from '../../../src/main/python-env/pyenv-check.ts';

const U = '/bundled/uv';

afterEach(() => {
  vi.useRealTimers();
});

describe('UT-7105 checkUv は uv --version が時間内に 0 で返れば null、起こせない・0 以外・時間切れは noUv で、例外を出さない', () => {
  it('a〜d と呼び出しの形', async () => {
    const calls: [string, readonly string[]][] = [];
    const ok: UvCheckRun = async (command, args) => {
      calls.push([command, args]);
      return { status: 0, stdout: 'uv 0.1.0' } as { status: number };
    };
    expect(await checkUv({ uv: U, run: ok })).toBeNull();
    expect(calls).toEqual([[U, ['--version']]]);
    expect(await checkUv({ uv: U, run: async () => ({ status: 2 }) })).toBe('noUv');
    expect(await checkUv({ uv: U, run: async () => ({ status: null }) })).toBe('noUv');
    expect(await checkUv({ uv: U, run: () => Promise.reject(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })) })).toBe('noUv');
    expect(UV_CHECK_TIMEOUT_MS).toBe(10_000);
  });

  it('e. timeoutMs を省いて 10,000 ms まで返さない f. timeoutMs 50 で返さない', async () => {
    vi.useFakeTimers();
    const never: UvCheckRun = () => new Promise(() => {});
    const e = checkUv({ uv: U, run: never });
    let done = false;
    void e.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await e).toBe('noUv');
    const f = checkUv({ uv: U, run: never, timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(50);
    expect(await f).toBe('noUv');
  });
});

describe('UT-W3022 pyenv-check の分岐', () => {
  it('UT-7105 の a〜f で 0・0 以外・null・reject・時間切れ・timeoutMs の有無を通る(上の 2 つで網羅)', async () => {
    expect(await checkUv({ uv: U, run: async () => ({ status: 0 }), timeoutMs: 1000 })).toBeNull();
  });
});
