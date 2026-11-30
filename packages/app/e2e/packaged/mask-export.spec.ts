// 配布物からのマスクの書き出しの手での確かめ(詳細設計 §73.11.4。番号の付いた FT ではない)。統合の手順 4 の設計 §1・§6 の
// 「配布物から書き出せる」を、組み立てた実行形式で 1 回だけ通して見る。SITE_VANTAGE_PACKAGED_APP に実行形式のパスを置いたときだけ流れる
// (Linux は linux-unpacked/site-vantage か AppImage。Windows は中の exe: 外側の exe を 1 度起こして展開した %LOCALAPPDATA%\site-vantage\app-<ID>\site-vantage.exe か、
// win-unpacked\site-vantage.exe。外側の exe は中の exe を ExecWait で起こすだけで、Playwright が中の出力を読めない)。
// 配布物には試験の口が無い(__SV_TEST_HOOKS__ が偽)ので、ファイルを選ぶ・保存のダイアログは main の dialog を evaluate で差し替え、
// 画面は data-testid で操作する(e2e/mask.spec.ts の FT-5051 と同じ流れと同じ効き目の判定)。
// 同梱の Node が書き出したことは 2 つで見る: SITE_VANTAGE_NODE を外し、node の無い PATH で起こす(その PATH で node が見つからないことも確かめる)。
// Linux では書き出しの間に pgrep -af で子のコマンド行を拾い、<resourcesPath>/bundle-tools/node/node で始まることを確かめる。
// 段 4b(詳細設計 §73.17.4): 区画を保存した後に、行に写るパノラマの数(mask-count の「写る N 枚」)が出て、N がレポートの数と同じこと。
// 数えたマスクのヘルパー(node <CLI> mask-service <bundle>)も同梱の Node で動いていることを、Linux では pgrep -af の子のコマンド行で見る。
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test';
import { makeSampleBundle } from '../fake-ivion/sample-bundle.ts';
import { AppHandle, WAIT_MS } from '../support/app.ts';
import { pressBundleOpen, waitBundleOpened } from '../support/bundle.ts';
import { op } from '../support/hide-volume.ts';

const EXE = process.env['SITE_VANTAGE_PACKAGED_APP'] ?? '';
const CASE_ID = 'packaged-mask-export';
const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
/** xvfb の上はソフトウェア描画(e2e/support/app.ts と同じ)。Windows は実機の GPU で描くので付けない。 */
const GL_ARGS = IS_LINUX ? ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] : [];

test.skip(EXE === '' || !existsSync(EXE), 'SITE_VANTAGE_PACKAGED_APP に配布物の実行形式のパスを置いたときだけ流す');

let handle: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus && handle !== null) {
    for (const l of handle.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20)) console.log(`console: ${l.slice(0, 400)}`);
    for (const l of handle.processOutput.join('').split('\n').filter((x) => /error|exception/i.test(x) && !/dbus/.test(x)).slice(0, 20)) console.log(`main: ${l.slice(0, 400)}`);
  }
  await handle?.cleanup();
  handle = null;
});

const nodeName = IS_WIN ? 'node.exe' : 'node';

/** dir に実行できる node(Windows は node.exe)があるか。 */
function hasNode(dir: string): boolean {
  try {
    return statSync(join(dir, nodeName)).isFile();
  } catch {
    return false;
  }
}

/** 環境の PATH の鍵(Windows は Path のことがある)。 */
function pathKey(env: Record<string, string>): string {
  return Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
}

/**
 * 子へ渡す環境: 試験の変数・パスワード・SITE_VANTAGE_* を渡さず、PATH から node の在るフォルダを除く。
 * Linux は HOME と XDG_CONFIG_HOME を作業フォルダの下へ向ける(利用者の設定に触れない)。Windows の userData は利用者の %APPDATA% のまま。
 */
function childEnv(work: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE' && !k.startsWith('SV_E2E_') && !k.startsWith('RVC_TEST_PASSWORD') && !k.startsWith('SITE_VANTAGE_')) env[k] = v;
  const key = pathKey(env);
  env[key] = (env[key] ?? '').split(delimiter).filter((d) => d !== '' && !hasNode(d)).join(delimiter);
  if (IS_LINUX) {
    env['HOME'] = join(work, 'home');
    env['XDG_CONFIG_HOME'] = join(work, 'home', '.config');
    // FUSE の無い環境では AppImage を開いてから起こす(FT-1982 と同じ扱い)。
    if (/\.AppImage$/i.test(EXE) && !existsSync('/dev/fuse')) env['APPIMAGE_EXTRACT_AND_RUN'] = '1';
  }
  return env;
}

/** ファイルを選ぶ・保存のダイアログを、決めたパスを返すものに差し替える(main の dialog。窓を渡す呼び方も渡さない呼び方も受ける)。 */
async function stubDialogs(app: ElectronApplication, paths: { readonly bundle: string; readonly output: string }): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p.bundle] })) as typeof dialog.showOpenDialog;
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p.output })) as typeof dialog.showSaveDialog;
  }, paths);
}

/** 書き出しの子(<node> <cli> export … <output> …)のコマンド行(Linux だけ。pgrep -af の pid を除いた残り)。 */
function exportCommandLines(output: string): string[] {
  return commandLines(`export.*${output.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
}

/** マスクのヘルパーの子(<node> <cli> mask-service <bundle>)のコマンド行(Linux だけ)。 */
function helperCommandLines(bundle: string): string[] {
  return commandLines(`mask-service.*${bundle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
}

/** pgrep -af の型に合うプロセスのコマンド行(自分の pid を除く)。 */
function commandLines(pattern: string): string[] {
  let out = '';
  try {
    out = execFileSync('pgrep', ['-af', pattern], { encoding: 'utf8' });
  } catch {
    return [];
  }
  return out
    .split('\n')
    .map((l) => /^(\d+) (.*)$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => m !== null && Number(m[1]) !== process.pid)
    .map((m) => m[2]!);
}

test('配布物から書き出す: 見本の bundle を開き、点群の上にマスクを 1 つ置いて保存すると行に写る枚数が出て、書き出すと出力とレポートができ、区画が点を除く。数えたのも書き出したのも同梱の Node', async () => {
  test.setTimeout(10 * 60_000);
  const a = new AppHandle({ caseId: CASE_ID });
  handle = a;
  rmSync(a.workDir, { recursive: true, force: true });
  const bundle = join(a.workDir, 'bundles', 'sample-office.bundle');
  const output = join(a.workDir, 'out', 'masked.bundle');
  const report = output.replace(/\.bundle$/, '.report.json');
  mkdirSync(dirname(bundle), { recursive: true });
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(join(a.workDir, 'home'), { recursive: true });
  writeFileSync(bundle, (await makeSampleBundle({ panoLevels: 'doubling' })).bytes);

  const env = childEnv(a.workDir);
  // 起こす PATH では node が見つからない(シェルを通さずに起こして ENOENT になる)。
  const probeNode = spawnSync(nodeName, ['--version'], { env, encoding: 'utf8' });
  expect(probeNode.error?.message ?? `node が見つかった: ${probeNode.stdout}`, 'PATH に node が残っている').toMatch(/ENOENT/);
  expect(env[pathKey(env)]!.split(delimiter).filter(hasNode)).toEqual([]);
  expect(env['SITE_VANTAGE_NODE']).toBeUndefined();

  a.app = await electron.launch({ executablePath: EXE, args: GL_ARGS, env, cwd: a.workDir, timeout: WAIT_MS });
  const child = a.app.process();
  child.stdout?.on('data', (d: Buffer) => a.processOutput.push(d.toString('utf8')));
  child.stderr?.on('data', (d: Buffer) => a.processOutput.push(d.toString('utf8')));
  a.page = await a.app.firstWindow({ timeout: WAIT_MS });
  a.page.on('console', (m) => a.consoleLines.push(m.text()));
  a.page.on('pageerror', (e) => a.consoleLines.push(String(e)));
  a.page.setDefaultTimeout(WAIT_MS);
  await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1600, 1000));
  await a.testId('left-toolbar').waitFor();

  // 配布物として起きていて、試験の口が無い。同梱の Node と CLI の入口が resources の下に在る。
  const info = await a.app.evaluate(({ app: e }) => ({ packaged: e.isPackaged, resources: process.resourcesPath, hooked: typeof (globalThis as { __siteVantageTest?: unknown }).__siteVantageTest }));
  expect(info.packaged).toBe(true);
  expect(info.hooked).toBe('undefined');
  const bundledNode = join(info.resources, 'bundle-tools', 'node', nodeName);
  expect(existsSync(bundledNode)).toBe(true);
  expect(existsSync(join(info.resources, 'bundle-tools', 'cli', 'dist', 'main.js'))).toBe(true);

  await stubDialogs(a.app, { bundle, output });
  await a.setLanguage('ja');
  await pressBundleOpen(a);
  await waitBundleOpened(a);

  // 区画「マスク」: 読み終えると空の一覧が出る。
  await a.openSection('mask');
  await expect(a.testId('mask-panel-head')).toBeVisible();
  await expect(a.testId('mask-empty')).toBeVisible({ timeout: WAIT_MS });
  await expect(a.testId('mask-add')).not.toHaveAttribute('aria-disabled', 'true');
  await a.testId('mask-add').click();
  await a.testId('mask-add-volume').click();
  const save = op(a, 'hide-volume-save');
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  // 置く前は[保存]が押せない(notPlaced)。3D ビューの中央から外へ格子に押し、置けて[保存]が押せるようになったところで止める。
  const box = (await a.testId('view-canvas').boundingBox())!;
  let placed = false;
  for (let r = 0; r <= 4 && !placed; r++) {
    for (let gy = -r; gy <= r && !placed; gy++) for (let gx = -r; gx <= r && !placed; gx++) {
      if (Math.max(Math.abs(gx), Math.abs(gy)) !== r) continue;
      await a.page.mouse.click(box.x + box.width / 2 + (gx * box.width) / 20, box.y + box.height / 2 + (gy * box.height) / 20);
      placed = await expect(save).not.toHaveAttribute('aria-disabled', 'true', { timeout: 3_000 }).then(() => true, () => false);
    }
  }
  expect(placed, '3D ビューの中央の近くを押しても区画が置かれない').toBe(true);
  await save.click();
  await expect(a.testId('mask-row')).toHaveCount(1, { timeout: WAIT_MS });
  await expect(op(a, 'hide-volume-save')).toHaveCount(0, { timeout: WAIT_MS });
  const row = a.testId('mask-row').first();
  const placedId = (await row.getAttribute('data-id')) ?? '';
  expect(placedId).not.toBe('');
  // 点群とパノラマの両方を処理する区画(既定のぼかす・切り取り)。
  await expect(row.getByTestId('mask-summary')).toHaveText('ぼかす / 切り取り');
  // 保存の後、マスクのヘルパーが数え、行に写るパノラマの数が出る(試験の口が無いので画面の文で見る。§73.17.4)。
  await expect(row.getByTestId('mask-count')).toHaveText(/^写る \d+ 枚$/, { timeout: WAIT_MS });
  const counted = Number(/^写る (\d+) 枚$/.exec((await row.getByTestId('mask-count').innerText()).trim())![1]);
  if (IS_LINUX) {
    // 数えたヘルパーは同梱の Node と CLI で動いている(bundle を開いている間は止まらない)。
    const helpers = helperCommandLines(bundle);
    console.log(`マスクのヘルパー: ${JSON.stringify(helpers)}`);
    expect(helpers, 'マスクのヘルパーの子が 1 つでない').toHaveLength(1);
    expect(helpers[0]!.startsWith(`${bundledNode} ${join(info.resources, 'bundle-tools', 'cli', 'dist', 'main.js')} mask-service `), `同梱の Node でないヘルパー: ${helpers[0]}`).toBe(true);
  }

  // 書き出し: 進み具合の行が出ている間に、子のコマンド行を拾う(Linux)。
  await expect(a.testId('mask-export')).not.toHaveAttribute('aria-disabled', 'true');
  await a.testId('mask-export').click();
  await expect(a.testId('mask-export-progress')).toBeVisible({ timeout: WAIT_MS });
  const commands = new Set<string>();
  const result = a.page.locator('[data-testid=mask-export-result][data-kind=done], [data-testid=mask-export-result][data-kind=failed]');
  const deadline = Date.now() + WAIT_MS;
  while ((await result.count()) === 0 && Date.now() < deadline) {
    if (IS_LINUX) for (const c of exportCommandLines(output)) commands.add(c);
    await a.page.waitForTimeout(100);
  }
  await expect(result).toBeVisible();
  await expect(a.testId('mask-export-result')).toHaveAttribute('data-kind', 'done');
  await expect(a.testId('mask-export-message')).toContainText('書き出しました: masked.bundle');

  if (IS_LINUX) {
    const seen = [...commands];
    console.log(`書き出しの子: ${JSON.stringify(seen)}`);
    expect(seen.length, '書き出しの子のコマンド行を拾えない').toBeGreaterThan(0);
    for (const c of seen) expect(c.startsWith(`${bundledNode} `), `同梱の Node でない子: ${c}`).toBe(true);
  }

  expect(existsSync(output)).toBe(true);
  expect(existsSync(report)).toBe(true);
  // 置いた区画が書き出しに効いている(FT-5051 と同じ判定): その区画で除いた点が 1 つ以上、当たったパノラマが 1 枚以上、
  // 区画に点が無い・どのパノラマにも見えない注意が出ない。
  const r = JSON.parse(readFileSync(report, 'utf8')) as { volumes: { id: string; removedPoints: number; panoramas: number }[]; warnings: { code: string }[] };
  console.log(`レポート: ${JSON.stringify(r.volumes)}`);
  expect(r.volumes.map((v) => v.id)).toEqual([placedId]);
  expect(r.volumes[0]!.removedPoints, '区画の中の点が除かれない').toBeGreaterThan(0);
  expect(r.volumes[0]!.panoramas, '区画がどのパノラマにも当たらない').toBeGreaterThan(0);
  // 行の数は、書き出したレポートのその区画のパノラマの数と同じ(FT-5056 と同じ判定)。
  expect(counted).toBe(r.volumes[0]!.panoramas);
  expect(r.warnings.map((w) => w.code).filter((c) => c === 'VOLUME_NO_POINTS' || c === 'VOLUME_NOT_VISIBLE')).toEqual([]);
  await expect(a.testId('mask-export-warnings')).toHaveCount(0);
  expect(readdirSync(dirname(output)).filter((n) => n.endsWith('.partial'))).toEqual([]);
  await a.shot('done');
});
