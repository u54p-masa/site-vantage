// python-env/pyenv-builder.ts(詳細設計 §66.3)。uv は起こさず、偽の run が受けた command・args・cwd・env を控える。
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type PyenvRun, createVenv, uvEnv } from '../../../src/main/python-env/pyenv-builder.ts';
import { venvPython } from '../../../src/main/python-env/pyenv-paths.ts';

const U = '/bundled/uv';
const T = '/inst';
const V = join(T, 'versions', '1.2.3', '.venv');
const L = join(T, 'versions', '1.2.3', 'requirements.lock');
const FOUR = { UV_PYTHON_INSTALL_DIR: join(T, 'python'), UV_CACHE_DIR: join(T, 'uv-cache'), UV_NO_CONFIG: '1', UV_PYTHON_PREFERENCE: 'only-managed' };

type Call = { readonly command: string; readonly args: readonly string[]; readonly cwd: string; readonly env: Readonly<Record<string, string>> };

/** codes[i] を i 回目の終了コードにする(関数なら reject などをさせる)。 */
function fakeRun(codes: readonly (number | null | (() => Promise<number | null>))[], log: string[] = []): { run: PyenvRun; calls: Call[] } {
  const calls: Call[] = [];
  const run: PyenvRun = async (command, args, options) => {
    calls.push({ command, args, cwd: options.cwd, env: options.env });
    log.push(`run ${args[0]}`);
    const i = calls.length - 1;
    // 決めていない回は 0。
    if (i >= codes.length) return 0;
    const c = codes[i]!;
    return typeof c === 'function' ? c() : c;
  };
  return { run, calls };
}

describe('UT-7103 createVenv は uvEnv(root) を env に、dirname(venv) を cwd にして uv venv → uv pip sync を流し {ok: true} を返す', () => {
  it('a. win32 と afterVenv b. linux c. platform を省く d. uvEnv 単独', async () => {
    for (const platform of ['win32', 'linux', undefined] as const) {
      const log: string[] = [];
      const { run, calls } = fakeRun([0, 0], log);
      const r = await createVenv({ uv: U, root: T, venv: V, lock: L, run, ...(platform === undefined ? {} : { platform }), afterVenv: () => log.push('afterVenv') });
      expect(r).toEqual({ ok: true });
      expect(calls.map((c) => [c.command, c.args])).toEqual([
        [U, ['venv', '--python', '3.12', V]],
        [U, ['pip', 'sync', L, '--python', venvPython(V, platform ?? process.platform)]],
      ]);
      for (const c of calls) {
        expect(c.cwd).toBe(dirname(V));
        expect(c.env).toEqual(FOUR);
        expect(c.args.some((a) => a === '--cache-dir' || a === '--python-preference')).toBe(false);
      }
      expect(log).toEqual(['run venv', 'afterVenv', 'run pip']);
    }
    expect(uvEnv(T)).toEqual(FOUR);
  });
});

describe('UT-7104 createVenv は 0 以外・null で envFailed、venv の失敗では afterVenv と pip sync を呼ばず、reject は包まずに通す', () => {
  it('a〜d', async () => {
    const cases = [
      { name: 'a', codes: [1], runs: 1, after: 0 },
      { name: 'b', codes: [0, 1], runs: 2, after: 1 },
      { name: 'c', codes: [null], runs: 1, after: 0 },
    ] as const;
    for (const k of cases) {
      let after = 0;
      const { run, calls } = fakeRun(k.codes);
      expect(await createVenv({ uv: U, root: T, venv: V, lock: L, run, platform: 'linux', afterVenv: () => void after++ }), k.name).toEqual({ ok: false, reason: 'envFailed' });
      expect([calls.length, after], k.name).toEqual([k.runs, k.after]);
    }
    const stop = new Error('cancelled');
    const { run } = fakeRun([() => Promise.reject(stop)]);
    await expect(createVenv({ uv: U, root: T, venv: V, lock: L, run, platform: 'linux' })).rejects.toBe(stop);
  });
});

describe('UT-W3021 pyenv-builder の分岐(afterVenv を省いて成功)', () => {
  it('afterVenv なしでも 2 回流して ok', async () => {
    const { run, calls } = fakeRun([0, 0]);
    expect(await createVenv({ uv: U, root: T, venv: V, lock: L, run, platform: 'win32' })).toEqual({ ok: true });
    expect(calls).toHaveLength(2);
  });
});
