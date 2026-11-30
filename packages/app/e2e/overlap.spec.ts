// 点群の重なりの整理(機能設計 §74、詳細設計 §74.6、統合の手順 4 の設計 §5.12。機能試験仕様 test-functional/overlap.yml の FT-5072〜FT-5078)。
// 重なる見本(makeSampleBundle({ overlap: true }))は、同じ部屋を 2 つのデータセットで撮った形で、2 つ目(map-room-b)の壁は縦の点が粗く(1 つ目の 31 点に対して 10 点)
// 白で塗ってある。1 つ目が壁の四角柱で勝ち、2 つ目の −x・−y の壁の点が負ける(+x・+y の壁は格子の上の端で印が付かない。UT-9794)。
// 負けの点が本当に描かれないこと(シェーダが Electron で動くこと)は、試験の口の数でなく 3D 表示の白の画素の数で見る。
// 試験の口 overlap()(main の __siteVantageTest.overlap。CloudOverlapProbe)の state 'off' は「この handle の知らせがまだ無い」(設定は on)。
// generation は当てている表の世代で、知らせより少し遅れることがあるので、待つときは poll する。
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';
import type { CloudOverlapProbe } from '../src/shared/test-probe.ts';
import { MAP_SITE_NAME, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { makeSampleBundle } from './fake-ivion/sample-bundle.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { type BundleApp, bundleRow, launchWithBundle, pressBundleOpen } from './support/bundle.ts';
import { closeDisplaySettings, displayPopover, openDisplaySettings } from './support/display.ts';
import { decodePng } from './support/pixels.ts';

let app: AppHandle | null = null;
let fake: FakeIvion | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) {
    for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
    for (const l of (app?.processOutput.join('') ?? '').split('\n').filter((x) => /error|exception/i.test(x) && !/dbus/.test(x)).slice(0, 20)) console.log(`main: ${l.slice(0, 400)}`);
  }
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

interface IpcEntry {
  readonly seq: number;
  readonly direction: 'toMain' | 'toRenderer';
  readonly channel: string;
  readonly args: unknown;
}

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const overlapProbe = (a: AppHandle): Promise<CloudOverlapProbe | null> =>
  a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { overlap(): Promise<CloudOverlapProbe | null> } }).__siteVantageTest.overlap());
const ipcLog = async (a: AppHandle): Promise<IpcEntry[]> => (await a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { ipcLog(): unknown[] } }).__siteVantageTest.ipcLog())) as IpcEntry[];
const overlapIpc = async (a: AppHandle): Promise<IpcEntry[]> => (await ipcLog(a)).filter((e) => e.channel.startsWith('overlap:'));
const starts = async (a: AppHandle): Promise<number> => (await overlapIpc(a)).filter((e) => e.direction === 'toMain' && e.channel === 'overlap:start').length;

/** bundle の隣のキャッシュ(<bundle 名>.overlap.bin。詳細設計 §74.1.5)と、書きかけの .tmp。 */
const cachePath = (bundlePath: string): string => bundlePath.replace(/\.bundle$/, '.overlap.bin');
const leftovers = (bundlePath: string): string[] => readdirSync(dirname(bundlePath)).filter((n) => n.endsWith('.tmp'));

/** 開き終えて落ち着くまで待つ(waitBundleOpened のデータセットの数を n にしたもの)。 */
async function waitOpened(a: AppHandle, n: number): Promise<void> {
  await expect(bundleRow(a)).toHaveAttribute('data-state', 'open', { timeout: WAIT_MS });
  await expect(a.page.locator('[data-testid=dataset-list] [data-testid=dataset-row]')).toHaveCount(n, { timeout: WAIT_MS });
  await a.waitSettled();
}

/** bundle(既定は重なる見本)を選んで開き、落ち着くまで待つ。 */
async function openSample(caseId: string, overlap = true): Promise<BundleApp> {
  const opened = await launchWithBundle({ caseId, content: (await makeSampleBundle(overlap ? { overlap: true } : {})).bytes });
  app = opened.app;
  await opened.app.setLanguage('ja');
  await pressBundleOpen(opened.app);
  await waitOpened(opened.app, overlap ? 2 : 1);
  return opened;
}

/** 知らせが done・100 % になるまで待つ。 */
async function waitDone(a: AppHandle, message = '数え終えない'): Promise<CloudOverlapProbe> {
  await expect.poll(async () => { const p = await overlapProbe(a); return p === null ? null : `${p.state}/${p.percent}`; }, { message, timeout: WAIT_MS }).toBe('done/100');
  return (await overlapProbe(a))!;
}

/** 負けの点の印が付くまで待つ(当てる表の世代は知らせより遅れることがある)。 */
async function waitDropped(a: AppHandle, message = '負けの点の印が付かない'): Promise<CloudOverlapProbe> {
  await expect.poll(async () => (await overlapProbe(a))?.dropped ?? 0, { message, timeout: WAIT_MS }).toBeGreaterThan(0);
  return (await overlapProbe(a))!;
}

/** 吹き出しのチェック。 */
const checkbox = (a: AppHandle) => displayPopover(a.page).getByTestId('cloud-overlap');

/** 吹き出しを開いてチェックを on に合わせ、閉じる。 */
async function setOverlap(a: AppHandle, on: boolean): Promise<void> {
  await openDisplaySettings(a.page);
  if (on) await checkbox(a).check();
  else await checkbox(a).uncheck();
  await expect.poll(async () => (await overlapProbe(a))?.on, { message: '設定が替わらない' }).toBe(on);
  await closeDisplaySettings(a.page);
}

/** 白(2 つ目の点群の壁の色。OVERLAP_ROOM_WALL)の画素の数。吹き出しを閉じ、描き終わるまで待ってから撮る。 */
async function whitePixels(a: AppHandle): Promise<number> {
  await closeDisplaySettings(a.page);
  await a.waitSettled();
  await sleep(500);
  const img = decodePng(await a.testId('view-canvas').screenshot());
  // 上の帯のボタンと下の「表示 N 点」の帯(白地)は数えない。
  let n = 0;
  for (let y = 50; y < img.height - 40; y++) for (let x = 0; x < img.width; x++) {
    const i = y * img.width + x;
    if (img.rgb[i * 3]! > 200 && img.rgb[i * 3 + 1]! > 200 && img.rgb[i * 3 + 2]! > 200) n++;
  }
  return n;
}

/** 白の画素の数が cond を満たすまで待つ(印は描画ごとに区切って当てる)。 */
async function waitWhite(a: AppHandle, cond: (n: number) => boolean, message: string): Promise<number> {
  let last = -1;
  await expect.poll(async () => cond((last = await whitePixels(a))), { message, timeout: WAIT_MS, intervals: [500] }).toBe(true).catch((e: unknown) => {
    console.log(`白の画素 ${last}`);
    throw e;
  });
  return last;
}

test('FT-5072 重なる見本を開くと、吹き出しの「重なりの整理」が入で、数え終えて 2 つ目の点群の壁の点に負けの印が付き、bundle の隣に .overlap.bin ができる', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openSample('FT-5072');
  const pop = await openDisplaySettings(a.page);
  await expect(pop.getByTestId('cloud-overlap')).toBeChecked();
  await expect(pop.getByTestId('cloud-overlap')).toBeVisible();
  const done = await waitDone(a);
  // 数え終えたら進み具合は出さない(§74.5.2)。
  await expect(pop.getByTestId('cloud-overlap-status')).toHaveCount(0);
  const probe = await waitDropped(a);
  log('FT-5072', probe);
  expect(done.on).toBe(true);
  expect(probe).toMatchObject({ on: true, state: 'done', percent: 100, applied: true });
  expect(probe.generation).toBeGreaterThan(0);
  expect(probe.levelsTotal).toBeGreaterThan(0);
  expect(probe.marked).toBeGreaterThan(probe.dropped);
  // 始めるのは 1 度だけ。キャッシュは数え終えたときに書く(§74.2.3)。
  expect(await starts(a)).toBe(1);
  await expect.poll(() => existsSync(cachePath(path)), { message: '.overlap.bin ができない', timeout: WAIT_MS }).toBe(true);
  expect(statSync(cachePath(path)).size).toBeGreaterThan(0);
  expect(leftovers(path)).toEqual([]);
  await a.shot('on');
});

test('FT-5073 切にすると負けの点が描き戻り(白の画素が増え)、数え直さず世代も変わらない。入に戻すとまた描かれなくなる', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a } = await openSample('FT-5073');
  await waitDone(a);
  const on = await waitDropped(a);
  const whiteOn = await whitePixels(a);
  await setOverlap(a, false);
  const whiteOff = await waitWhite(a, (n) => n > whiteOn * 1.25 + 50, '切で白の画素が増えない');
  const off = (await overlapProbe(a))!;
  log('FT-5073', { on, off, whiteOn, whiteOff });
  expect(off).toMatchObject({ on: false, state: 'done', applied: false, generation: on.generation });
  expect(await starts(a)).toBe(1);
  await a.shot('off');
  // 入に戻すと読み直さず(overlap:start を出さず)また消える。
  await setOverlap(a, true);
  const again = await waitDropped(a);
  const whiteAgain = await waitWhite(a, (n) => n < whiteOff / 1.25, '入に戻しても白の画素が減らない');
  log('FT-5073', { again, whiteAgain });
  expect(again).toMatchObject({ on: true, applied: true, generation: on.generation });
  expect(await starts(a)).toBe(1);
  await a.shot('on-again');
});

test('FT-5074 1 つ目のデータセットを隠すと、数え直さずに決め直して負けの点が無くなる。戻すとまた負けの点が出る', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a } = await openSample('FT-5074');
  await waitDone(a);
  const before = await waitDropped(a);
  await a.openLeftSection('dataset');
  const toggle = a.testId('dataset-row').first().getByTestId('dataset-toggle');
  const mark = (await ipcLog(a)).length;
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
  // 決め直した表(世代が進む)を当てると、2 つ目の点に負けが無い。数えの状態は done・100 % のまま。
  await expect.poll(async () => { const p = (await overlapProbe(a))!; return p.generation > before.generation && p.dropped === 0; }, { message: '隠しても決め直さない', timeout: WAIT_MS }).toBe(true);
  const hidden = (await overlapProbe(a))!;
  log('FT-5074', { before, hidden });
  expect(hidden).toMatchObject({ state: 'done', percent: 100 });
  const sent = (await overlapIpc(a)).filter((e) => e.channel === 'overlap:hidden').map((e) => (e.args as unknown[])[1]);
  expect(sent).toContainEqual([1]);
  // 数え直さない: 隠した後の知らせはどれも done・100 %。
  const events = (await ipcLog(a)).slice(mark).filter((e) => e.channel === 'overlap:event').map((e) => (e.args as { state: string; percent: number }[])[0]!);
  expect(events.length).toBeGreaterThan(0);
  expect(events.filter((e) => e.state !== 'done' || e.percent !== 100)).toEqual([]);
  await a.shot('hidden');
  await toggle.check();
  await expect.poll(async () => { const p = (await overlapProbe(a))!; return p.generation > hidden.generation && p.dropped > 0; }, { message: '戻しても負けの点が出ない', timeout: WAIT_MS }).toBe(true);
  const shown = (await overlapProbe(a))!;
  log('FT-5074', { shown });
  expect(shown).toMatchObject({ state: 'done', percent: 100 });
  expect(await starts(a)).toBe(1);
});

test('FT-5075 数え終えた後に閉じると知らせが来ず、書きかけが残らず、書き直さない。開き直すとキャッシュの段から続けて全部の段を読んだ所で done になる', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openSample('FT-5075');
  const first = await waitDone(a);
  await expect.poll(() => existsSync(cachePath(path)), { timeout: WAIT_MS }).toBe(true);
  const written = statSync(cachePath(path)).mtimeMs;
  // 行を消すと bundle を閉じる。その後は overlap: の知らせが届かない。
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-menu').click();
  await a.testId('instance-remove').click();
  await a.testId('dialog-remove').click();
  await expect(bundleRow(a)).toHaveCount(0);
  const closedAt = (await ipcLog(a)).length;
  await sleep(4000);
  const after = (await ipcLog(a)).slice(closedAt).filter((e) => e.channel.startsWith('overlap:'));
  log('FT-5075', { first, after: after.map((e) => e.channel) });
  expect(after).toEqual([]);
  expect(leftovers(path)).toEqual([]);
  // 閉じるときは数えた段が増えていないので書き直さない(§74.2.3)。
  expect(statSync(cachePath(path)).mtimeMs).toBe(written);

  await pressBundleOpen(a);
  await waitOpened(a, 2);
  const resumed = await waitDone(a, '開き直しても done にならない');
  log('FT-5075', { resumed });
  expect(resumed.resumedLevels).toBe(resumed.levelsTotal);
  expect(resumed.levelsTotal).toBe(first.levelsTotal);
  await waitDropped(a);
  expect(leftovers(path)).toEqual([]);
});

test('FT-5076 設定を切にして開くと overlap:start を出さず、入にすると始まって done になる', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a } = await openSample('FT-5076');
  await waitDone(a);
  await setOverlap(a, false);
  // 設定はアプリ全体で 1 つ。起こし直して同じ bundle を開く。
  await a.close();
  await a.launch();
  await a.openLeftSection('site');
  await expect(bundleRow(a)).toHaveCount(1);
  await bundleRow(a).getByTestId('instance-open').click();
  await waitOpened(a, 2);
  await sleep(2000);
  const off = (await overlapProbe(a))!;
  log('FT-5076', { off, ipc: (await overlapIpc(a)).map((e) => e.channel) });
  expect(await starts(a)).toBe(0);
  expect(off).toMatchObject({ on: false, state: 'off', applied: false, dropped: 0 });
  await openDisplaySettings(a.page);
  await expect(checkbox(a)).not.toBeChecked();
  await setOverlap(a, true);
  await expect.poll(() => starts(a), { message: '入にしても overlap:start が出ない' }).toBe(1);
  await waitDone(a);
  await waitDropped(a);
});

test('FT-5077 IVION のサイトでは吹き出しに「重なりの整理」が無く、overlap: の IPC を 1 つも出さない', async () => {
  test.setTimeout(6 * 60_000);
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  const b = new AppHandle({ caseId: 'FT-5077' });
  app = b;
  await b.launch();
  await b.loginWithMandate(fake, fake.F1, 'inst1');
  await b.setLanguage('ja');
  await b.openSite(MAP_SITE_NAME);
  await b.waitSettled();
  const pop = await openDisplaySettings(b.page);
  await expect(pop.getByTestId('cloud-edl')).toBeVisible();
  await expect(pop.getByTestId('cloud-overlap')).toHaveCount(0);
  await expect(pop.getByTestId('cloud-overlap-status')).toHaveCount(0);
  await sleep(2000);
  const all = await ipcLog(b);
  expect(all.filter((e) => e.channel.startsWith('overlap:')).map((e) => e.channel)).toEqual([]);
  // ログは働いている。
  expect(all.length).toBeGreaterThan(0);
  const probe = await overlapProbe(b);
  log('FT-5077', probe);
  expect(probe).toMatchObject({ state: 'off', applied: false, generation: 0, dropped: 0 });
  await b.shot('ivion');
});

test('FT-5078 データセットが 1 つの見本では、チェックが出て数えずに done になり、.overlap.bin を書かない', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openSample('FT-5078', false);
  const pop = await openDisplaySettings(a.page);
  await expect(pop.getByTestId('cloud-overlap')).toBeChecked();
  const probe = await waitDone(a);
  log('FT-5078', probe);
  expect(probe).toMatchObject({ on: true, state: 'done', percent: 100, applied: false, dropped: 0, marked: 0 });
  expect(await starts(a)).toBe(1);
  await sleep(2000);
  expect(existsSync(cachePath(path))).toBe(false);
  expect(readdirSync(dirname(path)).filter((n) => n.includes('.overlap.'))).toEqual([]);
});
