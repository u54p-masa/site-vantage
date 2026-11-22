// 作成・編集中のスペースクリアを 2D フロアマップで描いて編集する(機能試験仕様 test-functional/hide-volume-6.yml の FT-4895〜FT-4897。共通の手順は §2.20)。
// 偽 IVION の地図棟(カラーの地図とパノラマのある棟)で、手順 HA で矩形を置き、地図の口 F の drawn.hide(口 MH)の px で操作する。地図の回転は 0(サイトの +x が右、+y が上)。
import { expect, test } from '@playwright/test';
import type { FloorMapProbe } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { JA_ENV } from './support/ft.ts';
import { R, afterOpen, log, mode, mustSession, op, pressN, rawSession, stepHA, viewOf } from './support/hide-volume.ts';

type MapHide = NonNullable<NonNullable<FloorMapProbe['drawn']>['hide']>;
type Px = { x: number; y: number };

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

/** 手順 HR の地図棟版: 地図が描けるまで待ってから区画を開き、上からの向きにする。 */
async function setup(caseId: string): Promise<AppHandle> {
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV } });
  const { rmSync } = await import('node:fs');
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => {
    const m = await mapProbe(a);
    return m != null && m.open && (m.drawn?.maps ?? 0) + (m.drawn?.tiles ?? 0) >= 1;
  }).toBe(true);
  await afterOpen(a);
  return a;
}

const mapProbe = (a: AppHandle): Promise<FloorMapProbe | null> => a.page.evaluate(`${R}.floorMap()`) as Promise<FloorMapProbe | null>;
async function mapHide(a: AppHandle): Promise<MapHide | null> {
  return (await mapProbe(a))?.drawn?.hide ?? null;
}
async function mustMapHide(a: AppHandle): Promise<MapHide> {
  await expect.poll(async () => (await mapHide(a)) !== null).toBe(true);
  return (await mapHide(a))!;
}
/** 地図の 1 px の m(見え方の高さ ÷ canvas の高さ)。 */
async function mpp(a: AppHandle): Promise<number> {
  const d = (await mapProbe(a))!.drawn!;
  return d.view!.height / d.size[1];
}
async function canvasBox(a: AppHandle): Promise<{ x: number; y: number }> {
  const r = (await a.testId('floor-map-canvas').boundingBox())!;
  return { x: r.x, y: r.y };
}
/** 地図の canvas の px で押してドラッグする(beforeUp は離す前に呼ぶ)。 */
async function mapDrag(a: AppHandle, from: Px, to: Px, o: { steps?: number; beforeUp?: () => Promise<void> } = {}): Promise<void> {
  const b = await canvasBox(a);
  const steps = o.steps ?? 10;
  await a.page.mouse.move(b.x + from.x, b.y + from.y);
  await a.page.mouse.down();
  for (let i = 1; i <= steps; i++) await a.page.mouse.move(b.x + from.x + ((to.x - from.x) * i) / steps, b.y + from.y + ((to.y - from.y) * i) / steps);
  await a.page.waitForTimeout(200);
  if (o.beforeUp !== undefined) await o.beforeUp();
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
}
const centroid = (pts: readonly (readonly number[])[]): Px => ({ x: pts.reduce((s, p) => s + p[0]!, 0) / pts.length, y: pts.reduce((s, p) => s + p[1]!, 0) / pts.length });
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const angDiff = (a: number, b: number): number => Math.abs((((a - b) % 360) + 540) % 360 - 180);

test('FT-4895 矩形の形状編集では地図に水色の輪郭・4 隅・回転の取っ手が出て、隅のドラッグで向かいを固定して変形し、内側で動き、取っ手で鉛直の軸のまわりに回り、Esc でドラッグ前に戻る', async () => {
  test.setTimeout(8 * 60_000);
  const a = await setup('FT-4895');
  await stepHA(a, [56, 64, 0]);
  const h0 = await mustMapHide(a);
  const k = await mpp(a);
  const c = (i: number): Px => {
    const h = h0.handles.find((x) => x.kind === 'corner' && x.index === i)!;
    return { x: h.x, y: h.y };
  };
  const top = { x: (c(2).x + c(3).x) / 2, y: (c(2).y + c(3).y) / 2 };
  const gripDist = Math.hypot(h0.rotate!.x - h0.rotate!.base[0], h0.rotate!.y - h0.rotate!.base[1]);
  await a.testId('floor-map').screenshot({ path: `${a.shotDir}/map-rect.png` });
  // 1. 隅 2 を右上へ 20 px
  const s0 = await mustSession(a);
  await mapDrag(a, c(2), { x: c(2).x + 20, y: c(2).y - 20 }, {
    beforeUp: async () => {
      expect.soft((await mapHide(a))?.drag).toBe('corner');
    },
  });
  const s1 = await mustSession(a);
  // 2. 内側を右へ 30 px
  const r1 = (await rawSession(a))!;
  const mid = centroid((await mustMapHide(a)).outline);
  await mapDrag(a, mid, { x: mid.x + 30, y: mid.y });
  const s2 = await mustSession(a);
  const r2 = (await rawSession(a))!;
  // 3. 回転の取っ手を箱の中心の真右へ(画面で時計回り 90° = サイトで −90°)
  const h3 = await mustMapHide(a);
  const ctr = centroid(h3.outline);
  const rr = Math.hypot(h3.rotate!.x - ctr.x, h3.rotate!.y - ctr.y);
  await mapDrag(a, { x: h3.rotate!.x, y: h3.rotate!.y }, { x: ctr.x + rr, y: ctr.y }, { steps: 1 });
  const s3 = await mustSession(a);
  // 4. 隅のドラッグの途中で Esc
  const h4 = await mustMapHide(a);
  const c0 = h4.handles.find((x) => x.kind === 'corner' && x.index === 0)!;
  let mid4: unknown = null;
  await mapDrag(a, c0, { x: c0.x - 25, y: c0.y + 10 }, {
    beforeUp: async () => {
      mid4 = (await mustSession(a)).vertices;
      await a.page.keyboard.press('Escape');
      await a.page.waitForTimeout(200);
    },
  });
  const s4 = await mustSession(a);
  await a.testId('floor-map').screenshot({ path: `${a.shotDir}/map-rect-after.png` });
  log('FT-4895', { h0, k, gripDist, s0: s0.vertices, s1: s1.vertices, s2: s2.origin, s3: s3.orientationDeg, mid4, s4: s4.vertices });
  expect.soft(h0.level).toBe(true);
  expect.soft(h0.outline).toHaveLength(4);
  expect.soft(h0.handles.map((x) => x.kind)).toEqual(['corner', 'corner', 'corner', 'corner']);
  expect.soft(near(h0.rotate!.base[0], top.x, 1) && near(h0.rotate!.base[1], top.y, 1)).toBe(true);
  expect.soft(near(gripDist, 30, 1)).toBe(true);
  expect.soft(h0.drag).toBeNull();
  // 隅 2 は (+20 px, +20 px) × m/px だけ動き、向かいの隅 0 は動かない(地図の回転 0、向き 0 で局所とサイトの向きが同じ)
  const v0 = s0.vertices;
  const v1 = s1.vertices;
  expect.soft(near(v1[0]![0]!, v0[0]![0]!, 0.002) && near(v1[0]![1]!, v0[0]![1]!, 0.002)).toBe(true);
  expect.soft(near(v1[2]![0]! - v0[2]![0]!, 20 * k, 2 * k)).toBe(true);
  expect.soft(near(v1[2]![1]! - v0[2]![1]!, 20 * k, 2 * k)).toBe(true);
  expect.soft(s1.bottom === s0.bottom && s1.top === s0.top).toBe(true);
  // 内側は基準の点だけを +x へ 30 px 分動かし、形・高さは変えない
  expect.soft(near(s2.origin![0]! - s1.origin![0]!, 30 * k, 2 * k)).toBe(true);
  expect.soft(near(s2.origin![1]!, s1.origin![1]!, 0.002)).toBe(true);
  expect.soft(s2.origin![2]).toBe(s1.origin![2]);
  expect.soft(JSON.stringify(r2.vertices)).toBe(JSON.stringify(r1.vertices));
  // 回転は Z の角だけ約 −90°、X・Y の角は 0
  expect.soft(angDiff(s3.orientationDeg![2]!, -90)).toBeLessThanOrEqual(2);
  expect.soft([s3.orientationDeg![0], s3.orientationDeg![1]]).toEqual([0, 0]);
  // Esc でドラッグの前に戻る(途中は変わっていた)
  expect.soft(JSON.stringify(mid4)).not.toBe(JSON.stringify(s3.vertices));
  expect.soft(JSON.stringify(s4.vertices)).toBe(JSON.stringify(s3.vertices));
});

test('FT-4896 多角形では地図に頂点と中点が出て、中点のドラッグで頂点を足して選び、3D 表示と同じ選択になり、移動のモードではハンドルが消えてギズモが出て、ギズモの外の地図の操作は地図のまま', async () => {
  test.setTimeout(8 * 60_000);
  const a = await setup('FT-4896');
  await stepHA(a, [56, 64, 0]);
  await op(a, 'hide-volume-convert-polygon').click();
  await expect.poll(async () => (await rawSession(a))?.shape ?? null).toBe('polygon');
  const h0 = await mustMapHide(a);
  const m0 = h0.handles.find((x) => x.kind === 'mid' && x.index === 0)!;
  const ctr = centroid(h0.outline);
  const out = { x: m0.x + (m0.x - ctr.x) * 0.3, y: m0.y + (m0.y - ctr.y) * 0.3 };
  await mapDrag(a, m0, out);
  const s1 = await mustSession(a);
  const h1 = await mustMapHide(a);
  await a.testId('floor-map').screenshot({ path: `${a.shotDir}/map-polygon.png` });
  // 移動のモード
  await mode(a, 'move');
  const h2 = await mustMapHide(a);
  const view0 = (await mapProbe(a))!.drawn!.view;
  const g2 = ((await mapProbe(a))!.drawn!.gizmos ?? []).filter((g) => g.target === 'hide');
  // ギズモの外(原点の左下。矢印は右と上、円弧は右上にある。機能設計 §71.5)を押す
  const c2 = g2.length === 1 ? { x: g2[0]!.origin[0] - 25, y: g2[0]!.origin[1] + 25 } : centroid(h2.outline);
  await mapDrag(a, c2, { x: c2.x + 40, y: c2.y });
  const s3 = await mustSession(a);
  const view3 = (await mapProbe(a))!.drawn!.view;
  log('FT-4896', { h0: h0.handles.length, s1: { n: s1.vertices.length, sel: s1.selected }, h1: h1.handles.filter((x) => x.selected), h2, g2, view0, view3 });
  expect.soft(h0.handles.filter((x) => x.kind === 'vertex')).toHaveLength(4);
  expect.soft(h0.handles.filter((x) => x.kind === 'mid')).toHaveLength(4);
  expect.soft(s1.vertices).toHaveLength(5);
  expect.soft(s1.selected).toBe(1);
  expect.soft(h1.handles.filter((x) => x.selected).map((x) => [x.kind, x.index])).toEqual([['vertex', 1]]);
  expect.soft(h1.handles.filter((x) => x.kind === 'vertex')).toHaveLength(5);
  expect.soft(h2.handles).toEqual([]);
  expect.soft(h2.rotate).toBeNull();
  expect.soft(h2.outline).toHaveLength(5);
  expect.soft(g2.map((g) => g.parts.map((q) => q.part))).toEqual([['x', 'y', 'rz']]);
  expect.soft(JSON.stringify(s3.origin)).toBe(JSON.stringify(s1.origin));
  expect.soft(JSON.stringify(view3)).not.toBe(JSON.stringify(view0));
});

test('FT-4897 X の軸のまわりに 90° 立てた立体は地図に輪郭(2 m × 1 m の帯)と回転の取っ手だけが出て、内側のドラッグで水平に動き、内側を動かさずに押して離すと地図の通常のクリックになる', async () => {
  test.setTimeout(8 * 60_000);
  const a = await setup('FT-4897');
  await stepHA(a, [56, 64, 0]);
  await mode(a, 'rotate');
  await pressN(a, 'hide-volume-rotate-x-plus', 6);
  await mode(a, 'shape');
  const h0 = await mustMapHide(a);
  const k = await mpp(a);
  const xs = h0.outline.map((p) => p[0]!);
  const ys = h0.outline.map((p) => p[1]!);
  const band = [(Math.max(...xs) - Math.min(...xs)) * k, (Math.max(...ys) - Math.min(...ys)) * k];
  await a.testId('floor-map').screenshot({ path: `${a.shotDir}/map-outline.png` });
  const s0 = await mustSession(a);
  const ctr = centroid(h0.outline);
  await mapDrag(a, ctr, { x: ctr.x, y: ctr.y - 30 });
  const s1 = await mustSession(a);
  // 内側をそのまま押して離す(点群の表示では視点がその位置へ移る)
  const v0 = await viewOf(a);
  const h1 = await mustMapHide(a);
  const c1 = centroid(h1.outline);
  const b = await canvasBox(a);
  await a.page.mouse.click(b.x + c1.x, b.y + c1.y);
  await a.page.waitForTimeout(1500);
  const v1 = await viewOf(a);
  const s2 = await mustSession(a);
  const r2 = (await rawSession(a))!;
  log('FT-4897', { h0, band, s0: s0.origin, s1: s1.origin, v0, v1 });
  expect.soft(h0.level).toBe(false);
  expect.soft(h0.handles).toEqual([]);
  expect.soft(h0.rotate).not.toBeNull();
  expect.soft(near(band[0]!, 2, 0.05)).toBe(true);
  expect.soft(near(band[1]!, 1, 0.05)).toBe(true);
  expect.soft(near(s1.origin![1]! - s0.origin![1]!, 30 * k, 2 * k)).toBe(true);
  expect.soft(near(s1.origin![0]!, s0.origin![0]!, 0.002)).toBe(true);
  expect.soft(JSON.stringify(s1.orientationDeg)).toBe(JSON.stringify(s0.orientationDeg));
  expect.soft(JSON.stringify(v1?.position)).not.toBe(JSON.stringify(v0?.position));
  expect.soft(JSON.stringify(s2.origin)).toBe(JSON.stringify(s1.origin));
});
