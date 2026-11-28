// Ubuntu 向けの実行形式の起動(機能試験仕様 FT-1981〜FT-1983、機能設計 §28.2〜§28.4)。
// 組み立てた AppImage のパスを SV_E2E_LINUX_APPIMAGE に置いたときだけ流れる(npm run package:linux の後)。試験の口の無い本番の束を起こすので、
// 接続先は使わず、窓・出自の記録・同梱・サンドボックスの扱いだけを見る。HOME と XDG_CONFIG_HOME は作業フォルダの下へ向ける。
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test';
import { REPO_ROOT, WAIT_MS } from './support/app.ts';

const APPIMAGE = process.env['SV_E2E_LINUX_APPIMAGE'] ?? '';
// Playwright は Linux で chromiumSandbox を真にしないと --no-sandbox を足すので、包みの判定を見るケースは真にする。
const GL_ARGS = ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'];

test.skip(APPIMAGE === '' || !existsSync(APPIMAGE), 'SV_E2E_LINUX_APPIMAGE に AppImage のパスを置いたときだけ流す');

let app: ElectronApplication | null = null;
let child: ChildProcess | null = null;
let work = '';

test.afterEach(async () => {
  await app?.close().catch(() => {});
  app = null;
  if (child !== null && child.exitCode === null) child.kill('SIGKILL');
  child = null;
  if (work !== '') rmSync(work, { recursive: true, force: true });
  work = '';
});

/** 作業フォルダを作り直し、HOME と XDG_CONFIG_HOME を下へ向けた環境(試験の環境変数とパスワードを渡さない)を返す。 */
function prepare(caseId: string): Record<string, string> {
  work = join(REPO_ROOT, 'temp', 'site-vantage-ft', caseId);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(join(work, 'home'), { recursive: true });
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE' && !k.startsWith('SV_E2E_') && !k.startsWith('RVC_TEST_PASSWORD') && !k.startsWith('SITE_VANTAGE_')) env[k] = v;
  return { ...env, HOME: join(work, 'home'), XDG_CONFIG_HOME: join(work, 'home', '.config') };
}

/** AppImage を作業フォルダへ開き、squashfs-root/AppRun のパスを返す。 */
function extract(): string {
  const r = spawnSync(APPIMAGE, ['--appimage-extract'], { cwd: work, encoding: 'utf8' });
  expect(r.status).toBe(0);
  return join(work, 'squashfs-root', 'AppRun');
}

const cmdline = (pid: number): string[] => readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter((s) => s !== '');

test('FT-1981 展開した AppImage が xvfb の上で起動して窓を開き、出自の記録と推論の部品の同梱を持つ', async () => {
  const env = prepare('FT-1981');
  const appRun = extract();
  app = await electron.launch({ executablePath: appRun, args: GL_ARGS, chromiumSandbox: true, env, timeout: WAIT_MS });
  const page = await app.firstWindow({ timeout: WAIT_MS });
  await expect(page).toHaveTitle('SiteVantage');
  await expect(page.getByTestId('top-title')).toBeVisible({ timeout: WAIT_MS });
  const info = await app.evaluate(({ app: a }) => ({ packaged: a.isPackaged, resources: process.resourcesPath }));
  expect(info.packaged).toBe(true);
  const buildInfo = JSON.parse(readFileSync(join(info.resources, 'build-info.json'), 'utf8')) as { target: string };
  expect(buildInfo.target).toBe('linux-x64');
  const bundled = readdirSync(join(info.resources, 'inference')).sort();
  expect(bundled).toHaveLength(2);
  expect(bundled[0]).toBe('SETUP.md');
  expect(bundled[1]).toMatch(/^site-vantage-inference-\d+\.\d+\.\d+\.zip$/);
  const pid = app.process().pid!;
  expect(cmdline(pid)[0]).toMatch(/site-vantage-bin$/);
  expect(cmdline(pid)).not.toContain('--no-sandbox');
});

test('FT-1982 FUSE の無い環境で --appimage-extract-and-run を付けると起動し続ける', async () => {
  test.skip(existsSync('/dev/fuse'), 'FUSE の在る環境では引数なしの起動が通るので、この確かめは FUSE の無い環境で流す');
  const env = prepare('FT-1982');
  const plain = spawnSync(APPIMAGE, [], { env, encoding: 'utf8', timeout: 30_000 });
  expect(plain.status).not.toBe(0);
  expect(`${plain.stdout}${plain.stderr}`).toMatch(/fuse/i);
  child = spawn('xvfb-run', ['-a', APPIMAGE, '--appimage-extract-and-run', ...GL_ARGS], { env, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 15_000));
  expect(child.exitCode).toBeNull();
  expect(existsSync(join(work, 'home', '.config', 'site-vantage'))).toBe(true);
});

test('FT-1983 サンドボックスを使えない環境を偽ると、起動の包みが --no-sandbox を足して知らせ、窓を開く', async () => {
  const env = prepare('FT-1983');
  const appRun = extract();
  const bin = join(work, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'unshare'), "#!/bin/sh\nprintf 'CapEff:\\t0000000000000000\\n'\n");
  chmodSync(join(bin, 'unshare'), 0o755);
  app = await electron.launch({ executablePath: appRun, args: GL_ARGS, chromiumSandbox: true, env: { ...env, PATH: `${bin}:${env['PATH'] ?? ''}` }, timeout: WAIT_MS });
  const page = await app.firstWindow({ timeout: WAIT_MS });
  await expect(page).toHaveTitle('SiteVantage');
  expect(cmdline(app.process().pid!)).toContain('--no-sandbox');
  // 包みの知らせは Electron より先に出て Playwright の起動の間に流れるので、同じ包みを --version で流して標準エラーを読む。
  const lines = spawnSync('sh', ['-c', `PATH='${bin}':"$PATH" '${join(work, 'squashfs-root', 'site-vantage')}' --version`], { env, encoding: 'utf8' });
  expect(lines.stderr).toMatch(/^site-vantage: .*--no-sandbox.*SETUP\.md §9/m);
});
