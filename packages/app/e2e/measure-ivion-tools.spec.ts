// 計測の種類とキー操作を IVION にそろえたことの機能試験(機能設計 §12.4・§12.5・§12.7・§12.8、試験仕様 test-functional/measure-ivion-tools.yml の FT-4935〜FT-4940)。
// 偽 IVION の計測の棟(既知の 5 点 A〜E)で、点の位置は見本 e2e/measure.spec.ts と同じく口 measurePick で画面を走査して決め、値は口 measure() で数値として読む。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { MEASURE_POINTS, MEASURE_SHIFT } from './fake-ivion/catalog.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';

type Vec3 = readonly [number, number, number];
type PointName = keyof typeof MEASURE_POINTS;

const TOLERANCE = 1e-3;

interface ProbeItem {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly points: readonly Vec3[];
  readonly value: Record<string, unknown>;
}

interface ProbeState {
  readonly items: ProbeItem[];
  readonly selectedId: string | null;
  readonly tool: { readonly mode: string; readonly kind: string | null; readonly placing: readonly Vec3[] | null };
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
const dist = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

async function measureState(a: AppHandle): Promise<ProbeState> {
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

/** Measure 棟を開いて計測の区画を出し、既知の点の px を返す。 */
async function open(caseId: string): Promise<{ a: AppHandle; at: Record<PointName, { x: number; y: number }> }> {
  const a = await launchApp({ caseId });
  app = a;
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite('Measure 棟');
  await a.waitSettled();
  await a.openSection('measure');
  await expect(a.testId('measure-panel')).toBeVisible();
  return { a, at: await locate(a) };
}

async function clickPoint(a: AppHandle, at: Record<PointName, { x: number; y: number }>, name: PointName): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + at[name].x, box.y + at[name].y);
  await a.page.mouse.click(box.x + at[name].x, box.y + at[name].y);
}

async function pickTool(a: AppHandle, kind: string): Promise<void> {
  await a.testId(`measure-kind-${kind}`).click();
  await expect.poll(async () => (await measureState(a)).tool.kind).toBe(kind);
}

/** 3D 表示の上にカーソルを置いてキーを押す(フォーカスを本文に置く)。 */
async function pressInView(a: AppHandle, key: string): Promise<void> {
  await a.page.keyboard.press(key);
}

const last = (s: ProbeState): ProbeItem => s.items[s.items.length - 1]!;

test('FT-4935 種類のボタンは IVION の 13 種と独自の 4 種に分かれ、数字のキーで種類を選べ、入力欄では選ばない', async () => {
  const { a } = await open('ft-4935');
  await expect(a.testId('measure-kinds-ivion').locator('button')).toHaveCount(13);
  await expect(a.testId('measure-kinds-own').locator('button')).toHaveCount(4);
  await expect(a.testId('measure-kind-distanceFree')).toHaveAttribute('title', '距離(自由)(1)');
  await expect(a.testId('measure-kind-circle')).toHaveAttribute('title', '3 点の円');
  await a.testId('view-canvas').click({ position: { x: 4, y: 4 } });
  const seen: (string | null)[] = [];
  for (const key of ['1', '1', '1', '1', 'Shift+3', 'Alt+4', '2', '2', '4', '5', '6']) {
    await pressInView(a, key);
    await expect.poll(async () => (await measureState(a)).tool.kind).not.toBe(seen.at(-1) ?? null);
    seen.push((await measureState(a)).tool.kind);
  }
  expect(seen).toEqual(['distanceFree', 'distanceHorizontal', 'distanceVertical', 'distanceFree', 'rectangleHorizontal', 'circleVertical', 'areaFree', 'areaHorizontal', 'orthogonal', 'point', 'polyline']);
  await expect(a.testId('measure-kind-polyline')).toHaveAttribute('aria-pressed', 'true');
  await expect(a.testId('measure-guide')).toContainText('ポリライン');
  // 選択欄にフォーカスがある間は数字を種類にしない。
  await pressInView(a, 'Escape');
  await expect.poll(async () => (await measureState(a)).tool.kind).toBeNull();
  await a.testId('measure-digits-length').focus();
  await a.page.keyboard.press('5');
  await a.page.waitForTimeout(300);
  expect((await measureState(a)).tool.kind).toBeNull();
  await a.testId('measure-digits-length').blur();
  await a.page.keyboard.press('5');
  await expect.poll(async () => (await measureState(a)).tool.kind).toBe('point');
  await a.shot('kinds');
});

test('FT-4936 2 点の距離は 2 回目のクリックで終わり、Escape の 1 回で置いている計測をやめて道具も外す', async () => {
  const { a, at } = await open('ft-4936');
  await pickTool(a, 'distanceFree');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'B');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(1);
  let s = await measureState(a);
  expect(s.items[0]!.kind).toBe('distanceFree');
  expect(Math.abs((s.items[0]!.value['total'] as number) - 10)).toBeLessThan(TOLERANCE);
  expect(s.tool).toMatchObject({ mode: 'armed', kind: 'distanceFree' });
  await expect(a.testId('measure-value').first()).toHaveText('10.000 m');
  // 1 点を置いて Escape: 計測は増えず、道具も外れる。
  await clickPoint(a, at, 'C');
  await expect.poll(async () => (await measureState(a)).tool.mode).toBe('placing');
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await measureState(a)).tool.mode).toBe('idle');
  s = await measureState(a);
  expect(s.tool.kind).toBeNull();
  expect(s.items).toHaveLength(1);
  await expect(a.testId('measure-kind-distanceFree')).toHaveAttribute('aria-pressed', 'false');
});

test('FT-4937 水平・鉛直の距離は 2 点目を 1 点目の面・線へ寄せて置き、寄せる間は青の点線を出す', async () => {
  const { a, at } = await open('ft-4937');
  await pickTool(a, 'distanceHorizontal');
  await clickPoint(a, at, 'A');
  // E の上にカーソルを置くと、E から寄せた先への青の点線が出る(E は A より 5 m 高い)。
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + at.E.x, box.y + at.E.y);
  await expect(a.page.locator('.measure-svg .m-line.guide')).not.toHaveCount(0);
  await a.shot('guide');
  await clickPoint(a, at, 'E');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(1);
  let m = last(await measureState(a));
  const A = site('A');
  const E = site('E');
  expect(dist(m.points[1]!, [E[0], E[1], A[2]])).toBeLessThan(1e-6);
  expect(Math.abs((m.value['total'] as number) - Math.hypot(5, 4))).toBeLessThan(TOLERANCE);
  await expect(a.page.locator('.measure-svg .m-line.guide')).toHaveCount(0);
  await pickTool(a, 'distanceVertical');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'E');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(2);
  m = last(await measureState(a));
  expect(dist(m.points[1]!, [A[0], A[1], E[2]])).toBeLessThan(1e-6);
  expect(Math.abs((m.value['total'] as number) - 5)).toBeLessThan(TOLERANCE);
});

test('FT-4938 多角形は始点のクリックで閉じ、Backspace で最後の点を取り消せる', async () => {
  const { a, at } = await open('ft-4938');
  await pickTool(a, 'areaFree');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'B');
  await clickPoint(a, at, 'D');
  await a.page.keyboard.press('Backspace');
  await expect.poll(async () => (await measureState(a)).tool.placing?.length ?? 0).toBe(2);
  await clickPoint(a, at, 'C');
  await clickPoint(a, at, 'A');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(1);
  const m = last(await measureState(a));
  expect(m.kind).toBe('areaFree');
  expect(m.points).toHaveLength(3);
  expect(Math.abs((m.value['area'] as number) - 40)).toBeLessThan(TOLERANCE);
  expect((await measureState(a)).tool).toMatchObject({ mode: 'armed', kind: 'areaFree' });
});

test('FT-4939 矩形は 2 点の辺と 3 点目の向かいの辺で、円は中心と円周の 1 点で測る', async () => {
  const { a, at } = await open('ft-4939');
  await pickTool(a, 'rectangleHorizontal');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'B');
  // 2 点の後は候補で決まる矩形の仮の線が出る。
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + at.E.x, box.y + at.E.y);
  await expect(a.page.locator('.measure-svg .m-line.dash')).not.toHaveCount(0);
  await clickPoint(a, at, 'E');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(1);
  let m = last(await measureState(a));
  expect(m.kind).toBe('rectangleHorizontal');
  expect(Math.abs((m.value['area'] as number) - 40)).toBeLessThan(TOLERANCE);
  expect(Math.abs((m.value['width'] as number) - 10)).toBeLessThan(TOLERANCE);
  expect(Math.abs((m.value['depth'] as number) - 4)).toBeLessThan(TOLERANCE);
  await pickTool(a, 'circleHorizontal');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'B');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(2);
  m = last(await measureState(a));
  expect(Math.abs((m.value['radius'] as number) - 10)).toBeLessThan(TOLERANCE);
  expect(Math.abs((m.value['area'] as number) - 100 * Math.PI)).toBeLessThan(TOLERANCE);
  await pickTool(a, 'circleVertical');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'E');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(3);
  m = last(await measureState(a));
  expect(Math.abs((m.value['radius'] as number) - Math.hypot(5, 4, 5))).toBeLessThan(TOLERANCE);
  await a.shot('rect-circle');
});

test('FT-4940 前の版で保存した距離・高さ・面積は、開くとポリライン・直交・多角形(自由)として出る', async () => {
  const { a, at } = await open('ft-4940');
  await pickTool(a, 'polyline');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'B');
  await a.page.keyboard.press('Enter');
  await pickTool(a, 'orthogonal');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'E');
  await pickTool(a, 'areaFree');
  for (const n of ['A', 'B', 'C'] as const) await clickPoint(a, at, n);
  await a.page.keyboard.press('Enter');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(3);
  const before = (await measureState(a)).items;
  const settings = JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')) as { instances: { id: string }[] };
  const file = join(a.userData, 'measurements', settings.instances[0]!.id, '109.json');
  await a.close();
  // 前の版の種類のキーへ書き換える。
  const saved = JSON.parse(readFileSync(file, 'utf8')) as { measurements: { kind: string }[] };
  const legacy: Record<string, string> = { polyline: 'distance', orthogonal: 'height', areaFree: 'area' };
  for (const m of saved.measurements) m.kind = legacy[m.kind]!;
  writeFileSync(file, JSON.stringify(saved));
  await a.launch();
  await a.selectInstance('inst1');
  if ((await a.testId('site-list').count()) === 0) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await a.openSite('Measure 棟');
  await a.waitSettled();
  await a.openSection('measure');
  await expect(a.testId('measure-row')).toHaveCount(3);
  const after = (await measureState(a)).items;
  expect(after.map((i) => i.kind)).toEqual(['polyline', 'orthogonal', 'areaFree']);
  expect(after.map((i) => i.name)).toEqual(before.map((i) => i.name));
  for (let i = 0; i < 3; i++) expect(after[i]!.value).toEqual(before[i]!.value);
});
