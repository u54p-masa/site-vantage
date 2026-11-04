// パノラマの表示と 2D フロアマップの見本(正常系。詳細設計 §21.7、機能設計 §20)。偽 IVION の見本のサイト(pano-map-site.ts。4 面の壁を別の色で塗った部屋と
// 3 枚のパノラマ、本物の PNG のグリッドマップと置き方、階 2 つ)で、(1) 印のダブルクリックでパノラマへ入り、粗い → 細かい、写真の向きが点群と合う、
// ドラッグとホイール、隣の印で移る、Escape で戻ると視点が撮影位置、(2) 地図が出て、パノラマの印のクリックで開き、印の外のクリックで視点が移り、階を選べる、
// (3) プレートの見本のサイトで読み取りを行い、一覧で記録を選ぶとパノラマが開いてプレートの中心が画面の中央の近くにある、を見る。ケース全部の実装と結果の記録は試験実行者の担当。
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, PanoViewProbe } from '../src/shared/test-probe.ts';
import { writeFakeInstall } from './fake-inference/install.ts';
import type { ReadTextEntry, Scenario } from './fake-inference/scenario.ts';
import { MAP_PANOS, MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapPanoSite, mapSiteModel, panoMapSite, shade } from './fake-ivion/pano-map-site.ts';
import { PLATE_BOARDS, PLATE_GROUP_COLORS, PLATE_SITE_NAME, boardCenter, plateSite } from './fake-ivion/plate-pano.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, REPO_ROOT, WAIT_MS } from './support/app.ts';
import { decodePng } from './support/pixels.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

type Probe = { panoView(): PanoViewProbe | null; floorMap(): FloorMapProbe | null; project(p: { x: number; y: number; z: number }): { x: number; y: number } | null };
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const mapProbe = (a: AppHandle): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);
const project = (a: AppHandle, p: readonly [number, number, number]): Promise<{ x: number; y: number } | null> =>
  a.page.evaluate((q) => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.project(q), { x: p[0], y: p[1], z: p[2] });

/** 3D 表示の中央の画素の色(状態行などを避けた canvas の中央 5 × 5 の平均)。 */
async function centerColor(a: AppHandle): Promise<[number, number, number]> {
  const img = decodePng(await a.testId('view-canvas').screenshot());
  const cx = Math.floor(img.width / 2);
  const cy = Math.floor(img.height / 2);
  const sum = [0, 0, 0];
  for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) for (let k = 0; k < 3; k++) sum[k]! += img.rgb[(y * img.width + x) * 3 + k]!;
  return [sum[0]! / 25, sum[1]! / 25, sum[2]! / 25];
}

const colorDistance = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

/** 撮影位置(データセット座標)から yaw・pitch の向きに見える部屋の色。 */
function expectedColor(number: number, yaw: number, pitch: number): readonly number[] {
  const camera = MAP_PANOS.find((p) => p.number === number)!.camera;
  const r = Math.PI / 180;
  return shade(camera, [Math.cos(pitch * r) * Math.cos(yaw * r), Math.cos(pitch * r) * Math.sin(yaw * r), Math.sin(pitch * r)]);
}

/** canvas の中を (dx, dy) だけ左ドラッグする。 */
async function drag(a: AppHandle, dx: number, dy: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10);
  await a.page.mouse.up();
}

/** パノラマの表示で look を yaw・pitch へ近づける(ドラッグの量は 画角 / 高さ の度 / px)。 */
async function turnTo(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const look = (await panoProbe(a)).look!;
  const k = look.fov / box.height;
  const dyaw = ((yaw - look.yaw + 540) % 360) - 180;
  await drag(a, dyaw / k, (pitch - look.pitch) / k);
}

async function openMapSite(): Promise<AppHandle> {
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const launched = new AppHandle({ caseId: 'pano-map-sample' });
  app = launched;
  await launched.launch();
  await launched.loginWithMandate(fake, fake.F1, 'inst1');
  await launched.openSite(MAP_SITE_NAME);
  await launched.waitSettled();
  await expect.poll(async () => (await panoProbe(launched)).panos, { message: 'パノラマの一覧が届かない' }).toBe(MAP_PANOS.length);
  return launched;
}

test('パノラマの表示の見本 印のダブルクリックで入り、写真の向きが点群と合い、見回し・隣へ移る・Escape で撮影位置から点群を見る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openMapSite();
  const before = await panoProbe(a);
  expect(before.kind).toBe('cloud');
  expect(before.markers).toHaveLength(MAP_PANOS.length);
  await expect(a.testId('view-kind-pano')).toBeEnabled();
  await a.shot('cloud');

  // 印 2 をダブルクリックして入る。点群の視点の向きを引き継ぐ。
  const box = (await a.testId('view-canvas').boundingBox())!;
  const m2 = before.markers.find((m) => m.imageId === 2)!;
  await a.page.mouse.dblclick(box.x + m2.x, box.y + m2.y);
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('pano');
  let p = await panoProbe(a);
  expect(p.currentId).toBe(2);
  expect(p.cloudVisible).toBe(false);
  p.position!.forEach((v, i) => expect(v).toBeCloseTo(mapPanoSite(2)[i]!, 6));
  expect(p.look!.yaw).toBeCloseTo(before.camera!.yaw, 3);
  await expect.poll(async () => (await panoProbe(a)).stage, { message: '細かい写真に替わらない' }).toBe('fine');
  await expect(a.testId('pano-label')).toHaveAttribute('data-stage', 'fine');

  // 写真の向き: +x(赤)・+y(青)・下(床)を向くと中央の色がその面の色(撮影の向き 30° を当てていれば合う)。
  for (const [yaw, pitch] of [[0, 0], [90, 0], [180, -60]] as const) {
    await turnTo(a, yaw, pitch);
    p = await panoProbe(a);
    const want = expectedColor(2, p.look!.yaw, p.look!.pitch);
    console.log(`pano-map: yaw ${p.look!.yaw.toFixed(1)} pitch ${p.look!.pitch.toFixed(1)} 期待 ${want.join(',')} 中央 ${(await centerColor(a)).map((v) => v.toFixed(0)).join(',')}`);
    await a.shot(`look-${yaw}-${pitch}`);
    await expect.poll(async () => colorDistance(await centerColor(a), want), { message: `yaw ${yaw} pitch ${pitch} の中央の色` }).toBeLessThan(40);
  }
  await a.shot('pano-fine');

  // ドラッグで yaw が増え、ホイールで画角が広がり、位置は動かない。
  const l0 = (await panoProbe(a)).look!;
  await drag(a, 120, 0);
  const l1 = (await panoProbe(a)).look!;
  expect(((l1.yaw - l0.yaw + 540) % 360) - 180).toBeCloseTo((120 * l0.fov) / box.height, 0);
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await a.page.mouse.wheel(0, 100);
  await expect.poll(async () => (await panoProbe(a)).look!.fov).toBeCloseTo(Math.min(100, l1.fov + 5), 1);
  (await panoProbe(a)).position!.forEach((v, i) => expect(v).toBeCloseTo(mapPanoSite(2)[i]!, 6));

  // 隣の印(パノラマ 3 は +x へ 3 m)を向いてクリックすると移り、向きと画角を保つ。
  await turnTo(a, 0, -30);
  p = await panoProbe(a);
  const m3 = p.markers.find((m) => m.imageId === 3);
  expect(m3, '隣の印 3 が画面に無い').toBeDefined();
  const lookBefore = p.look!;
  await a.page.mouse.click(box.x + m3!.x, box.y + m3!.y);
  await expect.poll(async () => (await panoProbe(a)).currentId).toBe(3);
  p = await panoProbe(a);
  expect(p.look).toEqual(lookBefore);
  p.position!.forEach((v, i) => expect(v).toBeCloseTo(mapPanoSite(3)[i]!, 6));

  // Escape で戻ると、撮影位置からパノラマの向きと画角で点群を見る。
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
  p = await panoProbe(a);
  expect(p.cloudVisible).toBe(true);
  p.position!.forEach((v, i) => expect(v).toBeCloseTo(mapPanoSite(3)[i]!, 6));
  expect(p.camera).toEqual({ yaw: lookBefore.yaw, pitch: lookBefore.pitch, fov: lookBefore.fov });
  await a.waitSettled();
  await a.shot('back-to-cloud');

  // 上部の切り替えで最後に開いたもの(3)へ戻り、「点群」で戻る。
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).currentId).toBe(3);
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
});

test('フロアマップの見本 地図が出て、パノラマの印のクリックで開き、印の外のクリックで視点が移り、階を選べる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openMapSite();
  await expect(a.testId('floor-map')).toBeVisible();
  await expect.poll(async () => (await mapProbe(a)).drawn?.maps ?? 0, { message: '地図の画像が描かれない' }).toBe(1);
  let m = await mapProbe(a);
  expect(m.reason).toBeNull();
  expect(m.floors).toBe(2);
  expect(m.auto).toBe(true);
  expect(m.drawn!.panos.map((x) => x.imageId).sort()).toEqual([1, 2, 3]);
  expect(m.drawn!.camera).not.toBeNull();
  await a.shot('map');

  // 大きさの切り替えと閉じる・開く。
  await a.testId('floor-map-size').click();
  await expect.poll(async () => (await mapProbe(a)).large).toBe(true);
  await a.testId('floor-map-close').click();
  await expect(a.testId('floor-map-open')).toBeVisible();
  await a.testId('floor-map-open').click();
  await expect(a.testId('floor-map-canvas')).toBeVisible();

  // パノラマ 1 の印のクリックでパノラマ 1 を開く。
  const canvas = (await a.testId('floor-map-canvas').boundingBox())!;
  await expect.poll(async () => (await mapProbe(a)).drawn?.panos.length ?? 0).toBe(3);
  m = await mapProbe(a);
  const p1 = m.drawn!.panos.find((x) => x.imageId === 1)!;
  await a.page.mouse.click(canvas.x + p1.x, canvas.y + p1.y);
  await expect.poll(async () => (await panoProbe(a)).currentId).toBe(1);
  await a.shot('map-pano');
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');

  // 印の外(部屋の (6, 1.5)。パノラマから 2.5 m 離す)のクリックで、その位置の床 + 1.6 m へ視点が移る。
  const target: [number, number] = [MAP_SHIFT[0] + 6, MAP_SHIFT[1] + 1.5];
  m = await mapProbe(a);
  const v = m.drawn!.view!;
  const [w, h] = [canvas.width, canvas.height];
  const k = h / v.height;
  await a.page.mouse.click(canvas.x + w / 2 + (target[0] - v.cx) * k, canvas.y + h / 2 - (target[1] - v.cy) * k);
  await expect.poll(async () => {
    const pos = (await panoProbe(a)).position!;
    return Math.hypot(pos[0]! - target[0], pos[1]! - target[1]);
  }, { message: '視点が地図の位置へ移らない' }).toBeLessThan(0.2);
  expect((await panoProbe(a)).position![2]).toBeCloseTo(MAP_SHIFT[2] - 0.5 + 1.6, 1);
  await a.shot('map-moved');

  // 階を手で選ぶと自動に戻すまで保つ。
  await a.testId('floor-map-floor').selectOption('1');
  await expect.poll(async () => (await mapProbe(a)).floor).toBe(1);
  expect((await mapProbe(a)).auto).toBe(false);
  await expect.poll(async () => (await mapProbe(a)).drawn?.panos.length ?? -1).toBe(0);
  await a.testId('floor-map-floor').selectOption('auto');
  await expect.poll(async () => (await mapProbe(a)).floor).toBe(0);
});

const GROUPS = ['room-sign', 'equipment-nameplate'] as const;

/** 板ごとの読みの筋書き(plate.spec.ts と同じ)。 */
const ITEMS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'sign-a': { location: 'MEETING ROOM A', number: '201' },
  'sign-b': { location: 'STORAGE', number: 'B105' },
  nameplate: { maker: 'ACME', product: 'PUMP', model: 'P-200' },
};

function plateScenario(logPath: string): Scenario {
  const readText: ReadTextEntry[] = PLATE_BOARDS.map((b) => ({ rgb: b.rgb, tolerance: 20, vlm: { lines: b.lines, items: ITEMS[b.key]! }, ocr: b.lines.map((text) => ({ text, score: 0.96 })) }));
  return { prompts: {}, loadingMs: 200, plates: Object.fromEntries(GROUPS.map((g) => [g, { rgb: PLATE_GROUP_COLORS[g], tolerance: 40, score: 0.9 }])), readText, log: logPath };
}

test('プレートからパノラマの見本 一覧で記録を選ぶと、代表の読みのパノラマが開き、プレートの中心が画面の中央の近くにある', async () => {
  test.setTimeout(8 * 60_000);
  const caseId = 'pano-map-plate-sample';
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', caseId);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  const install = writeFakeInstall(workDir, plateScenario(join(workDir, 'fake-inference-requests.log')));
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await plateSite()] });
  const a = new AppHandle({ caseId, extraEnv: install.env });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(PLATE_SITE_NAME);
  await a.waitSettled();
  await expect(a.testId('plate-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await a.openSection('plate');
  const ids = await a.testId('plate-group').evaluateAll((els) => els.map((e) => e.getAttribute('data-group-id') ?? ''));
  for (const id of [...ids.filter((i) => !GROUPS.includes(i as (typeof GROUPS)[number])), ...GROUPS]) await a.testId(`plate-group-${id}`).setChecked(GROUPS.includes(id as (typeof GROUPS)[number]));
  await a.testId('plate-target-all').check();
  await a.testId('plate-run').click();
  await expect(a.testId('plate-result')).toHaveAttribute('data-kind', 'saved', { timeout: 4 * 60_000 });
  await expect(a.testId('plate-row')).toHaveCount(PLATE_BOARDS.length);

  const board = PLATE_BOARDS.find((b) => b.lines[0] === 'MEETING ROOM A')!;
  await a.testId('plate-row').filter({ hasText: board.lines[0]! }).click();
  await expect.poll(async () => (await panoProbe(a)).kind, { message: 'パノラマが開かない' }).toBe('pano');
  const p = await panoProbe(a);
  expect(p.currentId).not.toBeNull();
  const canvas = (await a.testId('view-canvas').boundingBox())!;
  const at = await project(a, boardCenter(board));
  expect(at, 'プレートの中心が画面の外').not.toBeNull();
  expect(Math.abs(at!.x - canvas.width / 2)).toBeLessThan(canvas.width * 0.1);
  expect(Math.abs(at!.y - canvas.height / 2)).toBeLessThan(canvas.height * 0.1);
  await expect(a.testId('plate-detail')).toBeVisible();
  await a.shot('plate-pano');
});
