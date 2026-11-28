// 機能試験 FT-4810・FT-4812〜FT-4814(test-functional/view-lock.yml。視点の操作のフローティングと副ペインのポップオーバー。機能設計 §58.15・§60)。
// プライマリの「視点の操作」のボタンとフローティングの既定の位置・幅・向きのボタン + 鍵の 4 組の並び(FT-4810)、固定の間のボタンの絵と鍵の錠前(FT-4812)、
// 副ペインのポップオーバーの 4 組の鍵とバードの固定の保存(FT-4813)、窓の上のドラッグ・ホイールが 3D 表示へ渡らないこと(FT-4814)を見る。
// 視点は試験の口 dollhouse()(口 D)、副ペインは panes3d()(口 P)で読む。偽 IVION だけを使う。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Pane3dProbe, ProbeDollhouse } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { JA_ENV, near, waitStill } from './support/ft.ts';
import { relaunch } from './support/mesh.ts';

type Probe = { dollhouse(): ProbeDollhouse | null; panes3d(): Pane3dProbe[] };
interface R {
  x: number;
  y: number;
  width: number;
  height: number;
}

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const LOCKS = ['top', 'bottom', 'side', 'bird'] as const;
const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const doll = (a: AppHandle): Promise<ProbeDollhouse> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.dollhouse()!);
const panes3d = (a: AppHandle): Promise<Pane3dProbe[]> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panes3d());
const paneOf = async (a: AppHandle, slot: string): Promise<Pane3dProbe> => {
  await expect.poll(async () => (await panes3d(a)).map((x) => x.slot), { message: `${slot} の 3D 表示のペインが無い` }).toContain(slot);
  return (await panes3d(a)).find((x) => x.slot === slot)!;
};
const rectOf = async (a: AppHandle, id: string): Promise<R | null> => a.testId(id).first().boundingBox();
const svgOf = (a: AppHandle, id: string): Promise<string> => a.testId(id).first().evaluate((e) => e.querySelector('svg')?.innerHTML ?? '');
const dataXY = async (a: AppHandle): Promise<[number, number]> => {
  const f = a.testId('view-ops-floating');
  return [Number(await f.getAttribute('data-x')), Number(await f.getAttribute('data-y'))];
};
/** 実効の WebGL レンダラの文字列(UNMASKED_RENDERER_WEBGL)。 */
const renderer = (a: AppHandle): Promise<string> =>
  a.page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl');
    if (gl === null) return 'no webgl';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext === null ? gl.getParameter(gl.RENDERER) : gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  });

async function launch(caseId: string, map: boolean, extraEnv: Record<string, string> = {}): Promise<AppHandle> {
  fake = map ? await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] }) : await FakeIvion.start();
  if (map) fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV, ...extraEnv } });
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(map ? MAP_SITE_NAME : 'Alpha 現場');
  await a.waitSettled();
  await waitStill(a);
  return a;
}

/** 手順 VO: 帯の view-ops でフローティングを出す(出ていれば押さない)。 */
async function vo(a: AppHandle): Promise<void> {
  const b = a.testId('view-ops');
  await expect(b).toBeVisible({ timeout: WAIT_MS });
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  await expect(a.testId('view-ops-floating')).toBeVisible({ timeout: WAIT_MS });
}
async function pick(a: AppHandle, id: string): Promise<void> {
  const item = a.testId('view-ops-floating').getByTestId(id);
  await expect(item).toBeEnabled({ timeout: WAIT_MS });
  await item.click();
}

test('FT-4810 プライマリの「視点の操作」のボタンは既定で OFF でホバーで開かず、押すと既定の位置に幅 280 px で、見出しの無いカメラの段と向きのボタン + 鍵の 4 組の段のフローティングが出て ON の見た目になり、もう一度押すか × で消える', async () => {
  const a = await launch('FT-4810', false);
  const gl = await renderer(a);
  const ops = a.testId('view-ops');
  const s1 = { pressed: await ops.getAttribute('aria-pressed'), title: await ops.getAttribute('title'), aria: await ops.getAttribute('aria-label'), floating: await a.testId('view-ops-floating').count() };
  await ops.hover();
  await a.page.waitForTimeout(500);
  const hover = { panel: await a.testId('view-ops-panel').count(), lockTop: await a.testId('view-lock-top').count() };

  await ops.click();
  await expect(a.testId('view-ops-floating')).toBeVisible({ timeout: WAIT_MS });
  await a.page.waitForTimeout(300);
  const fl = (await rectOf(a, 'view-ops-floating'))!;
  const xy = await dataXY(a);
  const canvas = (await rectOf(a, 'view-canvas'))!;
  const tools = (await rectOf(a, 'view-tools'))!;
  const center = (await rectOf(a, 'center-panel'))!;
  const head = (await a.testId('view-ops-floating-head').innerText()).trim();
  const closeN = await a.testId('view-ops-floating-close').count();
  // 窓の中のパネルは view-ops-panel(詳細設計 center-layout §58.17)。テスト ID が無いときも中身の判定を続けるため、窓の中の sv-view-ops-panel で読み、テスト ID の有無は別に判定する。
  const panelTestIds = await a.testId('view-ops-floating').getByTestId('view-ops-panel').count();
  const panelText = (await a.testId('view-ops-floating').locator('sv-view-ops-panel').innerText()).split(/\s+/).filter((s) => s !== '');
  const ids = ['view-orbit', 'view-projection', ...LOCKS.flatMap((l) => [`view-orient-${l}`, `view-lock-${l}`])];
  const els: Record<string, { n: number; r: R | null }> = {};
  for (const id of ids) els[id] = { n: await a.testId(id).count(), r: await rectOf(a, id) };
  const s2pressed = await ops.getAttribute('aria-pressed');
  await a.shot('floating');

  await pick(a, 'view-lock-top');
  await waitStill(a);
  const afterPick = await a.testId('view-ops-floating').count();
  await pick(a, 'view-lock-top');
  await waitStill(a);

  await ops.click();
  await expect(a.testId('view-ops-floating')).toHaveCount(0, { timeout: WAIT_MS });
  const off1 = { floating: await a.testId('view-ops-floating').count(), pressed: await ops.getAttribute('aria-pressed') };
  await ops.click();
  await expect(a.testId('view-ops-floating')).toBeVisible({ timeout: WAIT_MS });
  await a.testId('view-ops-floating-close').click();
  await expect(a.testId('view-ops-floating')).toHaveCount(0, { timeout: WAIT_MS });
  const off2 = { floating: await a.testId('view-ops-floating').count(), pressed: await ops.getAttribute('aria-pressed') };
  log('FT-4810', { gl, s1, hover, fl, xy, canvas, tools, center, head, closeN, panelTestIds, panelText, els, s2pressed, afterPick, off1, off2 });

  expect.soft(s1).toEqual({ pressed: 'false', title: '視点の操作', aria: '視点の操作', floating: 0 });
  expect.soft(hover).toEqual({ panel: 0, lockTop: 0 });
  expect.soft(s2pressed).toBe('true');
  expect.soft(Math.abs(fl.width - 280)).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(fl.x + fl.width - (canvas.x + canvas.width - 12))).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(fl.y - (tools.y + tools.height + 12))).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(xy[0] - (fl.x - center.x))).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(xy[1] - (fl.y - center.y))).toBeLessThanOrEqual(1);
  expect.soft(head).toBe('視点の操作');
  expect.soft(closeN).toBe(1);
  expect.soft(panelTestIds, '窓の中の view-ops-panel').toBe(1);
  expect.soft(panelText).toEqual(['オービット', '平行投影', 'トップ', 'ボトム', 'サイド', 'バード']);
  for (const id of ids) expect.soft(els[id]!.n, `${id} の数`).toBe(1);
  const r = (id: string): R => els[id]!.r!;
  expect.soft(r('view-orbit').y + r('view-orbit').height).toBeLessThan(r('view-orient-top').y);
  expect.soft(r('view-projection').y + r('view-projection').height).toBeLessThan(r('view-orient-top').y);
  for (let i = 0; i < LOCKS.length; i++) {
    const o = r(`view-orient-${LOCKS[i]}`);
    const k = r(`view-lock-${LOCKS[i]}`);
    if (i > 0) {
      const prev = r(`view-lock-${LOCKS[i - 1]}`);
      expect.soft(o.x, `${LOCKS[i]} が左から順`).toBeGreaterThan(prev.x);
      expect.soft(Math.abs(o.y - r('view-orient-top').y), `${LOCKS[i]} の高さの位置`).toBeLessThanOrEqual(2);
    }
    expect.soft(Math.abs(k.x - (o.x + o.width)), `${LOCKS[i]} の鍵の左端`).toBeLessThanOrEqual(2);
    expect.soft(Math.abs(k.width - 20), `${LOCKS[i]} の鍵の幅`).toBeLessThanOrEqual(2);
    expect.soft(Math.abs(k.y - o.y), `${LOCKS[i]} の鍵の上端`).toBeLessThanOrEqual(2);
    expect.soft(Math.abs(k.height - o.height), `${LOCKS[i]} の鍵の高さ`).toBeLessThanOrEqual(2);
  }
  expect.soft(afterPick).toBe(1);
  expect.soft(off1).toEqual({ floating: 0, pressed: 'false' });
  expect.soft(off2).toEqual({ floating: 0, pressed: 'false' });
});

test('FT-4812 固定の間は帯の「視点の操作」のボタンの絵が固定の種類ごとのアイコンになり、鍵の錠前は変わらず、固定の間に別の鍵で固定先が替わり、ON の見た目は出し入れだけで変わり、フローティングを閉じても固定は解けない', async () => {
  const a = await launch('FT-4812', false);
  await vo(a);
  const S0 = await svgOf(a, 'view-ops');
  const K0 = await svgOf(a, 'view-lock-top');
  const steps: { lock: string; viewLock: string; pressed: string | null; prevPressed: string | null; B: string; opsPressed: string | null; keys: string[] }[] = [];
  for (let i = 0; i < LOCKS.length; i++) {
    const l = LOCKS[i]!;
    await pick(a, `view-lock-${l}`);
    await waitStill(a);
    await expect.poll(async () => (await doll(a)).viewLock).toBe(l);
    steps.push({
      lock: l,
      viewLock: (await doll(a)).viewLock,
      pressed: await a.testId(`view-lock-${l}`).getAttribute('aria-pressed'),
      prevPressed: i === 0 ? null : await a.testId(`view-lock-${LOCKS[i - 1]}`).getAttribute('aria-pressed'),
      B: await svgOf(a, 'view-ops'),
      opsPressed: await a.testId('view-ops').getAttribute('aria-pressed'),
      keys: await Promise.all(LOCKS.map((k) => svgOf(a, `view-lock-${k}`))),
    });
  }
  await a.testId('view-ops-floating-close').click();
  await expect(a.testId('view-ops-floating')).toHaveCount(0, { timeout: WAIT_MS });
  const closed = { floating: await a.testId('view-ops-floating').count(), viewLock: (await doll(a)).viewLock, pressed: await a.testId('view-ops').getAttribute('aria-pressed'), B: await svgOf(a, 'view-ops') };
  await vo(a);
  const birdPressed = await a.testId('view-lock-bird').getAttribute('aria-pressed');
  await pick(a, 'view-lock-bird');
  await waitStill(a);
  const unlocked = { viewLock: (await doll(a)).viewLock, B: await svgOf(a, 'view-ops') };
  log('FT-4812', { S0, K0, steps: steps.map((s) => ({ ...s, B: s.B.slice(0, 80), keys: s.keys.map((k) => k === K0) })), closed: { ...closed, B: closed.B === steps[3]?.B }, birdPressed, unlocked: { ...unlocked, B: unlocked.B === S0 } });

  expect.soft(S0).not.toBe('');
  expect.soft(K0).not.toBe('');
  for (const [i, s] of steps.entries()) {
    expect.soft(s.viewLock, s.lock).toBe(s.lock);
    expect.soft(s.pressed, `${s.lock} の aria-pressed`).toBe('true');
    if (i > 0) expect.soft(s.prevPressed, `${s.lock} の 1 つ前の鍵`).toBe('false');
    expect.soft(s.B, `${s.lock} の絵が S0 と違う`).not.toBe(S0);
    expect.soft(s.keys.every((k) => k === K0), `${s.lock} の鍵の svg`).toBe(true);
    expect.soft(s.opsPressed, `${s.lock} の view-ops の aria-pressed`).toBe('true');
  }
  expect.soft(new Set(steps.map((s) => s.B)).size).toBe(4);
  expect.soft(closed.floating).toBe(0);
  expect.soft(closed.viewLock).toBe('bird');
  expect.soft(closed.pressed).toBe('false');
  expect.soft(closed.B).toBe(steps[3]!.B);
  expect.soft(birdPressed).toBe('true');
  expect.soft(unlocked.viewLock).toBe('none');
  expect.soft(unlocked.B).toBe(S0);
});

test('FT-4813 副ペインの「視点の操作」はホバーと押下で開く幅 280 px のポップオーバーで、点群の表示の間は 4 組の鍵を持ち、バードに固定でき、ボタンが押した見た目と錠前と違う固定の絵になり、その固定はアプリを開き直しても残る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await launch('FT-4813', true, { SITE_VANTAGE_TEST_CENTER_LAYOUT: 'default' });
  const P = 'pane-bottom-right-';
  const btn = a.testId(`${P}view-ops`);
  const panel = a.testId(`${P}view-ops-panel`);
  await expect(btn).toBeVisible({ timeout: WAIT_MS });
  const S0 = await svgOf(a, `${P}view-ops`);
  const p0 = await paneOf(a, 'bottom-right');

  await btn.hover();
  await a.page.waitForTimeout(300);
  const hover = {
    panel: await panel.count(),
    width: (await panel.boundingBox())?.width ?? null,
    orients: await Promise.all(LOCKS.map((l) => panel.getByTestId(`${P}view-orient-${l}`).count())),
    locks: await Promise.all(LOCKS.map((l) => panel.getByTestId(`${P}view-lock-${l}`).count())),
    floating: await a.testId('view-ops-floating').count(),
  };
  // ペインの canvas の空いた所(左下寄り。帯とポップオーバーから離れた所)へ移す。
  const pc = (await a.testId('layout-pane-bottom-right').getByTestId('pane-3d-canvas').boundingBox())!;
  const away = { x: pc.x + pc.width * 0.2, y: pc.y + pc.height * 0.85 };
  await a.page.mouse.move(away.x, away.y, { steps: 5 });
  await a.page.waitForTimeout(500);
  const left = { panel: await panel.count(), bird: await a.testId(`${P}view-lock-bird`).count() };

  await btn.click();
  await expect(panel).toBeVisible({ timeout: WAIT_MS });
  await a.page.mouse.move(away.x, away.y, { steps: 5 });
  await a.page.waitForTimeout(500);
  const pinned = await panel.count();
  await panel.getByTestId(`${P}view-lock-bird`).click();
  await expect.poll(async () => (await paneOf(a, 'bottom-right')).view.viewLock).toBe('bird');
  await waitStill(a);
  const p1 = await paneOf(a, 'bottom-right');
  const after = {
    on: await btn.evaluate((e) => e.classList.contains('on')),
    pressed: await btn.getAttribute('aria-pressed'),
    expanded: await btn.getAttribute('aria-expanded'),
    svg: await svgOf(a, `${P}view-ops`),
    lockSvg: await svgOf(a, `${P}view-lock-bird`),
  };
  await a.shot('pane-bird');
  await a.page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0, { timeout: WAIT_MS });
  const esc = await panel.count();

  await a.close();
  await relaunch(a, fake!, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await waitStill(a);
  const p2 = await paneOf(a, 'bottom-right');
  const primary = (await doll(a)).viewLock;
  log('FT-4813', { S0: S0.slice(0, 80), p0: p0.view, hover, left, pinned, p1: { view: p1.view, camera: p1.camera }, after: { ...after, svg: after.svg.slice(0, 80), lockSvg: after.lockSvg.slice(0, 80) }, esc, p2: p2.view, primary });

  expect.soft(p0.view.source).toBe('cloud');
  expect.soft(hover.panel).toBe(1);
  expect.soft(Math.abs((hover.width ?? 0) - 280)).toBeLessThanOrEqual(1);
  expect.soft(hover.orients).toEqual([1, 1, 1, 1]);
  expect.soft(hover.locks).toEqual([1, 1, 1, 1]);
  expect.soft(hover.floating).toBe(0);
  expect.soft(left).toEqual({ panel: 0, bird: 0 });
  expect.soft(pinned).toBe(1);
  expect.soft(p1.view.viewLock).toBe('bird');
  expect.soft(Math.abs(p1.camera!.pitch + 45)).toBeLessThanOrEqual(0.01);
  // 副ペインのボタンの「押した見た目」は .on(詳細設計 center-layout §58.17.5。aria-pressed は持たず、aria-expanded は開いているか)。
  expect.soft(after.on).toBe(true);
  expect.soft(after.svg).not.toBe(S0);
  expect.soft(after.svg).not.toBe(after.lockSvg);
  expect.soft(esc).toBe(0);
  expect.soft(p2.view.viewLock).toBe('bird');
  expect.soft(primary).toBe('none');
});

test('FT-4814 フローティングの窓の上のドラッグとホイールは 3D 表示へ渡らず、視点が動かない', async () => {
  const a = await launch('FT-4814', false);
  await a.testId('view-ops').click();
  await expect(a.testId('view-ops-floating')).toBeVisible({ timeout: WAIT_MS });
  await a.page.waitForTimeout(300);
  const v0 = await doll(a);
  const xy0 = await dataXY(a);
  const orbit = (await rectOf(a, 'view-orbit'))!;
  const orient = (await rectOf(a, 'view-orient-top'))!;
  const fl = (await rectOf(a, 'view-ops-floating'))!;
  const G = { x: orbit.x + orbit.width / 2, y: (orbit.y + orbit.height + orient.y) / 2 };
  const hit = await a.page.evaluate((p) => {
    const e = document.elementFromPoint(p.x, p.y);
    return { tag: e?.tagName ?? null, testid: e?.closest('[data-testid]')?.getAttribute('data-testid') ?? null };
  }, G);
  await a.page.mouse.move(G.x, G.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 20; i++) await a.page.mouse.move(G.x + (100 * i) / 20, G.y + (50 * i) / 20);
  await a.page.mouse.up();
  await waitStill(a);
  const v1 = await doll(a);
  const xy1 = await dataXY(a);
  await a.page.mouse.move(G.x, G.y);
  for (let i = 0; i < 3; i++) {
    await a.page.mouse.wheel(0, -100);
    await a.page.waitForTimeout(120);
  }
  await waitStill(a);
  const v2 = await doll(a);
  log('FT-4814', { G, hit, fl, v0: { view: v0.view, h: v0.orthoMpp }, v1: { view: v1.view, h: v1.orthoMpp }, v2: { view: v2.view, h: v2.orthoMpp }, xy0, xy1 });
  const same = (p: ProbeDollhouse, q: ProbeDollhouse): boolean => near(p.view!.position, q.view!.position, 0.001) && Math.abs(p.view!.yaw - q.view!.yaw) <= 0.001 && Math.abs(p.view!.pitch - q.view!.pitch) <= 0.001;
  expect.soft(G.x > fl.x && G.x < fl.x + fl.width && G.y > fl.y && G.y < fl.y + fl.height).toBe(true);
  expect.soft(same(v1, v0)).toBe(true);
  expect.soft(Math.abs(xy1[0] - xy0[0])).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(xy1[1] - xy0[1])).toBeLessThanOrEqual(1);
  expect.soft(same(v2, v0)).toBe(true);
  if (v0.orthoMpp === null) expect.soft(v2.orthoMpp).toBeNull();
  else expect.soft(Math.abs(v2.orthoMpp! - v0.orthoMpp)).toBeLessThanOrEqual(0.001);
});
