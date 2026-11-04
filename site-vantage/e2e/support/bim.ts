// 部材の当てはめとオブジェクト化の E2E の共通の手順(機能試験仕様 §2.11)。部屋のサイトの偽 IVION、環境 I(cpu の形で inference/.venv の
// 本物の推論の部品)、手順 R(部屋を開く)・F(当てはめる)・V(すべて承認)・O(オブジェクト化)、口 R(bimRun)・口 B(bimLayer)、記録の読みと
// 保存のダイアログの差し替え。見本(bim.spec.ts・bim-residual.spec.ts)と機能試験のケースが使う。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { BimLayerProbe, BimRunProbe } from '../../src/shared/test-probe.ts';
import { MESH_SIDECAR_LOG, writeFakeInstall, type FakeInstall } from '../fake-inference/install.ts';
import { bimRoomSite, type BimRoomSite } from '../fake-ivion/bim-room.ts';
import { FakeIvion } from '../fake-ivion/server.ts';
import type { AppHandle } from './app.ts';

/** 落ちたときの手がかり: 推論の部品の標準エラーの控えの末尾を出す(作業フォルダは後片付けで消える)。 */
export function printSidecarLog(workDir: string, lines = 40): void {
  const file = join(workDir, MESH_SIDECAR_LOG);
  if (!existsSync(file)) return;
  for (const l of readFileSync(file, 'utf8').trim().split('\n').slice(-lines)) console.log(`sidecar: ${l.slice(0, 400)}`);
}

/** 当てはめ・オブジェクト化の終わりを待つ上限(仕様 §2.11)。 */
export const BIM_RUN_WAIT_MS = 900_000;

/** 部屋のサイトだけを持つ偽 IVION を起こし、site model の階「1F」を置く。 */
export async function startRoomFake(o: { readonly objects: boolean; readonly spacing: number | null }): Promise<{ readonly fake: FakeIvion; readonly room: BimRoomSite }> {
  const room = bimRoomSite(o);
  const fake = await FakeIvion.start({ catalog: 'none', extraSites: [room.site] });
  fake.setSiteModel(room.site.id, room.siteModel);
  return { fake, room };
}

/** 環境 I: cpu の形の導入の記録と、inference/.venv の本物の推論の部品を起こす命令。 */
export function roomInstall(workDir: string): FakeInstall {
  return writeFakeInstall(workDir, { prompts: {} }, { variant: 'cpu', inference: 'mesh' });
}

type MainHooks = Record<string, () => unknown>;
const mainHook = <T>(a: AppHandle, name: string): Promise<T> =>
  a.app.evaluate((_e, n) => (globalThis as unknown as { __siteVantageTest: MainHooks }).__siteVantageTest[n]!(), name) as Promise<T>;

/** 口 R。 */
export const bimRun = (a: AppHandle): Promise<BimRunProbe | null> => mainHook<BimRunProbe | null>(a, 'bimRun');
/** 口 B(メインの口がレンダラの重ねを読む)。 */
export const bimLayer = (a: AppHandle): Promise<BimLayerProbe | null> => mainHook<BimLayerProbe | null>(a, 'bimLayer');

/** 手順 R の後半: サイトを開いて落ち着き、bim-status が推論の部品の版の行になるまで待つ。 */
export async function openRoom(a: AppHandle, siteName: string): Promise<void> {
  await a.openSite(siteName);
  await a.waitSettled();
  await a.openSection('bim');
  await expect(a.testId('bim-section')).toBeVisible();
  // 調べが済むまでは bim-unusable(導入なし等)が出うるので、版の行か理由の確定を待ってから見る。
  try {
    await expect(a.testId('bim-status')).toHaveText(/CPU/, { timeout: 180_000 });
  } catch (e) {
    const why = (await a.testId('bim-unusable').count()) > 0 ? await a.testId('bim-unusable').innerText() : '';
    console.log(`bim: 使えない「${why}」 ai=${JSON.stringify(await mainHook(a, 'ai'))}`);
    throw e;
  }
  await expect(a.testId('bim-unusable')).toHaveCount(0);
}

/** 確かめのダイアログが出ていれば了承する。 */
async function acceptConfirm(a: AppHandle): Promise<void> {
  const confirm = a.testId('dialog-confirm');
  if ((await confirm.count()) > 0) await confirm.click();
}

/** 口 R の state が待機に戻るまで待つ。 */
async function waitIdle(a: AppHandle): Promise<void> {
  await expect.poll(async () => (await bimRun(a))?.state, { timeout: BIM_RUN_WAIT_MS, intervals: [1_000] }).toBe('idle');
}

/** 手順 F: 「1F」の階を範囲に当てはめ、結果の行と待機を待つ。 */
export async function fitFloor(a: AppHandle): Promise<void> {
  await a.testId('bim-range').selectOption('floor:0');
  try {
    await expect(a.testId('bim-run')).toBeEnabled();
  } catch (e) {
    const block = (await a.testId('bim-run-block').count()) > 0 ? await a.testId('bim-run-block').innerText() : '';
    console.log(`bim: 実行を押せない「${block}」 range=${await a.testId('bim-range').inputValue()}`);
    throw e;
  }
  await a.testId('bim-run').click();
  await a.page.waitForTimeout(500);
  await acceptConfirm(a);
  await expect(a.testId('bim-result')).toBeVisible({ timeout: BIM_RUN_WAIT_MS });
  await waitIdle(a);
  console.log(`bim: 結果「${await a.testId('bim-result').innerText()}」 ai=${JSON.stringify(await mainHook(a, 'ai'))}`);
}

/** 手順 V(のうち rows に当たる行): 行のチェックボックスを入れて、まとめての「承認」を押す。 */
export async function approveRows(a: AppHandle, ids: readonly string[]): Promise<void> {
  for (const id of ids) await a.page.locator(`[data-testid="bim-member-row"][data-id="${id}"] input[type="checkbox"]`).check();
  await a.testId('bim-bulk').locator('button').first().click();
}

/** 手順 O: 「1F」の階を範囲にオブジェクト化し、結果の行と待機を待つ。 */
export async function objectifyFloor(a: AppHandle): Promise<void> {
  // 区画は畳んで始まる。
  const details = a.testId('bim-objectify');
  if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
  await a.testId('bim-object-range').selectOption('floor:0');
  await expect(a.testId('bim-object-run')).toBeEnabled();
  await a.testId('bim-object-run').click();
  await a.page.waitForTimeout(500);
  await acceptConfirm(a);
  await expect(a.testId('bim-object-result')).toBeVisible({ timeout: BIM_RUN_WAIT_MS });
  await waitIdle(a);
  console.log(`bim: 結果「${await a.testId('bim-object-result').innerText()}」 ai=${JSON.stringify(await mainHook(a, 'ai'))}`);
}

/** 記録の部材(詳細設計 §18.2.3 の形の使う分)。 */
export interface RecordMember {
  readonly id: string;
  readonly kind: string;
  readonly seq: number;
  readonly state: string;
  readonly params?: Record<string, unknown>;
  readonly name?: string | null;
  readonly box?: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number };
}

/** user-data の下の records/<サイト ID>/site-bim.json(保存先の置き場の下の placements の各インスタンスの records。詳細設計 §18.2.3)を探す。 */
export function bimRecordPath(userData: string, siteId: number): string | null {
  const walk = (dir: string, depth: number): string | null => {
    if (depth > 6 || !existsSync(dir)) return null;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const full = join(dir, e.name);
      if (e.name === 'records') {
        const file = join(full, String(siteId), 'site-bim.json');
        if (existsSync(file)) return file;
        continue;
      }
      const hit = walk(full, depth + 1);
      if (hit !== null) return hit;
    }
    return null;
  };
  return walk(userData, 0);
}

/** 記録 site-bim.json を読む(無ければ null)。読む前に 2 秒待つ(仕様 §2.11)。 */
export async function readBimRecord(a: AppHandle, siteId: number): Promise<{ readonly members: readonly RecordMember[]; readonly runs: readonly unknown[] } | null> {
  await a.page.waitForTimeout(2_000);
  const file = bimRecordPath(a.userData, siteId);
  return file === null ? null : (JSON.parse(readFileSync(file, 'utf8')) as { members: RecordMember[]; runs: unknown[] });
}

/** 保存のダイアログを差し替え、いつも path を返す。 */
export async function stubSaveDialog(a: AppHandle, path: string): Promise<void> {
  await a.app.evaluate(({ dialog }, p) => {
    (dialog as unknown as { showSaveDialog: () => Promise<{ canceled: boolean; filePath: string }> }).showSaveDialog = async () => ({ canceled: false, filePath: p });
  }, path);
}

/** 同じ user-data で起こし直して、同じインスタンスで部屋を開く(ログインが要ればやり直す)。 */
export async function relaunchAndOpen(a: AppHandle, fake: FakeIvion, siteName: string): Promise<void> {
  await a.close();
  await a.launch();
  await a.selectInstance('inst1');
  if ((await a.testId('site-list').count()) === 0) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await openRoom(a, siteName);
}
