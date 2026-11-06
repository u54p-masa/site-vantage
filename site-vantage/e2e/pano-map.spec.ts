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
import { MAP_PANOS, MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, MAP_TILED, mapPanoSite, mapSiteModel, panoMapSite, shade } from './fake-ivion/pano-map-site.ts';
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

test('パノラマの表示の見本 印のクリックで点群のまま撮影位置へ動き、上部の切り替えで入り、写真の向きが点群と合い、見回し・隣へ移る・Escape で撮影位置から点群を見る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openMapSite();
  const before = await panoProbe(a);
  expect(before.kind).toBe('cloud');
  expect(before.markers).toHaveLength(MAP_PANOS.length);
  await expect(a.testId('view-kind-pano')).toBeEnabled();
  await a.shot('cloud');

  // 印 2 をクリックすると、点群の表示のまま撮影位置へ動く(向きと画角は保つ。機能設計 §20.3.7)。
  const box = (await a.testId('view-canvas').boundingBox())!;
  const m2 = before.markers.find((m) => m.imageId === 2)!;
  expect(m2.r, '印の画面の半径').toBeGreaterThanOrEqual(4);
  await a.page.mouse.click(box.x + m2.x, box.y + m2.y);
  await expect.poll(async () => {
    const pos = (await panoProbe(a)).position!;
    return Math.hypot(pos[0]! - mapPanoSite(2)[0], pos[1]! - mapPanoSite(2)[1], pos[2]! - mapPanoSite(2)[2]);
  }, { message: '印のクリックで撮影位置へ動かない' }).toBeLessThan(0.01);
  let p = await panoProbe(a);
  expect(p.kind).toBe('cloud');
  expect(p.camera).toEqual(before.camera);
  await a.shot('cloud-visited');

  // 上部の切り替えで、動いたパノラマ 2 に入る。点群の視点の向きを引き継ぐ。
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('pano');
  p = await panoProbe(a);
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

test('フロアマップの見本 カラーの地図が出て、印のクリックで点群のまま動き、印の外のクリックで視点が移り、階を選べる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openMapSite();
  await expect(a.testId('floor-map')).toBeVisible();
  // 1F はカラーの地図のタイル(グリッドマップは描かない。機能設計 §20.5.5)。
  await expect.poll(async () => (await mapProbe(a)).drawn?.tiles ?? 0, { message: 'カラーの地図のタイルが描かれない' }).toBeGreaterThan(0);
  expect((await mapProbe(a)).drawn!.maps).toBe(0);
  let m = await mapProbe(a);
  expect(m.reason).toBeNull();
  expect(m.floors).toBe(2);
  expect(m.auto).toBe(true);
  expect(m.drawn!.panos.map((x) => x.imageId).sort()).toEqual([1, 2, 3]);
  expect(m.drawn!.camera).not.toBeNull();
  await a.shot('map');

  // ペインのメニューで上下の分割を解除して地図を隠し、分割し直して出す(機能設計 §58.4。閉じる・開くのボタンは除いた)。
  await setCenterSplit(a, false);
  await expect(a.testId('floor-map')).toHaveCount(0);
  await setCenterSplit(a, true);
  await expect(a.testId('floor-map-canvas')).toBeVisible();

  // パノラマ 1 の印のクリックで、点群の表示のまま撮影位置へ動く(機能設計 §20.5.4)。
  const canvas = (await a.testId('floor-map-canvas').boundingBox())!;
  await expect.poll(async () => (await mapProbe(a)).drawn?.panos.length ?? 0).toBe(3);
  m = await mapProbe(a);
  const p1 = m.drawn!.panos.find((x) => x.imageId === 1)!;
  await a.page.mouse.click(canvas.x + p1.x, canvas.y + p1.y);
  await expect.poll(async () => {
    const pos = (await panoProbe(a)).position!;
    return Math.hypot(pos[0]! - mapPanoSite(1)[0], pos[1]! - mapPanoSite(1)[1]);
  }, { message: '地図の印のクリックで撮影位置へ動かない' }).toBeLessThan(0.01);
  expect((await panoProbe(a)).kind).toBe('cloud');
  await a.shot('map-visited');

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
  // 2F はカラーの地図が無い(データセットのグリッドマップはパノラマの多い 1F に置く)。
  await expect.poll(async () => (await mapProbe(a)).drawn?.tiles ?? -1).toBe(0);
  expect((await mapProbe(a)).drawn!.maps).toBe(0);
  await a.shot('map-2f');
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

/** プライマリビューのペインのメニューで上下の分割を入切する(機能設計 §58.4)。 */
async function setCenterSplit(a: AppHandle, on: boolean): Promise<void> {
  await a.testId('pane-menu-top-left').click();
  await a.testId(on ? 'pane-menu-split-center' : 'pane-menu-unsplit-center').click();
}

/** 中央の地図の区画と 3D 表示の大きさ。 */
async function paneBoxes(a: AppHandle): Promise<{ map: { x: number; y: number; width: number; height: number }; view: { x: number; y: number; width: number; height: number } }> {
  return { map: (await a.testId('floor-map').boundingBox())!, view: (await a.testId('view-canvas').boundingBox())! };
}

test('FT-1510〜FT-1512 の見本 地図の区画が中央パネルの下に分かれて高さを変えられ、印は輪で 8 px 以上・縮めると間引き、3D の床の円盤のホバーで飾りが出て、カーソルは矢印のまま', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openMapSite();
  await expect.poll(async () => (await mapProbe(a)).drawn?.tiles ?? 0).toBeGreaterThan(0);
  // FT-1510: 区画は 3D 表示のすぐ下で横幅が同じ。高さは旧来の配置の比 0.66 の残り(試験の設定の種。詳細設計 §58.12)。
  const b = await paneBoxes(a);
  expect(Math.abs(b.map.y - (b.view.y + b.view.height))).toBeLessThanOrEqual(6);
  expect(Math.abs(b.map.width - b.view.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(b.view.height / (b.view.height + b.map.height) - 0.66)).toBeLessThan(0.02);
  let m = await mapProbe(a);
  expect(m.drawn!.size[1]).toBeGreaterThan(250);
  await a.shot('split-default');
  const sp = (await a.testId('layout-splitter-center').boundingBox())!;
  await a.page.mouse.move(sp.x + sp.width / 2, sp.y + sp.height / 2);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(sp.x + sp.width / 2, sp.y + sp.height / 2 - i * 10);
  await a.page.mouse.up();
  const b2 = await paneBoxes(a);
  expect(b2.map.height - b.map.height).toBeCloseTo(100, -1);
  expect(b.view.height - b2.view.height).toBeCloseTo(100, -1);
  await expect.poll(async () => (await mapProbe(a)).drawn!.size[1] - m.drawn!.size[1]).toBeGreaterThan(90);
  await a.shot('split-dragged');

  // FT-1511: 印は 8 px 以上の輪で、中が撮影の高さ 1.5 m の帯(中 #C8DCC8)の色。縮めると間引く。
  m = await mapProbe(a);
  expect(m.drawn!.panos.every((p) => p.r >= 8)).toBe(true);
  const canvas = (await a.testId('floor-map-canvas').boundingBox())!;
  const img = decodePng(await a.testId('floor-map-canvas').screenshot());
  const p2 = m.drawn!.panos.find((p) => p.imageId === 2)!;
  const sx = img.width / canvas.width;
  const at = (Math.round(p2.y * sx) * img.width + Math.round(p2.x * sx)) * 3;
  const inner = [img.rgb[at]!, img.rgb[at + 1]!, img.rgb[at + 2]!];
  console.log(`pano-map: 印 2 の中の色 ${inner.join(',')}`);
  expect(inner[1]!).toBeGreaterThan(inner[0]!);
  await a.page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  for (let i = 0; i < 12; i++) await a.page.mouse.wheel(0, 300);
  await expect.poll(async () => (await mapProbe(a)).drawn?.hidden ?? 0, { message: '縮めても印が間引かれない' }).toBeGreaterThan(0);
  await a.shot('map-thinned');

  // FT-1512: 3D 表示の床の円盤のホバーで濃くなり、カメラのアイコンと球と垂線が出る。カーソルは矢印のまま。
  const view = (await a.testId('view-canvas').boundingBox())!;
  const d2 = (await panoProbe(a)).markers.find((x) => x.imageId === 2)!;
  await a.page.mouse.move(view.x + d2.x, view.y + d2.y);
  await expect.poll(async () => (await panoProbe(a)).hover).toBe(2);
  expect((await panoProbe(a)).decor).toBe(true);
  await expect(a.testId('view-canvas')).toHaveCSS('cursor', 'auto');
  await a.shot('disc-hover');
  const mk = (await mapProbe(a)).drawn!.panos[0]!;
  await a.page.mouse.move(canvas.x + mk.x, canvas.y + mk.y);
  await expect(a.testId('floor-map-canvas')).toHaveCSS('cursor', 'default');

  // FT-1510: 上下の分割を解除すると地図が無く、分割し直すとドラッグの後の高さ。分割と比は設定 center に残り、起動し直しても同じ(機能設計 §58.9)。
  await setCenterSplit(a, false);
  await expect(a.testId('floor-map')).toHaveCount(0);
  await setCenterSplit(a, true);
  await expect(a.testId('floor-map-canvas')).toBeVisible();
  expect(Math.abs((await paneBoxes(a)).map.height - b2.map.height)).toBeLessThanOrEqual(3);
  await setCenterSplit(a, false);
  await expect(a.testId('floor-map')).toHaveCount(0);
  type Settings = { center: { split: boolean; ratio: number } };
  const read = (): Promise<Settings> => a.page.evaluate(async () => {
    const r = await (globalThis as unknown as { siteVantage: { settingsGet(): Promise<{ ok: boolean; value: { settings: Settings } }> } }).siteVantage.settingsGet();
    return r.value.settings;
  });
  const saved = (await read()).center;
  expect(saved.split).toBe(false);
  await a.close();
  await a.launch();
  expect((await read()).center).toEqual(saved);
});
  const saved = (await read()).panels.map;
  expect(saved.open).toBe(false);
  expect(saved.height).toBeCloseTo(b2.map.height, -1);
  await a.close();
  await a.launch();
  expect((await read()).panels.map).toEqual(saved);
});

test('フロアマップの見本 カラーの地図のタイルが取れないサイトはグリッドマップ(墨)に戻す', async () => {
  test.setTimeout(4 * 60_000);
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  fake.inject({ path: `/_cdn/${MAP_SITE_ID}/datasets_web/bundle_`, action: { type: 'status', status: 404 } });
  const a = new AppHandle({ caseId: 'pano-map-fallback' });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => (await mapProbe(a)).drawn?.maps ?? 0, { message: 'グリッドマップに戻らない' }).toBe(1);
  expect((await mapProbe(a)).drawn!.tiles).toBe(0);
  await a.shot('map-fallback');
});

test('ロケーションマーカーのボタンの見本 アイコンだけのボタンで、入りは押された見た目・切りは斜線が付き、印が消える', async () => {
  test.setTimeout(4 * 60_000);
  const a = await openMapSite();
  const btn = a.testId('pano-markers-toggle');
  const read = async () => ({ pressed: await btn.getAttribute('aria-pressed'), text: (await btn.innerText()).trim(), slash: await btn.locator('path.slash').count(), title: await btn.getAttribute('title') });
  const on = await read();
  await a.shot('markers-on');
  await btn.click();
  await expect.poll(() => btn.getAttribute('aria-pressed')).toBe('false');
  const off = await read();
  await a.shot('markers-off');
  console.log('[markers-toggle]', JSON.stringify({ on, off }));
  expect.soft(on).toEqual({ pressed: 'true', text: '', slash: 0, title: expect.stringMatching(/^(ロケーションマーカー: 表示中|Location markers: shown)/) });
  expect.soft(off).toEqual({ pressed: 'false', text: '', slash: 1, title: expect.stringMatching(/^(ロケーションマーカー: 非表示|Location markers: hidden)/) });
});

// 2D フロアマップの速い表示の見本(機能設計 §37、FT-2400)。カラーの地図の .nvr は丸ごと読まず、目次(末尾)とタイルごとの範囲だけを読み、拡大すると細かい段のタイルを足す。
test('FT-2400 カラーの地図は目次とタイルごとの範囲の要求だけで出て、拡大すると細かい段のタイルを足す', async () => {
  test.setTimeout(4 * 60_000);
  const a = await openMapSite();
  const nvr = (): { range: string | null; status: number | null; bytesSent: number }[] => fake.records.filter((r) => r.file === `datasets_web/${MAP_TILED.bundle}/${MAP_TILED.file}` && r.range !== null);
  await expect.poll(async () => { const d = (await mapProbe(a)).drawn; return d !== null && d.tiles > 0 && d.pending === 0; }, { message: 'タイルが出そろわない' }).toBe(true);
  const size = (await panoMapSite()).tiledMaps!.find((t) => t.id === MAP_TILED.id)!.nvr.byteLength;
  const first = nvr();
  const spans = first.map((r) => /^bytes=(\d+)-(\d+)$/.exec(r.range ?? '')).filter((m) => m !== null).map((m) => [Number(m![1]), Number(m![2])] as const);
  // 目次は末尾の 42 + 4 × 21 バイト。全体(0 から末尾まで)を読む要求が無い。
  expect(spans.some(([s0, s1]) => s0 === size - (42 + 4 * 21) && s1 === size - 1)).toBe(true);
  expect(spans.some(([s0, s1]) => s0 === 0 && s1 === size - 1)).toBe(false);
  const tileReads = spans.filter(([s0]) => s0 !== 0 && s0 !== size - (42 + 4 * 21)).length;
  const firstTiles = (await mapProbe(a)).drawn!.tiles;
  console.log(`FT-2400: ranges ${spans.length} (tiles ${tileReads}) drawn ${firstTiles} of 21 nodes, bytes ${first.reduce((n, r) => n + r.bytesSent, 0)} / ${size}`);
  expect(tileReads).toBeLessThan(21);
  // 地図の真ん中で拡大して、細かい段のタイルが足されて描かれる。
  const box = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 4; i++) await a.page.mouse.wheel(0, -300);
  await expect.poll(async () => nvr().length, { message: '拡大しても細かいタイルを読まない' }).toBeGreaterThan(first.length);
  await expect.poll(async () => (await mapProbe(a)).drawn?.pending ?? -1, { message: '拡大した後のタイルが出そろわない' }).toBe(0);
  expect((await mapProbe(a)).drawn!.tiles).toBeGreaterThan(0);
  await a.shot('map-fast-zoom');
});
