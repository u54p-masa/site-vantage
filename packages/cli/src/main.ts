#!/usr/bin/env node
// CLI の入口(詳細設計 §3.5・§4.11)。commander の組み立て・終了コードの決定・SIGINT。
// process.exit を呼ぶのはこのファイルだけ。コマンドの関数は終了コードを返す。
import { realpathSync } from 'node:fs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Command, CommanderError, Option } from 'commander';
import { BundleEditorError, ERROR_CODES, WORK_DIR_PREFIX } from '@bundle-editor/core';
import { exportCommand } from './commands/export.ts';
import { initCommand } from './commands/init.ts';
import { inspectCommand } from './commands/inspect.ts';
import { roundtripCommand } from './commands/roundtrip.ts';
import { maskServiceCommand } from './mask-service/service.ts';
import { t, type TParams } from './i18n/t.ts';
import { stdinOf, type CliIO, type CommandContext, type InputSource, type OutputSink, type WriteCommandOptions } from './output/json.ts';
import { ProgressJsonWriter } from './output/progress-json.ts';

/** 終了コード(詳細設計 §3.5)。 */
export const EXIT_CODE = { OK: 0, MISMATCH: 1, ERROR: 2, INTERRUPTED: 130 } as const;

/** 引数の誤り(辞書の usage.<key> で表示して 2 で終える)。 */
export class UsageError extends Error {
  readonly key: string;
  readonly params: TParams;

  constructor(key: string, params: TParams = {}) {
    super(key);
    this.name = 'UsageError';
    this.key = key;
    this.params = params;
  }
}

/** --jobs を検査する(1 以上の整数)。省いたときは undefined を返し、既定の数は core が決める(core の defaultJobs)。 */
export function parseJobs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[0-9]+$/.test(value) || Number(value) < 1) throw new UsageError('invalidJobs', { value });
  return Number(value);
}

/** --work-dir を検査する(在るフォルダ)。 */
export function checkWorkDir(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  let isDir = false;
  try {
    isDir = fs.statSync(value).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new UsageError('workDirNotFound', { path: value });
  return value;
}

/** commander のヘルプの見出しを辞書の文言に置き換える。 */
const HELP_TITLES: Readonly<Record<string, string>> = {
  'Usage:': 'help.usage',
  'Arguments:': 'help.arguments',
  'Options:': 'help.options',
  'Global Options:': 'help.globalOptions',
  'Commands:': 'help.commands',
};

/**
 * 必須の任意指定が無いとき、commander が渡す Option の flags を差し込んで UsageError にする。
 * commander の CommanderError は code と英語の文言しか持たず、どの任意指定かを辞書へ渡せないため。
 */
class BundleEditorCommand extends Command {
  override createCommand(name?: string): Command {
    return new BundleEditorCommand(name);
  }

  missingMandatoryOptionValue(option: { readonly flags: string }): never {
    throw new UsageError('missingMandatoryOptionValue', { option: option.flags });
  }
}

interface RawWriteOptions {
  jobs?: string;
  workDir?: string;
  force?: boolean;
}

const writeOptionsOf = (raw: RawWriteOptions): WriteCommandOptions => {
  const workDir = checkWorkDir(raw.workDir);
  const jobs = parseJobs(raw.jobs);
  return {
    force: raw.force === true,
    ...(jobs === undefined ? {} : { jobs }),
    ...(workDir === undefined ? {} : { workDir }),
  };
};

/**
 * commander のプログラムを組む。各コマンドの終了コードは setExitCode で受ける。
 * exitOverride にして commander の既定の終了コード 1(不一致と衝突する)を使わない。英語の既定文言は出さない。
 * onProgressJson は export に --progress-json が付いていたとき、任意指定の検査より前に 1 度呼ぶ(詳細設計 §3.5.1)。
 */
export function buildProgram(
  context: CommandContext,
  setExitCode: (code: number) => void,
  onWriteTarget: (dirs: readonly string[]) => void = () => undefined,
  onProgressJson: () => void = () => undefined,
): Command {
  const program = new BundleEditorCommand();
  program
    .name('bundle-editor')
    .description(t('cli.description'))
    .exitOverride()
    .configureOutput({
      writeOut: (s) => context.io.stdout.write(s),
      writeErr: () => undefined,
      outputError: () => undefined,
    })
    .configureHelp({
      styleTitle: (title) => {
        const key = HELP_TITLES[title];
        return key === undefined ? title : t(key);
      },
    })
    .helpOption('-h, --help', t('cli.optHelp'))
    .helpCommand('help [command]', t('cli.helpCommandDescription'));

  program
    .command('inspect')
    .description(t('cli.inspectDescription'))
    .argument('<bundle>', t('cli.argBundle'))
    .option('--json', t('cli.optJson'))
    .action(async (bundle: string, opts: { json?: boolean }) => {
      setExitCode(await inspectCommand(bundle, { json: opts.json === true }, context));
    });

  program
    .command('roundtrip')
    .description(t('cli.roundtripDescription'))
    .argument('<bundle>', t('cli.argBundle'))
    .option('-o, --output <out>', t('cli.optRoundtripOutput'))
    .option('--json', t('cli.optJson'))
    .option('--recompress', t('cli.optRecompress'))
    .option('--jobs <n>', t('cli.optJobs'))
    .option('--work-dir <dir>', t('cli.optWorkDir'))
    .option('--force', t('cli.optForce'))
    .action(async (bundle: string, opts: RawWriteOptions & { output?: string; json?: boolean; recompress?: boolean }) => {
      const options = {
        ...writeOptionsOf(opts),
        json: opts.json === true,
        recompress: opts.recompress === true,
        ...(opts.output === undefined ? {} : { output: opts.output }),
      };
      onWriteTarget(leftoverDirsOf(options.output, options.workDir));
      setExitCode(await roundtripCommand(bundle, options, context));
    });

  program
    .command('export')
    .description(t('cli.exportDescription'))
    .argument('[bundle]', t('cli.argExportBundle'))
    .requiredOption('--project <mask.json>', t('cli.optProject'))
    .requiredOption('-o, --output <out>', t('cli.optExportOutput'))
    .option('--json', t('cli.optJson'))
    .option('--jobs <n>', t('cli.optJobs'))
    .option('--work-dir <dir>', t('cli.optWorkDir'))
    .option('--force', t('cli.optForce'))
    // アプリから起こすための任意指定(ヘルプに出さない。詳細設計 §3.5.1)。
    .addOption(new Option('--progress-json').hideHelp())
    .action(
      async (
        bundle: string | undefined,
        opts: RawWriteOptions & { project: string; output: string; json?: boolean; progressJson?: boolean },
      ) => {
        const progressJson = opts.progressJson === true;
        if (progressJson) onProgressJson();
        const options = { ...writeOptionsOf(opts), project: opts.project, output: opts.output, json: opts.json === true, progressJson };
        onWriteTarget(leftoverDirsOf(options.output, options.workDir));
        setExitCode(await exportCommand(bundle, options, context));
      },
    );

  // 隠しサブコマンド(ヘルプに出さない。詳細設計 §3.5.2)。読み取りプロセスのマスクのヘルパーとして起こされる。
  program
    .command('mask-service', { hidden: true })
    .argument('<bundle>', t('cli.argBundle'))
    .action(async (bundle: string) => {
      setExitCode(await maskServiceCommand(bundle, context));
    });

  program
    .command('init')
    .description(t('cli.initDescription'))
    .argument('<bundle>', t('cli.argBundle'))
    .option('-o, --output <mask.json>', t('cli.optInitOutput'))
    .option('--force', t('cli.optForce'))
    .action(async (bundle: string, opts: { output?: string; force?: boolean }) => {
      const options = { force: opts.force === true, ...(opts.output === undefined ? {} : { output: opts.output }) };
      setExitCode(await initCommand(bundle, options, context));
    });

  return program;
}

/**
 * 例外を表示して終了コードを決める。progressJson のときは core の失敗を error の行 1 つで出し、中断の 130 では何も出さない(詳細設計 §3.5.1)。
 * 引数の誤り(commander・UsageError)はどちらでも人が読む文言で出す(読み手は error の行の無い 2 を起こし方の誤りとして扱う)。
 */
export function reportError(error: unknown, io: CliIO, interrupted: boolean, progressJson = false): number {
  if (error instanceof CommanderError) {
    if (error.code === 'commander.helpDisplayed' || error.code === 'commander.help' || error.code === 'commander.version') {
      return EXIT_CODE.OK;
    }
    const key = `usage.${error.code.replace(/^commander\./, '')}`;
    let message: string;
    try {
      message = t(key);
    } catch {
      message = t('usage.error');
    }
    io.stderr.write(`${message}\n${t('usage.hint')}\n`);
    return EXIT_CODE.ERROR;
  }
  if (error instanceof UsageError) {
    io.stderr.write(`${t(`usage.${error.key}`, error.params)}\n${t('usage.hint')}\n`);
    return EXIT_CODE.ERROR;
  }
  if (error instanceof BundleEditorError && error.code === ERROR_CODES.ABORTED && interrupted) {
    if (!progressJson) io.stderr.write(`${t('error.interrupted')}\n`);
    return EXIT_CODE.INTERRUPTED;
  }
  const e =
    error instanceof BundleEditorError
      ? error
      : new BundleEditorError(ERROR_CODES.INTERNAL, { message: error instanceof Error ? error.message : String(error) }, { cause: error });
  if (progressJson) new ProgressJsonWriter(io.stderr).error(e.code, e.params);
  else io.stderr.write(`${t(`error.${e.code}`, e.params)}\n`);
  return EXIT_CODE.ERROR;
}

/** 出力の一時ファイルの名前 .<出力名>.<pid>-<乱数>.partial から pid を取る形(詳細設計 §2.7)。 */
const PARTIAL_NAME = /^\..+\.([0-9]+)-[^.]+\.partial$/;

/** 書き出しのコマンドの残骸を探すフォルダ(出力先のフォルダと、--work-dir か OS の一時フォルダ)。 */
export function leftoverDirsOf(output: string | undefined, workDir: string | undefined): string[] {
  const dirs = [workDir ?? os.tmpdir()];
  if (output !== undefined) dirs.push(path.dirname(path.resolve(output)));
  return dirs;
}

/**
 * 後片付けの途中で 2 度目の SIGINT を受けたときに、消せるもの(出力の一時ファイルと作業領域)を同期で消す。
 * 詳細設計 §3.5・§5.5。dirs の直下から、名前に自分の pid を持つ .partial のファイルと bundle-editor-<pid>- で始まるフォルダだけを消す。
 * 他のプロセスのものには触らない。消せないものは飛ばす(例外を出さない)。
 */
export function removeLeftoversSync(dirs: readonly string[], pid: number = process.pid): void {
  const workPrefix = `${WORK_DIR_PREFIX}${pid}-`;
  for (const dir of new Set(dirs)) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const isWorkDir = entry.isDirectory() && entry.name.startsWith(workPrefix);
      const isPartial = entry.isFile() && PARTIAL_NAME.exec(entry.name)?.[1] === String(pid);
      if (!isWorkDir && !isPartial) continue;
      try {
        fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true });
      } catch {
        // 消せないものは残す(2 度目の SIGINT は直ちに終えることを優先する)。
      }
    }
  }
}

/**
 * 標準入力の終わり(end・close・error のどれか)を見張る(詳細設計 §3.5.1)。データは読み捨てる。見張りを解く関数を返す。
 * --progress-json のときだけ呼ぶ(付けないときは標準入力に触らない。< /dev/null で流すスクリプトがすぐ中断しないため)。
 */
export function watchStdinEnd(stdin: InputSource, onEnd: () => void): () => void {
  const drain = (): void => undefined;
  const end = (): void => onEnd();
  const error = (): void => onEnd();
  stdin.on('data', drain);
  stdin.on('end', end);
  stdin.on('close', end);
  stdin.on('error', error);
  return () => {
    stdin.off('data', drain);
    stdin.off('end', end);
    stdin.off('close', end);
    stdin.off('error', error);
  };
}

/**
 * 引数の列(process.argv.slice(2) の形)を受けて実行し、終了コードを返す。実行中は SIGINT を受け、
 * 1 度目で中断して後片付けの完了を待ち 130、後片付けの途中の 2 度目は同期で消して直ちに process.exit(130)。
 * export --progress-json のときは標準入力の終わりも 1 度目の中断として扱い、その後の SIGINT は 2 度目になる(詳細設計 §3.5.1・§5.5)。
 */
export async function main(argv: readonly string[], io: CliIO = { stdout: process.stdout, stderr: process.stderr }): Promise<number> {
  const controller = new AbortController();
  let interrupted = false;
  let progressJson = false;
  let unwatchStdin: (() => void) | null = null;
  let leftoverDirs: readonly string[] = [];
  /** 1 度目の中断(SIGINT・標準入力の終わり)。既に中断していれば false。 */
  const interruptOnce = (): boolean => {
    if (interrupted) return false;
    interrupted = true;
    controller.abort();
    return true;
  };
  const onSigint = (): void => {
    if (interruptOnce()) return;
    try {
      removeLeftoversSync(leftoverDirs);
    } finally {
      if (!progressJson) io.stderr.write(`${t('error.interrupted')}\n`);
      process.exit(EXIT_CODE.INTERRUPTED);
    }
  };
  process.on('SIGINT', onSigint);
  let exitCode: number = EXIT_CODE.OK;
  try {
    const program = buildProgram(
      { io, signal: controller.signal },
      (code) => {
        exitCode = code;
      },
      (dirs) => {
        leftoverDirs = dirs;
      },
      () => {
        progressJson = true;
        unwatchStdin = watchStdinEnd(stdinOf(io), () => {
          interruptOnce();
        });
      },
    );
    await program.parseAsync([...argv], { from: 'user' });
    return exitCode;
  } catch (error) {
    return reportError(error, io, interrupted, progressJson);
  } finally {
    process.off('SIGINT', onSigint);
    (unwatchStdin as (() => void) | null)?.();
  }
}

/**
 * 口へ書いたものが出し切られるのを待つ(詳細設計 §4.11)。空の文字列を書き、その完了の通知(= それより前の書き込みが済んだ)で戻る。
 * Linux の Node はパイプへ非同期で書き、容量(64 KiB)を超えた分は待ち行列に残るので、待たずに process.exit すると捨てられる。
 * 口が閉じた(読み手が先に終えた EPIPE など)ときも戻る。write にコールバックを取らない口(試験の受け手)は待たない。
 */
export function flushOutput(out: OutputSink): Promise<void> {
  if (!isStream(out)) return Promise.resolve();
  const stream = out;
  return new Promise((resolve) => {
    const done = (): void => resolve();
    // error の受け手は外さない: 書き込みの失敗はコールバックの後に error でも届き、受け手が無いと例外で落ちる(この後すぐ終えるので残してよい)。
    stream.on('error', done);
    stream.once('close', done);
    stream.write('', () => done());
  });
}

const isStream = (out: OutputSink): out is NodeJS.WritableStream =>
  typeof (out as Partial<NodeJS.WritableStream>).once === 'function' && typeof (out as Partial<NodeJS.WritableStream>).off === 'function';

/** main を実行し、標準出力・標準エラーを出し切ってから process.exit で終える(bin の入口)。 */
export async function run(argv: readonly string[], io?: CliIO): Promise<void> {
  const code = await main(argv, io);
  const target = io ?? { stdout: process.stdout, stderr: process.stderr };
  await Promise.all([flushOutput(target.stdout), flushOutput(target.stderr)]);
  process.exit(code);
}

const isEntryPoint = (): boolean => {
  const script = process.argv[1];
  if (script === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(script)).href;
  } catch {
    return false;
  }
};

/**
 * glibc の malloc に渡す環境変数(詳細設計 §4.11・§4.19)。mmap に回す大きさの閾値を固定して、動的な引き上げを止める。
 * 既定のままだと、一度 mmap で取って返した大きさまで閾値が上がり(上限 32 MiB)、以後のタイル・nvr 級のバイト列がスレッドごとの arena に
 * 取られて、返した後も RSS に残る(worker・libuv・libvips のスレッドの数だけ arena が育つ)。
 */
export const MALLOC_ENV: Readonly<Record<string, string>> = { MALLOC_MMAP_THRESHOLD_: '262144' };

/** reexecWithMallocEnv が見る process の口(試験で差し替える)。 */
export type ReexecProcess = Pick<NodeJS.Process, 'platform' | 'env' | 'execPath' | 'execArgv' | 'argv'> & {
  readonly execve?: (file: string, args: readonly string[], env: NodeJS.ProcessEnv) => never;
};

/**
 * Linux で MALLOC_ENV の変数が 1 つも無ければ、それを足した環境で同じ引数のまま自分を execve し直す(戻らない)。
 * 環境変数は起動時にしか読まれないため。既に在る(利用者が自分で決めた・execve し直した後)・Linux でない・execve が無い・失敗したら何もせず false。
 */
export function reexecWithMallocEnv(proc: ReexecProcess = process): boolean {
  if (proc.platform !== 'linux' || proc.execve === undefined) return false;
  if (Object.keys(MALLOC_ENV).some((name) => proc.env[name] !== undefined)) return false;
  try {
    proc.execve(proc.execPath, [proc.execPath, ...proc.execArgv, ...proc.argv.slice(1)], { ...proc.env, ...MALLOC_ENV });
  } catch {
    // execve できなければそのまま続ける(メモリが増えるだけで、結果は変わらない)。
  }
  return false;
}

if (isEntryPoint()) {
  reexecWithMallocEnv();
  void run(process.argv.slice(2));
}
