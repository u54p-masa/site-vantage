// Windows x64 の配布物(Node を同梱した自己展開の exe 1 本)を組み立てる入口(詳細設計 §5.28・§3.17)。配線だけで、判定は package/ の部品に置く。
// node scripts/package-win.ts [--keep-work]   (bundle-editor/ で npm run package:win)
// 終了コード: 0 は release/ に exe を置いた、1 はそれ以外のすべて(release/ は変えない)。
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_NODE_VERSION, PackageError, electronArtifact, ensureVerified, extractZipEntries, nodeArtifact, readElectronVersion, type FetchLike } from './package/fetch.ts';
import { builderConfig, builderEnv } from './package/builder-config.ts';
import { buildLauncher, exeName, launcherId, packArchive, payloadStats, type ArchiveLike } from './package/launcher.ts';
import { parsePackageOptions } from './package/options.ts';
import { createBuildInfo, installWinDeps, stageApp, stageResources, workPaths, type RunLike } from './package/stage.ts';
import { expectedPackages, verifyArtifact, verifyUnpacked, type Problem } from './package/verify.ts';

const appRoot = fileURLToPath(new URL('..', import.meta.url));
const root = join(appRoot, '..', '..');
const repoRoot = join(root, '..');
const cacheRoot = join(root, '.package', 'cache');
const work = join(root, '.package', 'work');
const release = join(root, 'release');

/** 子プロセスを起こし、標準出力を集めて終わりを待つ(標準エラーはそのまま流す)。 */
const run: RunLike = (command, args, options) =>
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

const step = (text: string): void => console.log(`== ${text}`);
let keepWork = false;

function cleanup(): void {
  if (!keepWork) rmSync(work, { recursive: true, force: true });
}

// 中断(Ctrl+C)でも作業フォルダを消す(§5.28 の 8)。
process.on('SIGINT', () => {
  cleanup();
  process.exit(1);
});

async function main(): Promise<void> {
  const started = Date.now();
  // 1. 引数・環境変数・版・git。
  const options = parsePackageOptions(process.argv.slice(2), process.env);
  keepWork = options.keepWork;
  const appPkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as { version?: unknown };
  const electronVersion = readElectronVersion(appPkg);
  if (typeof appPkg.version !== 'string') throw new PackageError('packages/app/package.json に version がありません');
  const version = appPkg.version;
  const buildInfo = await createBuildInfo({ run, repoRoot, now: () => new Date(), version, electron: electronVersion, node: BUNDLED_NODE_VERSION });

  // 2. 作業フォルダを作り直し、本番の設定でビルドする。
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  step('ビルド(core・CLI・アプリ)');
  const built = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/build.ts', '--production'], { cwd: appRoot, stdio: 'inherit' });
    child.on('error', reject);
    child.on('close', resolve);
  });
  if (built !== 0) throw new PackageError(`ビルドが失敗しました(終了コード ${String(built)})`);

  // 3. 取得物を照合して揃え、Node の zip から node.exe と LICENSE を取り出す。
  step('取得と照合(Electron・Node)');
  const fetchFn = globalThis.fetch as unknown as FetchLike;
  const log = (line: string): void => console.log(line);
  const electronA = electronArtifact(cacheRoot, electronVersion);
  const electron = await ensureVerified(electronA, fetchFn, log);
  const node = await ensureVerified(nodeArtifact(cacheRoot, BUNDLED_NODE_VERSION), fetchFn, log);
  const nodeDir = join(work, 'node');
  mkdirSync(nodeDir, { recursive: true });
  const nodePrefix = `node-v${BUNDLED_NODE_VERSION}-win-x64/`;
  await extractZipEntries(node.file, new Map([[`${nodePrefix}node.exe`, join(nodeDir, 'node.exe')], [`${nodePrefix}LICENSE`, join(nodeDir, 'LICENSE')]]));

  // 4. 作業フォルダに置く。
  step('配置(アプリ・本番の依存・Node・出自の記録)');
  stageApp(appRoot, work);
  await installWinDeps(root, work, run);
  const expected = expectedPackages(JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as unknown);
  const skipped = stageResources({ root, work, nodeExe: join(nodeDir, 'node.exe'), nodeLicense: join(nodeDir, 'LICENSE'), buildInfo, expectedPackages: expected });
  // npm ci が --os=win32 で入れるが本番の依存の辿りに現れないもの(今は tslib)は写さず、名前を出す。
  console.log(`写さなかった依存(本番の依存に無い): ${skipped.length === 0 ? 'なし' : skipped.join(', ')}`);

  // 5. electron-builder で組み立てる(環境変数は呼ぶ前に決める)。
  step('組み立て(electron-builder の dir・書庫・makensis)');
  const env = builderEnv(process.env, cacheRoot);
  for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
  Object.assign(process.env, env);
  const { build, Platform, Arch } = await import('electron-builder');
  const { projectDir, ...config } = builderConfig({ work, electronVersion, electronDist: electronA.dir });
  await build({ targets: Platform.WINDOWS.createTarget('dir', Arch.x64), projectDir, config });
  const paths = workPaths(work);
  const unpacked = join(paths.out, 'win-unpacked');
  // electron-builder の内部の口を使う(版は完全一致で固定。道具のキャッシュも §2.15 のまま)。
  const builderRequire = createRequire(createRequire(import.meta.url).resolve('electron-builder'));
  const { archive } = builderRequire('app-builder-lib/out/targets/archive.js') as { archive: ArchiveLike };
  const nsisTools = builderRequire('app-builder-lib/out/toolsets/windows.js') as {
    getMakeNsisPath: () => Promise<{ path: string; env?: Record<string, string> }>;
    getNsisPluginsPath: () => Promise<string>;
  };
  const archivePath = await packArchive(archive, unpacked, paths.check, version);
  const makensis = await nsisTools.getMakeNsisPath();
  Object.assign(process.env, makensis.env ?? {});
  const templates = join(builderRequire.resolve('app-builder-lib/package.json'), '..', 'templates', 'nsis', 'include');
  const exe = join(paths.out, exeName(version));
  await buildLauncher(
    makensis.path,
    {
      script: join(appRoot, 'scripts', 'package', 'launcher.nsi'),
      id: await launcherId(archivePath),
      version,
      archive: archivePath,
      stats: payloadStats(unpacked),
      splashImage: join(appRoot, 'scripts', 'package', 'splash.bmp'),
      outFile: exe,
      stdUtilsNsh: join(templates, 'StdUtils.nsh'),
      pluginsDir: await nsisTools.getNsisPluginsPath(),
    },
    run,
    work,
  );

  // 6. 確かめる(外れた項目を全部集める)。
  step('確かめ');
  const sevenZip = (createRequire(import.meta.url)('7zip-bin') as { path7za: string }).path7za;
  // 7zip-bin は実行の権限を付けずに入ることがある(electron-builder も使う前に付け直す)。
  chmodSync(sevenZip, 0o755);
  const problems: Problem[] = [
    ...(await verifyArtifact({ exe, maxBytes: options.maxBytes, checkDir: paths.check, unpacked, sevenZip, run })),
    ...(await verifyUnpacked({ unpacked, electronZip: electron.file, nodeShasums: node.shasums, expectedPackages: expected, buildInfo })),
  ];
  if (problems.length > 0) {
    for (const p of problems) console.error(`確かめの外れ [${p.item}] ${p.detail}`);
    throw new PackageError(`確かめが ${problems.length} 件外れました。release/ は変えていません`);
  }

  // 7. release/ へ置く。
  mkdirSync(release, { recursive: true });
  const dest = join(release, exeName(version));
  renameSync(exe, dest);
  const size = statSync(dest).size;
  console.log(`出力: ${dest}`);
  console.log(`大きさ: ${size} バイト(${(size / 1_048_576).toFixed(1)} MiB)`);
  console.log(`Electron ${electronVersion}・Node ${BUNDLED_NODE_VERSION}・コミット ${buildInfo.commit}${buildInfo.dirty ? '(未コミットの変更あり)' : ''}`);
  console.log(`所要時間: ${((Date.now() - started) / 1000).toFixed(0)} 秒`);
  if (keepWork) console.log(`作業フォルダを残しました: ${work}(展開済み ${unpacked}・書庫の写し ${paths.check})`);
}

try {
  await main();
  cleanup();
} catch (error) {
  console.error(error instanceof PackageError ? error.message : error);
  cleanup();
  // exitCode だけでは electron-builder の依存(proper-lockfile の signal-exit)が終わりに 0 へ戻すので、明示して終える。
  process.exit(1);
}
