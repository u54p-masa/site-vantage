// 機能試験 FT-3900〜FT-3906(test-functional/center-layout.yml。中央パネルの分割レイアウトとペインの選択。機能設計 §58、詳細設計 §58)。
// 新しい既定のレイアウト(上 = プライマリビュー、下の左 = 2D マップ、下の右 = 点群の立面)で起動する(SITE_VANTAGE_TEST_CENTER_LAYOUT=default)。
// レイアウトは口 Y(layout())、立面は口 E(elevation())、地図は口 F(floorMap())、パノラマは口 V(panoView())、クロップは口 C(crop())で読む。地図棟は e2e/map-crop.spec.ts と同じ。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { ElevationProbe, FloorMapProbe, LayoutProbe, PanoViewProbe } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { JA_ENV, waitStill } from './support/ft.ts';
import { decodePng, type Image } from './support/pixels.ts';

interface Box {
  readonly center: readonly number[];
  readonly size: readonly number[];
  readonly yaw: number;
}
type Probe = { layout(): LayoutProbe | null; elevation(): ElevationProbe[]; floorMap(): FloorMapProbe | null; panoView(): PanoViewProbe | null; crop(): { box: Box | null } | null };

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const layout = (a: AppHandle): Promise<LayoutProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.layout()!);
const elevation = async (a: AppHandle, slot = 'bottom-right'): Promise<ElevationProbe> => {
  const list = await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.elevation());
  const e = list.find((x) => x.slot === slot);
  if (e === undefined) throw new Error(`${slot} の立面がありません: ${list.map((x) => x.slot).join(',')}`);
  return e;
};
const mapProbe = (a: AppHandle): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const cropBox = (a: AppHandle): Promise<Box | null> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.crop()?.box ?? null);
const pane = (l: LayoutProbe, slot: string): LayoutProbe['panes'][number] | undefined => l.panes.find((p) => p.slot === slot);

/** 背景(黒)と違う画素の数。 */
function litPixels(img: Image): number {
  let n = 0;
  for (let i = 0; i < img.rgb.length; i += 3) {
    const r = img.rgb[i]!;
    const g = img.rgb[i + 1]!;
    const b = img.rgb[i + 2]!;
    // 視点の印(強調色の青と白の縁)は数えない(点群の点だけを数える)。
    if (r + g + b <= 40 || (b > r + 60 && b > g + 20) || (r > 220 && g > 220 && b > 220)) continue;
    n++;
  }
  return n;
}

/** 2 枚の画像で違う画素の割合。 */
function diffRatio(a: Image, b: Image): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let n = 0;
  for (let i = 0; i < a.rgb.length; i += 3) if (Math.abs(a.rgb[i]! - b.rgb[i]!) + Math.abs(a.rgb[i + 1]! - b.rgb[i + 1]!) + Math.abs(a.rgb[i + 2]! - b.rgb[i + 2]!) > 30) n++;
  return n / (a.width * a.height);
}

const shot = async (a: AppHandle): Promise<Image> => decodePng(await a.testId('elevation-canvas').screenshot());

async function waitRenders(a: AppHandle, after: number, slot = 'bottom-right'): Promise<void> {
  await expect.poll(async () => (await elevation(a, slot)).renders, { message: '立面が描かれない' }).toBeGreaterThan(after);
}

async function launch(caseId: string, fresh = true, open = true, shift?: readonly [number, number, number]): Promise<AppHandle> {
  if (fake === null) {
    fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite(shift === undefined ? {} : { shift: [shift[0], shift[1], shift[2]] })] });
    fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  }
  const a = app ?? new AppHandle({ caseId, extraEnv: { ...JA_ENV, SITE_VANTAGE_TEST_CENTER_LAYOUT: 'default' } });
  if (fresh) rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  if (fresh) await a.loginWithMandate(fake, fake.F1, 'inst1');
  if (!open) {
    await expect.poll(async () => a.page.evaluate(() => typeof (globalThis as unknown as { __siteVantageTestRenderer?: Probe }).__siteVantageTestRenderer?.layout)).toBe('function');
    return a;
  }
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await waitStill(a);
  return a;
}

async function menu(a: AppHandle, slot: string, item: string): Promise<void> {
  await a.testId(`pane-menu-${slot}`).click();
  await a.testId(item).click();
}

test('FT-3900・FT-3902〜FT-3905 既定のレイアウト、分割の入切、種類と向きの入れ替え、視点の印とサイドビュー固定の回り込み・ズーム、パノラマの間の立面', async () => {
  test.setTimeout(8 * 60_000);
  const a = await launch('FT-3900');

  // FT-3900: 上にプライマリビュー、下の左に 2D マップ、下の右に立面(北)。立面に点が描かれる。
  let l = await layout(a);
  log('FT-3900', l.panes);
  expect(l.panes.map((p) => `${p.slot}:${p.kind}`)).toEqual(['top-left:view3d', 'bottom-left:map', 'bottom-right:elevation']);
  expect(pane(l, 'bottom-right')!.facing).toBe('north');
  const total = pane(l, 'top-left')!.height + 5 + pane(l, 'bottom-left')!.height;
  expect(Math.abs(pane(l, 'top-left')!.height / (total - 5) - 0.6)).toBeLessThan(0.02);
  expect(Math.abs(pane(l, 'bottom-left')!.width - pane(l, 'bottom-right')!.width)).toBeLessThanOrEqual(2);
  await expect(a.testId('view-canvas')).toBeVisible();
  await expect(a.testId('floor-map-canvas')).toBeVisible();
  await expect(a.testId('elevation-canvas')).toBeVisible();
  await waitRenders(a, 0);
  await expect.poll(async () => litPixels(await shot(a)), { message: '立面に点が出ない' }).toBeGreaterThan(200);
  const north = await shot(a);
  await a.shot('default');

  // FT-3904: 地図の扇、立面の印と線。立面はサイトの箱の中心のサイドビュー固定: 横ドラッグで方位が回り、縦ドラッグは受けず、ホイールで見える高さが変わる。
  // プライマリの視点を動かしても中心は動かず、印だけが動く(機能設計 §58.6・§58.8)。
  expect((await mapProbe(a)).drawn?.camera).not.toBeNull();
  let e = await elevation(a);
  log('FT-3904 before', { at: e.at, rays: e.rays.length, view: e.view, yaw: e.yaw, center: e.center });
  // 初めの視点は全体を見下ろす位置で立面の外にあるので、印はペインの外(at が null)でもよい。印は地図で視点を移した後に見る。
  expect(e.yaw).toBe(90);
  const c0 = e.center!;
  // 地図棟の点群の箱の中心(部屋 12 × 8 × 3 m を (50, 60, 0) にずらしたもの)。
  expect(Math.hypot(c0[0]! - 56, c0[1]! - 64)).toBeLessThan(0.3);
  const box = (await a.testId('elevation-canvas').boundingBox())!;
  const drag = async (dx: number, dy: number): Promise<void> => {
    await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await a.page.mouse.down();
    for (let i = 1; i <= 8; i++) await a.page.mouse.move(box.x + box.width / 2 + (dx * i) / 8, box.y + box.height / 2 + (dy * i) / 8);
    await a.page.mouse.up();
  };
  await drag(0, 60);
  expect((await elevation(a)).yaw).toBe(90);
  await drag(80, 0);
  await expect.poll(async () => (await elevation(a)).yaw, { message: '横ドラッグで回り込まない' }).not.toBe(90);
  e = await elevation(a);
  expect(e.center).toEqual(c0);
  const h0 = e.view!.height;
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await a.page.mouse.wheel(0, 300);
  await expect.poll(async () => (await elevation(a)).view!.height, { message: 'ホイールで見える高さが変わらない' }).toBeGreaterThan(h0 * 1.2);
  const at0 = (await elevation(a)).at;
  const mc = (await a.testId('floor-map-canvas').boundingBox())!;
  const mp = await mapProbe(a);
  // 印の外(印から離れた所)をクリックして視点を移す。
  const panos = mp.drawn!.panos;
  let target = { x: mc.width * 0.3, y: mc.height * 0.6 };
  if (panos.some((p) => Math.hypot(p.x - target.x, p.y - target.y) < 20)) target = { x: mc.width * 0.7, y: mc.height * 0.3 };
  await a.page.mouse.click(mc.x + target.x, mc.y + target.y);
  await waitStill(a);
  await expect.poll(async () => JSON.stringify((await elevation(a)).at), { message: '視点の印が動かない' }).not.toBe(JSON.stringify(at0));
  e = await elevation(a);
  expect(e.center).toEqual(c0);
  expect(e.at).not.toBeNull();
  expect(e.rays.length).toBeGreaterThan(0);
  await a.shot('follow');

  // FT-3902: 下の段の左右の分割の解除と分割し直し、上の段の分割。
  await menu(a, 'bottom-left', 'pane-menu-unsplit-row');
  await expect.poll(async () => (await layout(a)).panes.map((p) => p.slot)).toEqual(['top-left', 'bottom-left']);
  await expect.poll(async () => pane(await layout(a), 'bottom-left')!.width).toBeGreaterThan(800);
  l = await layout(a);
  expect(Math.abs(pane(l, 'bottom-left')!.width - pane(l, 'top-left')!.width)).toBeLessThanOrEqual(2);
  await menu(a, 'bottom-left', 'pane-menu-split-row');
  l = await layout(a);
  expect(pane(l, 'bottom-right')).toMatchObject({ kind: 'elevation', facing: 'north' });
  const wide = pane(l, 'top-left')!.width;
  await menu(a, 'top-left', 'pane-menu-split-row');
  await expect.poll(async () => pane(await layout(a), 'top-left')!.width, { message: '上の段が分かれない' }).toBeLessThan(wide - 100);
  l = await layout(a);
  expect(pane(l, 'top-right')).toMatchObject({ kind: 'elevation', facing: 'east' });
  await a.shot('top-split');
  await menu(a, 'top-left', 'pane-menu-unsplit-row');

  // FT-3903: 向きを東へ替えると視線が +x になり画像が替わる。2D マップを選ぶと前の地図のペインが立面になる。
  await menu(a, 'bottom-right', 'pane-menu-facing-east');
  await expect.poll(async () => (await elevation(a)).facing).toBe('east');
  expect((await elevation(a)).dir).toEqual([1, 0, 0]);
  const r0 = (await elevation(a)).renders;
  await waitRenders(a, r0 - 1);
  await expect.poll(async () => diffRatio(north, await shot(a)), { message: '向きを替えても画像が替わらない' }).toBeGreaterThan(0.01);
  await menu(a, 'bottom-right', 'pane-menu-kind-map');
  l = await layout(a);
  expect(pane(l, 'bottom-right')!.kind).toBe('map');
  expect(pane(l, 'bottom-left')!.kind).toBe('elevation');
  await expect.poll(async () => (await a.testId('floor-map-canvas').boundingBox())!.x, { message: '地図が右のペインへ移らない' }).toBeGreaterThanOrEqual(pane(l, 'bottom-right')!.x - 1);
  await menu(a, 'bottom-left', 'pane-menu-kind-map');

  // FT-3905: パノラマの表示へ入っても立面に点が描かれ、中心と印が撮影位置に出る。
  await expect.poll(async () => (await layout(a)).panes.find((p) => p.slot === 'bottom-right')?.kind).toBe('elevation');
  await expect.poll(async () => (await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.elevation())).map((x) => x.slot)).toContain('bottom-right');
  const before = (await elevation(a)).renders;
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).kind, { message: 'パノラマの表示に入らない' }).toBe('pano');
  await waitStill(a);
  await waitRenders(a, before);
  await expect.poll(async () => litPixels(await shot(a)), { message: 'パノラマの間に立面に点が出ない' }).toBeGreaterThan(200);
  e = await elevation(a);
  log('FT-3905', { view: e.view, at: e.at, facing: e.facing, center: e.center });
  // 中心はサイトの箱の中心のまま、印は撮影位置に出る。
  expect(e.center).toEqual(c0);
  expect(e.at).not.toBeNull();
  await a.shot('pano');
});

test('FT-3901 上下の境目のドラッグで高さが変わり、開き直しても同じ比、ダブルクリックで既定の比へ戻る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await launch('FT-3901');
  const l0 = await layout(a);
  const sp = (await a.testId('layout-splitter-center').boundingBox())!;
  await a.page.mouse.move(sp.x + sp.width / 2, sp.y + sp.height / 2);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(sp.x + sp.width / 2, sp.y + sp.height / 2 - i * 10);
  await a.page.mouse.up();
  await expect.poll(async () => ((await layout(a)).layout as { ratio: number }).ratio).toBeLessThan(0.6);
  const l1 = await layout(a);
  expect(Math.abs(pane(l0, 'top-left')!.height - pane(l1, 'top-left')!.height - 100)).toBeLessThanOrEqual(3);
  const ratio = (l1.layout as { ratio: number }).ratio;
  await a.close();
  // 開き直した後はサイトを開かずにレイアウトを読む(分け方はサイトによらない)。
  await launch('FT-3901', false, false);
  expect(Math.abs(((await layout(a)).layout as { ratio: number }).ratio - ratio)).toBeLessThan(0.001);
  await a.testId('layout-splitter-center').dblclick();
  await expect.poll(async () => ((await layout(a)).layout as { ratio: number }).ratio).toBe(0.6);
});

test('FT-3906 立面のクロップは連動・このビューだけ・なしで、切り取る箱と線だけの箱が替わる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await launch('FT-3906');
  // 箱が部屋の中に入るよう、先に地図の部屋の中(印の外)をクリックして視点を床 + 1.6 m へ移す。
  const room = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.click(room.x + room.width * 0.3, room.y + room.height * 0.6);
  await waitStill(a);
  // 手順 C: プライマリビューのクロップを入れる。
  await a.testId('view-crop').click();
  await expect.poll(async () => (await cropBox(a)) !== null).toBe(true);
  const primary = (await cropBox(a))!;
  let e = await elevation(a);
  expect(e.crop).toBe('linked');
  expect(e.box).toEqual(primary);
  // 回り込みの中心は効いているクロップの箱の中心(§60 のサイドの固定と同じ規則。機能設計 §58.6)。
  await expect.poll(async () => (await elevation(a)).center, { message: '立面の中心が箱の中心にならない' }).toEqual([...primary.center]);
  // プライマリの箱を 2D マップの辺の取っ手で動かすと、離した時に立面の中心が新しい箱の中心へ移る(方位と見える高さは保つ)。
  const before = await elevation(a);
  await expect.poll(async () => (await mapProbe(a)).drawn?.crop?.handles.length ?? 0, { message: '地図に箱の取っ手が出ない' }).toBeGreaterThan(0);
  const mh = (await mapProbe(a)).drawn!.crop!.handles.find((h) => h.id === 'edge:x+')!;
  const mc = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.move(mc.x + mh.x, mc.y + mh.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 8; i++) await a.page.mouse.move(mc.x + mh.x + i * 5, mc.y + mh.y);
  await a.page.mouse.up();
  await expect.poll(async () => (await cropBox(a))!.center[0]!, { message: '地図のドラッグで箱が動かない' }).not.toBe(primary.center[0]);
  const moved = (await cropBox(a))!;
  await expect.poll(async () => (await elevation(a)).center, { message: '立面の中心が動いた箱の中心へ移らない' }).toEqual([...moved.center]);
  e = await elevation(a);
  expect(e.yaw).toBe(before.yaw);
  expect(e.view!.height).toBe(before.view!.height);

  await menu(a, 'bottom-right', 'pane-menu-crop-own');
  await expect.poll(async () => (await elevation(a)).handles.length, { message: 'own の取っ手が出ない' }).toBeGreaterThan(0);
  await waitStill(a);
  e = await elevation(a);
  // own に替えた時の箱はその時のプライマリの箱で、中心はその箱の中心。
  expect(e.box).toEqual(moved);
  expect(e.center).toEqual([...moved.center]);
  // 立面では箱の矩形の辺の取っ手で編集する(詳細設計 §58.15)。上の辺を 40 px 上へ動かす。
  const face = e.handles.find((h) => h.id === 'top');
  if (face === undefined) throw new Error(`top がありません: ${e.handles.map((h) => h.id).join(',')}`);
  const cb = (await a.testId('elevation-canvas').boundingBox())!;
  await a.page.mouse.move(cb.x + face.x, cb.y + face.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 8; i++) await a.page.mouse.move(cb.x + face.x, cb.y + face.y - i * 5);
  await a.page.mouse.up();
  await expect.poll(async () => (await elevation(a)).box!.size[2]!, { message: 'own の箱が変わらない' }).toBeGreaterThan(moved.size[2]! + 0.1);
  expect(await cropBox(a)).toEqual(moved);
  await a.shot('own');

  const rOwn = (await elevation(a)).renders;
  await menu(a, 'bottom-right', 'pane-menu-crop-off');
  await expect.poll(async () => (await elevation(a)).crop).toBe('off');
  await waitRenders(a, rOwn);
  e = await elevation(a);
  log('FT-3906 off', { box: e.box, outlines: e.outlines, handles: e.handles.length });
  expect(e.box).toBeNull();
  expect(e.outlines).toBe(1);
  expect(e.handles).toEqual([]);
  await a.shot('off');
});

test('FT-3907 サイト座標が原点から数万 m 離れたサイトでも、立面に点が描かれ、パノラマの表示の間も描かれる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await launch('FT-3907', true, true, [50_050, 60_060, 30]);
  await waitRenders(a, 0);
  await expect.poll(async () => litPixels(await shot(a)), { message: '原点から遠いサイトで立面に点が出ない' }).toBeGreaterThan(200);
  await a.shot('far');
  const before = (await elevation(a)).renders;
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).kind, { message: 'パノラマの表示に入らない' }).toBe('pano');
  await waitStill(a);
  await waitRenders(a, before);
  await expect.poll(async () => litPixels(await shot(a)), { message: '原点から遠いサイトのパノラマの間に立面に点が出ない' }).toBeGreaterThan(200);
  await a.shot('far-pano');
});
