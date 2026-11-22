// プロジェクトエクスプローラーの行の操作と「⋮」のメニューの絵(機能試験 FT-4925〜FT-4927、機能設計 §63.3.2・§63.3.4)。偽 IVION の Alpha 現場に立方体と点の計測を置き、
// 計測の棟にスペースクリアを置いて、ツリーの行のボタンと「⋮」の先頭の項目が各機能の一覧の行と同じ結果になること、行のボタンの押下が行を選ばないことを見る。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { session, stepHB } from './support/hide-volume.ts';
import { pickAt, placeCube, probe } from './physics-helpers.ts';

type Px = { readonly x: number; readonly y: number };
type Probe = {
  measure(): { items: { id: string; name: string }[]; selectedId: string | null };
  measurePick(x: number, y: number): { point: number[] } | null;
};

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const measureState = (a: AppHandle) => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.measure());
const row = (a: AppHandle, kind: string) => a.page.locator(`[data-testid="project-row"][data-kind="${kind}"]`);

async function nameDialog(a: AppHandle, value?: string): Promise<void> {
  const input = a.testId('project-name-input');
  await expect(input).toBeVisible();
  if (value !== undefined) await input.fill(value);
  await a.testId('project-name-ok').click();
  await expect(a.testId('project-name-dialog')).toHaveCount(0);
}

/** プロジェクト P1 を作り、プロジェクトを取り込み先にする(区画「プロジェクト」を出したまま)。 */
async function projectAsIntake(a: AppHandle): Promise<void> {
  await a.openLeftSection('project');
  await a.testId('project-add').click();
  await nameDialog(a, 'P1');
  await a.testId('project-menu').click();
  await a.testId('project-cmd-setIntake').click();
  await expect(a.testId('project-intake-path')).toHaveText('P1');
}

/** view-canvas の左上からの px のうち、点群に当たるもの(9 × 9 の格子を上から)。 */
async function cloudPixels(a: AppHandle): Promise<Px[]> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const out: Px[] = [];
  for (let gy = 1; gy < 10; gy++) {
    for (let gx = 1; gx < 10; gx++) {
      const at = { x: Math.round((box.width * gx) / 10), y: Math.round((box.height * gy) / 10) };
      if ((await pickAt(a, at))?.kind === 'cloud') out.push(at);
    }
  }
  expect(out.length, '点群に当たる位置が無い').toBeGreaterThan(1);
  return out;
}

/** 計測の道具が点を拾える px(9 × 9 の格子を上から)。 */
async function measurePixel(a: AppHandle): Promise<Px> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  for (let gy = 2; gy < 10; gy++) {
    for (let gx = 1; gx < 10; gx++) {
      const at = { x: Math.round((box.width * gx) / 10), y: Math.round((box.height * gy) / 10) };
      const hit = await a.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.measurePick(x!, y!), [at.x, at.y]);
      if (hit !== null) return at;
    }
  }
  throw new Error('計測の点を拾える位置が無い');
}

/** 開いている「⋮」のメニューの項目の ID・絵が aria-hidden か・赤か・押せるか。 */
async function menuItems(a: AppHandle): Promise<{ id: string; text: string; icon: boolean; danger: boolean; disabled: boolean }[]> {
  return a.testId('project-menu-list').evaluate((menu) =>
    [...menu.querySelectorAll('[role="menuitem"]')].map((b) => ({
      id: (b.getAttribute('data-testid') ?? '').replace('project-cmd-', ''),
      text: (b.textContent ?? '').trim(),
      icon: b.querySelector('svg[aria-hidden="true"]') !== null && Math.round(b.querySelector('svg')!.getBoundingClientRect().width) === 16,
      danger: b.classList.contains('danger'),
      disabled: (b as HTMLButtonElement).disabled,
    })),
  );
}

test('FT-4925 3D モデルの行の目・ロック・ジャンプが 3D モデルの一覧の行と同じ結果になり、行のボタンでは行が選ばれず、「⋮」の先頭の「属性編集…」で配置ダイアログの属性編集が開き、メニューの項目に絵があって外すが赤', async () => {
  test.setTimeout(4 * 60_000);
  fake = await FakeIvion.start();
  app = await launchApp({ caseId: 'FT-4925' });
  await app.setLanguage('ja');
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await projectAsIntake(app);
  await app.openSection('models');
  await app.testId('model3d-list').waitFor();
  const cloud = await cloudPixels(app);
  await placeCube(app, cloud[Math.floor(cloud.length / 2)]!, 'm1', 1);
  if ((await probe(app)).selectedId !== null) await app.testId('model3d-ops-close').click();
  await expect.poll(async () => (await probe(app!)).selectedId).toBeNull();
  // 取り込み先に入ったモデルの行
  const m = row(app, 'model3d');
  await expect(m).toHaveCount(1);
  await expect(m.getByTestId('project-row-name')).toHaveText('m1');
  const id = (await probe(app)).rows.find((r) => r.title === 'm1')!.id;

  // 1. ボタンの並びと目の aria-pressed
  await expect(m.locator('[data-testid^="project-op-"]')).toHaveCount(3);
  expect(await m.locator('[data-testid^="project-op-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-op')))).toEqual(['visible', 'lock', 'jump']);
  await expect(m.getByTestId('project-op-visible')).toHaveAttribute('aria-pressed', 'true');
  const lockedBefore = (await probe(app)).rows.find((r) => r.id === id)!.locked;
  await app.shot('ft4925-row');

  // 2. 目を押すと非表示になり、ロックのボタンが消え、行は選ばれない。もう一度で表示に戻る。
  await m.getByTestId('project-op-visible').click();
  await expect(m.getByTestId('project-op-visible')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await probe(app!)).rows.find((r) => r.id === id)!.visible).toBe(false);
  await expect(m.getByTestId('project-op-lock')).toHaveCount(0);
  await expect(app.testId('model3d-row-visible')).toHaveAttribute('aria-label', '選択したモデルを表示します');
  await expect(m).toHaveAttribute('aria-selected', 'false');
  await m.getByTestId('project-op-visible').click();
  await expect(m.getByTestId('project-op-visible')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await probe(app!)).rows.find((r) => r.id === id)!.visible).toBe(true);

  // 3. ロックを押すとロックが替わり、3D モデルの一覧の行のロックのボタンも同じになる。
  await m.getByTestId('project-op-lock').click();
  await expect.poll(async () => (await probe(app!)).rows.find((r) => r.id === id)!.locked).toBe(!lockedBefore);
  await expect(app.testId('model3d-row-lock')).toHaveAttribute('aria-label', lockedBefore ? '選択したモデルの移動をロックにします' : '選択したモデルを移動対象にします');
  expect((await probe(app)).selectedId).toBeNull();

  // 4. ジャンプでそのモデルが選ばれ、選んだ行がその行になる。
  await m.getByTestId('project-op-jump').click();
  await expect.poll(async () => (await probe(app!)).selectedId).toBe(id);
  await expect(m).toHaveAttribute('aria-selected', 'true');
  await app.testId('model3d-ops-close').click();
  await expect.poll(async () => (await probe(app!)).selectedId).toBeNull();

  // 5. 「⋮」の並び: 先頭に属性編集…、全項目に 16 px の飾りの絵、外すだけが赤。
  await m.getByTestId('project-row-menu').click();
  const items = await menuItems(app);
  expect(items.map((i) => i.id)).toEqual(['attributes', 'open', 'rename', 'up', 'down', 'unlink']);
  expect(items[0]!.text).toBe('属性編集…');
  expect(items.every((i) => i.icon)).toBe(true);
  expect(items.filter((i) => i.danger).map((i) => i.id)).toEqual(['unlink']);
  await app.shot('ft4925-menu');

  // 6. 属性編集…で配置ダイアログの属性編集が開く(右パネルは替えない)。キャンセルで閉じる。
  await app.testId('project-cmd-attributes').click();
  await expect(app.testId('place-dialog')).toBeVisible();
  await expect(app.testId('place-dialog-title')).toHaveText('CADモデル属性編集');
  await app.shot('ft4925-attributes');
  await app.testId('place-cancel').click();
  await expect(app.testId('place-dialog')).toHaveCount(0);
  await expect(app.testId('right-section-models')).toBeVisible();
});

test('FT-4926 計測の行の目で計測の表示が切り替わり、ジャンプでは計測も行も選ばれず、ビュープリセットの行の編集で右パネルのビュープリセットの区画に編集パネルが出て、プロジェクトの「⋮」の項目に絵があって削除が赤', async () => {
  test.setTimeout(4 * 60_000);
  fake = await FakeIvion.start();
  app = await launchApp({ caseId: 'FT-4926' });
  await app.setLanguage('ja');
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await projectAsIntake(app);
  // 点の計測を置くと取り込み先に入る。
  const at = await measurePixel(app);
  await app.openSection('measure');
  await app.testId('measure-kind-point').click();
  await app.waitSettled();
  const box = (await app.testId('view-canvas').boundingBox())!;
  await expect.poll(async () => {
    if ((await measureState(app!)).items.length === 0) await app!.page.mouse.click(box.x + at.x, box.y + at.y);
    return (await measureState(app!)).items.length;
  }, { intervals: [1000, 2000, 3000] }).toBe(1);
  await app.page.keyboard.press('Escape');
  await app.page.keyboard.press('Escape');
  const ms = row(app, 'measure');
  await expect(ms).toHaveCount(1);

  // 1. 計測の行: 目とジャンプ。目は表示中が aria-pressed の真。
  expect(await ms.locator('[data-testid^="project-op-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-op')))).toEqual(['visible', 'jump']);
  await expect(ms.getByTestId('project-op-visible')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('measure-visible')).toBeChecked();
  await ms.getByTestId('project-op-visible').click();
  await expect(ms.getByTestId('project-op-visible')).toHaveAttribute('aria-pressed', 'false');
  await expect(app.testId('measure-visible')).not.toBeChecked();
  await ms.getByTestId('project-op-visible').click();
  await expect(app.testId('measure-visible')).toBeChecked();

  // 2. ジャンプ: 計測は選ばれず、選んだ行も変わらない。
  const selectedBefore = (await measureState(app)).selectedId;
  await ms.getByTestId('project-op-jump').click();
  await app.page.waitForTimeout(500);
  expect((await measureState(app)).selectedId).toBe(selectedBefore);
  await expect(ms).toHaveAttribute('aria-selected', 'false');

  // 3. 今の視点を足す → ビュープリセットの行: 再現・編集。
  await app.testId('project-menu').click();
  const projectItems = await menuItems(app);
  expect(projectItems.map((i) => i.id)).toEqual(['addFolder', 'addItems', 'addView', 'setIntake', 'rename', 'remove']);
  expect(projectItems.every((i) => i.icon)).toBe(true);
  expect(projectItems.filter((i) => i.danger).map((i) => i.id)).toEqual(['remove']);
  await app.testId('project-cmd-addView').click();
  const vp = row(app, 'viewPreset');
  await expect(vp).toHaveCount(1);
  expect(await vp.locator('[data-testid^="project-op-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-op')))).toEqual(['restore', 'edit']);
  await vp.getByTestId('project-op-edit').click();
  await expect(app.testId('right-section-viewPreset')).toBeVisible();
  await expect(app.testId('view-preset-editor')).toBeVisible();
  await expect(app.testId('view-preset-editor')).toHaveAttribute('data-kind', 'edit');
  await expect(vp).toHaveAttribute('aria-selected', 'false');
  await app.shot('ft4926-preset-edit');
  // 4. 再現: 例外なく行える(行は選ばれない)。
  await vp.getByTestId('project-op-restore').click();
  await expect(vp).toHaveAttribute('aria-selected', 'false');
});

test('FT-4927 領域削除の行の除去と形状の表示がスペースクリアの一覧の行と同じ状態になり、「⋮」の「編集」で右パネルのスペースクリアの区画に編集が始まり、直しているあいだは除去と形状を押せない', async () => {
  test.setTimeout(5 * 60_000);
  fake = await FakeIvion.start({ catalog: 'measure' });
  app = await launchApp({ caseId: 'FT-4927' });
  await app.setLanguage('ja');
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Measure 棟');
  await app.waitSettled();
  await projectAsIntake(app);
  await app.openSection('hideVolume');
  const box = (await app.testId('view-canvas').boundingBox())!;
  // 中央から外へ 4 px 刻みで渦を巻いて最初に cloud に当たる px(FT-4505 と同じ)。
  let p: Px | null = null;
  for (let r = 0; r <= 200 && p === null; r += 4) {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / 4));
    for (let k = 0; k < n && p === null; k++) {
      const c = { x: Math.round(box.width / 2 + r * Math.cos((2 * Math.PI * k) / n)), y: Math.round(box.height / 2 + r * Math.sin((2 * Math.PI * k) / n)) };
      if ((await pickAt(app, c))?.kind === 'cloud') p = c;
    }
  }
  expect(p).not.toBeNull();
  await stepHB(app, p!);
  await app.page.locator('[data-testid="hide-volume-embed"], [data-testid="hide-volume-floating"]').getByTestId('hide-volume-save').click();
  await expect.poll(async () => await session(app!)).toBeNull();
  const hv = row(app, 'hideVolume');
  await expect(hv).toHaveCount(1);

  // 1. 並びと初めの状態(除去 OFF・形状の非表示)。
  expect(await hv.locator('[data-testid^="project-op-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-op')))).toEqual(['hide', 'outline', 'jump']);
  await expect(hv.getByTestId('project-op-hide')).toHaveAttribute('aria-pressed', 'false');
  await expect(hv.getByTestId('project-op-outline')).toHaveAttribute('aria-pressed', 'false');

  // 2. 除去と形状の表示を入れると、スペースクリアの一覧の行も同じになる。行は選ばれない。
  await hv.getByTestId('project-op-hide').click();
  await expect(hv.getByTestId('project-op-hide')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'true');
  await hv.getByTestId('project-op-outline').click();
  await expect(hv.getByTestId('project-op-outline')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('hide-volume-outline-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(hv).toHaveAttribute('aria-selected', 'false');
  await app.shot('ft4927-row');

  // 3. 「⋮」の先頭の「編集」: 別の区画にしておき、押すとスペースクリアの区画が出て編集のセッションが始まる。
  await app.openSection('poi');
  await hv.getByTestId('project-row-menu').click();
  const items = await menuItems(app);
  expect(items.map((i) => i.id)).toEqual(['edit', 'open', 'rename', 'up', 'down', 'unlink']);
  expect(items[0]!.text).toBe('編集');
  await app.testId('project-cmd-edit').click();
  await expect(app.testId('right-section-hideVolume')).toBeVisible();
  await expect.poll(async () => (await session(app!))?.kind ?? null).toBe('edit');

  // 4. 直しているあいだは除去と形状を押せない(押しても替わらない)。ジャンプは押せる。
  await expect(hv.getByTestId('project-op-hide')).toHaveAttribute('aria-disabled', 'true');
  await expect(hv.getByTestId('project-op-outline')).toHaveAttribute('aria-disabled', 'true');
  await expect(hv.getByTestId('project-op-jump')).not.toHaveAttribute('aria-disabled', 'true');
  await hv.getByTestId('project-op-hide').dispatchEvent('click');
  await expect(hv.getByTestId('project-op-hide')).toHaveAttribute('aria-pressed', 'true');
  await app.shot('ft4927-editing');
  await app.page.locator('[data-testid="hide-volume-embed"], [data-testid="hide-volume-floating"]').getByTestId('hide-volume-cancel').click();
  await expect.poll(async () => await session(app!)).toBeNull();
  await expect(hv.getByTestId('project-op-hide')).not.toHaveAttribute('aria-disabled', 'true');
});
