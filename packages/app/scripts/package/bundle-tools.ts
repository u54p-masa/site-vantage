// マスクの書き出しの道具(同梱の Node・bundle-editor の CLI・その依存)の配置と確かめ(詳細設計 §73.10)。
// 置き場は <resources>/bundle-tools/ の下の node/(node か node.exe と LICENSE)・cli/(package.json と dist/)・node_modules/。
// 依存は直下の package-lock.json から CLI の分だけを対象の OS 向けに作業フォルダへ npm ci で入れ、expectedToolPackages の集合だけを写す
// (bundle-editor の scripts/package/stage.ts の流儀)。sharp はここにだけ置き、Electron のプロセスは読まない(mask-tools.ts が子の引数に渡すだけ)。
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { PackageError, findShasum, sha256File, type FetchLike } from './fetch.ts';
import { BUNDLED_NODE_VERSION, WIN_NODE_SHASUMS_NAME, archiveNodeSha256, ensureNode, nodeArtifact, nodeBinaryName, nodeCacheDir, type ToolsTarget } from './fetch-node.ts';
import { copyTree, type RunLike } from './stage.ts';
import { readElfMachine, readHead, readPeMachine } from './verify.ts';

/** resources/ の下の置き場の名前(src/main/mask/mask-tools.ts の MASK_TOOLS_DIR と同じ)。 */
export const BUNDLE_TOOLS_DIR = 'bundle-tools';

/** 依存を入れる npm ci の引数(CLI の本番の依存だけを対象の OS・x64 向けに。linux は glibc の sharp を選ばせる)。 */
export const BUNDLE_TOOLS_NPM_CI_ARGS: Readonly<Record<ToolsTarget, readonly string[]>> = {
  win32: ['ci', '--workspace=@bundle-editor/cli', '--omit=dev', '--os=win32', '--cpu=x64', '--ignore-scripts', '--no-audit', '--no-fund'],
  linux: ['ci', '--workspace=@bundle-editor/cli', '--omit=dev', '--os=linux', '--cpu=x64', '--libc=glibc', '--ignore-scripts', '--no-audit', '--no-fund'],
};

/** 置いてよい @img/sharp-*(対象の OS の native だけ)。 */
export const ALLOWED_SHARP_NATIVE: Readonly<Record<ToolsTarget, readonly string[]>> = {
  win32: ['sharp-win32-x64'],
  linux: ['sharp-linux-x64', 'sharp-libvips-linux-x64'],
};

// ---- 期待する依存の集合 ----

interface LockEntry {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly dev?: boolean;
  readonly os?: readonly string[];
  readonly cpu?: readonly string[];
  readonly libc?: readonly string[];
  readonly link?: boolean;
  readonly resolved?: string;
}

/** npm の os・cpu・libc の指定(否定の ! を含む)が value に合うか。指定が無ければ合う。value が null(win32 の libc)なら指定があれば合わない。 */
function matches(list: readonly string[] | undefined, value: string | null): boolean {
  if (list === undefined || list.length === 0) return true;
  if (value === null) return false;
  if (list.includes(`!${value}`)) return false;
  const positive = list.filter((v) => !v.startsWith('!'));
  return positive.length === 0 || positive.includes(value);
}

/** location から name を Node の解決と同じく親へ辿って探す。 */
function resolveIn(packages: Readonly<Record<string, LockEntry>>, location: string, name: string): string | null {
  const parts = location === '' ? [] : location.split('/');
  for (let k = parts.length; k >= 0; k--) {
    const prefix = parts.slice(0, k).join('/');
    if (k > 0 && parts[k - 1] === 'node_modules') continue;
    const candidate = prefix === '' ? `node_modules/${name}` : `${prefix}/node_modules/${name}`;
    if (packages[candidate] !== undefined) return candidate;
  }
  return null;
}

/** lockfile の置き場を bundle-tools/node_modules の中の置き場へ写す。cli の下の入れ子は置けない(cli/node_modules を作らない)。 */
function toToolsPath(location: string): string {
  if (location === 'packages/core') return '@bundle-editor/core';
  if (location.startsWith('packages/core/node_modules/')) return `@bundle-editor/core/${location.slice('packages/core/'.length)}`;
  if (location.startsWith('node_modules/')) return location.slice('node_modules/'.length);
  throw new PackageError(`bundle-tools に置けない依存の置き場です: ${location}`);
}

/** lockfile の置き場を、npm ci を流した作業フォルダの中のパスへ写す(core は作業フォルダに無いので呼び手が別に扱う)。 */
function workPathOf(workDir: string, toolsPath: string): string {
  if (toolsPath.startsWith('@bundle-editor/core/')) return join(workDir, 'packages', 'core', toolsPath.slice('@bundle-editor/core/'.length));
  return join(workDir, 'node_modules', toolsPath);
}

/**
 * lockfile から決まる、bundle-tools/node_modules に入るパッケージの集合(置き場の相対パス。並べて返す)。
 * CLI(packages/cli)の dependencies と optionalDependencies を辿り、dev を除き、os・cpu・libc が対象(x64。linux は glibc)に合うものだけ。
 * ワークスペースのリンクは先を辿る。lockfile に無い必須の依存は止める。
 */
export function expectedToolPackages(lockfile: unknown, target: ToolsTarget): readonly string[] {
  const packages = ((lockfile as { packages?: unknown } | null)?.packages ?? {}) as Readonly<Record<string, LockEntry>>;
  const libc = target === 'linux' ? 'glibc' : null;
  const result = new Set<string>();
  const seen = new Set<string>();
  const visit = (location: string): void => {
    if (seen.has(location)) return;
    seen.add(location);
    const entry = packages[location] as LockEntry;
    const deps: [string, boolean][] = [
      ...Object.keys(entry.dependencies ?? {}).map((n): [string, boolean] => [n, false]),
      ...Object.keys(entry.optionalDependencies ?? {}).map((n): [string, boolean] => [n, true]),
    ];
    for (const [name, optional] of deps) {
      let found = resolveIn(packages, location, name);
      if (found === null) {
        if (optional) continue;
        throw new PackageError(`package-lock.json に ${name}(${location} の依存)がありません`);
      }
      let dep = packages[found] as LockEntry;
      if (dep.link === true && typeof dep.resolved === 'string') {
        found = dep.resolved;
        dep = packages[found] ?? {};
      }
      if (dep.dev === true || !matches(dep.os, target) || !matches(dep.cpu, 'x64') || !matches(dep.libc, libc)) continue;
      result.add(toToolsPath(found));
      visit(found);
    }
  };
  if (packages['packages/cli'] === undefined) throw new PackageError('package-lock.json に packages/cli がありません');
  visit('packages/cli');
  return [...result].sort();
}

// ---- 配置 ----

export interface StageBundleToolsInput {
  readonly target: ToolsTarget;
  /** 作業フォルダの resources(electron-builder の extraResources が resources/bundle-tools を置く)。 */
  readonly resourcesDir: string;
  /** リポジトリの根(package-lock.json と packages/core・packages/cli)。 */
  readonly repoRoot: string;
  /** npm ci を流す作業フォルダ(作り直す)。 */
  readonly workDir: string;
  /** 子プロセスの口(既定は npm を shell: false で起こす)。 */
  readonly run?: RunLike;
  readonly fetchFn?: FetchLike;
  /** Node の取得物のキャッシュ(既定 nodeCacheDir())。 */
  readonly nodeCacheDir?: string;
  readonly log?: (line: string) => void;
}

/** 子プロセスを起こして終わりを待つ(標準出力を集め、標準エラーはそのまま流す)。 */
const spawnRun: RunLike = (command, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { cwd: options.cwd, stdio: ['ignore', 'pipe', 'inherit'], shell: false });
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout }));
  });

/** パッケージのフォルダを写す(入れ子の node_modules は集合の別の項目として写すので外す。リンクは止める)。 */
function copyPackage(src: string, dest: string): void {
  if (!existsSync(src)) throw new PackageError(`npm ci が ${src} を入れませんでした(lockfile の集合に在ります)`);
  if (lstatSync(src).isSymbolicLink()) throw new PackageError(`シンボリックリンクは配布物に置けません: ${src}`);
  copyTree(src, dest, new Set(['node_modules']));
}

/** <resources>/bundle-tools/{node,cli,node_modules} を組み立てる(置き場は作り直す)。 */
export async function stageBundleTools(input: StageBundleToolsInput): Promise<void> {
  const log = input.log ?? (() => {});
  const run = input.run ?? spawnRun;
  const tools = join(input.resourcesDir, BUNDLE_TOOLS_DIR);
  rmSync(tools, { recursive: true, force: true });
  mkdirSync(tools, { recursive: true });

  // 1. Node(照合した書庫から node と LICENSE だけ)。
  const node = await ensureNode(input.target, join(tools, 'node'), { cacheDir: input.nodeCacheDir, fetchFn: input.fetchFn, log });
  log(`同梱の Node ${BUNDLED_NODE_VERSION}(${input.target}-x64): ${node.node}(sha256 ${node.sha256})`);

  // 2. 作業フォルダに lockfile と 3 つの package.json だけを置き、CLI の本番の依存を対象の OS 向けに入れる。
  rmSync(input.workDir, { recursive: true, force: true });
  mkdirSync(input.workDir, { recursive: true });
  for (const f of ['package.json', 'package-lock.json']) copyFileSync(join(input.repoRoot, f), join(input.workDir, f));
  for (const p of ['core', 'cli']) {
    mkdirSync(join(input.workDir, 'packages', p), { recursive: true });
    copyFileSync(join(input.repoRoot, 'packages', p, 'package.json'), join(input.workDir, 'packages', p, 'package.json'));
  }
  const result = await run('npm', BUNDLE_TOOLS_NPM_CI_ARGS[input.target], { cwd: input.workDir });
  if (result.status !== 0) throw new PackageError(`npm ci(書き出しの道具の依存)が失敗しました(終了コード ${String(result.status)})`);

  // 3. 集合のパッケージだけを写す。core は作業フォルダのリンクでなく、リポジトリの package.json と dist を写す。
  const expected = expectedToolPackages(JSON.parse(readFileSync(join(input.repoRoot, 'package-lock.json'), 'utf8')) as unknown, input.target);
  const nodeModules = join(tools, 'node_modules');
  for (const p of expected) {
    const dest = join(nodeModules, p);
    if (p === '@bundle-editor/core') {
      const core = join(input.repoRoot, 'packages', 'core');
      mkdirSync(dest, { recursive: true });
      copyFileSync(join(core, 'package.json'), join(dest, 'package.json'));
      copyTree(join(core, 'dist'), join(dest, 'dist'));
    } else copyPackage(workPathOf(input.workDir, p), dest);
  }
  const skipped = installedTopLevel(join(input.workDir, 'node_modules')).filter((n) => !expected.includes(n) && !n.startsWith('@bundle-editor/'));
  log(`写さなかった依存(lockfile の集合に無い): ${skipped.length === 0 ? 'なし' : skipped.join(', ')}`);

  // 4. CLI の package.json と dist。
  const cli = join(tools, 'cli');
  mkdirSync(cli, { recursive: true });
  copyFileSync(join(input.repoRoot, 'packages', 'cli', 'package.json'), join(cli, 'package.json'));
  copyTree(join(input.repoRoot, 'packages', 'cli', 'dist'), join(cli, 'dist'));
}

/** node_modules の直下のパッケージの名前(スコープの下も。. で始まるものは除く)。 */
function installedTopLevel(nodeModules: string): string[] {
  const names: string[] = [];
  for (const n of readdirSafe(nodeModules)) {
    if (n.startsWith('.')) continue;
    if (n.startsWith('@')) for (const m of readdirSafe(join(nodeModules, n))) names.push(`${n}/${m}`);
    else names.push(n);
  }
  return names;
}

function readdirSafe(dir: string): string[] {
  try {
    return lstatSync(dir).isDirectory() ? readdirSync(dir) : [];
  } catch {
    return [];
  }
}

// ---- 確かめ ----

export interface VerifyBundleToolsInput {
  readonly target: ToolsTarget;
  /** 展開済みフォルダの resources。 */
  readonly resourcesDir: string;
  /** リポジトリの根(package-lock.json)。 */
  readonly repoRoot: string;
  /** 照合に使う Node の取得物のキャッシュ(既定 nodeCacheDir())。 */
  readonly nodeCacheDir?: string;
}

function isDir(p: string): boolean {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** node_modules の下のパッケージのフォルダ(入れ子も辿る。置き場の相対パス)。 */
function actualPackages(nodeModules: string): Set<string> {
  const result = new Set<string>();
  const scan = (dir: string): void => {
    if (!isDir(dir)) return;
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.')) continue;
      const abs = join(dir, name);
      if (!isDir(abs)) continue;
      const pkgs = name.startsWith('@') ? readdirSync(abs).filter((n) => isDir(join(abs, n))).map((n) => join(abs, n)) : [abs];
      for (const pkg of pkgs) {
        result.add(relative(nodeModules, pkg).split(sep).join('/'));
        scan(join(pkg, 'node_modules'));
      }
    }
  };
  scan(nodeModules);
  return result;
}

/** フォルダの下の全部(/ 区切りの相対パス)。 */
function walk(root: string): { readonly rel: string; readonly abs: string; readonly link: boolean; readonly file: boolean }[] {
  const out: { rel: string; abs: string; link: boolean; file: boolean }[] = [];
  const go = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const rel = relative(root, abs).split(sep).join('/');
      if (entry.isSymbolicLink()) out.push({ rel, abs, link: true, file: false });
      else if (entry.isDirectory()) go(abs);
      else out.push({ rel, abs, link: false, file: entry.isFile() });
    }
  };
  go(root);
  return out;
}

/** 照合の元の node の sha256(win32 は SHASUMS256.txt の win-x64/node.exe、linux は SHASUMS256.txt と合う書庫の中の bin/node)。合わない・無ければ違反の文。 */
async function expectedNodeSha(target: ToolsTarget, cacheDir: string): Promise<{ readonly sha: string } | { readonly problem: string }> {
  const shasumsPath = join(cacheDir, 'SHASUMS256.txt');
  if (!existsSync(shasumsPath)) return { problem: `${shasumsPath} がありません(node を照合できません)` };
  const shasums = readFileSync(shasumsPath, 'utf8');
  if (target === 'win32') {
    const sha = findShasum(shasums, WIN_NODE_SHASUMS_NAME);
    return sha === null ? { problem: `SHASUMS256.txt に ${WIN_NODE_SHASUMS_NAME} の行がありません` } : { sha };
  }
  const { file } = nodeArtifact(target);
  const archive = join(cacheDir, file);
  const line = findShasum(shasums, file);
  if (line === null) return { problem: `SHASUMS256.txt に ${file} の行がありません` };
  if (!existsSync(archive)) return { problem: `${archive} がありません(node を照合できません)` };
  if ((await sha256File(archive)) !== line) return { problem: `${archive} が SHASUMS256 の ${file} の値と合いません` };
  return { sha: await archiveNodeSha256(target, archive) };
}

/** 書き出しの道具の置き場の確かめ。違反の文の配列(無ければ空)。投げない。 */
export async function verifyBundleTools(input: VerifyBundleToolsInput): Promise<readonly string[]> {
  const problems: string[] = [];
  const add = (detail: string): void => void problems.push(detail);
  const tools = join(input.resourcesDir, BUNDLE_TOOLS_DIR);
  const at = (rel: string): string => `${BUNDLE_TOOLS_DIR}/${rel}`;
  if (!isDir(tools)) return [`${tools} がありません`];
  try {
    // 直下は node・cli・node_modules だけ。
    const top = readdirSync(tools);
    for (const n of top) if (!['node', 'cli', 'node_modules'].includes(n)) add(`${at(n)} は置きません`);
    for (const n of ['node', 'cli', 'node_modules']) if (!top.includes(n)) add(`${at(n)} がありません`);

    // node/: 実行ファイルと LICENSE だけ。形が対象の OS の x64 で、sha256 が照合の元と同じ。linux は実行の印。
    const binary = nodeBinaryName(input.target);
    const nodeDir = join(tools, 'node');
    if (isDir(nodeDir)) {
      const names = readdirSync(nodeDir);
      for (const n of names) if (n !== binary && n !== 'LICENSE') add(`${at(`node/${n}`)} は置きません`);
      if (!names.includes('LICENSE')) add(`${at('node/LICENSE')} がありません`);
      const exe = join(nodeDir, binary);
      if (!names.includes(binary)) add(`${at(`node/${binary}`)} がありません`);
      else {
        const head = readHead(exe, 4096);
        if (input.target === 'win32' && readPeMachine(head) !== 'x64') add(`${at(`node/${binary}`)} が PE の x64 ではありません`);
        if (input.target === 'linux') {
          if (readElfMachine(head) !== 'x64') add(`${at(`node/${binary}`)} が ELF の x86-64 ではありません`);
          if ((statSync(exe).mode & 0o111) === 0) add(`${at(`node/${binary}`)} に実行の権限がありません`);
        }
        const expected = await expectedNodeSha(input.target, input.nodeCacheDir ?? nodeCacheDir());
        if ('problem' in expected) add(expected.problem);
        else if ((await sha256File(exe)) !== expected.sha) add(`${at(`node/${binary}`)} の sha256 が Node ${BUNDLED_NODE_VERSION} の配布物の値と一致しません`);
      }
    }

    // cli/: package.json と dist/ だけで、入口が在る。
    const cliDir = join(tools, 'cli');
    if (isDir(cliDir)) {
      for (const n of readdirSync(cliDir)) if (n !== 'package.json' && n !== 'dist') add(`${at(`cli/${n}`)} は置きません`);
      if (!existsSync(join(cliDir, 'package.json'))) add(`${at('cli/package.json')} がありません`);
      if (!existsSync(join(cliDir, 'dist', 'main.js'))) add(`${at('cli/dist/main.js')} がありません`);
    }

    // node_modules/: パッケージの集合が lockfile から決まる集合とちょうど同じ。@img/sharp-* は対象の OS のものだけ。
    const expected = new Set(expectedToolPackages(JSON.parse(readFileSync(join(input.repoRoot, 'package-lock.json'), 'utf8')) as unknown, input.target));
    const actual = actualPackages(join(tools, 'node_modules'));
    const allowed = new Set(ALLOWED_SHARP_NATIVE[input.target]);
    for (const p of actual) {
      const m = /(?:^|\/)@img\/(sharp-[^/]+)$/.exec(p);
      if (m !== null && !allowed.has(m[1] as string)) add(`${at(`node_modules/${p}`)} は ${input.target}-x64 の sharp ではありません`);
      else if (!expected.has(p)) add(`${at(`node_modules/${p}`)} は lockfile の集合にありません`);
    }
    for (const p of expected) if (!actual.has(p)) add(`${at(`node_modules/${p}`)} がありません`);

    // 全体: リンク・.map・.d.ts が無い(native の形の混入は verifyUnpacked が resources の全体に掛ける)。
    for (const e of walk(tools)) {
      if (e.link) add(`${at(e.rel)} はシンボリックリンクです`);
      else if (e.file && (e.rel.endsWith('.map') || e.rel.endsWith('.d.ts'))) add(`${at(e.rel)} は置きません`);
    }
  } catch (error) {
    add(error instanceof Error ? error.message : String(error));
  }
  return problems;
}
