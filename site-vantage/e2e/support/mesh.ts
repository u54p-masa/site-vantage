// メッシュ化とタイル化メッシュの試験の共通の手順(機能試験仕様 §2.9・§2.10)。手順 MB(定義のクロップの箱を settings.json に置いて開き直す)、
// メインの試験の口の読み、落ちたときの手がかり(推論の部品の標準エラーの控えの末尾)。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { MESH_SIDECAR_LOG } from '../fake-inference/install.ts';
import type { CropBoxDef } from '../fake-ivion/mesh-room.ts';
import type { FakeIvion } from '../fake-ivion/server.ts';
import type { AppHandle } from './app.ts';

/** メインの試験の口(__siteVantageTest の名前のもの)を引数なしで呼ぶ。 */
export const mainHook = <T>(a: AppHandle, name: string): Promise<T> =>
  a.app.evaluate((_e, n) => (globalThis as unknown as { __siteVantageTest: Record<string, () => unknown> }).__siteVantageTest[n]!(), name) as Promise<T>;

/**
 * 手順 MB: ログイン済みのアプリを閉じ、settings.json の crops に url のインスタンス・siteId の行(箱 box)を足して開き直す(relaunch)。
 */
export async function placeCropBox(app: AppHandle, fake: FakeIvion, url: string, instanceName: string, siteId: number, box: CropBoxDef): Promise<void> {
  await app.close();
  const path = join(app.userData, 'settings.json');
  const settings = JSON.parse(readFileSync(path, 'utf8')) as { instances?: { id: string; url: string }[]; crops?: unknown[] };
  const instanceId = settings.instances?.find((i) => i.url === url)?.id;
  if (instanceId === undefined) throw new Error('settings.json にインスタンスがありません');
  settings.crops = [...(settings.crops ?? []), { instanceId, siteId, box }];
  writeFileSync(path, JSON.stringify(settings, null, 2));
  await relaunch(app, fake, instanceName);
}

/** 閉じたアプリを同じ user-data で起こし直し、インスタンスを選び直してサイトの一覧まで戻す(トークンが残らなければログインし直す)。 */
export async function relaunch(app: AppHandle, fake: FakeIvion, instanceName: string): Promise<void> {
  await app.launch();
  await app.selectInstance(instanceName);
  await expect(app.testId('site-list').or(app.testId('login-start'))).toBeVisible();
  if ((await app.testId('login-start').count()) > 0) {
    await app.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await app.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await app.testId('site-list').waitFor();
  }
}

/** 落ちたときの手がかり: 口 ai() の値(推論の部品の状態・失敗・要求の数)、レンダラのコンソールの誤り、推論の部品の標準エラーの控え(導入の置き場 workDir の下)の末尾を出す。 */
export async function printMeshFailure(app: AppHandle | null, workDir: string): Promise<void> {
  if (app !== null) console.log(`ai: ${JSON.stringify(await mainHook(app, 'ai').catch((e: unknown) => String(e)))}`);
  for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  const log = join(workDir, MESH_SIDECAR_LOG);
  if (existsSync(log)) console.log(`inference: ${readFileSync(log, 'utf8').slice(-6000)}`);
}
