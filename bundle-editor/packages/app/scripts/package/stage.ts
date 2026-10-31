// 作業フォルダへの配置(詳細設計 §4.30・§2.13・§2.14)。アプリ・CLI・core のビルドの成果、Windows x64 向けに入れ直した本番の依存、
// 同梱の Node、出自の記録を、electron-builder に渡す形で .package/work/ の下に置く。子プロセス(npm・git)と時計は引数で受ける。
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BUILD_INFO_FILE, type BuildInfo } from '../../src/shared/build-info.ts';
import { PackageError } from './fetch.ts';

/** 子プロセスを起こして終わりを待つ口(npm・git・7za。起こせなければ reject)。 */
export type RunLike = (command: string, args: readonly string[], options: { readonly cwd: string }) => Promise<{ readonly status: number | null; readonly stdout: string }>;

/** 配布物に置かないファイル(ソースマップ・型定義・tsbuildinfo。§2.13)。 */
export const isExcludedFile = (name: string): boolean => name.endsWith('.map') || name.endsWith('.d.ts') || name.endsWith('.tsbuildinfo');

/** node_modules の中で写さない名前(.bin・.package-lock.json)。 */
const SKIP_IN_NODE_MODULES = new Set(['.bin', '.package-lock.json']);

/**
 * フォルダを再帰で写す(除外を当てる)。skip は from からの相対パスで写さないもの。シンボリックリンクは写さずに止める
 * (自己展開の書庫と Windows はリンクを保てない。@bundle-editor のリンクは呼び手が skip で外す)。
 */
export function copyTree(from: string, to: string, skip: ReadonlySet<string> = new Set(), rel = ''): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (skip.has(relPath)) continue;
    const src = join(from, entry.name);
    const dest = join(to, entry.name);
    if (entry.isSymbolicLink()) throw new PackageError(`シンボリックリンクは配布物に置けません: ${src}`);
    if (entry.isDirectory()) {
      if (SKIP_IN_NODE_MODULES.has(entry.name) && from.endsWith('node_modules')) continue;
      copyTree(src, dest, skip, relPath);
    } else if (entry.isFile()) {
      if (isExcludedFile(entry.name)) continue;
      if (SKIP_IN_NODE_MODULES.has(entry.name) && from.endsWith('node_modules')) continue;
      copyFileSync(src, dest);
    }
  }
}

/** 作業フォルダの置き場(.package/work/ の下)。 */
export const workPaths = (work: string) => ({
  app: join(work, 'app'),
  resources: join(work, 'resources'),
  deps: join(work, 'deps'),
  out: join(work, 'out'),
  check: join(work, 'check'),
});

/** app の dist のうち写す 4 つ。 */
const APP_DIST_DIRS = ['dist/main', 'dist/preload', 'dist/reader', 'dist/renderer/browser'] as const;

/** work/app に組み立て用の package.json と dist の 4 つを写す(アプリの dependencies はレンダラの束に入っているので持たない)。 */
export function stageApp(appRoot: string, work: string): void {
  const dest = workPaths(work).app;
  const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as { version?: unknown };
  if (typeof pkg.version !== 'string') throw new PackageError('packages/app/package.json に version がありません');
  mkdirSync(dest, { recursive: true });
  const staged = { name: 'bundle-editor', productName: 'bundle-editor', version: pkg.version, type: 'module', main: 'dist/main/main.mjs' };
  writeFileSync(join(dest, 'package.json'), `${JSON.stringify(staged, null, 2)}\n`);
  for (const dir of APP_DIST_DIRS) copyTree(join(appRoot, dir), join(dest, dir));
}

/** ワークスペースのパッケージ。 */
const PACKAGES = ['core', 'cli', 'app'] as const;

/** npm ci の引数(CLI の本番の依存だけを Windows x64 向けに入れる。§4.30)。 */
export const NPM_CI_ARGS = ['ci', '--workspace=@bundle-editor/cli', '--omit=dev', '--os=win32', '--cpu=x64', '--ignore-scripts', '--no-audit', '--no-fund'] as const;

/** work/deps にロックと 3 つの package.json だけを写し、npm ci を流す(0 以外なら止める)。 */
export async function installWinDeps(root: string, work: string, run: RunLike): Promise<void> {
  const deps = workPaths(work).deps;
  mkdirSync(deps, { recursive: true });
  for (const f of ['package.json', 'package-lock.json']) copyFileSync(join(root, f), join(deps, f));
  for (const p of PACKAGES) {
    mkdirSync(join(deps, 'packages', p), { recursive: true });
    copyFileSync(join(root, 'packages', p, 'package.json'), join(deps, 'packages', p, 'package.json'));
  }
  const result = await run('npm', NPM_CI_ARGS, { cwd: deps });
  if (result.status !== 0) throw new PackageError(`npm ci が失敗しました(終了コード ${String(result.status)})`);
}

export interface StageResourcesInput {
  /** ワークスペースの根(bundle-editor/)。core と CLI の package.json・dist を読む。 */
  readonly root: string;
  readonly work: string;
  /** Node の zip から取り出した node.exe と LICENSE。 */
  readonly nodeExe: string;
  readonly nodeLicense: string;
  readonly buildInfo: BuildInfo;
}

/** パッケージの package.json と dist を写す。 */
function copyPackage(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  copyFileSync(join(from, 'package.json'), join(to, 'package.json'));
  copyTree(join(from, 'dist'), join(to, 'dist'));
}

/** 入れた依存を §2.13 の置き場へ写し、core の実物・CLI・Node・出自の記録を置く。 */
export function stageResources(input: StageResourcesInput): void {
  const { deps, resources } = workPaths(input.work);
  const nodeModules = join(resources, 'node_modules');
  // ワークスペースのリンク(@bundle-editor/core・cli)は写さず、core は実物を写す。
  const links = new Set(readdirSafe(join(deps, 'node_modules', '@bundle-editor')).map((n) => `@bundle-editor/${n}`));
  copyTree(join(deps, 'node_modules'), nodeModules, links);
  const core = join(nodeModules, '@bundle-editor', 'core');
  copyPackage(join(input.root, 'packages', 'core'), core);
  const coreDeps = join(deps, 'packages', 'core', 'node_modules');
  if (existsSync(coreDeps)) copyTree(coreDeps, join(core, 'node_modules'));
  const cli = join(resources, 'cli');
  copyPackage(join(input.root, 'packages', 'cli'), cli);
  const cliDeps = join(deps, 'packages', 'cli', 'node_modules');
  if (existsSync(cliDeps)) copyTree(cliDeps, join(cli, 'node_modules'));
  mkdirSync(join(resources, 'node'), { recursive: true });
  copyFileSync(input.nodeExe, join(resources, 'node', 'node.exe'));
  copyFileSync(input.nodeLicense, join(resources, 'node', 'LICENSE'));
  writeFileSync(join(resources, BUILD_INFO_FILE), `${JSON.stringify(input.buildInfo, null, 2)}\n`);
}

function readdirSafe(dir: string): string[] {
  try {
    return lstatSync(dir).isDirectory() ? readdirSync(dir) : [];
  } catch {
    return [];
  }
}

export interface BuildInfoInput {
  /** git を流す口(cwd はリポジトリの根)。 */
  readonly run: RunLike;
  /** リポジトリの根(bundle-editor/ の親)。 */
  readonly repoRoot: string;
  readonly now: () => Date;
  readonly version: string;
  readonly electron: string;
  readonly node: string;
}

/** 出自の記録を作る(§2.14)。汚れは bundle-editor/ の下だけを見る。git が使えなければ止める(出自の分からない配布物を作らない)。 */
export async function createBuildInfo(input: BuildInfoInput): Promise<BuildInfo> {
  const git = async (args: readonly string[]): Promise<string> => {
    let result;
    try {
      result = await input.run('git', args, { cwd: input.repoRoot });
    } catch (error) {
      throw new PackageError(`git を起こせません(${error instanceof Error ? error.message : String(error)})`);
    }
    if (result.status !== 0) throw new PackageError(`git ${args.join(' ')} が失敗しました(終了コード ${String(result.status)})`);
    return result.stdout;
  };
  const commit = (await git(['rev-parse', 'HEAD'])).trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new PackageError(`git rev-parse HEAD の値が 40 桁の 16 進ではありません: ${commit}`);
  const status = await git(['status', '--porcelain', '--', 'bundle-editor']);
  return {
    name: 'bundle-editor',
    version: input.version,
    commit,
    dirty: status.trim() !== '',
    builtAt: input.now().toISOString(),
    electron: input.electron,
    node: input.node,
    target: 'win32-x64',
  };
}

/** 親フォルダを作ってから写す。 */
export function copyFileTo(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}
