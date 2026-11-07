// CAD 変換の部品(機能試験 FT-4712〜FT-4719、機能設計 §67)。導入先 C を作業フォルダの下(SITE_VANTAGE_TEST_CAD_ROOT)に替え、
// 偽 IVION の Alpha 現場に辺 1 m の立方体の STEP(e2e/fixtures/cube-1m.step)を box-<ケース ID>.step の名前で置く。
// 導入済みの状態を引き継ぐケース(FT-4712 → FT-4713 → FT-4718 → FT-4717 → FT-4715)は 1 本の test に test.step で並べ、
// 判定は expect.soft で取って後の段へ進める(どの段の何が外れたかを読めるように、読んだ値を console に出す)。
// FT-4714・FT-4716 は C の無い新しい作業フォルダで流す。FT-4719 は tools/uv/ を退かした状態で流す(退かしと戻しは呼ぶ側の包み)。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { type Locator, expect, test } from '@playwright/test';
import { type CadConvertProbe, type Model3dProbe, type PickProbe, RENDERER_MODEL3D_EXPRESSION } from '../src/shared/test-probe.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { APP_ROOT, AppHandle, REPO_ROOT } from './support/app.ts';
import { JA_ENV } from './support/ft.ts';

const STEP = readFileSync(join(APP_ROOT, 'e2e', 'fixtures', 'cube-1m.step'));
const UV_TOOLS = join(APP_ROOT, 'tools', 'uv');

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start();
});

test.afterEach(async () => {
  if (REUSE && app !== null) {
    await app.close();
    rmSync(app.userData, { recursive: true, force: true });
  } else await app?.cleanup();
  app = null;
  await fake.stop();
});

interface Work {
  readonly dir: string;
  readonly C: string;
  readonly inference: string;
}

/** SV_FT_REUSE=1 は作業フォルダを残し、導入済みなら FT-4712 の導入を飛ばす(spec の手直しの間だけ使う。記録に使う実施では付けない)。 */
const REUSE = process.env['SV_FT_REUSE'] === '1';

function work(caseId: string): Work {
  const dir = join(REPO_ROOT, 'temp', 'site-vantage-ft', caseId);
  if (!REUSE) rmSync(dir, { recursive: true, force: true });
  else for (const n of list(dir)) if (n !== 'cad') rmSync(join(dir, n), { recursive: true, force: true });
  return { dir, C: join(dir, 'cad'), inference: join(dir, 'inference') };
}

function pathWithoutUv(): string {
  const dirs = (process.env['PATH'] ?? '').split(delimiter);
  return dirs.filter((d) => d === '' || !existsSync(join(d, 'uv'))).join(delimiter);
}

async function start(caseId: string, w: Work, extraEnv: Record<string, string> = {}): Promise<AppHandle> {
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV, SITE_VANTAGE_TEST_CAD_ROOT: w.C, SITE_VANTAGE_TEST_INFERENCE_ROOT: w.inference, ...extraEnv } });
  await a.launch();
  return a;
}

const list = (d: string): string[] => (existsSync(d) ? readdirSync(d).sort() : []);

async function cc(a: AppHandle): Promise<CadConvertProbe | null> {
  return (await a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { cadConvert(): Promise<unknown> } }).__siteVantageTest.cadConvert())) as CadConvertProbe | null;
}

async function ipcCount(a: AppHandle, channel: string): Promise<number> {
  const log = (await a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { ipcLog(): { direction: string; channel: string }[] } }).__siteVantageTest.ipcLog())) as { direction: string; channel: string }[];
  return log.filter((e) => e.channel === channel && e.direction === 'toMain').length;
}

async function m3d(a: AppHandle): Promise<Model3dProbe> {
  const p = (await a.page.evaluate(RENDERER_MODEL3D_EXPRESSION)) as Model3dProbe | null;
  if (p === null) throw new Error('3D モデルの試験の口がありません');
  return p;
}

const rowOf = (a: AppHandle, id: string): Locator => a.page.locator(`[data-testid="model3d-row"][data-id="${id}"]`);

/** 手順 CI: models を開き、設定の小さな窓の「CAD 変換の部品 [管理]」を押してダイアログを出す。 */
async function openCad(a: AppHandle): Promise<void> {
  await a.openSection('models');
  await a.testId('model3d-settings-open').click();
  await a.testId('model3d-settings-cad').click();
  await a.testId('cad-convert-dialog').waitFor();
}

async function closeCad(a: AppHandle): Promise<void> {
  await a.testId('cad-convert-close').click();
  await expect(a.testId('cad-convert-dialog')).toHaveCount(0);
}

async function dialogRead(a: AppHandle): Promise<{ status: string; buttons: string[]; version: string; last: string; failure: string | null }> {
  const d = a.testId('cad-convert-dialog');
  const status = (await a.testId('cad-convert-status').innerText()).trim();
  const buttons = (await d.locator('.btn-row > button').allInnerTexts()).map((t) => t.trim());
  const version = (await d.locator('.muted').allInnerTexts()).find((t) => t.includes('部品 ')) ?? '';
  const last = (await a.testId('cad-convert-last').innerText()).trim();
  const failure = (await a.testId('cad-convert-failure').count()) > 0 ? (await a.testId('cad-convert-failure').innerText()).trim() : null;
  return { status, buttons, version, last, failure };
}

async function inferenceState(a: AppHandle): Promise<string> {
  await a.openSection('aiLabel');
  await a.testId('inference-open').click();
  await a.testId('inference-dialog').waitFor();
  const s = (await a.testId('inference-state').innerText()).trim();
  await a.testId('inference-close').click();
  return s;
}

/** 札の文を貯める(MutationObserver)。 */
async function watchBadge(a: AppHandle): Promise<void> {
  await a.page.evaluate(() => {
    const g = globalThis as unknown as { __ftBadge?: string[]; __ftBadgeObs?: MutationObserver };
    g.__ftBadge = [];
    g.__ftBadgeObs?.disconnect();
    const take = (): void => {
      const el = document.querySelector('[data-testid="cad-convert-badge"]');
      if (el === null) return;
      const t = `${el.getAttribute('data-phase')}|${(el as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}`;
      if (g.__ftBadge!.at(-1) !== t) g.__ftBadge!.push(t);
    };
    g.__ftBadgeObs = new MutationObserver(take);
    g.__ftBadgeObs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    take();
  });
}

async function badgeLog(a: AppHandle): Promise<string[]> {
  return a.page.evaluate(() => (globalThis as unknown as { __ftBadge?: string[] }).__ftBadge ?? []);
}

async function openAlpha(a: AppHandle): Promise<void> {
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
}

async function cloudPixel(a: AppHandle): Promise<{ x: number; y: number }> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  for (let gy = 1; gy < 10; gy++) {
    for (let gx = 1; gx < 10; gx++) {
      const x = Math.round((box.width * gx) / 10);
      const y = Math.round((box.height * gy) / 10);
      const hit = (await a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [x, y])) as PickProbe | null;
      if (hit?.kind === 'cloud') return { x, y };
    }
  }
  throw new Error('点群に当たる位置が見つかりません');
}

/** 手順 CP の配置ダイアログまで: canvas の中央を右クリックし、view-menu-load で STEP を渡す。 */
async function chooseStep(a: AppHandle, name: string): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await a.testId('view-menu').waitFor();
  if (await a.testId('view-menu-load').isDisabled()) {
    // 中央が点群に当たらないと「CADモデル読込」が押せない。点群に当たる位置を探して右クリックし直す(model3d.spec.ts の findCloudPixel と同じ)。
    await a.page.keyboard.press('Escape');
    const at = await cloudPixel(a);
    console.log(`  center missed the cloud; right-click at ${JSON.stringify(at)}`);
    await a.page.mouse.click(box.x + at.x, box.y + at.y, { button: 'right' });
    await a.testId('view-menu').waitFor();
  }
  const chooser = a.page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
  await a.testId('view-menu-load').click();
  const c = await chooser;
  const payload = { name, mimeType: 'application/octet-stream', buffer: STEP };
  if (c !== null) await c.setFiles(payload);
  else await a.testId('view-model-file').setInputFiles(payload);
  await a.testId('place-dialog').waitFor();
}

/** 手順 CP: 置いて loaded まで待つ。戻りはその行。 */
async function placeStep(a: AppHandle, name: string): Promise<Model3dProbe['rows'][number]> {
  await chooseStep(a, name);
  await expect(a.testId('place-validation')).toContainText(/成功|succeeded/, { timeout: 120_000 });
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  const title = name.replace(/\.[^.]+$/, '');
  await expect.poll(async () => (await m3d(a)).rows.find((r) => r.title === title)?.loadState, { timeout: 120_000 }).toBe('loaded');
  return (await m3d(a)).rows.find((r) => r.title === title)!;
}

/** 行の属性編集のダイアログの「CADモデル変換」の節。 */
async function attrCad(a: AppHandle, id: string): Promise<string | null> {
  await rowOf(a, id).getByTestId('model3d-row-edit').click();
  await a.testId('place-dialog').waitFor();
  await a.page.waitForTimeout(500);
  const t = (await a.testId('attr-cad-convert').count()) > 0 ? (await a.testId('attr-cad-convert').innerText()).trim() : null;
  await a.testId('place-cancel').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  return t;
}

/** 行のモデルが 3D 表示に出ているか(口 project で行の位置を写し、その周りを口 pickAt で引く)。 */
async function modelOnScreen(a: AppHandle, row: Model3dProbe['rows'][number]): Promise<{ px: { x: number; y: number } | null; hits: string[] }> {
  const px = (await a.page.evaluate((q) => (globalThis as unknown as { __siteVantageTestRenderer: { project(p: { x: number; y: number; z: number }): { x: number; y: number } | null } }).__siteVantageTestRenderer.project(q), { x: row.position.x, y: row.position.y, z: row.position.z + 0.5 })) as { x: number; y: number } | null;
  const hits: string[] = [];
  if (px !== null) {
    for (const [dx, dy] of [[0, 0], [0, -5], [0, 5], [-5, 0], [5, 0]] as const) {
      const h = (await a.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(x!, y!), [px.x + dx, px.y + dy])) as PickProbe | null;
      hits.push(h === null ? 'null' : `${h.kind}@${h.point.x.toFixed(2)},${h.point.y.toFixed(2)},${h.point.z.toFixed(2)}`);
    }
  }
  return { px, hits };
}

/** C の下のパスを引数に持つ子のプロセス。 */
function childProcs(pattern: string): string[] {
  try {
    return execFileSync('bash', ['-c', `ps -eo pid,args | grep -F -- ${JSON.stringify(pattern)} | grep -v grep || true`], { encoding: 'utf8' })
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
  } catch {
    return [];
  }
}

/** 変換結果(user-data/model3d/placements/*\/models/<サイト ID>/<名前>.json)。 */
function findJson(userData: string, base: string): string[] {
  const hits: string[] = [];
  const walk = (d: string): void => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name === `${base}.json`) hits.push(f);
    }
  };
  walk(join(userData, 'model3d'));
  return hits;
}

function dirSize(d: string): number {
  let n = 0;
  const walk = (x: string): void => {
    for (const e of readdirSync(x, { withFileTypes: true })) {
      const f = join(x, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.isFile()) n += statSync(f).size;
    }
  };
  if (existsSync(d)) walk(d);
  return n;
}

async function relaunchAlpha(a: AppHandle): Promise<void> {
  await a.close();
  await a.launch();
  await a.testId('instance-row').filter({ hasText: 'inst1' }).waitFor();
  if ((await a.testId('site-list').count()) === 0 && (await a.testId('login-start').count()) === 0) await a.selectInstance('inst1');
  await expect(a.testId('site-list').or(a.testId('login-start'))).toBeVisible();
  if (await a.testId('login-start').isVisible()) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await openAlpha(a);
}

/** 行が loaded になるまで待つ(再起動の後は非表示で始まるので、loaded にならなければ表示を入れる)。 */
async function waitRowLoaded(a: AppHandle, title: string): Promise<{ row: Model3dProbe['rows'][number]; toggled: boolean }> {
  await expect.poll(async () => (await m3d(a)).rows.some((r) => r.title === title), { timeout: 120_000 }).toBe(true);
  let r = (await m3d(a)).rows.find((x) => x.title === title)!;
  let toggled = false;
  await a.page.waitForTimeout(3000);
  r = (await m3d(a)).rows.find((x) => x.title === title)!;
  if (r.loadState !== 'loaded' && !r.visible) {
    toggled = true;
    await rowOf(a, r.id).getByTestId('model3d-row-visible').click();
  }
  await expect.poll(async () => (await m3d(a)).rows.find((x) => x.title === title)?.loadState, { timeout: 120_000 }).toBe('loaded');
  return { row: (await m3d(a)).rows.find((x) => x.title === title)!, toggled };
}

/** 導入を押して終わるまで待つ。段階の並び・点検・失敗の文を返す。段階と点検はページの中の MutationObserver で取りこぼしなく控える。 */
async function runInstall(a: AppHandle, cadRoot: string, timeoutMs: number, stopAt?: string): Promise<{ stages: string[]; checks: string[]; ms: number; installedMs: number | null; failure: string | null; stoppedAt: boolean }> {
  await a.page.evaluate(() => {
    const g = globalThis as unknown as { __ftCad?: { t0: number; stages: string[]; checks: string[]; installedAt: number | null }; __ftCadObs?: MutationObserver };
    g.__ftCadObs?.disconnect();
    const rec = { t0: Date.now(), stages: [] as string[], checks: [] as string[], installedAt: null as number | null };
    g.__ftCad = rec;
    const take = (): void => {
      const p = document.querySelector('[data-testid="cad-convert-progress"]') as HTMLElement | null;
      if (p !== null) {
        const line = p.innerText.trim().split('\n')[0]!.trim();
        const m = /(\d+) \/ (\d+) (.+?)[)\uff09]/.exec(line);
        const s = m === null ? line : `${m[1]}/${m[2]} ${m[3]}`;
        if (rec.stages.at(-1)?.replace(/^\+\d+ms /, '') !== s) rec.stages.push(`+${Date.now() - rec.t0}ms ${s}`);
      }
      const c = document.querySelector('[data-testid="cad-convert-checks"]');
      if (c !== null) {
        const rows = [...c.querySelectorAll('li')].map((e) => `${e.getAttribute('data-ok')}|${(e as HTMLElement).innerText.trim()}`);
        if (rows.length > 0) rec.checks = rows;
      }
      const st = document.querySelector('[data-testid="cad-convert-status"]') as HTMLElement | null;
      if (rec.installedAt === null && st !== null && st.innerText.includes('導入済み')) rec.installedAt = Date.now() - rec.t0;
    };
    g.__ftCadObs = new MutationObserver(take);
    g.__ftCadObs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  const read = (): Promise<{ t0: number; stages: string[]; checks: string[]; installedAt: number | null }> => a.page.evaluate(() => (globalThis as unknown as { __ftCad: { t0: number; stages: string[]; checks: string[]; installedAt: number | null } }).__ftCad);
  const t0 = Date.now();
  await a.testId('cad-convert-install').click();
  let stoppedAt = false;
  const deadline = Date.now() + timeoutMs;
  let lastDump = Date.now();
  let quiet = 0;
  for (;;) {
    const busy = (await a.testId('cad-convert-progress').count()) + (await a.testId('cad-convert-cancel').count());
    const r = await read();
    if (stopAt !== undefined && !stoppedAt && r.stages.some((x) => x.includes(stopAt)) && (await a.testId('cad-convert-cancel').count()) > 0) {
      await expect(a.testId('cad-convert-cancel')).toBeEnabled();
      await a.testId('cad-convert-cancel').click();
      stoppedAt = true;
      console.log(`  cancel pressed at +${Date.now() - t0}ms`);
    }
    if (Date.now() - lastDump > 30_000) {
      lastDump = Date.now();
      console.log(`  ~${((Date.now() - t0) / 1000).toFixed(0)}s stages=${JSON.stringify(r.stages)} busy=${busy} C=${JSON.stringify(list(cadRoot))}`);
    }
    quiet = busy === 0 ? quiet + 1 : 0;
    if (quiet >= 5 && (r.stages.length > 0 || r.checks.length > 0 || Date.now() - t0 > 10_000)) break;
    if (Date.now() > deadline) break;
    await a.page.waitForTimeout(200);
  }
  const r = await read();
  await a.page.evaluate(() => (globalThis as unknown as { __ftCadObs?: MutationObserver }).__ftCadObs?.disconnect());
  const failure = (await a.testId('cad-convert-failure').count()) > 0 ? (await a.testId('cad-convert-failure').innerText()).trim() : null;
  return { stages: r.stages, checks: r.checks, ms: Date.now() - t0, installedMs: r.installedAt, failure, stoppedAt };
}

test('FT-4712・FT-4713・FT-4718・FT-4717・FT-4715 CAD 変換の部品: 導入・ネイティブの変換・変換結果の再利用・変換の中止・取り除き', async () => {
  test.setTimeout(60 * 60_000);
  const w = work('FT-4712');
  app = await start('FT-4712', w);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  console.log(`renderer: ${await app.webglRenderer()}`);
  let box4713Id = '';

  await test.step('FT-4712 導入', async () => {
    const a = app!;
    if (REUSE && existsSync(join(w.C, 'install.json'))) {
      console.log('FT-4712 skipped (SV_FT_REUSE)');
      await openAlpha(a);
      return;
    }
    // 手順 G の後(サイトを開いていない)で区画に項が出るか(§67.5「サイトを開いていない…ときも項を出す」)。
    await a.openSection('models');
    await a.page.waitForTimeout(1000);
    const noSiteGate = await a.testId('model3d-no-site').count();
    const noSiteItem = await a.testId('model3d-settings-open').count();
    console.log(`FT-4712 no-site: gate=${noSiteGate} settingsButton=${noSiteItem}`);
    await a.shot('ft4712-no-site').catch((e) => console.log(`shot failed: ${String(e).slice(0, 80)}`));
    expect.soft(noSiteItem, 'サイトを開いていないと「CAD 変換の部品 [管理]」へ届かない').toBe(1);
    // 以降はサイトを開いて項へ届かせる。
    await openAlpha(a);
    await openCad(a);
    const d0 = await dialogRead(a);
    const cc0 = await cc(a);
    console.log(`FT-4712 step1 dialog=${JSON.stringify(d0)} cc=${JSON.stringify(cc0)}`);
    expect.soft(d0.status).toBe('状態: 未導入');
    expect.soft(d0.buttons[0]).toBe('導入');
    expect.soft(cc0?.installed).toBe(false);
    await closeCad(a);
    const inf0 = await inferenceState(a);
    console.log(`FT-4712 step1 inference=${inf0}`);
    expect.soft(inf0).toContain('未導入');

    await openCad(a);
    const r = await runInstall(a, w.C, 1_800_000);
    console.log(`FT-4712 step2 install ms=${r.ms} installedMs=${r.installedMs} stages=${JSON.stringify(r.stages)} checks=${JSON.stringify(r.checks)} failure=${r.failure}`);
    expect.soft(r.checks.length).toBe(3);
    expect.soft(r.checks.every((c) => c.startsWith('true|'))).toBe(true);
    expect.soft(r.failure).toBeNull();
    expect.soft(r.stages.map((s) => s.replace(/^\+\d+ms \d+\/\d+ /, ''))).toEqual(['導入の前の点検', 'Python と OpenCASCADE の環境を作っています', '変換を確かめています', '記録を書いています', '片付けています']);

    const d1 = await dialogRead(a);
    const cc1 = await cc(a);
    const top = list(w.C);
    const rec = existsSync(join(w.C, 'install.json')) ? (JSON.parse(readFileSync(join(w.C, 'install.json'), 'utf8')) as Record<string, unknown>) : null;
    const ver = String((rec?.['current'] as { version?: string } | undefined)?.version ?? list(join(w.C, 'versions'))[0] ?? '');
    const venv = existsSync(join(w.C, 'versions', ver, '.venv'));
    console.log(`FT-4712 step3 dialog=${JSON.stringify(d1)} cc=${JSON.stringify(cc1)} C=${JSON.stringify(top)} install.json=${JSON.stringify(rec)} ver=${ver} venv=${venv} size=${(dirSize(w.C) / 1048576).toFixed(0)}MB`);
    await a.shot('ft4712-installed').catch((e) => console.log(`shot failed: ${String(e).slice(0, 80)}`));
    expect.soft(d1.status).toMatch(/^状態: 導入済み \d+\.\d+\.\d+・ディスクの使用量 \d+ MB$/);
    expect.soft(d1.buttons).toContain('取り除く');
    expect.soft(cc1?.installed).toBe(true);
    expect.soft(top).toEqual(expect.arrayContaining(['install.json', 'versions', 'python', 'uv-cache']));
    expect.soft(venv).toBe(true);
    await closeCad(a);

    const inf1 = await inferenceState(a);
    const infList = list(w.inference);
    console.log(`FT-4712 step4 inference=${inf1} inferenceDir=${JSON.stringify(infList)}`);
    expect.soft(inf1).toBe(inf0);
    expect.soft(infList.includes('install.json')).toBe(false);
  });

  await test.step('FT-4713 ネイティブの変換', async () => {
    const a = app!;
    await openAlpha(a);
    const n0 = await ipcCount(a, 'cad:convert');
    await watchBadge(a);
    const row = await placeStep(a, 'box-FT-4713.step');
    box4713Id = row.id;
    const badges = await badgeLog(a);
    const c = await cc(a);
    const n1 = await ipcCount(a, 'cad:convert');
    const vis = await modelOnScreen(a, row);
    console.log(`FT-4713 badges=${JSON.stringify(badges)} cc=${JSON.stringify(c)} ipc n0=${n0} n1=${n1} onScreen=${JSON.stringify(vis)}`);
    await a.shot('ft4713-placed').catch((e) => console.log(`shot failed: ${String(e).slice(0, 80)}`));
    expect.soft(badges.some((b) => b.startsWith('running|') && b.includes('box-FT-4713') && b.includes('ネイティブ') && /\d+ 秒/.test(b))).toBe(true);
    expect.soft(c?.lastEngine).toBe('native');
    expect.soft(n1).toBe(n0 + 1);
    expect.soft(vis.hits.some((h) => h.startsWith('mesh'))).toBe(true);
    const attr = await attrCad(a, row.id);
    console.log(`FT-4713 attr=${attr}`);
    expect.soft(attr).toMatch(/^変換: ネイティブ[((]\d+\.\d 秒[))]$/);
    await openCad(a);
    const d = await dialogRead(a);
    console.log(`FT-4713 last=${d.last}`);
    expect.soft(d.last).toMatch(/^box-FT-4713(\.step)? 変換: ネイティブ \d+\.\d 秒$/);
    await closeCad(a);
  });

  await test.step('FT-4718 変換結果の再利用', async () => {
    const a = app!;
    await a.page.waitForTimeout(2000);
    const files = findJson(a.userData, 'box-FT-4713');
    let shape = '';
    let ok = false;
    if (files.length > 0) {
      try {
        const j = JSON.parse(readFileSync(files[0]!, 'utf8')) as Record<string, unknown>;
        shape = JSON.stringify(Object.fromEntries(Object.entries(j).map(([k, v]) => [k, typeof v === 'object' ? (Array.isArray(v) ? `array(${(v as unknown[]).length})` : Object.keys(v as object)) : v])));
        ok = true;
      } catch (e) {
        shape = String(e);
      }
    }
    console.log(`FT-4718 json=${JSON.stringify(files.map((f) => f.slice(a.userData.length)))} parsed=${ok} shape=${shape}`);
    expect.soft(files.length).toBe(1);
    expect.soft(ok).toBe(true);
    await relaunchAlpha(a);
    const { row, toggled } = await waitRowLoaded(a, 'box-FT-4713');
    const n = await ipcCount(a, 'cad:convert');
    const attr = await attrCad(a, row.id);
    const vis = await modelOnScreen(a, row);
    console.log(`FT-4718 toggledVisible=${toggled} ipc=${n} attr=${attr} onScreen=${JSON.stringify(vis)} cc=${JSON.stringify(await cc(a))}`);
    await a.shot('ft4718-reused').catch((e) => console.log(`shot failed: ${String(e).slice(0, 80)}`));
    expect.soft(n).toBe(0);
    expect.soft(attr).toMatch(/^変換: 変換結果/);
    expect.soft(vis.hits.some((h) => h.startsWith('mesh'))).toBe(true);
  });

  await test.step('FT-4717 ネイティブの変換の途中で配置ダイアログを閉じる', async () => {
    const a = app!;
    const n0 = await ipcCount(a, 'cad:convert');
    const k0 = await ipcCount(a, 'cad:convert-cancel');
    await watchBadge(a);
    await chooseStep(a, 'box-FT-4717.step');
    // 口 IPC(ipcLog)は呼び出しが返った時点で控えるので、送った直後の印には使えない。札の running(ネイティブ)が出たら閉じる(yml の note の「送信の直後に閉じる」)。
    await a.page.locator('[data-testid="cad-convert-badge"][data-phase="running"]').waitFor({ timeout: 30_000 });
    const sentAt = await ipcCount(a, 'cad:convert');
    const validation = (await a.testId('place-validation').innerText({ timeout: 1000 }).catch(() => '')).trim();
    await a.testId('place-cancel').click();
    await expect(a.testId('place-dialog')).toHaveCount(0);
    console.log(`FT-4717 validation-at-close=${JSON.stringify(validation)} ipcAtClose=${sentAt - n0}`);
    await a.page.waitForTimeout(2000);
    const k1 = (await ipcCount(a, 'cad:convert-cancel')) - k0;
    console.log(`FT-4717 cad:convert after close=${(await ipcCount(a, 'cad:convert')) - n0}`);
    const rows = (await m3d(a)).rows.map((r) => [r.title, r.loadState]);
    const badgeNow = await a.testId('cad-convert-badge').count();
    const workDir = list(join(w.C, 'work'));
    const procs = childProcs('sv_cad convert');
    console.log(`FT-4717 cancel=${k1} rows=${JSON.stringify(rows)} badgeNow=${badgeNow} badges=${JSON.stringify(await badgeLog(a))} work=${JSON.stringify(workDir)} procs=${JSON.stringify(procs)}`);
    expect.soft(validation).not.toMatch(/成功|succeeded/);
    expect.soft(k1).toBe(1);
    expect.soft(rows.some(([t]) => t === 'box-FT-4717')).toBe(false);
    expect.soft(badgeNow).toBe(0);
    expect.soft(workDir).toEqual([]);
    expect.soft(procs).toEqual([]);
    const files = findJson(a.userData, 'box-FT-4717');
    console.log(`FT-4717 json=${JSON.stringify(files)}`);
    expect.soft(files).toEqual([]);
  });

  await test.step('FT-4715 取り除き', async () => {
    const a = app!;
    await openCad(a);
    await a.testId('cad-convert-remove').click();
    const confirm = (await a.testId('cad-convert-remove-confirm').innerText()).trim();
    await a.testId('cad-convert-remove-yes').click();
    await expect.poll(async () => (await a.testId('cad-convert-status').innerText()).trim(), { timeout: 120_000 }).toBe('状態: 未導入');
    await expect(a.testId('cad-convert-cancel')).toHaveCount(0);
    await a.page.waitForTimeout(1000);
    const d = await dialogRead(a);
    const c = await cc(a);
    const cExists = existsSync(w.C);
    const json = findJson(a.userData, 'box-FT-4713');
    console.log(`FT-4715 step1 confirm=${confirm} dialog=${JSON.stringify(d)} cc=${JSON.stringify(c)} C=${cExists} ${JSON.stringify(list(w.C))} json=${json.length}`);
    expect.soft(confirm).toContain('変換結果と 3D モデルは消えません');
    expect.soft(d.status).toBe('状態: 未導入');
    expect.soft(c?.installed).toBe(false);
    expect.soft(cExists).toBe(false);
    expect.soft(json.length).toBe(1);
    await closeCad(a);

    await relaunchAlpha(a);
    const { row, toggled } = await waitRowLoaded(a, 'box-FT-4713');
    const n = await ipcCount(a, 'cad:convert');
    const attr = await attrCad(a, row.id);
    console.log(`FT-4715 step2 toggledVisible=${toggled} ipc=${n} attr=${attr}`);
    expect.soft(n).toBe(0);
    expect.soft(attr).toMatch(/^変換: 変換結果/);

    await watchBadge(a);
    const r2 = await placeStep(a, 'box-FT-4715.step');
    const c2 = await cc(a);
    const n2 = await ipcCount(a, 'cad:convert');
    const attr2 = await attrCad(a, r2.id);
    console.log(`FT-4715 step3 row=${r2.loadState} cc=${JSON.stringify(c2)} ipc=${n2} attr=${attr2} badges=${JSON.stringify(await badgeLog(a))}`);
    expect.soft(r2.loadState).toBe('loaded');
    expect.soft(c2?.lastEngine).toBe('wasm');
    expect.soft(n2).toBe(0);
    expect.soft(attr2).toMatch(/^変換: wasm[((]\d+\.\d 秒[))]$/);
    await a.shot('ft4715-wasm').catch((e) => console.log(`shot failed: ${String(e).slice(0, 80)}`));
  });
});

test('FT-4714 未導入の PC で STEP を置くと wasm で変換されて表示される', async () => {
  test.setTimeout(15 * 60_000);
  const w = work('FT-4714');
  app = await start('FT-4714', w);
  const a = app;
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await openAlpha(a);
  const c0 = await cc(a);
  await watchBadge(a);
  const row = await placeStep(a, 'box-FT-4714.step');
  const badges = await badgeLog(a);
  const c1 = await cc(a);
  const n = await ipcCount(a, 'cad:convert');
  const vis = await modelOnScreen(a, row);
  const attr = await attrCad(a, row.id);
  const cExists = existsSync(w.C);
  console.log(`FT-4714 cc0=${JSON.stringify(c0)} badges=${JSON.stringify(badges)} cc1=${JSON.stringify(c1)} ipc=${n} onScreen=${JSON.stringify(vis)} attr=${attr} C=${cExists}`);
  await a.shot('ft4714-wasm').catch((e) => console.log(`shot failed: ${String(e).slice(0, 80)}`));
  expect.soft(c0?.installed).toBe(false);
  expect.soft(badges.some((b) => b.includes('wasm'))).toBe(true);
  expect.soft(row.loadState).toBe('loaded');
  expect.soft(vis.hits.some((h) => h.startsWith('mesh'))).toBe(true);
  expect.soft(c1?.lastEngine).toBe('wasm');
  expect.soft(n).toBe(0);
  expect.soft(attr).toMatch(/^変換: wasm[((]\d+\.\d 秒[))]$/);
  expect.soft(cExists).toBe(false);
});

test('FT-4716 導入の途中で中止すると未導入に戻り、途中の版の環境が残らない', async () => {
  test.setTimeout(30 * 60_000);
  const w = work('FT-4716');
  app = await start('FT-4716', w);
  const a = app;
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  // サイトを開いていないと区画に項が出ない(FT-4712 の手順 1 の記録を参照)ので、Alpha 現場を開いてから項へ行く。
  await openAlpha(a);
  await openCad(a);
  const r = await runInstall(a, w.C, 1_800_000, '環境');
  console.log(`FT-4716 stoppedAt=${r.stoppedAt} ms=${r.ms} stages=${JSON.stringify(r.stages)} failure=${r.failure}`);
  expect.soft(r.stoppedAt).toBe(true);
  await expect.poll(async () => a.testId('cad-convert-progress').count(), { timeout: 60_000 }).toBe(0);
  const d = await dialogRead(a);
  const c = await cc(a);
  console.log(`FT-4716 step2 dialog=${JSON.stringify(d)} cc=${JSON.stringify(c)}`);
  expect.soft(d.status).toBe('状態: 未導入');
  expect.soft(d.buttons[0]).toBe('導入');
  expect.soft(c?.installed).toBe(false);
  expect.soft(d.failure).toBeNull();
  await closeCad(a);
  await openCad(a);
  await a.page.waitForTimeout(1500);
  const rec = existsSync(join(w.C, 'install.json'));
  const vers = list(join(w.C, 'versions'));
  const procs = childProcs(w.C);
  console.log(`FT-4716 step3 install.json=${rec} versions=${JSON.stringify(vers)} C=${JSON.stringify(list(w.C))} procs=${JSON.stringify(procs)}`);
  expect.soft(rec).toBe(false);
  expect.soft(vers).toEqual([]);
  expect.soft(procs).toEqual([]);
  await closeCad(a);
});

test('FT-4719 導入の前の点検で同梱の uv の項目を満たさないと導入が始まらない', async () => {
  test.setTimeout(10 * 60_000);
  expect(existsSync(UV_TOOLS), 'tools/uv/ が退いていない(包みで退かしてから流す)').toBe(false);
  const path = pathWithoutUv();
  const which = execFileSync('bash', ['-c', 'command -v uv || true'], { env: { ...process.env, PATH: path }, encoding: 'utf8' }).trim();
  expect(which, 'PATH に uv が残っている').toBe('');
  const w = work('FT-4719');
  app = await start('FT-4719', w, { PATH: path });
  const a = app;
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  // サイトを開いていないと区画に項が出ない(FT-4712 の手順 1 の記録を参照)ので、Alpha 現場を開いてから項へ行く。
  await openAlpha(a);
  await openCad(a);
  const r = await runInstall(a, w.C, 120_000);
  const d = await dialogRead(a);
  const c = await cc(a);
  console.log(`FT-4719 stages=${JSON.stringify(r.stages)} checks=${JSON.stringify(r.checks)} failure=${r.failure} dialog=${JSON.stringify(d)} cc=${JSON.stringify(c)} versions=${existsSync(join(w.C, 'versions'))}`);
  await a.shot('ft4719-checks').catch((e) => console.log(`shot failed: ${String(e).slice(0, 80)}`));
  expect.soft(r.checks.length).toBe(3);
  expect.soft(r.checks.filter((x) => x.startsWith('false|')).length).toBe(1);
  expect.soft(r.checks.find((x) => x.startsWith('false|')) ?? '').toContain('同梱の uv');
  expect.soft(r.checks.find((x) => x.startsWith('false|')) ?? '').toContain((JSON.parse(readFileSync(join(APP_ROOT, 'src/renderer/i18n/ja.json'), 'utf8')) as { cadConvert: { reason: { noUv: string } } }).cadConvert.reason.noUv);
  expect.soft(r.stages.every((s) => s.includes('1/5 導入の前の点検'))).toBe(true);
  expect.soft(d.status).toBe('状態: 未導入');
  expect.soft(c?.installed).toBe(false);
  expect.soft(existsSync(join(w.C, 'versions'))).toBe(false);
});
