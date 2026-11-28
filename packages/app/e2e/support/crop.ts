// クロップと視点の操作の試験の共通の手順(機能試験仕様 §2.8)。2026-11-07 に右パネルの断面の区画を除いたのに合わせ、帯のクロップの塊(主ボタン view-crop と ▾ view-crop-settings、
// ポップオーバー crop-popover。機能設計 §9.14)と、帯の「視点の操作」のパネル(機能設計 §58.15)と、表示設定のポップオーバーのドールハウス表示(機能設計 §47.2)を操作する。
// 副ペインは testid に接頭辞 pane-<位置>- が付く。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Locator, type Page, expect } from '@playwright/test';
import type { FakeIvion } from '../fake-ivion/server.ts';
import { type AppHandle, WAIT_MS } from './app.ts';
import { relaunch } from './mesh.ts';

export type CropModeName = 'box' | 'floor' | 'depth';
export interface CropBox3 {
  readonly center: readonly number[];
  readonly size: readonly number[];
  readonly yaw: number;
}

/** 偽 IVION の Alpha 現場(D1・D3・D4・D5 が [0, 16]^3、D2 が x 40〜56)のサイトの箱(機能試験仕様 §2.8 の BS)。 */
export const ALPHA_SITE_BOX: CropBox3 = { center: [28, 8, 8], size: [56, 16, 16], yaw: 0 };

/** 2D フロアマップの見本の地図棟(pano-map-site.ts。部屋 12 × 8 × 3 m を MAP_SHIFT [50, 60, 0] へずらす)のサイトの箱。 */
export const MAP_SITE_BOX: CropBox3 = { center: [56, 64, 1.5], size: [12, 8, 3], yaw: 0 };

const pressed = async (l: Locator): Promise<boolean> => (await l.getAttribute('aria-pressed')) === 'true';

/** 帯のクロップの主ボタン(view-crop)。 */
export const cropButton = (page: Page, prefix = ''): Locator => page.getByTestId(`${prefix}view-crop`);

/** 手順 C の入切: 帯のクロップの主ボタンを押して on の状態にする(すでにそうなら何もしない)。aria-pressed が変わるまで待つ。 */
export async function toggleCrop(page: Page, on = true, prefix = ''): Promise<void> {
  const b = cropButton(page, prefix);
  await expect(b).toBeVisible({ timeout: WAIT_MS });
  if ((await pressed(b)) !== on) {
    await expect(b).toBeEnabled({ timeout: WAIT_MS });
    await b.click();
  }
  await expect(b).toHaveAttribute('aria-pressed', String(on), { timeout: WAIT_MS });
}

/** クロップの設定のポップオーバーを開く(主ボタンが入っているとき。▾ view-crop-settings)。開いていれば何もしない。 */
export async function openCropSettings(page: Page, prefix = ''): Promise<Locator> {
  const pop = page.getByTestId(`${prefix}crop-popover`);
  if ((await pop.count()) === 0) {
    const caret = page.getByTestId(`${prefix}view-crop-settings`);
    await expect(caret).toBeEnabled({ timeout: WAIT_MS });
    await caret.click();
  }
  await expect(pop).toBeVisible({ timeout: WAIT_MS });
  return pop;
}

/** クロップの設定のポップオーバーを閉じる(開いていなければ何もしない)。 */
export async function closeCropSettings(page: Page, prefix = ''): Promise<void> {
  const pop = page.getByTestId(`${prefix}crop-popover`);
  if ((await pop.count()) === 0) return;
  // ▾ をもう一度押して閉じる(Escape は計測などの道具にも届くので使わない)。
  await page.getByTestId(`${prefix}view-crop-settings`).click();
  await expect(pop).toHaveCount(0, { timeout: WAIT_MS });
}

/** ポップオーバーのモードのタイル(crop-mode-<m>)を押す。ポップオーバーは開いたまま。 */
export async function setCropMode(page: Page, mode: CropModeName, prefix = ''): Promise<void> {
  await openCropSettings(page, prefix);
  const tile = page.getByTestId(`${prefix}crop-mode-${mode}`);
  if (!(await pressed(tile))) await tile.click();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
}

/** 矩形のモードの「クロップ領域表示」(crop-edit)を on にする。ポップオーバーは閉じて戻る。 */
export async function setCropEdit(page: Page, on: boolean, prefix = ''): Promise<void> {
  await openCropSettings(page, prefix);
  const sw = page.getByTestId(`${prefix}crop-edit`);
  if ((await sw.isChecked()) !== on) await sw.click();
  if (on) await expect(sw).toBeChecked();
  else await expect(sw).not.toBeChecked();
  await closeCropSettings(page, prefix);
}

/** 矩形のモードの「座標軸の編集ギズモ表示」(crop-gizmo-toggle。設定 cropGizmo)を on にする。ポップオーバーは閉じて戻る。 */
export async function setCropGizmo(page: Page, on: boolean, prefix = ''): Promise<void> {
  await openCropSettings(page, prefix);
  const sw = page.getByTestId(`${prefix}crop-gizmo-toggle`);
  await expect(sw).toBeEnabled({ timeout: WAIT_MS });
  if ((await sw.isChecked()) !== on) await sw.click();
  if (on) await expect(sw).toBeChecked();
  else await expect(sw).not.toBeChecked();
  await closeCropSettings(page, prefix);
}

/** 帯の「視点の操作」のボタン(view-ops。副ペインは pane-<位置>-view-ops。右クリックのメニュー view-menu とは別の名前。2026-11-08 に改名)。 */
export const viewMenuButton = (page: Page, prefix = ''): Locator => page.getByTestId(`${prefix}view-ops`);
/** パネル: プライマリはフローティング(view-ops-floating。2026-11-15 のビューの固定で移設)、副ペインはポップオーバー(pane-<位置>-view-ops-panel)。 */
const viewOpsPanel = (page: Page, prefix: string): Locator => page.getByTestId(prefix === '' ? 'view-ops-floating' : `${prefix}view-ops-panel`);
/** 開いているかの属性: プライマリのボタンは aria-pressed、副ペインのボタンは aria-expanded。 */
const openAttr = (prefix: string): string => (prefix === '' ? 'aria-pressed' : 'aria-expanded');

/** 「視点の操作」のパネルを開く(プライマリはフローティングを出し、副ペインはクリックで固定して開く)。開いていれば何もしない。パネルを返す。 */
export async function openViewMenu(page: Page, prefix = ''): Promise<Locator> {
  const button = viewMenuButton(page, prefix);
  await expect(button).toBeVisible({ timeout: WAIT_MS });
  const panel = viewOpsPanel(page, prefix);
  // クリックで固定して開く(ホバーで開いていたら固定に替わるだけ)。描き直しを待ってから読み、閉じていれば押し直す。
  await expect(async () => {
    if ((await button.getAttribute(openAttr(prefix))) !== 'true') await button.click();
    await expect(panel).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: WAIT_MS });
  return panel;
}

/** 「視点の操作」のパネルを閉じる。 */
export async function closeViewMenu(page: Page, prefix = ''): Promise<void> {
  const panel = viewOpsPanel(page, prefix);
  if ((await panel.count()) === 0) return;
  // ボタンをもう一度押すと閉じる(プライマリはフローティングを引っ込め、副ペインは固定を解く。Escape は計測などの道具にも届くので使わない)。
  await viewMenuButton(page, prefix).click();
  await expect(panel).toHaveCount(0, { timeout: WAIT_MS });
}

/** 「視点の操作」のパネルの選択肢(view-orbit・view-projection・view-orient-*・view-lock-*)を引く。パネルは開く。 */
export async function viewOp(page: Page, id: string, prefix = ''): Promise<Locator> {
  await openViewMenu(page, prefix);
  return page.getByTestId(`${prefix}${id}`);
}

/** 選択肢を押してパネルを閉じる。 */
export async function chooseViewOp(page: Page, id: string, prefix = ''): Promise<void> {
  const item = await viewOp(page, id, prefix);
  await expect(item).toBeEnabled({ timeout: WAIT_MS });
  await item.click();
  await closeViewMenu(page, prefix);
}

/** 選択肢の状態(押せるか・押した見た目か)を読んでパネルを閉じる。 */
export async function viewOpState(page: Page, id: string, prefix = ''): Promise<{ readonly enabled: boolean; readonly pressed: boolean }> {
  const item = await viewOp(page, id, prefix);
  const s = { enabled: await item.isEnabled(), pressed: await pressed(item) };
  await closeViewMenu(page, prefix);
  return s;
}

/** 表示設定のポップオーバーを開く(点群の ▾ view-kind-cloud-settings)。開いていれば何もしない。 */
export async function openDisplaySettings(page: Page, prefix = ''): Promise<Locator> {
  const pop = page.getByTestId(`${prefix}view-display-panel`);
  if ((await pop.count()) === 0) {
    const caret = page.getByTestId(`${prefix}view-kind-cloud-settings`);
    await expect(caret).toBeEnabled({ timeout: WAIT_MS });
    await caret.click();
  }
  await expect(pop).toBeVisible({ timeout: WAIT_MS });
  return pop;
}

/** 表示設定のポップオーバーを閉じる(▾ をもう一度押す)。 */
export async function closeDisplaySettings(page: Page, prefix = ''): Promise<void> {
  const pop = page.getByTestId(`${prefix}view-display-panel`);
  if ((await pop.count()) === 0) return;
  await page.getByTestId(`${prefix}view-kind-cloud-settings`).click();
  await expect(pop).toHaveCount(0, { timeout: WAIT_MS });
}

/** 表示設定のポップオーバーの「ドールハウス表示」(view-dollhouse-toggle)を引く。ポップオーバーは開いたまま。 */
export async function dollhouseSwitch(page: Page, prefix = ''): Promise<Locator> {
  const pop = await openDisplaySettings(page, prefix);
  return pop.getByTestId('view-dollhouse-toggle');
}

/** ドールハウス表示を on にしてポップオーバーを閉じる。 */
export async function setDollhouse(page: Page, on: boolean, prefix = ''): Promise<void> {
  const sw = await dollhouseSwitch(page, prefix);
  await expect(sw).toBeEnabled({ timeout: WAIT_MS });
  if ((await sw.isChecked()) !== on) await sw.click();
  if (on) await expect(sw).toBeChecked();
  else await expect(sw).not.toBeChecked();
  await closeDisplaySettings(page, prefix);
}

/**
 * 手順 CB(箱を置く。機能試験仕様 §2.8): ログイン済みのアプリを閉じ、settings.json の crops に url のインスタンス・siteId の行(箱 box)を置いて開き直し、サイトの一覧まで戻す。
 * 2026-11-07 に矩形の「リセット」(サイトの箱にする)を除いたので、サイトの箱を前提に書いたケースはこれで箱をそろえる。同じサイトの行は置き換える。
 */
export async function placeSiteCrop(app: AppHandle, fake: FakeIvion, url: string, instanceName: string, siteId: number, box: CropBox3 = ALPHA_SITE_BOX, o: { readonly gizmo?: boolean } = {}): Promise<void> {
  await app.close();
  const path = join(app.userData, 'settings.json');
  const settings = JSON.parse(readFileSync(path, 'utf8')) as { instances?: { id: string; url: string }[]; crops?: { instanceId: string; siteId: number; box?: CropBox3 }[] };
  const instanceId = settings.instances?.find((i) => i.url === url)?.id;
  if (instanceId === undefined) throw new Error('settings.json にインスタンスがありません');
  settings.crops = [...(settings.crops ?? []).filter((r) => !(r.instanceId === instanceId && r.siteId === siteId)), { instanceId, siteId, box }];
  // 面の丸・軸の線・回転の円弧は設定 cropGizmo が真の間だけ出る(既定は偽。機能設計 §9.13.3)。
  if (o.gizmo !== undefined) (settings as Record<string, unknown>)['cropGizmo'] = o.gizmo;
  writeFileSync(path, JSON.stringify(settings, null, 2));
  await relaunch(app, fake, instanceName);
}
