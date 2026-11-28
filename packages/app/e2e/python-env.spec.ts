// Python の環境の共通の作り方(機能試験 FT-4710〜FT-4711、機能設計 §66)。推論の部品の CPU のみの形の配布物 Z を「ファイルから導入」で入れ、
// Python の本体とキャッシュが導入先 R の python/・uv-cache/ にでき、uv の既定の置き場 P に増えないことを見る。偽 IVION は使わない。
// Z は事前に node scripts/package-inference.ts --variant cpu で作り、SV_FT_INFERENCE_CPU_ZIP で渡す(無ければ temp/site-vantage-ft/_pkg の下を見る)。
// FT-4711 は tools/uv/ を退かした状態で流す(退かしと戻しは呼ぶ側の包みが行う。ここでは退いていることを確かめるだけ)。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { APP_ROOT, AppHandle, REPO_ROOT } from './support/app.ts';
import { JA_ENV } from './support/ft.ts';

const ZIP = process.env['SV_FT_INFERENCE_CPU_ZIP'] ?? join(REPO_ROOT, 'temp', 'site-vantage-ft', '_pkg', 'site-vantage-inference-cpu-0.1.0.zip');
const VERSION = /site-vantage-inference-cpu-(.+)\.zip$/.exec(ZIP)?.[1] ?? '0.1.0';
const UV_TOOLS = join(APP_ROOT, 'tools', 'uv');

let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
});

/** uv の既定の置き場 P の直下の名前(無ければ空)。 */
function uvDefaultList(): string[] {
  const xdg = process.env['XDG_DATA_HOME'];
  const p = xdg !== undefined && xdg !== '' ? join(xdg, 'uv', 'python') : join(homedir(), '.local', 'share', 'uv', 'python');
  return existsSync(p) ? readdirSync(p).sort() : [];
}

/** PATH から uv を持つフォルダを外したもの。 */
function pathWithoutUv(): { path: string; removed: string[] } {
  const dirs = (process.env['PATH'] ?? '').split(delimiter);
  const removed = dirs.filter((d) => d !== '' && existsSync(join(d, 'uv')));
  return { path: dirs.filter((d) => !removed.includes(d)).join(delimiter), removed };
}

function whichUv(path: string): string {
  return spawnSync('bash', ['-c', 'command -v uv || true'], { env: { ...process.env, PATH: path }, encoding: 'utf8' }).stdout.trim();
}

/** 手順 IF: aiLabel を開き、inference-open を押し、showOpenDialog を Z を返す形に差し替えて「ファイルから導入」を押す。 */
async function installFromFile(a: AppHandle): Promise<void> {
  await a.openSection('aiLabel');
  await a.testId('inference-open').click();
  await a.testId('inference-dialog').waitFor();
  await a.app.evaluate(({ dialog }, z) => {
    (dialog as unknown as Record<string, unknown>)['showOpenDialog'] = async () => ({ canceled: false, filePaths: [z] });
  }, ZIP);
  await a.testId('inference-op-installFile').click();
}

const uvRow = (a: AppHandle) => a.testId('inference-check-row').filter({ hasText: 'uv' });

test('FT-4710 推論の部品の CPU のみの形を導入すると、Python の本体とキャッシュが導入先にでき、uv の既定の置き場に増えない', async () => {
  test.setTimeout(40 * 60_000);
  expect(existsSync(ZIP), `配布物 Z が無い: ${ZIP}`).toBe(true);
  expect(existsSync(UV_TOOLS), 'tools/uv/ が無い(FT-4710 は同梱の uv の在る状態で流す)').toBe(true);
  const L0 = uvDefaultList();
  const { path: cleanPath, removed: U } = pathWithoutUv();
  console.log(`FT-4710 L0=${JSON.stringify(L0)} U=${JSON.stringify(U)} Z=${ZIP}`);
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', 'FT-4710');
  rmSync(workDir, { recursive: true, force: true });
  const R = join(workDir, 'inference');
  // SV_FT_WIN_TAR_SHIM=1: アプリの中の導入の展開は Windows の %SystemRoot%\System32\tar.exe に決まっている(詳細設計 ai-label §15.5.3)。
  // Linux で §66 の部分を見るため、作業フォルダの下に tar.exe の代わり(unzip を呼ぶ)を置き、SystemRoot をそこへ向ける(補助の確かめ。判定は note に分けて書く)。
  const shimEnv: Record<string, string> = {};
  if (process.env['SV_FT_WIN_TAR_SHIM'] === '1') {
    const sys32 = join(workDir, 'winroot', 'System32');
    mkdirSync(sys32, { recursive: true });
    writeFileSync(join(sys32, 'tar.exe'), '#!/bin/bash\nwhile [ $# -gt 0 ]; do case "$1" in -f) f="$2"; shift;; -C) d="$2"; shift;; esac; shift; done\nexec unzip -q -o "$f" -d "$d"\n', { mode: 0o755 });
    shimEnv['SystemRoot'] = join(workDir, 'winroot');
  }
  app = new AppHandle({ caseId: 'FT-4710', loopback: false, extraEnv: { ...JA_ENV, ...shimEnv, SITE_VANTAGE_TEST_INFERENCE_ROOT: R } });
  await app.launch();

  // 手順 1
  await installFromFile(app);
  await expect(app.testId('inference-checks').or(app.testId('inference-error')).first()).toBeVisible({ timeout: 300_000 });
  if ((await app.testId('inference-checks').count()) === 0) {
    await app.shot('ft4710-error');
    throw new Error(`点検の前に止まった: ${await app.testId('inference-error').innerText()}`);
  }
  const uvOk = await uvRow(app).getAttribute('data-ok');
  const checks = await app.testId('inference-check-row').allInnerTexts();
  console.log(`FT-4710 checks=${JSON.stringify(checks)} uvOk=${uvOk}`);
  expect.soft(uvOk).toBe('true');

  // 手順 2
  const t0 = Date.now();
  await app.testId('inference-ask-cpu').waitFor({ timeout: 300_000 });
  await app.testId('inference-continue-cpu').click();
  const stages: string[] = [];
  const deadline = Date.now() + 1_800_000;
  let outcome = 'timeout';
  for (;;) {
    if ((await app.testId('inference-error').count()) > 0) {
      outcome = `error: ${await app.testId('inference-error').innerText()}`;
      break;
    }
    if ((await app.testId('inference-models').count()) > 0) {
      outcome = 'models';
      break;
    }
    const state = (await app.testId('inference-state').innerText({ timeout: 1000 }).catch(() => '')).trim();
    if (state.includes('導入済み')) {
      outcome = `state: ${state}`;
      break;
    }
    const p = (await app.testId('inference-progress').innerText({ timeout: 1000 }).catch(() => '')).trim();
    const stage = p.replace(/[((].*$/, '').trim();
    if (p !== '' && stages.at(-1) !== stage) {
      stages.push(stage);
      console.log(`FT-4710 +${((Date.now() - t0) / 1000).toFixed(0)}s ${p}`);
    }
    if (Date.now() > deadline) break;
    await app.page.waitForTimeout(500);
  }
  const elapsed = (Date.now() - t0) / 1000;
  console.log(`FT-4710 outcome=${outcome} elapsed=${elapsed.toFixed(1)}s stages=${JSON.stringify(stages)}`);
  await app.shot('ft4710-after-env');
  expect.soft(outcome.startsWith('models') || outcome.startsWith('state')).toBe(true);
  expect.soft(await app.testId('inference-error').count()).toBe(0);

  // 手順 3
  const top = existsSync(R) ? readdirSync(R).sort() : [];
  const py = existsSync(join(R, 'python')) ? readdirSync(join(R, 'python')).sort() : [];
  let cacheFiles = 0;
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name));
      else cacheFiles++;
    }
  };
  if (existsSync(join(R, 'uv-cache'))) walk(join(R, 'uv-cache'));
  const cfgPath = join(R, 'versions', VERSION, '.venv', 'pyvenv.cfg');
  const home = existsSync(cfgPath) ? (readFileSync(cfgPath, 'utf8').split('\n').find((l) => l.startsWith('home')) ?? '') : '(pyvenv.cfg 無し)';
  console.log(`FT-4710 R=${JSON.stringify(top)} python=${JSON.stringify(py)} uv-cache files=${cacheFiles} ${home}`);
  expect.soft(top).toEqual(expect.arrayContaining(['python', 'uv-cache', 'versions']));
  expect.soft(py.some((n) => n.startsWith('cpython-3.12'))).toBe(true);
  expect.soft(cacheFiles).toBeGreaterThanOrEqual(1);
  expect.soft(home.includes(join(R, 'python'))).toBe(true);

  // 手順 4
  const pyBin = join(R, 'versions', VERSION, '.venv', 'bin', 'python');
  const r = spawnSync(pyBin, ['-c', 'import sys; print(sys.version_info[:2], sys.base_prefix)'], { env: { ...process.env, PATH: cleanPath }, encoding: 'utf8' });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  console.log(`FT-4710 python: status=${r.status} ${out}`);
  expect.soft(out.startsWith('(3, 12)')).toBe(true);
  expect.soft(out.includes(join(R, 'python'))).toBe(true);

  // 手順 5
  const L1 = uvDefaultList();
  console.log(`FT-4710 L1=${JSON.stringify(L1)}`);
  expect.soft(L1).toEqual(L0);

  // cleanup: モデルの選択が出ていれば中止してから閉じる。
  if ((await app.testId('inference-models').count()) > 0 && (await app.testId('inference-cancel').count()) > 0) {
    await app.testId('inference-cancel').click();
    await app.page.waitForTimeout(2000);
  }
});

test('FT-4711 使う uv が無いと、導入の前の点検の uv の行が満たさないになり、導入が始まらない', async () => {
  test.setTimeout(10 * 60_000);
  expect(existsSync(ZIP), `配布物 Z が無い: ${ZIP}`).toBe(true);
  expect(existsSync(UV_TOOLS), 'tools/uv/ が退いていない(包みで退かしてから流す)').toBe(false);
  const { path: cleanPath, removed } = pathWithoutUv();
  expect(whichUv(cleanPath), 'PATH に uv が残っている').toBe('');
  console.log(`FT-4711 removed PATH dirs=${JSON.stringify(removed)}`);
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', 'FT-4711');
  rmSync(workDir, { recursive: true, force: true });
  const R = join(workDir, 'inference');
  const shimEnv: Record<string, string> = {};
  if (process.env['SV_FT_WIN_TAR_SHIM'] === '1') {
    const sys32 = join(workDir, 'winroot', 'System32');
    mkdirSync(sys32, { recursive: true });
    writeFileSync(join(sys32, 'tar.exe'), '#!/bin/bash\nwhile [ $# -gt 0 ]; do case "$1" in -f) f="$2"; shift;; -C) d="$2"; shift;; esac; shift; done\nexec unzip -q -o "$f" -d "$d"\n', { mode: 0o755 });
    shimEnv['SystemRoot'] = join(workDir, 'winroot');
  }
  app = new AppHandle({ caseId: 'FT-4711', loopback: false, extraEnv: { ...JA_ENV, ...shimEnv, PATH: cleanPath, SITE_VANTAGE_TEST_INFERENCE_ROOT: R } });
  await app.launch();

  await installFromFile(app);
  await expect(app.testId('inference-checks').or(app.testId('inference-error')).first()).toBeVisible({ timeout: 300_000 });
  if ((await app.testId('inference-checks').count()) === 0) {
    await app.shot('ft4711-error');
    throw new Error(`点検の前に止まった: ${await app.testId('inference-error').innerText()}`);
  }
  await app.page.waitForTimeout(1500);
  const uvOk = await uvRow(app).getAttribute('data-ok');
  const uvText = (await uvRow(app).innerText()).trim();
  const askCpu = await app.testId('inference-ask-cpu').count();
  const state = (await app.testId('inference-state').innerText()).trim();
  const checks = await app.testId('inference-check-row').allInnerTexts();
  console.log(`FT-4711 checks=${JSON.stringify(checks)} uvOk=${uvOk} uvText=${uvText} askCpu=${askCpu} state=${state}`);
  await app.shot('ft4711-checks');
  expect.soft(uvOk).toBe('false');
  expect.soft(uvText).toContain('Python の環境を作る uv を使えません。');
  expect.soft(askCpu).toBe(0);
  expect.soft(state).toContain('未導入');
  const versions = existsSync(join(R, 'versions'));
  console.log(`FT-4711 R/versions exists=${versions}`);
  expect.soft(versions).toBe(false);
});
