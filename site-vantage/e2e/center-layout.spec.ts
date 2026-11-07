// 機能試験 FT-3900〜FT-3912(test-functional/center-layout.yml。中央パネルの分割レイアウトとペインの選択。機能設計 §58、詳細設計 §58)。
// 新しい既定のレイアウト(上 = プライマリビュー、下の左 = 2D マップ、下の右 = 3D 表示(点群・オルソ・サイドの固定・クロップ連動))で起動する(SITE_VANTAGE_TEST_CENTER_LAYOUT=default)。
// レイアウトは口 Y(layout())、3D 表示のペインは口 P(panes3d())、地図は口 F(floorMap())、パノラマは口 V(panoView())、クロップは口 C(crop())で読む。地図棟は e2e/map-crop.spec.ts と同じ。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Pane3dProbe, FloorMapProbe, LayoutProbe, PanoViewProbe } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { chooseViewOp, closeCropSettings, cropButton, openCropSettings, setDollhouse, toggleCrop } from './support/crop.ts';
import { JA_ENV, waitStill } from './support/ft.ts';
import { decodePng, type Image } from './support/pixels.ts';

interface Box {
  readonly center: readonly number[];
  readonly size: readonly number[];
  readonly yaw: number;
}
type Probe = { layout(): LayoutProbe | null; panes3d(): Pane3dProbe[]; floorMap(): FloorMapProbe | null; panoView(): PanoViewProbe | null; crop(): { box: Box | null } | null };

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
const panes3d = (a: AppHandle): Promise<Pane3dProbe[]> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panes3d());
const elevation = async (a: AppHandle, slot = 'bottom-right'): Promise<Pane3dProbe> => {
  await expect.poll(async () => (await panes3d(a)).map((x) => x.slot), { message: `${slot} の 3D 表示のペインが無い` }).toContain(slot);
  return (await panes3d(a)).find((x) => x.slot === slot)!;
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

const shot = async (a: AppHandle, slot = 'bottom-right'): Promise<Image> => decodePng(await a.testId(`layout-pane-${slot}`).getByTestId('pane-3d-canvas').screenshot());

async function waitRenders(a: AppHandle, after: number, slot = 'bottom-right'): Promise<void> {
  await expect.poll(async () => (await elevation(a, slot)).renders, { message: '3D 表示のペインが描かれない' }).toBeGreaterThan(after);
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

/** ペインの canvas の上をドラッグする。 */
async function dragPane(a: AppHandle, slot: string, dx: number, dy: number): Promise<void> {
  const box = (await a.testId(`layout-pane-${slot}`).getByTestId('pane-3d-canvas').boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height * 0.6;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 8; i++) await a.page.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8);
  await a.page.mouse.up();
}

/** 地図の部屋の中(印の外)をクリックしてプライマリの視点を床 + 1.6 m へ移す。 */
async function enterRoom(a: AppHandle): Promise<void> {
  const mc = (await a.testId('floor-map-canvas').boundingBox())!;
  const panos = (await mapProbe(a)).drawn?.panos ?? [];
  let target = { x: mc.width * 0.3, y: mc.height * 0.6 };
  if (panos.some((p) => Math.hypot(p.x - target.x, p.y - target.y) < 20)) target = { x: mc.width * 0.7, y: mc.height * 0.3 };
  await a.page.mouse.click(mc.x + target.x, mc.y + target.y);
  await waitStill(a);
}

/** 水色(視点の四角錐の色 #4dd0e1)に近い画素の数。 */
function cyanPixels(img: Image): number {
  let n = 0;
  for (let i = 0; i < img.rgb.length; i += 3) if (Math.abs(img.rgb[i]! - 0x4d) < 40 && Math.abs(img.rgb[i + 1]! - 0xd0) < 50 && Math.abs(img.rgb[i + 2]! - 0xe1) < 50) n++;
  return n;
}


test('FT-3900・FT-3902〜FT-3905 既定のレイアウト、閉じるボタンと分割、種類と向き、サイドの固定の回り込み・ズーム、パノラマの間の 3D 表示', async () => {
  test.setTimeout(8 * 60_000);
  const a = await launch('FT-3900');

  // FT-3900: 上にプライマリビュー、下の左に 2D マップ、下の右に 3D 表示(北・既定の状態)。点が描かれる。
  let l = await layout(a);
  log('FT-3900', l.panes);
  expect(l.panes.map((p) => `${p.slot}:${p.kind}`)).toEqual(['top-left:view3d', 'bottom-left:map', 'bottom-right:view3d']);
  expect(pane(l, 'bottom-right')!.facing).toBe('north');
  const total = pane(l, 'top-left')!.height + 5 + pane(l, 'bottom-left')!.height;
  expect(Math.abs(pane(l, 'top-left')!.height / (total - 5) - 0.6)).toBeLessThan(0.02);
  expect(Math.abs(pane(l, 'bottom-left')!.width - pane(l, 'bottom-right')!.width)).toBeLessThanOrEqual(2);
  let e = await elevation(a);
  // 口 P の view は 2026-11-07 から表示設定の塊(display)も持つので、選択肢の値だけを比べる。
  expect(e.view).toMatchObject({ source: 'cloud', projection: 'ortho', nav: 'orbit', dollhouse: false, viewLock: 'side', markers: true });
  await waitRenders(a, 0);
  await expect.poll(async () => litPixels(await shot(a)), { message: '3D 表示のペインに点が出ない' }).toBeGreaterThan(200);
  const north = await shot(a);
  await a.shot('default');

  // FT-3904: サイドの固定: 横ドラッグで方位が回り(中心はサイトの箱の中心のまま)、縦ドラッグでは変わらず、ホイールで見える高さが変わる。
  e = await elevation(a);
  const c0 = e.center!;
  expect(Math.hypot(c0[0]! - 56, c0[1]! - 64)).toBeLessThan(0.3);
  const yaw0 = e.camera!.yaw;
  expect(Math.abs(yaw0 - 90)).toBeLessThan(0.01);
  await dragPane(a, 'bottom-right', 0, 60);
  expect(Math.abs((await elevation(a)).camera!.yaw - yaw0)).toBeLessThan(0.01);
  await dragPane(a, 'bottom-right', 80, 0);
  await expect.poll(async () => Math.abs((await elevation(a)).camera!.yaw - yaw0), { message: '横ドラッグで回り込まない' }).toBeGreaterThan(1);
  expect((await elevation(a)).center).toEqual(c0);
  const h0 = (await elevation(a)).camera!.orthoHeight!;
  const pb = (await a.testId('layout-pane-bottom-right').getByTestId('pane-3d-canvas').boundingBox())!;
  await a.page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height * 0.6);
  await a.page.mouse.wheel(0, 300);
  await expect.poll(async () => (await elevation(a)).camera!.orthoHeight!, { message: 'ホイールで見える高さが変わらない' }).not.toBeCloseTo(h0, 3);
  // 2D マップの扇と、プライマリの視点の四角錐(視点を部屋の中へ移すと四角錐が出て、中心は動かない)。
  await enterRoom(a);
  expect((await mapProbe(a)).drawn?.camera).not.toBeNull();
  await expect.poll(async () => (await elevation(a)).frustum !== null, { message: '視点の四角錐が出ない' }).toBe(true);
  expect((await elevation(a)).center).toEqual(c0);
  await a.shot('follow');

  // FT-3902: 下の段の右を閉じると左が全幅、メニューで分割し直すと右が戻る。上の段を分けると上の右に 3D 表示(東)。
  await a.testId('pane-close-bottom-right').click();
  await expect.poll(async () => (await layout(a)).panes.map((p) => p.slot)).toEqual(['top-left', 'bottom-left']);
  await expect.poll(async () => pane(await layout(a), 'bottom-left')!.width).toBeGreaterThan(800);
  await expect(a.testId('pane-close-bottom-left')).toHaveCount(0);
  await menu(a, 'bottom-left', 'pane-menu-split-row');
  l = await layout(a);
  expect(pane(l, 'bottom-right')).toMatchObject({ kind: 'view3d', facing: 'north' });
  const wide = pane(l, 'top-left')!.width;
  await menu(a, 'top-left', 'pane-menu-split-row');
  await expect.poll(async () => pane(await layout(a), 'top-left')!.width, { message: '上の段が分かれない' }).toBeLessThan(wide - 100);
  expect(pane(await layout(a), 'top-right')).toMatchObject({ kind: 'view3d', facing: 'east' });
  await a.shot('top-split');
  await a.testId('pane-close-top-right').click();
  await expect.poll(async () => (await layout(a)).panes.map((p) => p.slot)).toEqual(['top-left', 'bottom-left', 'bottom-right']);

  // FT-3903: ペインの描く向きを替えると画像が替わる。2D マップを選ぶと前の地図のペインが 3D 表示になる。
  // ペインのメニューの立面の向き(pane-menu-facing-*)は 2026-11-07 に除いた(機能設計 §58.4)。ペインの帯の「視点の操作」のパネルでトップに固定して描く向きを替え、サイドの固定へ戻す。
  await chooseViewOp(a.page, 'view-lock-top', 'pane-bottom-right-');
  await expect.poll(async () => (await elevation(a)).view.viewLock).toBe('top');
  await expect.poll(async () => Math.abs((await elevation(a)).camera!.pitch + 89.9), { message: '真下を向かない' }).toBeLessThan(0.01);
  await expect.poll(async () => diffRatio(north, await shot(a)), { message: '向きを替えても画像が替わらない' }).toBeGreaterThan(0.01);
  await chooseViewOp(a.page, 'view-lock-side', 'pane-bottom-right-');
  await expect.poll(async () => (await elevation(a)).view.viewLock).toBe('side');
  await menu(a, 'bottom-right', 'pane-menu-kind-map');
  await expect.poll(async () => pane(await layout(a), 'bottom-right')!.kind).toBe('map');
  expect(pane(await layout(a), 'bottom-left')!.kind).toBe('view3d');
  await expect.poll(async () => (await a.testId('floor-map-canvas').boundingBox())!.x, { message: '地図が右のペインへ移らない' }).toBeGreaterThanOrEqual(pane(await layout(a), 'bottom-right')!.x - 1);
  await menu(a, 'bottom-left', 'pane-menu-kind-map');
  await expect.poll(async () => pane(await layout(a), 'bottom-right')?.kind).toBe('view3d');

  // FT-3905: プライマリがパノラマの表示へ入っても 3D 表示のペインに点が描かれ、中心はサイトの箱の中心のまま、四角錐が出る。
  const before = (await elevation(a)).renders;
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).kind, { message: 'パノラマの表示に入らない' }).toBe('pano');
  await waitStill(a);
  await waitRenders(a, before);
  await expect.poll(async () => litPixels(await shot(a)), { message: 'パノラマの間に 3D 表示のペインに点が出ない' }).toBeGreaterThan(200);
  e = await elevation(a);
  log('FT-3905', { center: e.center, frustum: e.frustum !== null });
  expect(e.center).toEqual(c0);
  expect(e.frustum).not.toBeNull();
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

test('FT-3906・FT-3910 3D 表示のペインのクロップはプライマリ連動(プライマリの入切と箱)・クロップ(独自)・切で、切り取る箱と線だけの箱が替わる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await launch('FT-3906');
  await enterRoom(a);
  const P = 'pane-bottom-right-';
  // FT-3910: プライマリ連動の間は、プライマリが切っていれば切り取らず、入れると同じ箱、切ると切り取らない。
  let e = await elevation(a);
  expect(e.crop).toBe('linked');
  expect(e.box).toBeNull();
  await toggleCrop(a.page, true);
  await expect.poll(async () => (await cropBox(a)) !== null).toBe(true);
  const primary = (await cropBox(a))!;
  await expect.poll(async () => (await elevation(a)).box).toEqual(primary);
  await expect.poll(async () => (await elevation(a)).center, { message: '中心が箱の中心にならない' }).toEqual([...primary.center]);
  await toggleCrop(a.page, false);
  await expect.poll(async () => (await elevation(a)).box).toBeNull();
  await toggleCrop(a.page, true);
  await expect.poll(async () => (await cropBox(a)) !== null).toBe(true);
  const box = (await cropBox(a))!;

  // FT-3906: クロップ(独自)(2026-11-07 からペインの帯の ▾ のポップオーバーの crop-apply-own。機能設計 §9.14.6): 箱はその時のプライマリの箱、上の辺の取っ手で高さが変わり、プライマリの箱は変わらない。
  await expect(cropButton(a.page, P)).toHaveAttribute('aria-pressed', 'true');
  await openCropSettings(a.page, P);
  await expect(a.testId(`${P}crop-apply-linked`)).toHaveAttribute('aria-pressed', 'true');
  await a.testId(`${P}crop-apply-own`).click();
  await expect.poll(async () => (await elevation(a)).crop).toBe('own');
  await expect(a.testId(`${P}crop-apply-own`)).toHaveAttribute('aria-pressed', 'true');
  await closeCropSettings(a.page, P);
  await expect.poll(async () => (await elevation(a)).handles.length, { message: 'own の取っ手が出ない' }).toBeGreaterThan(0);
  await waitStill(a);
  e = await elevation(a);
  expect(e.box).toEqual(box);
  const face = e.handles.find((h) => h.id === 'top');
  if (face === undefined) throw new Error(`top がありません: ${e.handles.map((h) => h.id).join(',')}`);
  const cb = (await a.testId('layout-pane-bottom-right').getByTestId('pane-3d-canvas').boundingBox())!;
  await a.page.mouse.move(cb.x + face.x, cb.y + face.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 8; i++) await a.page.mouse.move(cb.x + face.x, cb.y + face.y - i * 5);
  await a.page.mouse.up();
  await expect.poll(async () => (await elevation(a)).box!.size[2]!, { message: 'own の箱が変わらない' }).toBeGreaterThan(box.size[2]! + 0.1);
  expect(await cropBox(a)).toEqual(box);
  await a.shot('own');
  // 切(ペインの帯の主ボタン。2026-11-07 にペインのメニューの「なし」を除いた): 切り取らず、プライマリの箱を線だけで描く。
  const rOwn = (await elevation(a)).renders;
  await toggleCrop(a.page, false, P);
  await expect.poll(async () => (await elevation(a)).crop).toBe('off');
  await waitRenders(a, rOwn);
  e = await elevation(a);
  log('FT-3906 off', { box: e.box, outlines: e.outlines, handles: e.handles.length });
  expect(e.box).toBeNull();
  expect(e.outlines).toBe(1);
  expect(e.handles).toEqual([]);
  await expect(a.testId(`${P}view-crop-settings`)).toBeDisabled();
  await a.shot('off');
  // 入れ直すと、プライマリがクロップ中なのでプライマリ連動になる(機能設計 §9.14.6)。
  await toggleCrop(a.page, true, P);
  await expect.poll(async () => (await elevation(a)).crop).toBe('linked');
});

test('FT-3907 サイト座標が原点から数万 m 離れたサイトでも、3D 表示のペインに点が描かれ、パノラマの表示の間も描かれる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await launch('FT-3907', true, true, [50_050, 60_060, 30]);
  await waitRenders(a, 0);
  await expect.poll(async () => litPixels(await shot(a)), { message: '原点から遠いサイトで点が出ない' }).toBeGreaterThan(200);
  await a.shot('far');
  const before = (await elevation(a)).renders;
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).kind, { message: 'パノラマの表示に入らない' }).toBe('pano');
  await waitStill(a);
  await waitRenders(a, before);
  await expect.poll(async () => litPixels(await shot(a)), { message: '原点から遠いサイトのパノラマの間に点が出ない' }).toBeGreaterThan(200);
});

test('FT-3908・FT-3911 3D 表示のペインのパノラマとロケーションマーカー、点群へ戻した後の帯の選択肢、プライマリの視点の四角錐、閉じるボタンと下の段の非表示', async () => {
  test.setTimeout(8 * 60_000);
  const a = await launch('FT-3908');
  await enterRoom(a);
  const P = 'pane-bottom-right-';
  // FT-3911: 四角錐が出て、プライマリが向きを替えると向きが替わる。
  await expect.poll(async () => (await elevation(a)).frustum !== null, { message: '視点の四角錐が出ない' }).toBe(true);
  await expect.poll(async () => cyanPixels(await shot(a)), { message: '四角錐の水色の画素が無い' }).toBeGreaterThan(20);
  const f0 = (await elevation(a)).frustum!;
  log('FT-3911 before', { cam: (await panoProbe(a)).camera });
  // プライマリの向きを替える(向きのボタンのトップで真下を向く)。
  await chooseViewOp(a.page, 'view-orient-top');
  await waitStill(a);
  log('FT-3911', { cam: (await panoProbe(a)).camera });
  // 北を見る立面では視線の向きの成分は奥行きなので、底面の 4 隅の画面の位置の変わりで見る。
  const moved = (f: NonNullable<Pane3dProbe['frustum']>): number => Math.max(...f.base.map((p, i) => Math.hypot(p.x - f0.base[i]!.x, p.y - f0.base[i]!.y)));
  await expect.poll(async () => moved((await elevation(a)).frustum!), { message: '四角錐の向きが替わらない' }).toBeGreaterThan(2);
  await a.shot('frustum');

  // FT-3908: パノラマを選ぶと写真が出て、印を押すとそのパノラマへ移り、入切で印が消える。
  await a.testId(`${P}view-kind-pano`).click();
  await expect.poll(async () => (await elevation(a)).panoId, { message: 'ペインでパノラマが開かない' }).not.toBeNull();
  await expect.poll(async () => (await elevation(a)).view.source).toBe('pano');
  await waitStill(a);
  await a.shot('pane-pano');
  const first = (await elevation(a)).panoId;
  // 撮影位置は x の向きに並ぶので、ドラッグで見回して横の撮影位置を視野に入れる(ペインのパノラマの見回し)。
  // 帯は描く面の上に重なる(2026-11-07)ので、帯の下に隠れていない(その点の要素が描く面の)印を選ぶ。
  const pb = (await a.testId('layout-pane-bottom-right').getByTestId('pane-3d-canvas').boundingBox())!;
  const clickable = async (): Promise<Pane3dProbe['markers'][number] | undefined> => {
    for (const m of (await elevation(a)).markers) {
      if (m.imageId === first) continue;
      const id = await a.page.evaluate((p) => document.elementFromPoint(p.x, p.y)?.getAttribute('data-testid') ?? null, { x: pb.x + m.x, y: pb.y + m.y });
      if (id === 'pane-3d-canvas') return m;
    }
    return undefined;
  };
  const yawStart = (await elevation(a)).camera!.yaw;
  for (let i = 0; i < 24 && (await clickable()) === undefined; i++) await dragPane(a, 'bottom-right', -80, 0);
  expect((await elevation(a)).camera!.yaw).not.toBeCloseTo(yawStart, 1);
  await expect.poll(async () => (await elevation(a)).markers.length, { message: 'ペインに印が出ない' }).toBeGreaterThan(0);
  const mk = (await clickable())!;
  log('FT-3908 marker', { first, mk, markers: (await elevation(a)).markers });
  await a.page.mouse.click(pb.x + mk.x, pb.y + mk.y);
  await expect.poll(async () => (await elevation(a)).panoId, { message: '印を押してもパノラマが替わらない' }).toBe(mk.imageId);
  await a.testId(`${P}pano-markers-toggle`).click();
  await expect.poll(async () => (await elevation(a)).view.markers).toBe(false);
  await expect.poll(async () => (await elevation(a)).markers.length).toBe(0);
  // 点群へ戻し、固定を解いて透視・ドールハウス。
  await a.testId(`${P}view-kind-cloud`).click();
  await expect.poll(async () => (await elevation(a)).panoId).toBeNull();
  // 固定・平行投影はペインの帯の「視点の操作」のパネル、ドールハウスはペインの表示設定のポップオーバー(2026-11-07)。
  await chooseViewOp(a.page, 'view-lock-side', P);
  await chooseViewOp(a.page, 'view-projection', P);
  await setDollhouse(a.page, true, P);
  await expect.poll(async () => (await elevation(a)).view).toMatchObject({ source: 'cloud', viewLock: 'none', projection: 'perspective', dollhouse: true });
  await expect.poll(async () => (await elevation(a)).camera?.orthoHeight ?? null).toBeNull();

  // FT-3911: 下の段の右を閉じると左だけ(左には閉じるボタンが無い)、トップバーで下の段を隠すと上が全高。
  await a.testId('pane-close-bottom-right').click();
  await expect.poll(async () => (await layout(a)).panes.map((p) => p.slot)).toEqual(['top-left', 'bottom-left']);
  await expect(a.testId('pane-close-bottom-left')).toHaveCount(0);
  await a.testId('toggle-bottom-pane').click();
  await expect.poll(async () => (await layout(a)).panes.map((p) => p.slot)).toEqual(['top-left']);
  // 段を隠した直後は再配置が 1 フレーム遅れることがあるので、上のペインがホストの全高になるまで待つ。
  await expect.poll(async () => {
    const top = pane(await layout(a), 'top-left')!;
    const host = (await a.page.locator('sv-viewport').boundingBox())!;
    return Math.abs(top.height - host.height);
  }, { message: '上の段が全高にならない' }).toBeLessThanOrEqual(2);
});

test('FT-3909・FT-3912 2D マップの入れ替えと、下の段の非表示・3D 表示の選択肢が開き直しても残り、トップバーの左右のパネルの入切', async () => {
  test.setTimeout(8 * 60_000);
  const a = await launch('FT-3909');
  // FT-3909: 下の右で 2D マップを選ぶと前の 2D マップ(下の左)が既定の 3D 表示になる。下の左をパノラマにする。
  await menu(a, 'bottom-right', 'pane-menu-kind-map');
  await expect.poll(async () => pane(await layout(a), 'bottom-right')?.kind).toBe('map');
  expect(pane(await layout(a), 'bottom-left')!.kind).toBe('view3d');
  expect((await elevation(a, 'bottom-left')).view.source).toBe('cloud');
  await a.testId('pane-bottom-left-view-kind-pano').click();
  await expect.poll(async () => (await elevation(a, 'bottom-left')).view.source).toBe('pano');
  // FT-3912: 下の段を隠す → 開き直す → 出すと同じ。
  const saved = (await layout(a)).layout as { bottom: unknown };
  await expect(a.testId('toggle-bottom-pane')).toHaveAttribute('aria-pressed', 'true');
  await a.testId('toggle-bottom-pane').click();
  await expect(a.testId('toggle-bottom-pane')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await layout(a)).panes.map((p) => p.slot)).toEqual(['top-left']);
  await a.close();
  await launch('FT-3909', false, false);
  await expect.poll(async () => (await layout(a)).panes.map((p) => p.slot)).toEqual(['top-left']);
  await a.testId('toggle-bottom-pane').click();
  await expect.poll(async () => (await layout(a)).panes.map((p) => `${p.slot}:${p.kind}`)).toEqual(['top-left:view3d', 'bottom-left:view3d', 'bottom-right:map']);
  const back = (await layout(a)).layout as { bottom: { left: { view: { source: string } } } };
  expect(back.bottom).toEqual(saved.bottom);
  expect(back.bottom.left.view.source).toBe('pano');
  // トップバーの左右のパネルの入切。
  for (const [btn, panel] of [['toggle-left-panel', 'left-panel'], ['toggle-right-panel', 'right-panel']] as const) {
    await expect(a.testId(btn)).toHaveAttribute('aria-pressed', 'true');
    await a.testId(btn).click();
    await expect(a.testId(btn)).toHaveAttribute('aria-pressed', 'false');
    await expect(a.testId(panel)).toHaveCount(0);
    await a.testId(btn).click();
    await expect(a.testId(panel)).toHaveCount(1);
  }
});
