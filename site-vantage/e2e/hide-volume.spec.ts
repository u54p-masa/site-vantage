// スペースクリアの見本(機能設計 §62、試験仕様 test-functional/hide-volume.yml の FT-4400〜FT-4406)。偽 IVION の Alpha 現場(赤の D1 が x 0〜16、緑の D2 が x 40〜56)で、
// 平面図で緑を囲む多角形を描いて保存すると緑が描かれず(読み込んだ点の数は同じ)、入切で戻り、再起動の後も残ることを見る。
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, HideOutlineProbe, HideVolumeProbe, PickProbe } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, launchApp } from './support/app.ts';
import { JA_ENV, waitStill } from './support/ft.ts';
import { GREEN, RED, colorPixels } from './support/pixels.ts';

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

/** Alpha 現場の偽 IVION(地図棟の試験は自分で立てる)。 */
async function startAlpha(): Promise<FakeIvion> {
  fake = await FakeIvion.start();
  return fake;
}

/** 既定の名前(試験の起動は OS の言語なので ja / en のどちらか)。 */
const NAME1 = /^(スペースクリア|Clear Space) 1$/;

const GREEN_BOX: readonly (readonly [number, number])[] = [
  [36, -4],
  [60, -4],
  [60, 20],
  [36, 20],
];

/** 平面図のサイト座標の点をクリックする(体積の計測と同じ試験の口で画面の位置へ写す)。 */
async function clickSite(a: AppHandle, p: readonly [number, number]): Promise<void> {
  const at = await a.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: { planToScreen(x: number, y: number): [number, number] | null } }).__siteVantageTestRenderer.planToScreen(x, y), p);
  expect(at).not.toBeNull();
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + at![0], box.y + at![1]);
  // 続けてのクリックをダブルクリックと見なさない(plan-input.ts の DOUBLE_CLICK_MS)。
  await a.page.waitForTimeout(550);
}

/** 緑と赤の画素の数。 */
async function colors(a: AppHandle): Promise<{ green: number; red: number }> {
  await a.waitSettled();
  const { image, exclude } = await a.canvasShot();
  return { green: colorPixels(image, GREEN, exclude).count, red: colorPixels(image, RED, exclude).count };
}

function savedVolumes(a: AppHandle): { vertices: [number, number][]; enabled: boolean; name: string }[] {
  const s = JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')) as { hideVolumes: { volumes: { vertices: [number, number][]; enabled: boolean; name: string }[] }[] };
  return s.hideVolumes.flatMap((r) => r.volumes);
}

async function reopen(a: AppHandle): Promise<void> {
  await a.close();
  await a.launch();
  await a.selectInstance('inst1');
  await expect(a.testId('site-list').or(a.testId('login-start'))).toBeVisible();
  if ((await a.testId('login-start').count()) > 0) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake!.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  await a.openSection('hideVolume');
}

test('スペースクリア(見本) 緑を囲む立体で緑が描かれず、入切で戻り、再起動の後も残る', async () => {
  await startAlpha();
  app = await launchApp({ caseId: 'hide-volume' });
  await app.loginWithMandate(fake!, fake!.F1, 'inst1');
  await app.openSection('hideVolume');
  await expect(app.testId('hide-volume-new-polygon')).toBeDisabled();
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const points = await app.drawnPoints();
  const before = await colors(app);
  expect(before.green).toBeGreaterThan(0);
  expect(before.red).toBeGreaterThan(0);

  // FT-4400: 平面図で緑を囲んで保存する。
  await expect(app.testId('hide-volume-empty')).toBeVisible();
  await app.testId('hide-volume-new-polygon').click();
  await expect(app.testId('hide-volume-draft')).toBeVisible();
  await app.testId('view-fit').click();
  const canvas = (await app.testId('view-canvas').boundingBox())!;
  await app.page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await app.page.mouse.wheel(0, 400);
  for (const p of GREEN_BOX) await clickSite(app, p);
  await clickSite(app, GREEN_BOX[0]!);
  await expect(app.testId('hide-volume-draft-vertices')).toContainText('4');
  await expect(app.testId('hide-volume-draft-name')).toHaveValue(NAME1);
  expect(Number(await app.testId('hide-volume-bottom').inputValue())).toBeCloseTo(0, 1);
  expect(Number(await app.testId('hide-volume-top').inputValue())).toBeCloseTo(16, 1);
  await app.shot('draft');
  await app.testId('hide-volume-save').click();
  await expect(app.testId('hide-volume-row')).toHaveCount(1);
  await expect(app.testId('hide-volume-name')).toHaveText(NAME1);
  const hidden = await colors(app);
  expect(hidden.green).toBe(0);
  expect(hidden.red).toBeGreaterThan(0);
  expect(await app.drawnPoints()).toBe(points);
  await app.shot('hidden');

  // FT-4401: 行の除去のボタンと、すべて選択の後の「選択した除去を OFF / ON」。
  await app.testId('hide-volume-toggle').click();
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'false');
  expect((await colors(app)).green).toBeGreaterThan(0);
  await app.testId('hide-volume-toggle').click();
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'true');
  expect((await colors(app)).green).toBe(0);
  await app.testId('hide-volume-select-all').click();
  await app.testId('hide-volume-unhide-selected').click();
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'false');
  expect((await colors(app)).green).toBeGreaterThan(0);
  await app.testId('hide-volume-hide-selected').click();
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'true');
  expect((await colors(app)).green).toBe(0);

  // FT-4402: 再起動の後も同じ立体が入りで戻る。
  await reopen(app);
  await expect(app.testId('hide-volume-row')).toHaveCount(1);
  await expect(app.testId('hide-volume-name')).toHaveText(NAME1);
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'true');
  const restored = await colors(app);
  expect(restored.green).toBe(0);
  expect(restored.red).toBeGreaterThan(0);
  const saved = savedVolumes(app);
  expect(saved).toHaveLength(1);
  expect(saved[0]!.enabled).toBe(true);
  saved[0]!.vertices.forEach((v, i) => {
    expect(Math.abs(v[0] - GREEN_BOX[i]![0])).toBeLessThan(0.5);
    expect(Math.abs(v[1] - GREEN_BOX[i]![1])).toBeLessThan(0.5);
  });

  // FT-4405: 直している間は中の点が見え、やめると戻り、削除で行が消えて点が戻る。
  await app.testId('hide-volume-edit').click();
  await expect(app.testId('hide-volume-draft')).toBeVisible();
  // 平面図でサイトの全体を収めて見る(直している立体は除去から外れる)。下書きの薄い塗りが重なるので、緑みの強い画素で数える。
  await app.testId('view-fit').click();
  await app.waitSettled();
  const editing = await app.canvasShot();
  let greenish = 0;
  for (let i = 0; i < editing.image.rgb.length; i += 3) if (editing.image.rgb[i + 1]! > 150 && editing.image.rgb[i]! < 120 && editing.image.rgb[i + 2]! < 120) greenish++;
  expect(greenish).toBeGreaterThan(0);
  await app.shot('editing');
  await app.testId('hide-volume-cancel').click();
  await expect(app.testId('hide-volume-row')).toHaveCount(1);
  expect((await colors(app)).green).toBe(0);
  await app.testId('hide-volume-row-check').check();
  await app.testId('hide-volume-delete-selected').click();
  await app.testId('dialog-confirm').click();
  await expect(app.testId('hide-volume-row')).toHaveCount(0);
  await expect(app.testId('hide-volume-empty')).toBeVisible();
  expect((await colors(app)).green).toBeGreaterThan(0);
  expect(await app.findLeaks(fake!.secrets())).toEqual([]);
});

test('スペースクリア(見本) 矩形を置くと 4 頂点の閉じた形が出て、上面が底面以下なら保存できない', async () => {
  await startAlpha();
  app = await launchApp({ caseId: 'hide-volume-rect' });
  await app.loginWithMandate(fake!, fake!.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openSection('hideVolume');
  await app.testId('hide-volume-new-rect').click();
  await expect(app.testId('hide-volume-draft-vertices')).toContainText('4');
  await expect(app.testId('hide-volume-save')).toBeEnabled();
  const bottom = await app.testId('hide-volume-bottom').inputValue();
  await app.testId('hide-volume-top').fill(bottom);
  await expect(app.testId('hide-volume-save')).toBeDisabled();
  await expect(app.testId('hide-volume-height-invalid')).toBeVisible();
  await app.testId('hide-volume-top').fill('3');
  await app.testId('hide-volume-save').click();
  await expect(app.testId('hide-volume-row')).toHaveCount(1);
  await expect(app.testId('hide-volume-row')).toContainText('4');
});

// ---- 地図棟(2D フロアマップを持つ偽のサイト。pano-map-site.ts。FT-4404・FT-4406)----
// 部屋はサイト座標の x 50〜62・y 60〜68・z 0〜3(データセットを MAP_SHIFT だけ動かした位置)。−x の壁(x = 50)が緑、+x の壁(x = 62)が赤。
// 地図の位置は口 F の drawn.hides(手順 MW)、3D の枠線は口 HO(hideVolume().outlines)で読む(詳細設計 §62.14.8)。

type HideOutline = HideOutlineProbe;
type MapHide = NonNullable<FloorMapProbe['drawn']>['hides'][number];
/** レンダラの口の式(page.evaluate に渡す)。 */
const R = 'globalThis.__siteVantageTestRenderer';
const mapProbe = (a: AppHandle): Promise<FloorMapProbe | null> => a.page.evaluate(`${R}.floorMap()`) as Promise<FloorMapProbe | null>;
const outlines = async (a: AppHandle): Promise<readonly HideOutline[]> => ((await a.page.evaluate(`${R}.hideVolume()`)) as HideVolumeProbe | null)?.outlines ?? [];
const mapHides = async (a: AppHandle): Promise<readonly MapHide[]> => (await mapProbe(a))?.drawn?.hides ?? [];

/**
 * 手順 HM の頂点(緑の壁 x = 50 を囲む)。仕様の (47, 58)〜(52, 70) は view-fit の平面図(部屋に合わせ、それより引けない)では
 * x 47 と y 58・70 が中央パネルの外へ出て置けないので、同じ幅 5 m のまま画面に収まる (47.5, 59)〜(52.5, 69) にする。
 */
const HM: readonly (readonly [number, number])[] = [
  [47.5, 59],
  [52.5, 59],
  [52.5, 69],
  [47.5, 69],
];
const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);

/** 緑・赤の壁の画素(壁の色はエッジの強調で暗くなるので、色の比で数える。枠線の赤 (229, 83, 75) は R / G が 3 未満なので赤に数えない)。 */
async function wallColors(a: AppHandle): Promise<{ green: number; red: number }> {
  await a.waitSettled();
  await waitStill(a);
  const { image, exclude } = await a.canvasShot();
  let green = 0;
  let red = 0;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (exclude.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) continue;
      const i = (y * image.width + x) * 3;
      const [r, g, b] = [image.rgb[i]!, image.rgb[i + 1]!, image.rgb[i + 2]!];
      if (g > 80 && g > 2.5 * r && g > 2.5 * b) green++;
      else if (r > 80 && r > 4 * g && r > 4 * b) red++;
    }
  }
  return { green, red };
}

async function launchMapSite(caseId: string): Promise<AppHandle> {
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV } });
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => {
    const m = await mapProbe(a);
    // 地図棟の 1F はカラーの地図のタイルで描くので、グリッドマップ(maps)とタイル(tiles)のどちらかが出ればよい。
    return m != null && m.open && (m.drawn?.maps ?? 0) + (m.drawn?.tiles ?? 0) >= 1;
  }).toBe(true);
  await waitStill(a);
  return a;
}

/** 手順 HM: 平面図で緑の壁を囲んで保存する。戻りは保存前の底面・上面。 */
async function drawHm(a: AppHandle): Promise<{ bottom: number; top: number }> {
  await a.openSection('hideVolume');
  await a.testId('hide-volume-new-polygon').click();
  await expect(a.testId('hide-volume-draft')).toBeVisible();
  // FT-4400 の手順 HV と同じく、全体を収めてから少し引いて置く。
  await a.testId('view-fit').click();
  const canvas = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await a.page.mouse.wheel(0, 400);
  for (const p of HM) await clickSite(a, p);
  await a.shot('hm-draft');
  await clickSite(a, HM[0]!);
  await expect(a.testId('hide-volume-draft-vertices')).toContainText(String(HM.length));
  const bottom = Number(await a.testId('hide-volume-bottom').inputValue());
  const top = Number(await a.testId('hide-volume-top').inputValue());
  await a.testId('hide-volume-save').click();
  await expect(a.testId('hide-volume-row')).toHaveCount(1);
  await a.waitSettled();
  await waitStill(a);
  return { bottom, top };
}

/** 地図の立体(1 個目)の中心の px と、1 m あたりの px(多角形の x の幅の px ÷ 立体の x の幅 m)。 */
async function mapShape(a: AppHandle, widthM: number): Promise<{ cx: number; cy: number; pxPerM: number; hide: MapHide }> {
  let hides: readonly MapHide[] = [];
  await expect.poll(async () => (hides = await mapHides(a)).length).toBe(1);
  const h = hides[0]!;
  const xs = h.points.map((p) => p[0]);
  return { cx: xs.reduce((s, v) => s + v, 0) / xs.length, cy: h.points.reduce((s, p) => s + p[1], 0) / h.points.length, pxPerM: (Math.max(...xs) - Math.min(...xs)) / widthM, hide: h };
}

/** 地図の canvas の上で from を押し、to まで 10 回に分けて動かす。before は離す前に呼ぶ。 */
async function mapDrag(a: AppHandle, from: { x: number; y: number }, to: { x: number; y: number }, before?: () => Promise<void>): Promise<void> {
  const r = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.move(r.x + from.x, r.y + from.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(r.x + from.x + ((to.x - from.x) * i) / 10, r.y + from.y + ((to.y - from.y) * i) / 10);
  if (before !== undefined) await before();
  await a.page.mouse.up();
}

async function mapClick(a: AppHandle, x: number, y: number): Promise<void> {
  const r = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.click(r.x + x, r.y + y);
}

const verticesOf = (a: AppHandle): [number, number][] => savedVolumes(a)[0]?.vertices ?? [];
const sameXY = (got: readonly (readonly number[])[], want: readonly (readonly number[])[], dx: number, tol: number): boolean => got.length === want.length && got.every((v, i) => Math.abs(v[0]! - (want[i]![0]! + dx)) <= tol && Math.abs(v[1]! - want[i]![1]!) <= tol);

test('FT-4404 2D フロアマップに立体の断面が描かれ、内側のクリックで選ばれ、ドラッグで動かすと 3D 表示の消える範囲も動く', async () => {
  test.setTimeout(5 * 60_000);
  const a = await launchMapSite('FT-4404');
  await a.testId('view-fit').click();
  const pre = await wallColors(a);
  await a.shot('pre');
  await drawHm(a);

  // 1. 地図の立体の中心をクリックして選ぶ。
  const c1 = await wallColors(a);
  const s0 = await mapShape(a, 5);
  await mapClick(a, s0.cx, s0.cy);
  await expect(a.testId('hide-volume-row')).toHaveClass(/current/);
  await a.shot('selected');

  // 2〜3. 中心を押して +x へ 11 m 分動かし、離す前と離した後の保存を読む。
  let during: [number, number][] = [];
  await mapDrag(a, { x: s0.cx, y: s0.cy }, { x: s0.cx + 11 * s0.pxPerM, y: s0.cy }, async () => {
    during = verticesOf(a);
  });
  await expect.poll(() => sameXY(verticesOf(a), HM, 11, 0.5)).toBe(true);
  const moved = verticesOf(a);
  const c3 = await wallColors(a);
  await a.shot('moved');
  await a.testId('floor-map').screenshot({ path: join(a.shotDir, 'floor-map-moved.png') });

  // 4. 動かした先の中心を押して −x へ 5 m 分動かし、離す前に Escape を押してから離す。
  const s1 = await mapShape(a, 5);
  await mapDrag(a, { x: s1.cx, y: s1.cy }, { x: s1.cx - 5 * s1.pxPerM, y: s1.cy }, async () => {
    await a.page.keyboard.press('Escape');
  });
  await a.waitSettled();
  const escaped = verticesOf(a);
  const c4 = await wallColors(a);
  log('FT-4404', { pre, c1, during, moved, c3, escaped, c4, pxPerM: s0.pxPerM });
  expect.soft(pre.green).toBeGreaterThan(0);
  expect.soft(pre.red).toBeGreaterThan(0);
  expect.soft(c1.green).toBe(0);
  expect.soft(c1.red).toBeGreaterThan(0);
  expect.soft(sameXY(during, HM, 0, 0.01)).toBe(true);
  expect.soft(sameXY(moved, HM, 11, 0.5)).toBe(true);
  expect.soft(c3.green).toBeGreaterThan(0);
  expect.soft(c3.red).toBe(0);
  expect.soft(sameXY(escaped, moved, 0, 0.01)).toBe(true);
  expect.soft(c4.green).toBeGreaterThan(0);
  expect.soft(c4.red).toBe(0);
});

test('FT-4406 3D 表示に立体の枠線が点群の上に常時描かれ、入切と選択で色が変わり、2D フロアマップで動かすと枠線も付いて動き、削除で消える', async () => {
  test.setTimeout(5 * 60_000);
  const a = await launchMapSite('FT-4406');
  const o0 = await outlines(a);
  const { bottom, top } = await drawHm(a);
  // 地図の立体の外でパノラマの印から離れた所(サイト座標 (63, 59) 付近。立体の右下)をクリックして選択を外す。
  const s0 = await mapShape(a, 5);
  await mapClick(a, s0.cx + 13 * s0.pxPerM, s0.cy + 5 * s0.pxPerM);
  await expect(a.testId('hide-volume-row')).not.toHaveClass(/current/);
  await expect.poll(async () => (await outlines(a))[0]?.halo ?? null).toBe(false);
  const o1 = await outlines(a);
  // 3D 表示でサイトの全体を収め、枠線と奥の点群が画面に入るようにする。
  await a.testId('view-fit').click();
  await a.waitSettled();
  await waitStill(a);
  await a.shot('outline');

  // 2. 枠線の底面の辺の上の点のピックは奥の点群に当たる。
  const px = await a.page.evaluate(`${R}.project({ x: 52.5, y: 66, z: 0 })`) as { x: number; y: number } | null;
  const hit = px === null ? null : ((await a.page.evaluate(`${R}.pickAt(${px.x}, ${px.y})`)) as PickProbe | null);

  // 3. 切る。
  await a.testId('hide-volume-toggle').click();
  await expect.poll(async () => (await outlines(a))[0]?.dashed ?? null).toBe(true);
  const o3 = await outlines(a);
  await a.shot('off');

  // 4. 入れて行のダブルクリックで選ぶ。
  await a.testId('hide-volume-toggle').click();
  await a.testId('hide-volume-name').dblclick();
  await expect.poll(async () => (await outlines(a))[0]?.halo ?? null).toBe(true);
  const o4 = await outlines(a);
  await expect.poll(async () => (await mapHides(a))[0]?.selected ?? null).toBe(true);
  await a.shot('selected');

  // 5. 地図で +x へ 11 m 分動かす。
  const s1 = await mapShape(a, 5);
  await mapDrag(a, { x: s1.cx, y: s1.cy }, { x: s1.cx + 11 * s1.pxPerM, y: s1.cy });
  await expect.poll(() => sameXY(verticesOf(a), HM, 11, 0.5)).toBe(true);
  await a.waitSettled();
  const o5 = await outlines(a);
  await a.shot('moved');

  // 6. 削除する。
  await a.testId('hide-volume-row-check').check();
  await a.testId('hide-volume-delete-selected').click();
  await a.testId('dialog-confirm').click();
  await expect(a.testId('hide-volume-row')).toHaveCount(0);
  await expect.poll(async () => (await outlines(a)).length).toBe(0);
  const o6 = await outlines(a);
  log('FT-4406', { o0, bottom, top, o1, px, hit, o3, o4, o5, o6 });

  const want = [...HM.map(([x, y]) => [x, y, bottom]), ...HM.map(([x, y]) => [x, y, top])];
  const near3 = (got: readonly (readonly number[])[], dx: number, tol: number): boolean => got.length === want.length && got.every((p, i) => Math.abs(p[0]! - (want[i]![0]! + dx)) <= tol && Math.abs(p[1]! - want[i]![1]!) <= tol && Math.abs(p[2]! - want[i]![2]!) <= 0.01);
  expect.soft(o0).toHaveLength(0);
  expect.soft(o1).toHaveLength(1);
  expect.soft(o1[0]).toMatchObject({ segments: 12, color: 0xe5534b, widthPx: 2, dashed: false, halo: false });
  expect.soft(near3(o1[0]?.points ?? [], 0, 0.01)).toBe(true);
  const size = (await a.testId('view-canvas').boundingBox())!;
  expect.soft(px !== null && px.x >= 0 && px.y >= 0 && px.x <= size.width && px.y <= size.height).toBe(true);
  expect.soft(hit?.kind).toBe('cloud');
  expect.soft(o3).toHaveLength(1);
  expect.soft(o3[0]).toMatchObject({ segments: 12, color: 0xe5534b, widthPx: 1.5, dashed: true, halo: false });
  expect.soft(o4[0]).toMatchObject({ widthPx: 3, dashed: false, halo: true });
  expect.soft(o5[0]?.segments).toBe(12);
  expect.soft(near3(o5[0]?.points ?? [], 11, 0.5)).toBe(true);
  expect.soft(o6).toHaveLength(0);
});
