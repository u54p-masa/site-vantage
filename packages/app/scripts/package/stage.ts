// 作業フォルダへの配置(詳細設計 §1.6)。依存はビルドで束ねるので、置くのはアプリの dist と出自の記録だけ。子プロセス(git)と時計は引数で受ける。
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILD_INFO_FILE, type BuildInfo } from '../../src/shared/build-info.ts';
import { PackageError } from './fetch.ts';

/** 子プロセスを起こして終わりを待つ口(git・7za。起こせなければ reject)。 */
export type RunLike = (command: string, args: readonly string[], options: { readonly cwd: string }) => Promise<{ readonly status: number | null; readonly stdout: string }>;

/** 配布物に置かないファイル(ソースマップ・型定義・tsbuildinfo)。 */
export const isExcludedFile = (name: string): boolean => name.endsWith('.map') || name.endsWith('.d.ts') || name.endsWith('.tsbuildinfo');

/**
 * フォルダを再帰で写す(除外を当てる)。シンボリックリンクは写さずに止める(自己展開の書庫と Windows はリンクを保てない)。
 * skip は from からの / 区切りの相対パスで写さないもの(書き出しの道具の依存の入れ子の node_modules。詳細設計 §73.10)。
 */
export function copyTree(from: string, to: string, skip: ReadonlySet<string> = new Set(), rel = ''): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (skip.has(relPath)) continue;
    const src = join(from, entry.name);
    const dest = join(to, entry.name);
    if (entry.isSymbolicLink()) throw new PackageError(`シンボリックリンクは配布物に置けません: ${src}`);
    if (entry.isDirectory()) copyTree(src, dest, skip, relPath);
    else if (entry.isFile() && !isExcludedFile(entry.name)) copyFileSync(src, dest);
  }
}

/** 作業フォルダの置き場(.package/work/ の下)。 */
export const workPaths = (work: string) => ({
  app: join(work, 'app'),
  resources: join(work, 'resources'),
  out: join(work, 'out'),
  check: join(work, 'check'),
});

/** dist のうち写す 3 つ。 */
const APP_DIST_DIRS = ['dist/main', 'dist/preload', 'dist/renderer/browser'] as const;

/** work/app に組み立て用の package.json と dist の 3 つを写す(依存は束に入っているので持たない)。 */
export function stageApp(appRoot: string, work: string): void {
  const dest = workPaths(work).app;
  const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as { version?: unknown };
  if (typeof pkg.version !== 'string') throw new PackageError('package.json に version がありません');
  mkdirSync(dest, { recursive: true });
  const staged = { name: 'site-vantage', productName: 'site-vantage', version: pkg.version, type: 'module', main: 'dist/main/main.mjs' };
  writeFileSync(join(dest, 'package.json'), `${JSON.stringify(staged, null, 2)}\n`);
  for (const dir of APP_DIST_DIRS) copyTree(join(appRoot, dir), join(dest, dir));
}

/** CAD 変換の部品の同梱の置き場に置くファイル(詳細設計 §67.1.5)。sv_cad は src/sv_cad/ の .py だけを写す(tests/ と __pycache__ は写さない)。 */
export const CAD_BUNDLE_FILES = ['pyproject.toml', 'requirements-win.lock', 'requirements-linux.lock'] as const;

/** resources/cad に CAD 変換の部品の pyproject.toml・2 つの lock・src/sv_cad/ を写す。 */
export function stageCad(appRoot: string, work: string): void {
  const from = join(appRoot, 'cad');
  const to = join(workPaths(work).resources, 'cad');
  mkdirSync(join(to, 'src', 'sv_cad'), { recursive: true });
  for (const f of CAD_BUNDLE_FILES) copyFileSync(join(from, f), join(to, f));
  for (const entry of readdirSync(join(from, 'src', 'sv_cad'), { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.py')) copyFileSync(join(from, 'src', 'sv_cad', entry.name), join(to, 'src', 'sv_cad', entry.name));
  }
}

/** resources に出自の記録を置く。 */
export function stageResources(work: string, buildInfo: BuildInfo): void {
  const { resources } = workPaths(work);
  mkdirSync(resources, { recursive: true });
  writeFileSync(join(resources, BUILD_INFO_FILE), `${JSON.stringify(buildInfo, null, 2)}\n`);
}

export interface BuildInfoInput {
  /** git を流す口(cwd はリポジトリの根)。 */
  readonly run: RunLike;
  /** リポジトリの根(site-vantage/ の親)。 */
  readonly repoRoot: string;
  readonly now: () => Date;
  readonly version: string;
  readonly electron: string;
  /** 出自の記録の target(既定 win32-x64。Ubuntu の組み立ては linux-x64。詳細設計 §29.2)。 */
  readonly target?: string;
}

/**
 * 出自の記録を作る。汚れは packages/app/ と、ソースを読む packages/core/ と、書き出しの道具として同梱する packages/cli/ と、その依存を決める
 * 直下の package-lock.json だけを見る(詳細設計 §73.10)。git が使えなければ止める(出自の分からない配布物を作らない)。
 * node の欄はアプリを動かす Node(Electron の中の Node)の印だけ(書き出しの道具の Node の版は fetch-node.ts の BUNDLED_NODE_VERSION で決まる)。
 */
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
  const status = await git(['status', '--porcelain', '--', 'packages/app', 'packages/core', 'packages/cli', 'package-lock.json']);
  return {
    name: 'site-vantage',
    version: input.version,
    commit,
    dirty: status.trim() !== '',
    builtAt: input.now().toISOString(),
    electron: input.electron,
    node: 'electron',
    target: input.target ?? 'win32-x64',
  };
}
