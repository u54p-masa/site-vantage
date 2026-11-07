// 同梱する uv の取得(詳細設計 §66.5)。版を固定した公式の配布物(GitHub Releases)と、その .sha256 を取って照合し、
// tools/uv/<OS>/ へ uv(.exe)だけを展開する。組み立て(package-win.ts・package-linux.ts)は uv-bundle.ts の stageUv でここから写す。
// 取得物は Electron と同じキャッシュの根(.package/cache)の下の uv/<版>/ に置き、使うたびに照合し直す。tools/uv/ は .gitignore に入れてある。
// node scripts/fetch-uv.ts [--platform win32|linux]   (site-vantage/ で npm run fetch-uv。既定は動いている OS)
// 終了コード: 0 は置いた・置いてあった、1 は取得・照合・展開の失敗(標準エラーに 1 行)。
import { spawn } from 'node:child_process';
import { chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PackageError, extractZipEntries, parseShasums, sha256File, type FetchLike } from './package/fetch.ts';
import type { RunLike } from './package/stage.ts';

/** 同梱する uv の版(固定)。 */
export const UV_VERSION = '0.13.7';

export type UvPlatform = 'win32' | 'linux';

/** OS ごとの配布物の名前・書庫の中の uv のパス・置く名前。 */
export const UV_ASSETS: Readonly<Record<UvPlatform, { readonly asset: string; readonly entry: string; readonly binary: string }>> = {
  win32: { asset: 'uv-x86_64-pc-windows-msvc.zip', entry: 'uv.exe', binary: 'uv.exe' },
  linux: { asset: 'uv-x86_64-unknown-linux-gnu.tar.gz', entry: 'uv-x86_64-unknown-linux-gnu/uv', binary: 'uv' },
};

/** 取得済みの印(`<版> <資産の SHA-256>`)。今の定数と合えば取り直さない。 */
export const UV_MARK_FILE = '.uv-version';

/** 配布物と .sha256 の取得元。 */
export function uvAssetUrls(platform: UvPlatform, version: string = UV_VERSION): { readonly asset: string; readonly sha256: string } {
  const asset = `https://github.com/astral-sh/uv/releases/download/${version}/${UV_ASSETS[platform].asset}`;
  return { asset, sha256: `${asset}.sha256` };
}

/** 展開先のフォルダ(tools/uv/<OS>)。 */
export const uvToolsDir = (appRoot: string, platform: UvPlatform): string => join(appRoot, 'tools', 'uv', platform);

/** 展開先の uv(tools/uv/<OS>/uv(.exe))。 */
export const uvToolsPath = (appRoot: string, platform: UvPlatform): string => join(uvToolsDir(appRoot, platform), UV_ASSETS[platform].binary);

/** 取得物のキャッシュ(.package/cache/uv/<版>)。 */
export const uvCacheDir = (appRoot: string, version: string = UV_VERSION): string => join(appRoot, '.package', 'cache', 'uv', version);

/** url を dest へ書く(途中は .part に書いて改名する。失敗は止める)。 */
async function download(fetchFn: FetchLike, url: string, dest: string): Promise<void> {
  const part = `${dest}.part`;
  try {
    let res;
    try {
      res = await fetchFn(url);
    } catch (error) {
      throw new PackageError(`取得できません: ${url}(${error instanceof Error ? error.message : String(error)})`);
    }
    if (!res.ok || res.body === null) throw new PackageError(`取得できません: ${url}(HTTP ${res.status})`);
    await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>), createWriteStream(part));
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
  renameSync(part, dest);
}

export interface EnsureUvInput {
  /** site-vantage/。 */
  readonly appRoot: string;
  readonly platform: UvPlatform;
  readonly fetchFn: FetchLike;
  /** tar.gz を開く子(tar -xzf)。 */
  readonly run: RunLike;
  readonly log?: (line: string) => void;
}

/** uv を取得・照合して tools/uv/<OS>/ へ置き、そのパスを返す。印が今の版と SHA-256 に合い、実行ファイルが在れば何もしない。 */
export async function ensureUv(input: EnsureUvInput): Promise<string> {
  const log = input.log ?? (() => {});
  const { asset, entry } = UV_ASSETS[input.platform];
  const urls = uvAssetUrls(input.platform);
  const cache = uvCacheDir(input.appRoot);
  mkdirSync(cache, { recursive: true });
  // 1. .sha256 を取り(キャッシュに在れば使う)、資産の SHA-256 を読む。
  const shaPath = join(cache, `${asset}.sha256`);
  if (!existsSync(shaPath)) {
    log(`取得: ${urls.sha256}`);
    await download(input.fetchFn, urls.sha256, shaPath);
  }
  const expected = parseShasums(readFileSync(shaPath, 'utf8'), asset);
  const dir = uvToolsDir(input.appRoot, input.platform);
  const dest = uvToolsPath(input.appRoot, input.platform);
  const mark = join(dir, UV_MARK_FILE);
  const stamp = `${UV_VERSION} ${expected}\n`;
  if (existsSync(dest) && existsSync(mark) && readFileSync(mark, 'utf8') === stamp) {
    log(`取得済み: ${dest}(uv ${UV_VERSION})`);
    return dest;
  }
  // 2. 資産を取り(キャッシュに在るものも)照合する。
  const assetPath = join(cache, asset);
  if (!existsSync(assetPath)) {
    log(`取得: ${urls.asset}`);
    await download(input.fetchFn, urls.asset, assetPath);
  }
  const actual = await sha256File(assetPath);
  if (actual !== expected) throw new PackageError(`${assetPath} が ${asset}.sha256 と合いません(期待 ${expected}・実際 ${actual})。このファイルを消してから流し直してください`);
  // 3. uv だけを取り出して置く(印は最後に書く。途中で止まったら次に取り直す)。
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (input.platform === 'win32') {
    await extractZipEntries(assetPath, new Map([[entry, dest]]));
  } else {
    const tmp = mkdtempSync(join(cache, 'x-'));
    try {
      const r = await input.run('tar', ['-xzf', assetPath, '-C', tmp, entry], { cwd: tmp });
      const from = join(tmp, entry);
      if (r.status !== 0 || !existsSync(from)) throw new PackageError(`${asset} から ${entry} を取り出せません(tar の終了コード ${String(r.status)})`);
      copyFileSync(from, dest);
      chmodSync(dest, 0o755);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  writeFileSync(mark, stamp);
  log(`展開: ${dest}(uv ${UV_VERSION}・SHA-256 ${expected})`);
  return dest;
}

/** 引数(--platform win32|linux。省くと動いている OS)。 */
export function parseFetchUvArgs(argv: readonly string[], current: NodeJS.Platform): UvPlatform {
  if (argv.length === 0) {
    if (current === 'win32' || current === 'linux') return current;
    throw new PackageError(`この OS(${current})の uv は同梱しません。--platform win32 か linux を付けてください`);
  }
  if (argv.length === 2 && argv[0] === '--platform' && (argv[1] === 'win32' || argv[1] === 'linux')) return argv[1];
  throw new PackageError(`引数が違います: ${argv.join(' ')}(使い方: node scripts/fetch-uv.ts [--platform win32|linux])`);
}

/** 子プロセスを起こし、標準出力を集めて終わりを待つ(標準エラーはそのまま流す)。 */
export const spawnRun: RunLike = (command, args, options) =>
  new Promise((resolvePromise, reject) => {
    const child = spawn(command, [...args], { cwd: options.cwd, stdio: ['ignore', 'pipe', 'inherit'], shell: false });
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => resolvePromise({ status, stdout }));
  });

export interface FetchUvCliDeps {
  readonly appRoot: string;
  /** 動いている OS(--platform を省いたときの既定)。 */
  readonly current: NodeJS.Platform;
  readonly fetchFn: FetchLike;
  readonly run: RunLike;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
}

/** CLI の入口。終了コードを返す(0 は置いた・置いてあった、1 は失敗で error に 1 行)。 */
export async function fetchUvCli(argv: readonly string[], deps: FetchUvCliDeps): Promise<number> {
  try {
    const platform = parseFetchUvArgs(argv, deps.current);
    await ensureUv({ appRoot: deps.appRoot, platform, fetchFn: deps.fetchFn, run: deps.run, log: deps.log });
    return 0;
  } catch (error) {
    deps.error(error instanceof PackageError ? error.message : String(error));
    return 1;
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  process.exitCode = await fetchUvCli(process.argv.slice(2), {
    appRoot: fileURLToPath(new URL('..', import.meta.url)),
    current: process.platform,
    fetchFn: globalThis.fetch as unknown as FetchLike,
    run: spawnRun,
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  });
}
