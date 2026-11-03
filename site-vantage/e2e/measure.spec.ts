// 計測の見本(機能設計 §12)。偽 IVION の既知の 5 点のサイトで、点を拾って距離・面積・角度・高さを測り、値が許容に収まること、保存と再起動後の復元を見る。
// 点を置く位置は試験の口(詳細設計 §13.10)のピックで画面を走査して決め、値は口の measure() で数値として読む。ケース全部の実装と結果の記録は試験実行者の担当。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { MEASURE_POINTS, MEASURE_SHIFT } from './fake-ivion/catalog.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';

type Vec3 = readonly [number, number, number];
type PointName = keyof typeof MEASURE_POINTS;

/** 長さ・面積・角度の許容(拾う点は量子化 0.001 m の点そのものなので十分に小さい)。 */
const TOLERANCE = 1e-3;

interface ProbeItem {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly points: readonly Vec3[];
  readonly value: Record<string, unknown>;
}

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ catalog: 'measure' });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

const site = (name: PointName): Vec3 => {
  const p = MEASURE_POINTS[name];
  return [p[0] + MEASURE_SHIFT[0], p[1] + MEASURE_SHIFT[1], p[2] + MEASURE_SHIFT[2]];
};

/** 口の measure() を読む。 */
async function measureState(a: AppHandle): Promise<{ items: ProbeItem[]; selectedId: string | null; tool: { mode: string; kind: string | null } }> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { measure(): unknown } }).__siteVantageTestRenderer.measure()) as never;
}

/** 既知の点ごとに、口のピックで画面を走査して当たった px の重心を求める(描く面の左上からの CSS の px)。 */
async function locate(a: AppHandle): Promise<Record<PointName, { x: number; y: number }>> {
  const targets = Object.fromEntries((Object.keys(MEASURE_POINTS) as PointName[]).map((n) => [n, site(n)]));
  const box = (await a.testId('view-canvas').boundingBox())!;
  const found = await a.page.evaluate(
    ({ targets, width, height }) => {
      const probe = (globalThis as unknown as { __siteVantageTestRenderer: { measurePick(x: number, y: number): { point: number[] } | null } }).__siteVantageTestRenderer;
      const sums: Record<string, { x: number; y: number; n: number }> = {};
      for (let y = 2; y < height; y += 2) {
        for (let x = 2; x < width; x += 2) {
          const hit = probe.measurePick(x, y);
          if (hit === null) continue;
          for (const [name, p] of Object.entries(targets)) {
            if (Math.hypot(hit.point[0]! - p[0]!, hit.point[1]! - p[1]!, hit.point[2]! - p[2]!) > 1e-6) continue;
            const s = (sums[name] ??= { x: 0, y: 0, n: 0 });
            s.x += x;
            s.y += y;
            s.n++;
          }
        }
      }
      return Object.fromEntries(Object.entries(sums).map(([k, s]) => [k, { x: s.x / s.n, y: s.y / s.n }]));
    },
    { targets, width: Math.floor(box.width), height: Math.floor(box.height) },
  );
  for (const n of Object.keys(MEASURE_POINTS)) expect(found[n], `点 ${n} が画面に見つからない`).toBeDefined();
  return found as Record<PointName, { x: number; y: number }>;
}

/** 既知の点の上をクリックする。 */
async function clickPoint(a: AppHandle, at: Record<PointName, { x: number; y: number }>, name: PointName): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + at[name].x, box.y + at[name].y);
}

/**
 * 種類のボタンを押して道具を選ぶ。終えた計測は選んだ状態になり、その点の印を押すとドラッグになって点を置けない(詳細設計 §13.9)。
 * 前の計測と点を共有するので、先に Escape で道具を外し、何も無い所のクリックで選びを解いてから選ぶ。
 */
async function pickTool(a: AppHandle, kind: string): Promise<void> {
  if ((await measureState(a)).tool.kind !== null) await a.page.keyboard.press('Escape');
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + 10, box.y + 10);
  await expect.poll(async () => (await measureState(a)).selectedId).toBeNull();
  await a.testId(`measure-kind-${kind}`).click();
  await expect.poll(async () => (await measureState(a)).tool.kind).toBe(kind);
}

async function login(a: AppHandle): Promise<void> {
  await a.testId('login-start').click();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
  fake.authorize(opened[0]!);
  await a.testId('site-list').waitFor();
}

const byKind = (items: readonly ProbeItem[], kind: string): ProbeItem => items.find((i) => i.kind === kind)!;

test('計測の見本 既知の点を拾って距離・面積・角度・高さを測り、保存して再起動後に戻る', async () => {
  app = await launchApp({ caseId: 'measure-sample' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Measure 棟');
  await app.waitSettled();
  await expect(app.testId('measure-panel')).toBeVisible();
  const at = await locate(app);

  // 距離: A → B を置いて Enter で終える。
  await pickTool(app, 'distance');
  await clickPoint(app, at, 'A');
  await clickPoint(app, at, 'B');
  await app.page.keyboard.press('Enter');
  // 面積: A → B → C → D を置いて Enter。
  await pickTool(app, 'area');
  for (const n of ['A', 'B', 'C', 'D'] as const) await clickPoint(app, at, n);
  await app.page.keyboard.press('Enter');
  // 角度: A → B → C(B の角)。3 点目で終わる。
  await pickTool(app, 'angle');
  for (const n of ['A', 'B', 'C'] as const) await clickPoint(app, at, n);
  // 高さ: A → E。
  await pickTool(app, 'height');
  await clickPoint(app, at, 'A');
  await clickPoint(app, at, 'E');
  await app.page.keyboard.press('Escape');

  await expect.poll(async () => (await measureState(app!)).items.length).toBe(4);
  const { items } = await measureState(app);
  const distance = byKind(items, 'distance');
  expect(distance.points).toEqual([site('A'), site('B')].map((p) => p.map((c) => expect.closeTo(c, 6))));
  expect(Math.abs((distance.value['total'] as number) - 10)).toBeLessThan(TOLERANCE);
  expect(Math.abs((byKind(items, 'area').value['area'] as number) - 80)).toBeLessThan(TOLERANCE);
  expect(Math.abs((byKind(items, 'angle').value['angle'] as number) - 90)).toBeLessThan(TOLERANCE);
  expect(Math.abs((byKind(items, 'height').value['dz'] as number) - 5)).toBeLessThan(TOLERANCE);
  await expect(app.testId('measure-row')).toHaveCount(4);
  await expect(app.testId('measure-value').first()).toHaveText('10.000 m');
  await expect(app.page.getByTestId('measure-label').filter({ hasText: '80.00 m²' })).toHaveCount(1);
  await app.shot('measured');

  // 保存: userData/measurements/<instanceId>/109.json に 4 件。
  const dir = join(app.userData, 'measurements');
  await expect.poll(() => existsSync(dir)).toBe(true);
  const settings = JSON.parse(readFileSync(join(app.userData, 'settings.json'), 'utf8')) as { instances: { id: string }[] };
  const file = join(dir, settings.instances[0]!.id, '109.json');
  await expect.poll(() => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { measurements: unknown[] }).measurements.length : 0)).toBe(4);

  // 再起動後の復元: 同じ user-data で起こし直し、同じサイトを開くと 4 件が同じ値で戻る。
  await app.close();
  await app.launch();
  await app.selectInstance('inst1');
  if ((await app.testId('site-list').count()) === 0) await login(app);
  await app.openSite('Measure 棟');
  await app.waitSettled();
  await expect(app.testId('measure-row')).toHaveCount(4);
  await expect.poll(async () => (await measureState(app!)).items.map((i) => i.id).sort()).toEqual(items.map((i) => i.id).sort());
  const restored = (await measureState(app)).items;
  for (const i of items) expect(restored.find((r) => r.id === i.id)!.value).toEqual(i.value);
  await app.shot('restored');
});
