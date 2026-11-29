// Windows x64 の配布物(自己展開の exe 1 本)を組み立てる入口(詳細設計 §1.6)。配線だけで、判定は package/ の部品に置く。
// マスクの書き出しの道具(Node・CLI・sharp ほかの依存)を resources/bundle-tools/ に同梱する(詳細設計 §73.10)。
// 推論の部品の配布物(zip)とガイドを resources/inference/ に同梱する(詳細設計 §15.5.6)。
// node scripts/package-win.ts [--keep-work]   (packages/app/ で npm run package:win)
// 終了コード: 0 は release/ に exe を置いた、1 はそれ以外のすべて(release/ は変えない)。
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PackageError, electronArtifact, ensureVerified, readElectronVersion, type FetchLike } from './package/fetch.ts';
import { builderConfig, builderEnv } from './package/builder-config.ts';
import { buildLauncher, exeName, launcherId, packArchive, payloadStats, type ArchiveLike } from './package/launcher.ts';
import { parsePackageOptions } from './package/options.ts';
import { stageInference } from './package/inference-bundle.ts';
import { ensureUv } from './fetch-uv.ts';
import { stageUv, verifyUvBundle } from './package/uv-bundle.ts';
import { stageBundleTools, verifyBundleTools } from './package/bundle-tools.ts';
import { createBuildInfo, stageApp, stageCad, stageResources, workPaths, type RunLike } from './package/stage.ts';
import { verifyArtifact, verifyInferenceBundle, verifyCadBundle, verifyUnpacked, type Problem } from './package/verify.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = join(root, '..', '..');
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

// 中断(Ctrl+C)でも作業フォルダを消す。
process.on('SIGINT', () => {
  cleanup();
  process.exit(1);
});

async function main(): Promise<void> {
  const started = Date.now();
  // 1. 引数・環境変数・版・git。
  const options = parsePackageOptions(process.argv.slice(2), process.env);
  keepWork = options.keepWork;
  const appPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: unknown };
  const electronVersion = readElectronVersion(appPkg);
  if (typeof appPkg.version !== 'string') throw new PackageError('package.json に version がありません');
  const version = appPkg.version;
  const buildInfo = await createBuildInfo({ run, repoRoot, now: () => new Date(), version, electron: electronVersion });

  // 2. 作業フォルダを作り直し、本番の設定でビルドする(--test-hooks を付けない)。
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  step('ビルド');
  const built = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/build.ts', '--production'], { cwd: root, stdio: 'inherit' });
    child.on('error', reject);
    child.on('close', resolve);
  });
  if (built !== 0) throw new PackageError(`ビルドが失敗しました(終了コード ${String(built)})`);

  // 3. 取得物を照合して揃える。
  step('取得と照合(Electron)');
  const fetchFn = globalThis.fetch as unknown as FetchLike;
  const electronA = electronArtifact(cacheRoot, electronVersion);
  const electron = await ensureVerified(electronA, fetchFn, (line) => console.log(line));
  step('取得と照合(同梱の uv)');
  await ensureUv({ appRoot: root, platform: 'win32', fetchFn, run, log: (line) => console.log(line) });

  // 4. 作業フォルダに置く。
  step('配置(アプリ・出自の記録・推論の部品の配布物とガイド・同梱の uv)');
  stageApp(root, work);
  stageResources(work, buildInfo);
  stageUv(root, work, 'win32');
  // CAD 変換の部品の変換スクリプトと lock(詳細設計 §67.1.5)。
  stageCad(root, work);
  // マスクの書き出しが子プロセスで起こす Node・CLI・依存(詳細設計 §73.10)。Node は nodejs.org から取って照合し、依存は win32 向けに npm ci で入れる。
  step('取得と照合・配置(書き出しの道具の Node・CLI・依存)');
  await stageBundleTools({ target: 'win32', resourcesDir: workPaths(work).resources, repoRoot, workDir: join(work, 'bundle-tools-deps'), run, fetchFn, log: (line) => console.log(line) });
  const inference = stageInference(join(root, 'inference'), work);
  console.log(`推論の部品の配布物: ${inference.zipPath}(版 ${inference.version})`);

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
  // electron-builder の内部の口を使う(版は完全一致で固定)。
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
      script: join(root, 'scripts', 'package', 'launcher.nsi'),
      id: await launcherId(archivePath),
      version,
      archive: archivePath,
      stats: payloadStats(unpacked),
      splashImage: join(root, 'scripts', 'package', 'splash.bmp'),
      splashAlpha: join(root, 'scripts', 'package', 'splash.bgra'),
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
    ...(await verifyUnpacked({ unpacked, electronZip: electron.file, buildInfo })),
    ...verifyInferenceBundle({ dir: join(unpacked, 'resources', 'inference'), version: inference.version }),
    ...(await verifyUvBundle({ dir: join(unpacked, 'resources', 'uv'), platform: 'win32', appRoot: root })),
    ...verifyCadBundle(join(unpacked, 'resources', 'cad')),
    ...(await verifyBundleTools({ target: 'win32', resourcesDir: join(unpacked, 'resources'), repoRoot })).map((detail): Problem => ({ item: '書き出しの道具', detail })),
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
  console.log(`Electron ${electronVersion}・コミット ${buildInfo.commit}${buildInfo.dirty ? '(未コミットの変更あり)' : ''}`);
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
