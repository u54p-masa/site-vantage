// CLI の入口(詳細設計 §3.5・§3.7・§4.19・§5.5。test-unit/cli.yml の UT-184〜UT-186・UT-W55・UT-W56・UT-W58・UT-W59、
// test-unit/cli-edit.yml の UT-643〜UT-646(--progress-json の標準入力での中断・隠したコマンドと任意指定。§3.5.1))。
// main に引数の列を渡し、標準出力・標準エラーの受け手を差し替えて、返った終了コードを見る。
// core の roundtrip は既定で本物を通し、終了コードと SIGINT の白箱の試験だけ差し替える。期待する文言は t() で引く。
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import * as core from '@bundle-editor/core';
import type { ExportOptions, RoundtripOptions, RoundtripResult } from '@bundle-editor/core';
import { bundleMOptions, makeBundle, makeBundleM, makeNvr, makeTempDir, type TempDir } from '../../core/test/synth/index.ts';
import { t } from '../src/i18n/t.ts';
import { CommanderError } from 'commander';
import { EXIT_CODE, MALLOC_ENV, main, reexecWithMallocEnv, removeLeftoversSync, reportError, run, type ReexecProcess } from '../src/main.ts';
import type { CliIO, InputSource, OutputSink } from '../src/output/json.ts';

vi.mock('@bundle-editor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof core>();
  return { ...actual, roundtrip: vi.fn(actual.roundtrip), exportBundle: vi.fn(actual.exportBundle) };
});

const roundtripMock = vi.mocked(core.roundtrip);
const exportMock = vi.mocked(core.exportBundle);

class Collector implements OutputSink {
  text = '';
  readonly isTTY: boolean;
  constructor(isTTY = false) {
    this.isTTY = isTTY;
  }
  write(text: string): boolean {
    this.text += text;
    return true;
  }
}

const newIO = (): { io: CliIO; stdout: Collector; stderr: Collector } => {
  const stdout = new Collector();
  const stderr = new Collector();
  return { io: { stdout, stderr }, stdout, stderr };
};

const exec = async (argv: readonly string[]) => {
  const { io, stdout, stderr } = newIO();
  const code = await main(argv, io);
  return { code, stdout: stdout.text, stderr: stderr.text };
};

/** 差し替え用の結果。 */
const fakeResult = (result: 'match' | 'mismatch'): RoundtripResult => {
  const count = { total: 1, match: result === 'match' ? 1 : 0, mismatch: result === 'match' ? 0 : 1 };
  return {
    command: 'roundtrip',
    input: { path: '/in.bundle', size: 1, entries: 1 },
    output: { path: null, size: 1 },
    recompress: false,
    result,
    kinds: { nvr: count, octree: count, ply: count, copied: count },
    mismatches: [],
    verify: { entries: 1, match: 1, mismatch: 0, mismatches: [] },
    elapsedMs: 1,
    maxRssBytes: 1,
  };
};

let dir: TempDir;
let savedSigint: NodeJS.SignalsListener[];
let exitSpy: MockInstance<typeof process.exit>;
beforeEach(async () => {
  dir = await makeTempDir('be-cli-main-');
  // 試験の実行環境の SIGINT の受け手を外す(process.emit('SIGINT') が試験の外へ届かないように)。
  savedSigint = process.listeners('SIGINT') as NodeJS.SignalsListener[];
  process.removeAllListeners('SIGINT');
  exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  const actual = await vi.importActual<typeof core>('@bundle-editor/core');
  exportMock.mockReset();
  exportMock.mockImplementation(actual.exportBundle);
});
afterEach(async () => {
  exitSpy.mockRestore();
  process.removeAllListeners('SIGINT');
  for (const listener of savedSigint) process.on('SIGINT', listener);
  roundtripMock.mockClear();
  vi.restoreAllMocks();
  await dir.dispose();
});

describe('UT-184 BundleEditorError は辞書の error.<code> の文言を標準エラーへ出して 2 で終わる', () => {
  it('UT-184 a. inspect に無いパス: INPUT_NOT_FOUND・2・標準出力は空', async () => {
    const path = join(dir.path, 'none.bundle');
    const r = await exec(['inspect', path]);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(`${t('error.INPUT_NOT_FOUND', { path })}\n`);
    expect(r.stdout).toBe('');
  });

  it('UT-184 b. roundtrip -o に入力と同じパス: OUTPUT_SAME_AS_INPUT・2', async () => {
    const input = await dir.write('in.bundle', makeBundleM().bytes);
    const r = await exec(['roundtrip', input, '-o', input, '--work-dir', dir.path]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(t('error.OUTPUT_SAME_AS_INPUT', { path: input }));
    expect(r.stdout).toBe('');
  });

  it('UT-184 c. roundtrip に SHA-256 の壊れた nvr を含む bundle: NVR_HASH・2・エントリ名が差し込まれる', async () => {
    const options = bundleMOptions();
    const [first, ...rest] = options.datasets!;
    const broken = { ...first!, panoramas: [{ name: '00000', nvr: makeNvr({ format: 'equirect', corrupt: 'hash' }).bytes }, { name: '00001' }] };
    const input = await dir.write('in.bundle', makeBundle({ ...options, datasets: [broken, ...rest] }).bytes);
    const r = await exec(['roundtrip', input, '--work-dir', dir.path]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain(t('error.NVR_HASH', { entry: 'ds-a/pano/00000.nvr' }));
    expect(r.stdout).toBe('');
  });

  it('UT-184 d. inspect に bundle_<serial>.json の無い bundle: STRUCTURE_MISSING・2', async () => {
    const input = await dir.write('in.bundle', makeBundle({ bundleJson: 'absent' }).bytes);
    const error = (await core.inspectBundle(input).catch((e: unknown) => e)) as core.BundleEditorError;
    expect(error.code).toBe(core.ERROR_CODES.STRUCTURE_MISSING);
    const r = await exec(['inspect', input]);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(`${t('error.STRUCTURE_MISSING', error.params)}\n`);
    expect(r.stderr).not.toMatch(/\{\w+\}/);
    expect(r.stdout).toBe('');
  });

  it('UT-184 e. --json を付けた a: 2・標準出力は空(JSON を出さない)', async () => {
    const path = join(dir.path, 'none.bundle');
    const r = await exec(['inspect', path, '--json']);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(`${t('error.INPUT_NOT_FOUND', { path })}\n`);
    expect(r.stdout).toBe('');
  });

  it('UT-184 補 BundleEditorError でない例外は INTERNAL の文言で 2', async () => {
    roundtripMock.mockRejectedValueOnce(new Error('boom'));
    const r = await exec(['roundtrip', '/in.bundle']);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(`${t('error.INTERNAL', { message: 'boom' })}\n`);
    roundtripMock.mockRejectedValueOnce('text');
    expect((await exec(['roundtrip', '/in.bundle'])).stderr).toBe(`${t('error.INTERNAL', { message: 'text' })}\n`);
  });
});

/** commander の英語の既定文言(error: unknown option など)。 */
const ENGLISH = /error:|unknown|missing|too many|argument|display help|Usage:|Options:|Commands:|Arguments:/;

describe('UT-185 引数の誤りは辞書の usage.<commander のコード> の日本語で出して 2、ヘルプは辞書の見出しで 0', () => {
  const cases = [
    ['a', ['inspect', '--foo', 'x.bundle'], 'unknownOption'],
    ['b', ['inspect'], 'missingArgument'],
    ['c', ['frobnicate'], 'unknownCommand'],
    ['d', ['roundtrip', 'x.bundle', 'a', 'b'], 'excessArguments'],
  ] as const;
  for (const [label, argv, key] of cases) {
    it(`UT-185 ${label}. ${argv.join(' ')} は 2 で usage.${key} の文言`, async () => {
      const r = await exec(argv);
      expect(r.code).toBe(2);
      expect(r.stderr).toBe(`${t(`usage.${key}`)}\n${t('usage.hint')}\n`);
      expect(r.stderr).not.toMatch(ENGLISH);
      expect(r.stdout).toBe('');
      expect(roundtripMock).not.toHaveBeenCalled();
    });
  }

  it('UT-185 補 辞書に無い commander のコードは usage.error の文言で 2', async () => {
    const r = await exec(['export', '--project']);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(`${t('usage.optionMissingArgument')}\n${t('usage.hint')}\n`);
  });

  it('UT-185 g. 必須の任意指定が無いときは 2 で、どの任意指定か(commander の Option の flags)を示す', async () => {
    const noProject = await exec(['export', 'x.bundle', '-o', 'out.bundle']);
    expect(noProject.code).toBe(2);
    expect(noProject.stderr).toBe(`${t('usage.missingMandatoryOptionValue', { option: '--project <mask.json>' })}\n${t('usage.hint')}\n`);
    expect(noProject.stderr).toContain('--project');
    const noOutput = await exec(['export', 'x.bundle', '--project', 'p.mask.json']);
    expect(noOutput.code).toBe(2);
    expect(noOutput.stderr).toBe(`${t('usage.missingMandatoryOptionValue', { option: '-o, --output <out>' })}\n${t('usage.hint')}\n`);
    expect(noOutput.stderr).toContain('-o');
    for (const r of [noProject, noOutput]) {
      expect(r.stdout).toBe('');
      expect(r.stderr).not.toContain('{option}');
    }
  });

  it('UT-185 補 辞書に無い commander のコードは usage.error の文言で 2', () => {
    const { io, stderr } = newIO();
    expect(reportError(new CommanderError(1, 'commander.somethingNew', 'english'), io, false)).toBe(2);
    expect(stderr.text).toBe(`${t('usage.error')}\n${t('usage.hint')}\n`);
  });

  it('UT-185 補 main から init(-o・--force)を呼ぶと 0・既にあれば --force なしで 2', async () => {
    const input = await dir.write('site.bundle', makeBundleM().bytes);
    const out = join(dir.path, 'p.mask.json');
    const first = await exec(['init', input, '-o', out]);
    expect(first.code).toBe(0);
    expect(first.stdout).toBe(`${t('init.done', { path: out })}\n`);
    const second = await exec(['init', input, '-o', out]);
    expect(second.code).toBe(2);
    expect(second.stderr).toBe(`${t('error.OUTPUT_EXISTS', { path: out })}\n`);
    expect((await exec(['init', input, '-o', out, '--force'])).code).toBe(0);
    expect((await exec(['init', input])).stdout).toBe(`${t('init.done', { path: join(dir.path, 'site.mask.json') })}\n`);
  });

  it('UT-185 e. --help は 0 で辞書の見出しとコマンドの説明', async () => {
    const r = await exec(['--help']);
    expect(r.code).toBe(0);
    for (const key of ['help.usage', 'help.options', 'help.commands', 'cli.description', 'cli.inspectDescription', 'cli.roundtripDescription', 'cli.exportDescription', 'cli.initDescription', 'cli.optHelp']) {
      expect(r.stdout, key).toContain(t(key));
    }
    expect(r.stdout).not.toMatch(/Usage:|Options:|Commands:|display help/);
    expect(r.stderr).toBe('');
  });

  it('UT-185 f. inspect --help は 0 で辞書の見出しと引数・任意指定の説明', async () => {
    const r = await exec(['inspect', '--help']);
    expect(r.code).toBe(0);
    for (const key of ['help.usage', 'help.arguments', 'help.options', 'cli.inspectDescription', 'cli.argBundle', 'cli.optJson', 'cli.optHelp']) {
      expect(r.stdout, key).toContain(t(key));
    }
    expect(r.stdout).not.toMatch(/Usage:|Options:|Arguments:|display help/);
  });

  it('UT-185 補 help コマンドも 0', async () => {
    const r = await exec(['help', 'roundtrip']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(t('cli.optRecompress'));
  });
});

describe('UT-186 --jobs は 1 以上の整数(既定は availableParallelism − 1 と 4 の小さいほう、最小 1)、--work-dir は在るフォルダ', () => {
  const invalidJobs = [
    ['a', '0'],
    ['b', '-1'],
    ['c', '1.5'],
    ['d', 'abc'],
  ] as const;
  for (const [label, value] of invalidJobs) {
    it(`UT-186 ${label}. --jobs ${value} は 2 で引数の誤り・bundle を開かない`, async () => {
      const r = await exec(['roundtrip', 'x.bundle', '--jobs', value]);
      expect(r.code).toBe(2);
      expect(r.stderr).toBe(`${t('usage.invalidJobs', { value })}\n${t('usage.hint')}\n`);
      expect(roundtripMock).not.toHaveBeenCalled();
    });
  }

  it('UT-186 e. --jobs 1 は 0', async () => {
    roundtripMock.mockResolvedValueOnce(fakeResult('match'));
    const r = await exec(['roundtrip', 'x.bundle', '--jobs', '1']);
    expect(r.code).toBe(0);
    expect(roundtripMock.mock.calls[0]![0].jobs).toBe(1);
  });

  it('UT-186 f. --work-dir 無いパスは 2', async () => {
    const path = join(dir.path, 'none');
    const r = await exec(['roundtrip', 'x.bundle', '--work-dir', path]);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(`${t('usage.workDirNotFound', { path })}\n${t('usage.hint')}\n`);
    expect(roundtripMock).not.toHaveBeenCalled();
  });

  it('UT-186 g. --work-dir ファイルは 2', async () => {
    const path = await dir.write('file.txt', 'x');
    const r = await exec(['export', '--project', 'p.mask.json', '-o', 'out.bundle', '--work-dir', path]);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(`${t('usage.workDirNotFound', { path })}\n${t('usage.hint')}\n`);
  });

  it('UT-186 h・i. --jobs なしは core へ jobs を渡さない(既定の数は core の defaultJobs が決める。1 でも 8 でも同じ)', async () => {
    const spy = vi.spyOn(os, 'availableParallelism');
    for (const cores of [1, 8]) {
      spy.mockReturnValue(cores);
      roundtripMock.mockResolvedValueOnce(fakeResult('match'));
      expect((await exec(['roundtrip', 'x.bundle', '--work-dir', dir.path])).code).toBe(0);
      const passed = roundtripMock.mock.calls.at(-1)![0];
      expect(passed).toMatchObject({ workDir: dir.path });
      expect('jobs' in passed).toBe(false);
    }
  });
});

describe('UT-W55 終了コードは 一致 0・不一致 1・BundleEditorError(ABORTED を除く)と引数の誤り 2・SIGINT 130 に決まる', () => {
  it('UT-W55 a. 一致 0・b. 不一致 1・c. INTERNAL 2', async () => {
    roundtripMock.mockResolvedValueOnce(fakeResult('match'));
    expect((await exec(['roundtrip', 'x.bundle'])).code).toBe(EXIT_CODE.OK);
    roundtripMock.mockResolvedValueOnce(fakeResult('mismatch'));
    expect((await exec(['roundtrip', 'x.bundle'])).code).toBe(EXIT_CODE.MISMATCH);
    roundtripMock.mockRejectedValueOnce(new core.BundleEditorError(core.ERROR_CODES.INTERNAL, { message: 'x' }));
    expect((await exec(['roundtrip', 'x.bundle'])).code).toBe(EXIT_CODE.ERROR);
    expect([EXIT_CODE.OK, EXIT_CODE.MISMATCH, EXIT_CODE.ERROR, EXIT_CODE.INTERRUPTED]).toEqual([0, 1, 2, 130]);
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('UT-W55 d. SIGINT を受けた後の ABORTED は 130・中断の文言', async () => {
    roundtripMock.mockImplementationOnce(async (o: RoundtripOptions) => {
      process.emit('SIGINT', 'SIGINT');
      expect(o.signal?.aborted).toBe(true);
      throw new core.BundleEditorError(core.ERROR_CODES.ABORTED, {});
    });
    const r = await exec(['roundtrip', 'x.bundle']);
    expect(r.code).toBe(EXIT_CODE.INTERRUPTED);
    expect(r.stderr).toBe(`${t('error.interrupted')}\n`);
    expect(exitSpy).not.toHaveBeenCalled();
    // 終わった後は SIGINT の受け手を外している。
    expect(process.listenerCount('SIGINT')).toBe(0);
  });

  it('UT-W55 補 SIGINT を受けていない ABORTED は 2(error.ABORTED の文言)', async () => {
    roundtripMock.mockRejectedValueOnce(new core.BundleEditorError(core.ERROR_CODES.ABORTED, {}));
    const r = await exec(['roundtrip', 'x.bundle']);
    expect(r.code).toBe(2);
    expect(r.stderr).toBe(`${t('error.ABORTED')}\n`);
  });

  it('UT-W55 run は main の終了コードで process.exit を 1 回呼ぶ', async () => {
    roundtripMock.mockResolvedValueOnce(fakeResult('mismatch'));
    await run(['roundtrip', 'x.bundle', '--json'], newIO().io);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('UT-W55 process.exit を呼ぶのは main.ts だけ(コマンドの関数・表示の部品は呼ばない)', () => {
    const files = ['commands/inspect.ts', 'commands/roundtrip.ts', 'commands/export.ts', 'commands/init.ts', 'output/json.ts', 'output/progress.ts', 'output/table.ts', 'i18n/t.ts'];
    for (const file of files) {
      expect(readFileSync(join(process.cwd(), 'packages/cli/src', file), 'utf8'), file).not.toMatch(/process\.exit\(/);
    }
    expect(readFileSync(join(process.cwd(), 'packages/cli/src/main.ts'), 'utf8')).toMatch(/process\.exit\(/);
  });
});

/** 後片付けの判定 C(pipeline.yml): 出力の名前のファイルも .partial も無く、workDir に bundle-editor- で始まるものが無い。 */
const expectCleaned = (outDir: string, outName: string, workDir: string): void => {
  const names = readdirSync(outDir);
  expect(names).not.toContain(outName);
  expect(names.filter((n) => n.endsWith('.partial'))).toEqual([]);
  expect(readdirSync(workDir).filter((n) => n.startsWith(core.WORK_DIR_PREFIX))).toEqual([]);
};

describe('UT-W56 補 removeLeftoversSync', () => {
  it('UT-W56 補 読めないフォルダは飛ばし、同じフォルダを 2 度渡しても 1 度だけ見る', async () => {
    const work = join(dir.path, `${core.WORK_DIR_PREFIX}${process.pid}-a`);
    mkdirSync(work);
    expect(() => removeLeftoversSync([join(dir.path, 'none'), dir.path, dir.path])).not.toThrow();
    expect(existsSync(work)).toBe(false);
  });
});

describe('UT-W56 SIGINT で中断して後片付けを待って 130、後片付けの途中の 2 度目の SIGINT は同期で消して直ちに 130', () => {
  it('UT-W56 a. 書き出しの 1 回目の進捗で SIGINT 1 回: 後片付けの判定 C を満たした後に process.exit(130) が 1 回', async () => {
    const actual = await vi.importActual<typeof core>('@bundle-editor/core');
    const input = await dir.write('in.bundle', makeBundleM().bytes);
    const workDir = join(dir.path, 'work');
    mkdirSync(workDir);
    const out = join(dir.path, 'out.bundle');
    let cleanedAtExit = false;
    exitSpy.mockImplementation(((code: number) => {
      expect(code).toBe(130);
      expectCleaned(dir.path, 'out.bundle', workDir);
      cleanedAtExit = true;
    }) as never);
    let fired = false;
    roundtripMock.mockImplementationOnce((o: RoundtripOptions) =>
      actual.roundtrip({
        ...o,
        onProgress: (event: core.ProgressEvent) => {
          if (event.phase === 'write' && !fired) {
            fired = true;
            process.emit('SIGINT', 'SIGINT');
          }
          o.onProgress?.(event);
        },
      }),
    );
    const { io, stderr } = newIO();
    await run(['roundtrip', input, '-o', out, '--work-dir', workDir], io);
    expect(fired).toBe(true);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(cleanedAtExit).toBe(true);
    expect(stderr.text).toContain(t('error.interrupted'));
  });

  it('UT-W56 b. 後片付けを遅らせて途中で 2 度目の SIGINT: 待たずに process.exit(130)、その時点で自分の .partial と作業領域が無い', async () => {
    const workDir = join(dir.path, 'work');
    mkdirSync(workDir);
    const out = join(dir.path, 'out.bundle');
    const pid = process.pid;
    const partial = join(dir.path, `.out.bundle.${pid}-abc.partial`);
    const work = join(workDir, `${core.WORK_DIR_PREFIX}${pid}-xyz`);
    // 他のプロセスのもの(名前の pid が違う)は消さない。
    const otherPartial = join(dir.path, `.out.bundle.${pid + 1}-abc.partial`);
    const otherWork = join(workDir, `${core.WORK_DIR_PREFIX}${pid + 1}-xyz`);
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    let inCleanup!: () => void;
    const cleanupStarted = new Promise<void>((resolve) => {
      inCleanup = resolve;
    });
    roundtripMock.mockImplementationOnce(async (o: RoundtripOptions) => {
      writeFileSync(partial, 'x');
      mkdirSync(work);
      writeFileSync(join(work, 'octree.bin'), 'x');
      writeFileSync(otherPartial, 'x');
      mkdirSync(otherWork);
      o.onProgress?.({ phase: 'write', done: 1, total: 2, entry: 'a' });
      process.emit('SIGINT', 'SIGINT');
      expect(o.signal?.aborted).toBe(true);
      // 遅らせた後片付け(消す前に止まる)。
      inCleanup();
      await delayed;
      throw new core.BundleEditorError(core.ERROR_CODES.ABORTED, {});
    });
    const { io, stderr } = newIO();
    const running = main(['roundtrip', 'in.bundle', '-o', out, '--work-dir', workDir], io);
    await cleanupStarted;
    expect(exitSpy).not.toHaveBeenCalled();
    process.emit('SIGINT', 'SIGINT');
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(130);
    expect(existsSync(partial)).toBe(false);
    expect(existsSync(work)).toBe(false);
    expect(existsSync(otherPartial)).toBe(true);
    expect(existsSync(otherWork)).toBe(true);
    expect(stderr.text).toContain(t('error.interrupted'));
    release();
    expect(await running).toBe(130);
  });
});

describe('UT-W58 入口は Linux で malloc の変数が無いときだけ、同じ引数と変数を足した環境で execve し直し、それ以外・失敗は何もせず続ける', () => {
  type Execve = NonNullable<ReexecProcess['execve']>;
  /** process の代わり(ReexecProcess の口だけを持つ)。execve は既定で呼び出しを記録するだけ。 */
  const fakeProcess = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv, execve: Execve | null = vi.fn<Execve>()): ReexecProcess => ({
    platform,
    env,
    execPath: '/n/node',
    execArgv: ['--x'],
    argv: ['/n/node', '/b/main.js', 'export', 'a.bundle'],
    ...(execve === null ? {} : { execve }),
  });

  it('UT-W58 1. MALLOC_ENV は { MALLOC_MMAP_THRESHOLD_: 262144 } と完全一致する', () => {
    expect(MALLOC_ENV).toStrictEqual({ MALLOC_MMAP_THRESHOLD_: '262144' });
  });

  it('UT-W58 2. a. linux で変数が無ければ同じ引数・変数を足した環境で execve を 1 回呼び、渡した env は変えない', () => {
    const env = { PATH: '/bin' };
    const proc = fakeProcess('linux', env);
    expect(reexecWithMallocEnv(proc)).toBe(false);
    expect(proc.execve).toHaveBeenCalledTimes(1);
    expect(vi.mocked(proc.execve as Execve).mock.calls[0]).toStrictEqual([
      '/n/node',
      ['/n/node', '--x', '/b/main.js', 'export', 'a.bundle'],
      { PATH: '/bin', MALLOC_MMAP_THRESHOLD_: '262144' },
    ]);
    expect(env).toStrictEqual({ PATH: '/bin' });
  });

  it('UT-W58 3. b. 変数が空文字で在る c. darwin・win32 は execve を呼ばず false', () => {
    for (const proc of [
      fakeProcess('linux', { PATH: '/bin', MALLOC_MMAP_THRESHOLD_: '' }),
      fakeProcess('darwin', { PATH: '/bin' }),
      fakeProcess('win32', { PATH: '/bin' }),
    ]) {
      expect(reexecWithMallocEnv(proc)).toBe(false);
      expect(proc.execve).not.toHaveBeenCalled();
    }
  });

  it('UT-W58 3. d. execve を持たない e. execve が Error を投げる ときは例外を出さず false', () => {
    expect(reexecWithMallocEnv(fakeProcess('linux', { PATH: '/bin' }, null))).toBe(false);
    const throwing = vi.fn<Execve>(() => {
      throw new Error('execve failed');
    });
    expect(reexecWithMallocEnv(fakeProcess('linux', { PATH: '/bin' }, throwing))).toBe(false);
    expect(throwing).toHaveBeenCalledTimes(1);
  });
});

describe('UT-W59 run は標準出力・標準エラーをパイプで受けても、64 KiB を超える出力を出し切ってから終える', () => {
  // 子プロセスで run を呼び、標準出力・標準エラーを pipe で受ける(Linux の Node はパイプへ非同期で書くので、出し切る前に
  // process.exit すると 65,536 バイトで切れる。ファイル・端末では同期なので見えない)。core はソースを読ませる。
  // -e の argv[1] は最初の引数になるので、main.ts を argv[1] に置かない(置くと main.ts の入口の判定が真になり、run がもう 1 つ走る)。
  const child = `
    import { registerHooks } from 'node:module';
    import { pathToFileURL } from 'node:url';
    const [mainPath, corePath, size] = process.argv.slice(2);
    registerHooks({ resolve: (spec, ctx, next) => spec === '@bundle-editor/core' ? { url: pathToFileURL(corePath).href, shortCircuit: true } : next(spec, ctx) });
    const { run } = await import(pathToFileURL(mainPath).href);
    const payload = (mark) => Array.from({ length: Number(size) / 16 }, (_, i) => mark + String(i).padStart(14, '0') + '\\n').join('');
    process.stdout.write(payload('o'));
    process.stderr.write(payload('e'));
    await run(['--help']);
  `;
  const payload = (mark: string, size: number): string => Array.from({ length: size / 16 }, (_, i) => `${mark}${String(i).padStart(14, '0')}\n`).join('');

  it('UT-W59 a. 標準出力・標準エラーとも 200,000 バイトを書いて run で終えると、受け手が全部を受け取り終了コードは 0', async () => {
    const { spawn } = await import('node:child_process');
    const size = 200_000;
    const proc = spawn(
      process.execPath,
      ['--input-type=module', '-e', child, 'child', join(process.cwd(), 'packages/cli/src/main.ts'), join(process.cwd(), 'packages/core/src/index.ts'), String(size)],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const chunks = { out: [] as Buffer[], err: [] as Buffer[] };
    proc.stdout.on('data', (c: Buffer) => chunks.out.push(c));
    proc.stderr.on('data', (c: Buffer) => chunks.err.push(c));
    const code = await new Promise<number | null>((resolve) => proc.on('close', resolve));
    const out = Buffer.concat(chunks.out).toString('utf8');
    const err = Buffer.concat(chunks.err).toString('utf8');
    expect(code).toBe(0);
    expect(out.length).toBeGreaterThan(size);
    expect(out.startsWith(payload('o', size))).toBe(true);
    expect(err).toBe(payload('e', size));
  });
});

/** 標準入力の差し替え(EventEmitter に InputSource の口だけを持たせ、リスナーの登録を数える)。 */
class FakeStdin extends EventEmitter implements InputSource {
  registered = 0;
  override on(event: string, listener: (...args: never[]) => void): this {
    this.registered++;
    return super.on(event, listener as (...args: unknown[]) => void);
  }
  override off(event: string, listener: (...args: never[]) => void): this {
    return super.off(event, listener as (...args: unknown[]) => void);
  }
}

/** 合成 bundle M と、マスクの無いプロジェクト(init で作る)を置く。 */
async function placeExportInput(): Promise<{ input: string; project: string; workDir: string; out: string }> {
  const input = await dir.write('in.bundle', makeBundleM().bytes);
  const project = join(dir.path, 'in.mask.json');
  expect((await exec(['init', input, '-o', project])).code).toBe(0);
  const workDir = join(dir.path, 'work');
  mkdirSync(workDir);
  return { input, project, workDir, out: join(dir.path, 'out.bundle') };
}

describe('UT-643 --progress-json のとき標準入力の end・close・error は 1 度目の SIGINT と同じ中断で、後片付けを待って 130、行を出さない', () => {
  const fires: readonly (readonly [string, (s: FakeStdin) => void])[] = [
    ['a. end', (s) => s.emit('end')],
    ['b. close だけ', (s) => s.emit('close')],
    ['c. error だけ', (s) => s.emit('error', new Error('EPIPE'))],
  ];
  for (const [label, fire] of fires) {
    it(`UT-643 ${label}`, async () => {
      const { input, project, workDir, out } = await placeExportInput();
      const actual = await vi.importActual<typeof core>('@bundle-editor/core');
      const stdin = new FakeStdin();
      const { io: base, stdout, stderr } = newIO();
      let stderrAtFire = -1;
      exportMock.mockImplementationOnce((o: ExportOptions) =>
        actual.exportBundle({
          ...o,
          onProgress: (event: core.ProgressEvent) => {
            o.onProgress?.(event);
            if (event.phase === 'write' && stderrAtFire < 0) {
              stderrAtFire = stderr.text.length;
              fire(stdin);
            }
          },
        }),
      );
      const code = await main(['export', input, '--project', project, '-o', out, '--json', '--progress-json', '--work-dir', workDir], { ...base, stdin });
      expect(stderrAtFire).toBeGreaterThanOrEqual(0);
      expect(code).toBe(130);
      expectCleaned(dir.path, 'out.bundle', workDir);
      expect(existsSync(join(dir.path, 'out.report.json'))).toBe(false);
      expect(stderr.text.slice(stderrAtFire)).toBe('');
      expect(stderr.text).not.toContain(t('error.interrupted'));
      expect(stdout.text).toBe('');
    });
  }
});

describe('UT-644 --progress-json を付けないときは標準入力に触らず、標準入力が閉じていても中断しない', () => {
  it('UT-644 a. 付けない: 登録 0・終了コード 0・出力とレポートを書く b. 付ける: 登録 1 以上', async () => {
    const { input, project, out } = await placeExportInput();
    const stdin = new FakeStdin();
    const { io } = newIO();
    const running = main(['export', input, '--project', project, '-o', out, '--json'], { ...io, stdin });
    stdin.emit('end');
    expect(await running).toBe(0);
    expect(stdin.registered).toBe(0);
    expect(existsSync(out)).toBe(true);
    expect(existsSync(join(dir.path, 'out.report.json'))).toBe(true);

    const watched = new FakeStdin();
    const { io: io2 } = newIO();
    expect(await main(['export', input, '--project', project, '-o', join(dir.path, 'out2.bundle'), '--json', '--progress-json'], { ...io2, stdin: watched })).toBe(0);
    expect(watched.registered).toBeGreaterThanOrEqual(1);
    // 終えた後は見張りを解く。
    expect(watched.listenerCount('end') + watched.listenerCount('close') + watched.listenerCount('data')).toBe(0);
  });
});

describe('UT-645 標準入力の終わりの後の SIGINT は 2 度目として、自分の pid の .partial と作業領域を同期で消して直ちに 130、行も文言も出さない', () => {
  it('UT-645 後片付けを遅らせて途中で SIGINT', async () => {
    const workDir = join(dir.path, 'work');
    mkdirSync(workDir);
    const out = join(dir.path, 'out.bundle');
    const pid = process.pid;
    const partial = join(dir.path, `.out.bundle.${pid}-abc.partial`);
    const work = join(workDir, `${core.WORK_DIR_PREFIX}${pid}-xyz`);
    const otherPartial = join(dir.path, `.out.bundle.${pid + 1}-abc.partial`);
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    let inCleanup!: () => void;
    const cleanupStarted = new Promise<void>((resolve) => {
      inCleanup = resolve;
    });
    const stdin = new FakeStdin();
    exportMock.mockImplementationOnce(async (o: ExportOptions) => {
      writeFileSync(partial, 'x');
      mkdirSync(work);
      writeFileSync(otherPartial, 'x');
      o.onProgress?.({ phase: 'write', done: 1, total: 2, entry: 'a' });
      stdin.emit('end');
      expect(o.signal?.aborted).toBe(true);
      inCleanup();
      await delayed;
      throw new core.BundleEditorError(core.ERROR_CODES.ABORTED, {});
    });
    const { io, stderr, stdout } = newIO();
    const running = main(['export', 'in.bundle', '--project', 'p.mask.json', '-o', out, '--json', '--progress-json', '--work-dir', workDir], { ...io, stdin });
    await cleanupStarted;
    const stderrBefore = stderr.text.length;
    expect(exitSpy).not.toHaveBeenCalled();
    process.emit('SIGINT', 'SIGINT');
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(130);
    expect(existsSync(partial)).toBe(false);
    expect(existsSync(work)).toBe(false);
    expect(existsSync(otherPartial)).toBe(true);
    expect(stderr.text.slice(stderrBefore)).toBe('');
    expect(stderr.text).not.toContain(t('error.interrupted'));
    release();
    expect(await running).toBe(130);
    expect(stdout.text).toBe('');
  });
});

describe('UT-646 --progress-json と mask-service はヘルプに出ない', () => {
  it('UT-646 a. --help b. export --help は 0 で隠したものを含まない', async () => {
    const a = await exec(['--help']);
    const b = await exec(['export', '--help']);
    for (const r of [a, b]) {
      expect(r.code).toBe(0);
      expect(r.stdout).not.toContain('progress-json');
      expect(r.stdout).not.toContain('mask-service');
    }
    expect(b.stdout).toContain('--project');
  });

  it('UT-646 c. mask-service に bundle を渡さないと 2 で usage.missingArgument', async () => {
    const c = await exec(['mask-service']);
    expect(c.code).toBe(2);
    expect(c.stderr).toContain(t('usage.missingArgument'));
  });
});
