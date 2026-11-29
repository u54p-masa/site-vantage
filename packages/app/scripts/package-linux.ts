// Ubuntu(x64)向けの配布物(AppImage と .deb)を組み立てる入口(機能設計 §28、詳細設計 §29.2)。配線だけで、判定は package/ の部品に置く。
// マスクの書き出しの道具(Node・CLI・sharp ほかの依存)を resources/bundle-tools/ に同梱する(詳細設計 §73.10)。
// 推論の部品の配布物(zip)とガイドを resources/inference/ に同梱する(Windows と同じ。詳細設計 §15.5.6)。
// node scripts/package-linux.ts [--keep-work]   (packages/app/ で npm run package:linux。Linux の x64 の上だけ)
// 終了コード: 0 は release/ に AppImage と .deb を置いた、1 はそれ以外のすべて(release/ は変えない)。
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PackageError, electronArtifact, ensureVerified, readElectronVersion, type FetchLike } from './package/fetch.ts';
import { builderEnv } from './package/builder-config.ts';
import { LINUX_ARTIFACT_EXTRAS, LINUX_TARGET, appImageName, debName, linuxBuilderConfig } from './package/linux-config.ts';
import { installLauncher } from './package/linux-launcher.ts';
import { parsePackageOptions } from './package/options.ts';
import { stageInference } from './package/inference-bundle.ts';
import { ensureUv } from './fetch-uv.ts';
import { stageUv, verifyUvBundle } from './package/uv-bundle.ts';
import { stageBundleTools, verifyBundleTools } from './package/bundle-tools.ts';
import { createBuildInfo, stageApp, stageCad, stageResources, workPaths, type RunLike } from './package/stage.ts';
import { verifyAppImage, verifyDeb, verifyInferenceBundle, verifyCadBundle, verifyUnpacked, type Problem } from './package/verify.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = join(root, '..', '..');
const cacheRoot = join(root, '.package', 'cache');
// Windows の作業フォルダ(.package/work)と分ける(続けて流しても互いに消さない)。
const work = join(root, '.package', 'work-linux');
const release = join(root, 'release');
const launcherScript = join(root, 'scripts', 'package', 'site-vantage-launcher.sh');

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
  // 1. 動く環境・引数・環境変数・版・git。
  if (process.platform !== 'linux' || process.arch !== 'x64') throw new PackageError(`Ubuntu 向けの組み立ては Linux の x64 の上だけで流せます(今は ${process.platform}-${process.arch})`);
  const options = parsePackageOptions(process.argv.slice(2), process.env);
  keepWork = options.keepWork;
  const appPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: unknown };
  const electronVersion = readElectronVersion(appPkg);
  if (typeof appPkg.version !== 'string') throw new PackageError('package.json に version がありません');
  const version = appPkg.version;
  const buildInfo = await createBuildInfo({ run, repoRoot, now: () => new Date(), version, electron: electronVersion, target: LINUX_TARGET });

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
  step('取得と照合(Electron の linux-x64)');
  const fetchFn = globalThis.fetch as unknown as FetchLike;
  const electronA = electronArtifact(cacheRoot, electronVersion, 'linux');
  const electron = await ensureVerified(electronA, fetchFn, (line) => console.log(line));
  step('取得と照合(同梱の uv)');
  await ensureUv({ appRoot: root, platform: 'linux', fetchFn, run, log: (line) => console.log(line) });

  // 4. 作業フォルダに置く。
  step('配置(アプリ・出自の記録・推論の部品の配布物とガイド・同梱の uv)');
  stageApp(root, work);
  stageResources(work, buildInfo);
  stageUv(root, work, 'linux');
  // CAD 変換の部品の変換スクリプトと lock(詳細設計 §67.1.5)。
  stageCad(root, work);
  // マスクの書き出しが子プロセスで起こす Node・CLI・依存(詳細設計 §73.10)。Node は nodejs.org から取って照合し、依存は linux 向けに npm ci で入れる。
  step('取得と照合・配置(書き出しの道具の Node・CLI・依存)');
  await stageBundleTools({ target: 'linux', resourcesDir: workPaths(work).resources, repoRoot, workDir: join(work, 'bundle-tools-deps'), run, fetchFn, log: (line) => console.log(line) });
  const inference = stageInference(join(root, 'inference'), work);
  console.log(`推論の部品の配布物: ${inference.zipPath}(版 ${inference.version})`);

  // 5. electron-builder で展開済みフォルダを作る(環境変数は呼ぶ前に決める)。
  step('組み立て(electron-builder の dir)');
  const env = builderEnv(process.env, cacheRoot);
  for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
  Object.assign(process.env, env);
  const { build, Platform, Arch } = await import('electron-builder');
  const { projectDir, ...config } = linuxBuilderConfig({ work, electronVersion, electronDist: electronA.dir });
  await build({ targets: Platform.LINUX.createTarget('dir', Arch.x64), projectDir, config });
  const paths = workPaths(work);
  const unpacked = join(paths.out, 'linux-unpacked');

  // 6. 写しに起動の包みを入れて AppImage、展開済みフォルダから .deb(どちらも作り済みのフォルダとして渡す)。
  step('組み立て(AppImage と .deb)');
  const appDir = join(paths.out, 'appimage-dir');
  rmSync(appDir, { recursive: true, force: true });
  cpSync(unpacked, appDir, { recursive: true, verbatimSymlinks: true });
  installLauncher(appDir, launcherScript);
  await build({ targets: Platform.LINUX.createTarget('AppImage', Arch.x64), projectDir, prepackaged: appDir, config });
  await build({ targets: Platform.LINUX.createTarget('deb', Arch.x64), projectDir, prepackaged: unpacked, config });
  const appImage = join(paths.out, appImageName(version));
  const deb = join(paths.out, debName(version));

  // 7. 確かめる(外れた項目を全部集める)。
  step('確かめ');
  const problems: Problem[] = [
    ...(await verifyUnpacked({ unpacked, electronZip: electron.file, buildInfo, platform: 'linux' })),
    ...verifyInferenceBundle({ dir: join(unpacked, 'resources', 'inference'), version: inference.version }),
    ...(await verifyUvBundle({ dir: join(unpacked, 'resources', 'uv'), platform: 'linux', appRoot: root })),
    ...verifyCadBundle(join(unpacked, 'resources', 'cad')),
    ...(await verifyBundleTools({ target: 'linux', resourcesDir: join(unpacked, 'resources'), repoRoot })).map((detail): Problem => ({ item: '書き出しの道具', detail })),
    ...(await verifyAppImage({ appImage, maxBytes: options.maxBytes, appDir, checkDir: paths.check, launcher: launcherScript, extras: LINUX_ARTIFACT_EXTRAS, run })),
    ...(await verifyDeb({ deb, maxBytes: options.maxBytes, unpacked, version, run, cwd: work })),
  ];
  if (problems.length > 0) {
    for (const p of problems) console.error(`確かめの外れ [${p.item}] ${p.detail}`);
    throw new PackageError(`確かめが ${problems.length} 件外れました。release/ は変えていません`);
  }

  // 8. release/ へ置く。
  mkdirSync(release, { recursive: true });
  for (const file of [appImage, deb]) {
    const name = file === appImage ? appImageName(version) : debName(version);
    const dest = join(release, name);
    renameSync(file, dest);
    const size = statSync(dest).size;
    console.log(`出力: ${dest}`);
    console.log(`大きさ: ${size} バイト(${(size / 1_048_576).toFixed(1)} MiB)`);
  }
  console.log(`Electron ${electronVersion}・コミット ${buildInfo.commit}${buildInfo.dirty ? '(未コミットの変更あり)' : ''}`);
  console.log(`所要時間: ${((Date.now() - started) / 1000).toFixed(0)} 秒`);
  if (keepWork) console.log(`作業フォルダを残しました: ${work}(展開済み ${unpacked}・AppImage の元 ${appDir})`);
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
