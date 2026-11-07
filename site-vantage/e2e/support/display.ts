// 領域 D の補助(2026-11-08): 表示の設定は 3D 表示の帯の「点群」の ▾ で開くポップオーバー、キャッシュは左ツールバーの節(機能設計 §20.2・§47.2・§23.3)。
// 2026-11-07 に右パネルの「表示」「キャッシュ」の区画を除いたので、openSection('display' | 'cache') の代わりにこれを使う。app.ts は他の領域と共有するので触らない。
import { type Locator, type Page, expect } from '@playwright/test';
import { WAIT_MS } from './app.ts';

/** 副ペインの帯の testid の前置き(pane-<位置>-)。プライマリは ''。 */
export type PanePrefix = string;

/** 表示のポップオーバーの根(view-display-panel)。 */
export const displayPopover = (page: Page, prefix: PanePrefix = ''): Locator => page.getByTestId(`${prefix}view-display-panel`);

/**
 * 表示の設定を開く: 点群の表示が ON(view-kind-cloud が押されている)であることを確かめ、▾ view-kind-cloud-settings を押して display-presets を待つ。
 * すでに開いていれば何もしない。点群の表示が OFF なら view-kind-cloud を押して ON にしてから開く。
 */
export async function openDisplaySettings(page: Page, prefix: PanePrefix = ''): Promise<Locator> {
  const pop = displayPopover(page, prefix);
  if ((await pop.count()) > 0) return pop;
  const cloud = page.getByTestId(`${prefix}view-kind-cloud`);
  await expect(cloud).toBeVisible({ timeout: WAIT_MS });
  if ((await cloud.getAttribute('aria-pressed')) !== 'true') await cloud.click();
  await expect(cloud).toHaveAttribute('aria-pressed', 'true', { timeout: WAIT_MS });
  const caret = page.getByTestId(`${prefix}view-kind-cloud-settings`);
  await expect(caret).toBeEnabled({ timeout: WAIT_MS });
  await caret.click();
  await expect(pop.getByTestId('display-presets')).toBeVisible({ timeout: WAIT_MS });
  return pop;
}

/** 表示の設定の「点群表示の設定」の詳細(display-more → display-detail-panel。point-color-mode・point-transparency・point-size-mode・point-size)を開く。 */
export async function openDisplayDetail(page: Page, prefix: PanePrefix = ''): Promise<Locator> {
  const pop = await openDisplaySettings(page, prefix);
  const panel = pop.getByTestId('display-detail-panel');
  if ((await panel.count()) === 0) await pop.getByTestId('display-more').click();
  await expect(panel).toBeVisible({ timeout: WAIT_MS });
  return panel;
}

/** 表示の設定の「点群品質の設定」の詳細(cloud-quality-more → cloud-quality-panel。範囲・詳細度・最小ノードサイズ・point-budget)を開く。 */
export async function openQualityDetail(page: Page, prefix: PanePrefix = ''): Promise<Locator> {
  const pop = await openDisplaySettings(page, prefix);
  const panel = pop.getByTestId('cloud-quality-panel');
  if ((await panel.count()) === 0) await pop.getByTestId('cloud-quality-more').click();
  await expect(panel).toBeVisible({ timeout: WAIT_MS });
  return panel;
}

/** 表示のポップオーバーを閉じる(▾ をもう一度押す。外を押したのと同じく閉じる)。閉じていれば何もしない。 */
export async function closeDisplaySettings(page: Page, prefix: PanePrefix = ''): Promise<void> {
  const pop = displayPopover(page, prefix);
  if ((await pop.count()) === 0) return;
  await page.getByTestId(`${prefix}view-kind-cloud-settings`).click();
  await expect(pop).toHaveCount(0, { timeout: WAIT_MS });
}

/** 開いているポップオーバーを外のクリック(帯の何も無い所でなく、画面の左上のトップバーの端)で閉じる。 */
export async function closePopover(page: Page): Promise<void> {
  await page.mouse.click(2, 2);
}

/** 左ツールバーの節(LEFT_SECTIONS)。app.ts の LeftSectionName に cache が無いのでここで持つ。 */
export type LeftSection = 'site' | 'dataset' | 'poi' | 'project' | 'cache';

/** 左ツールバーで節を開く(app.ts の openLeftSection と同じ。cache を含む)。 */
export async function openLeft(page: Page, id: LeftSection): Promise<Locator> {
  const button = page.getByTestId(`left-tool-${id}`);
  await expect(button).toBeVisible({ timeout: WAIT_MS });
  const pressed = (await button.getAttribute('aria-pressed')) === 'true';
  if (!pressed || (await page.getByTestId('left-panel').count()) === 0) {
    await expect(button).toBeEnabled({ timeout: WAIT_MS });
    await button.click();
  }
  const section = page.getByTestId(`left-section-${id}`);
  await expect(section).toBeVisible({ timeout: WAIT_MS });
  return section;
}

/** キャッシュの節を開く(2026-11-07 に右パネルから左ツールバーの 5 番目へ移した)。 */
export const openCache = (page: Page): Promise<Locator> => openLeft(page, 'cache');

/** 帯の「視点の操作」のボタン(右クリックのメニューと data-testid が重なっていて名前が替わりうるので、部品の class ops-btn で引く。副ペインは testid が pane- で始まる)。 */
const viewOpsButton = (page: Page, prefix: PanePrefix): Locator =>
  prefix === '' ? page.locator('button.ops-btn:not([data-testid^="pane-"])') : page.locator(`button.ops-btn[data-testid^="${prefix}"]`);

/**
 * 帯の「視点の操作」のパネル(view-ops-menu.ts)の選択肢(view-orbit・view-projection・view-orient-*・view-lock-*)を押し、パネルを閉じる。
 * パネルはクリックで開くと固定され、選んでも閉じないので、ボタンをもう一度押して閉じ、ポインタを離す(ホバーで開き直さないため)。
 */
export async function chooseViewOp(page: Page, id: string, prefix: PanePrefix = ''): Promise<void> {
  const button = viewOpsButton(page, prefix);
  await expect(button).toHaveCount(1, { timeout: WAIT_MS });
  const item = page.getByTestId(`${prefix}${id}`);
  if (!(await item.isVisible())) await button.click();
  await expect(item).toBeEnabled({ timeout: WAIT_MS });
  await item.click();
  if (await item.isVisible()) await button.click();
  await expect(item).toBeHidden({ timeout: WAIT_MS });
  const box = await page.getByTestId('view-canvas').first().boundingBox();
  if (box !== null) await page.mouse.move(box.x + 5, box.y + box.height - 5);
}
