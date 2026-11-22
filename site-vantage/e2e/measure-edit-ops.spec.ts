// 計測の編集と表示の操作を IVION にそろえたことの機能試験(機能設計 §12.18、試験仕様 test-functional/measure-edit-ops.yml の FT-4965〜FT-4972)。
// 偽 IVION の計測の棟(既知の 5 点 A〜E)で、点の位置は見本 e2e/measure.spec.ts と同じく口 measurePick で画面を走査して決め、値は口 measure() で数値として読む。
import { expect, test } from '@playwright/test';
import { MEASURE_POINTS, MEASURE_SHIFT } from './fake-ivion/catalog.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';

type Vec3 = readonly [number, number, number];
type PointName = keyof typeof MEASURE_POINTS;
type Px = { readonly x: number; readonly y: number };

const TOLERANCE = 1e-6;

interface ProbeItem {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly visible: boolean;
  readonly points: readonly Vec3[];
  readonly color: string | null;
  readonly note: string | null;
  readonly folder: string | null;
}

interface ProbeState {
  readonly items: ProbeItem[];
  readonly selectedId: string | null;
  readonly tool: { readonly mode: string; readonly kind: string | null; readonly placing: readonly Vec3[] | null };
  readonly hoverTools: string | null;
  readonly gizmo: { readonly id: string; readonly handles: readonly { readonly name: string; readonly x: number; readonly y: number }[] } | null;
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

async function measureState(a: AppHandle): Promise<ProbeState> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { measure(): unknown } }).__siteVantageTestRenderer.measure()) as never;
}

async function magnifierAt(a: AppHandle): Promise<Px | null> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { panoView(): { magnifier: Px | null } } }).__siteVantageTestRenderer.panoView().magnifier);
}

/** 既知の点ごとに、口のピックで画面を走査して当たった px の重心を求める(描く面の左上からの CSS の px)。 */
async function locate(a: AppHandle): Promise<Record<PointName, Px>> {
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
  return found as Record<PointName, Px>;
}

async function open(caseId: string): Promise<{ a: AppHandle; at: Record<PointName, Px> }> {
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

async function view(a: AppHandle): Promise<{ x: number; y: number; width: number; height: number }> {
  return (await a.testId('view-canvas').boundingBox())!;
}

async function clickPoint(a: AppHandle, at: Record<PointName, Px>, name: PointName): Promise<void> {
  const box = await view(a);
  await a.page.mouse.move(box.x + at[name].x, box.y + at[name].y);
  await a.page.mouse.click(box.x + at[name].x, box.y + at[name].y);
}

async function pickTool(a: AppHandle, kind: string): Promise<void> {
  await a.testId(`measure-kind-${kind}`).click();
  await expect.poll(async () => (await measureState(a)).tool.kind).toBe(kind);
}

/** 距離(自由)A → B を置き、道具を外す(置いた計測は選んだまま)。 */
async function distanceAB(a: AppHandle, at: Record<PointName, Px>): Promise<ProbeItem> {
  await pickTool(a, 'distanceFree');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'B');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(1);
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await measureState(a)).tool.kind).toBeNull();
  const s = await measureState(a);
  expect(s.selectedId).toBe(s.items[0]!.id);
  return s.items[0]!;
}

const handle = (s: ProbeState, name: string): Px => {
  const h = s.gizmo?.handles.find((x) => x.name === name);
  if (h === undefined) throw new Error(`ギズモのハンドル ${name} がありません(${JSON.stringify(s.gizmo)})`);
  return h;
};

async function drag(a: AppHandle, from: Px, path: readonly Px[], opts: { escapeBeforeUp?: boolean } = {}): Promise<void> {
  const box = await view(a);
  await a.page.mouse.move(box.x + from.x, box.y + from.y);
  await a.page.mouse.down();
  for (const p of path) await a.page.mouse.move(box.x + p.x, box.y + p.y, { steps: 4 });
  if (opts.escapeBeforeUp === true) await a.page.keyboard.press('Escape');
  await a.page.mouse.up();
}

const center3 = (ps: readonly Vec3[]): Vec3 => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length, ps.reduce((s, p) => s + p[2], 0) / ps.length];

test('FT-4965 選んだ計測のギズモの X の矢印をドラッグすると全部の点が X だけ動いて保存され、ドラッグ中の Escape では元に戻る', async () => {
  const { a, at } = await open('ft-4965');
  const m0 = await distanceAB(a, at);
  await expect.poll(async () => (await measureState(a)).gizmo?.id ?? null, { message: 'ギズモが出ない' }).toBe(m0.id);
  let s = await measureState(a);
  const c = handle(s, 'center');
  const x = handle(s, 'x');
  const dir = { x: x.x - c.x, y: x.y - c.y };
  const k = 60 / Math.hypot(dir.x, dir.y);
  // ドラッグ中の Escape は押した時の点へ戻す。
  await drag(a, x, [{ x: x.x + dir.x * k, y: x.y + dir.y * k }], { escapeBeforeUp: true });
  await a.page.waitForTimeout(300);
  s = await measureState(a);
  expect(s.items[0]!.points).toEqual(m0.points);
  await a.shot('gizmo');
  await drag(a, x, [{ x: x.x + dir.x * k * 0.5, y: x.y + dir.y * k * 0.5 }, { x: x.x + dir.x * k, y: x.y + dir.y * k }]);
  await expect.poll(async () => (await measureState(a)).items[0]!.points[0]![0], { message: '点が動かない' }).not.toBeCloseTo(m0.points[0]![0], 6);
  s = await measureState(a);
  const p = s.items[0]!.points;
  const dx = p[0]![0] - m0.points[0]![0];
  expect(Math.abs(dx)).toBeGreaterThan(0.01);
  for (let i = 0; i < 2; i++) {
    expect(p[i]![0] - m0.points[i]![0]).toBeCloseTo(dx, 6);
    expect(Math.abs(p[i]![1] - m0.points[i]![1])).toBeLessThan(TOLERANCE);
    expect(Math.abs(p[i]![2] - m0.points[i]![2])).toBeLessThan(TOLERANCE);
  }
  // 値(長さ)は変わらない。
  expect(Math.hypot(p[1]![0] - p[0]![0], p[1]![1] - p[0]![1], p[1]![2] - p[0]![2])).toBeCloseTo(Math.hypot(m0.points[1]![0] - m0.points[0]![0], m0.points[1]![1] - m0.points[0]![1], m0.points[1]![2] - m0.points[0]![2]), 6);
  await a.shot('gizmo-moved');
  // 道具を選んでいる間はギズモを出さない。
  await pickTool(a, 'point');
  await expect.poll(async () => (await measureState(a)).gizmo).toBeNull();
});

test('FT-4966 ギズモの水平の回転の円弧をドラッグすると点が重心を通る鉛直の軸のまわりに回り、高さと長さは変わらない', async () => {
  const { a, at } = await open('ft-4966');
  const m0 = await distanceAB(a, at);
  await expect.poll(async () => (await measureState(a)).gizmo?.id ?? null).toBe(m0.id);
  const s = await measureState(a);
  const c = handle(s, 'center');
  const arc = handle(s, 'arc');
  const r = Math.hypot(arc.x - c.x, arc.y - c.y);
  const a0 = Math.atan2(arc.y - c.y, arc.x - c.x);
  const path = [0.15, 0.3, 0.45].map((t) => ({ x: c.x + r * Math.cos(a0 + t), y: c.y + r * Math.sin(a0 + t) }));
  await drag(a, arc, path);
  await expect.poll(async () => (await measureState(a)).items[0]!.points[0]![0], { message: '回らない' }).not.toBeCloseTo(m0.points[0]![0], 6);
  const p = (await measureState(a)).items[0]!.points;
  const c0 = center3(m0.points);
  const c1 = center3(p);
  for (let i = 0; i < 3; i++) expect(Math.abs(c1[i]! - c0[i]!)).toBeLessThan(TOLERANCE);
  for (let i = 0; i < 2; i++) {
    expect(Math.abs(p[i]![2] - m0.points[i]![2])).toBeLessThan(TOLERANCE);
    expect(Math.hypot(p[i]![0] - c0[0], p[i]![1] - c0[1])).toBeCloseTo(Math.hypot(m0.points[i]![0] - c0[0], m0.points[i]![1] - c0[1]), 6);
  }
  const yaw = (q: readonly Vec3[]): number => Math.atan2(q[1]![1] - q[0]![1], q[1]![0] - q[0]![0]);
  expect(Math.abs(yaw(p) - yaw(m0.points))).toBeGreaterThan(0.05);
  await a.shot('gizmo-rotated');
});

test('FT-4967 Ctrl+C で選んだ計測を写し、Ctrl+V でカーソルの点へ 1 点目を合わせた複製が次の番号の名前で足されて選ばれる', async () => {
  const { a, at } = await open('ft-4967');
  const m0 = await distanceAB(a, at);
  await a.page.keyboard.press('Control+c');
  const box = await view(a);
  await a.page.mouse.move(box.x + at.C.x, box.y + at.C.y);
  await a.page.mouse.move(box.x + at.C.x + 1, box.y + at.C.y);
  await a.page.mouse.move(box.x + at.C.x, box.y + at.C.y);
  await a.page.keyboard.press('Control+v');
  await expect.poll(async () => (await measureState(a)).items.length, { message: '貼られない' }).toBe(2);
  const s = await measureState(a);
  const copy = s.items[1]!;
  expect(copy.id).not.toBe(m0.id);
  expect(copy.kind).toBe('distanceFree');
  expect(copy.name).toBe('距離(自由) 2');
  expect(s.selectedId).toBe(copy.id);
  const c = site('C');
  for (let i = 0; i < 3; i++) expect(Math.abs(copy.points[0]![i]! - c[i]!)).toBeLessThan(TOLERANCE);
  for (let i = 0; i < 3; i++) expect(copy.points[1]![i]! - copy.points[0]![i]!).toBeCloseTo(m0.points[1]![i]! - m0.points[0]![i]!, 6);
  await expect(a.testId('measure-row')).toHaveCount(2);
  // 入力欄にフォーカスがある間は貼らない。
  await a.testId('measure-name').nth(1).dblclick();
  await a.testId('measure-name-input').press('Control+v');
  await a.page.waitForTimeout(300);
  expect((await measureState(a)).items.length).toBe(2);
  await a.shot('pasted');
});

test('FT-4968 道具を選んでいない間に計測のラベルへ載せるとホバーの道具が出て、色を変える・非表示・削除(確認の後)ができる', async () => {
  const { a, at } = await open('ft-4968');
  const m0 = await distanceAB(a, at);
  // ギズモに重ならないよう、別の計測(C のポイント)を置いてそちらを選ぶ。
  await pickTool(a, 'point');
  await clickPoint(a, at, 'C');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(2);
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await measureState(a)).selectedId).not.toBe(m0.id);
  const box = await view(a);
  const mainOf = () => a.page.locator(`[data-testid="measure-label"].main[data-id="${m0.id}"]`);
  const label = mainOf();
  const lb = (await label.boundingBox())!;
  await a.page.mouse.move(lb.x + lb.width / 2 - 2, lb.y + lb.height / 2);
  await a.page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await expect(a.testId('measure-hover-tools'), 'ホバーの道具が出ない').toBeVisible();
  expect((await measureState(a)).hoverTools).toBe(m0.id);
  await a.shot('hover-tools');
  await a.testId('measure-hover-color').click();
  await expect.poll(async () => (await measureState(a)).items[0]!.color, { message: '色が付かない' }).toMatch(/^#[0-9a-f]{6}$/);
  const color = (await measureState(a)).items[0]!.color!;
  const strokeOf = (): Promise<string | null> =>
    a.page.evaluate(() => {
      const el = [...document.querySelectorAll('.measure-svg path.m-line')].find((x) => x.getAttribute('style')?.includes('stroke')) ?? null;
      return el === null ? null : getComputedStyle(el).stroke;
    });
  const hex = (rgb: string | null): string | null => {
    const m = rgb === null ? null : /rgb\((\d+), (\d+), (\d+)\)/.exec(rgb);
    return m === null ? rgb : `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`;
  };
  await expect.poll(async () => hex(await strokeOf()), { message: '線の色が変わらない' }).toBe(color);
  const stroke = await strokeOf();
  await expect(a.testId('measure-row-icon').first()).toHaveCSS('color', stroke!);
  // もう一度載せて非表示。
  await a.page.mouse.move(box.x + 6, box.y + 6);
  await a.page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await expect(a.testId('measure-hover-tools')).toBeVisible();
  await a.testId('measure-hover-hide').click();
  await expect.poll(async () => (await measureState(a)).items[0]!.visible).toBe(false);
  await expect(a.testId('measure-visible').first()).not.toBeChecked();
  await expect(mainOf()).toHaveCount(0);
  // 表示を戻して削除。
  await a.testId('measure-visible').first().check();
  await a.page.mouse.move(box.x + 6, box.y + 6);
  const lb2 = (await mainOf().boundingBox())!;
  await a.page.mouse.move(lb2.x + lb2.width / 2, lb2.y + lb2.height / 2);
  await expect(a.testId('measure-hover-tools')).toBeVisible();
  await a.testId('measure-hover-remove').click();
  await expect(a.testId('dialog')).toBeVisible();
  await a.testId('dialog-remove').click();
  await expect.poll(async () => (await measureState(a)).items.map((x) => x.id)).not.toContain(m0.id);
  expect((await measureState(a)).items).toHaveLength(1);
});

test('FT-4969 詳細でフォルダと説明を入れると一覧がフォルダの見出しの下に並び、畳む・フォルダの表示の入切ができ、名前のツールチップに説明が出る', async () => {
  const { a, at } = await open('ft-4969');
  const m0 = await distanceAB(a, at);
  // 2 件目(フォルダに入れない)。
  await pickTool(a, 'point');
  await clickPoint(a, at, 'C');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(2);
  await a.page.keyboard.press('Escape');
  await a.testId('measure-row').first().click();
  await expect.poll(async () => (await measureState(a)).selectedId).toBe(m0.id);
  // 詳細が選んだ距離に描き替わってから入れる(描き替わる前の欄へ入れるとポイントの欄の change になる)。
  await expect(a.testId('measure-detail')).toContainText('距離(自由) 1');
  await a.testId('measure-folder-input').fill('A棟 2 階');
  await a.testId('measure-folder-input').press('Enter');
  await expect.poll(async () => (await measureState(a)).items[0]!.folder).toBe('A棟 2 階');
  await a.testId('measure-note').fill('  梁の下端まで  ');
  await a.testId('measure-note').blur();
  await expect.poll(async () => (await measureState(a)).items[0]!.note).toBe('梁の下端まで');
  // 並び: フォルダに入れないポイントが先、その後に見出しと中の距離。
  await expect(a.testId('measure-folder')).toHaveCount(1);
  await expect(a.testId('measure-folder-name')).toHaveText('A棟 2 階');
  const names = await a.testId('measure-list').locator('[data-testid="measure-name"], [data-testid="measure-folder-name"]').allTextContents();
  expect(names).toEqual(['ポイント 1', 'A棟 2 階', '距離(自由) 1']);
  await expect(a.testId('measure-name').nth(1)).toHaveAttribute('title', '梁の下端まで');
  await a.shot('folder');
  await a.testId('measure-folder-toggle').click();
  await expect(a.testId('measure-row')).toHaveCount(1);
  await a.testId('measure-folder-toggle').click();
  await expect(a.testId('measure-row')).toHaveCount(2);
  await a.testId('measure-folder-visible').uncheck();
  await expect.poll(async () => (await measureState(a)).items.map((x) => x.visible)).toEqual([false, true]);
  await a.testId('measure-folder-visible').check();
  await expect.poll(async () => (await measureState(a)).items.map((x) => x.visible)).toEqual([true, true]);
  // フォルダを空にすると見出しが消える。
  await a.testId('measure-folder-input').fill('');
  await a.testId('measure-folder-input').press('Enter');
  await expect.poll(async () => (await measureState(a)).items[0]!.folder).toBeNull();
  await expect(a.testId('measure-folder')).toHaveCount(0);
});

test('FT-4970 表示の設定で名前を入れるとラベルに名前の行が出て、区間の長さを切るとポリラインの区間のラベルが消え、カーソルの座標を入れると候補の右下に座標が出る', async () => {
  const { a, at } = await open('ft-4970');
  await pickTool(a, 'polyline');
  await clickPoint(a, at, 'A');
  await clickPoint(a, at, 'B');
  await clickPoint(a, at, 'C');
  await a.page.keyboard.press('Enter');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(1);
  await a.page.keyboard.press('Escape');
  const labels = a.page.locator('[data-testid="measure-label"]');
  await expect(labels).toHaveCount(3);
  await a.testId('measure-display-names').check();
  await expect(a.page.locator('[data-testid="measure-label"].main')).toContainText('ポリライン 1');
  await a.testId('measure-display-segments').uncheck();
  await expect(labels).toHaveCount(1);
  await a.shot('names-no-segments');
  await a.testId('measure-display-names').uncheck();
  await expect(a.page.locator('[data-testid="measure-label"].main')).not.toContainText('ポリライン 1');
  // カーソルの座標(既定は出さない)。
  await pickTool(a, 'point');
  const box = await view(a);
  await a.page.mouse.move(box.x + at.D.x + 1, box.y + at.D.y);
  await a.page.mouse.move(box.x + at.D.x, box.y + at.D.y);
  await a.page.waitForTimeout(300);
  await expect(a.testId('measure-cursor')).toHaveCount(0);
  await a.testId('measure-display-cursor').check();
  await a.page.mouse.move(box.x + at.D.x + 1, box.y + at.D.y);
  await a.page.mouse.move(box.x + at.D.x, box.y + at.D.y);
  const d = site('D');
  await expect(a.testId('measure-cursor'), 'カーソルの座標が出ない').toHaveText(`X ${d[0].toFixed(3)}  Y ${d[1].toFixed(3)}  Z ${d[2].toFixed(3)}`);
  await a.shot('cursor');
});

test('FT-4971 点群の表示でも道具を選んでいる間は拡大鏡がカーソルの右上に出て、表示の設定で拡大鏡を切ると出ない', async () => {
  const { a } = await open('ft-4971');
  const box = await view(a);
  const cx = Math.round(box.width / 2);
  const cy = Math.round(box.height / 2);
  await a.page.mouse.move(box.x + cx, box.y + cy);
  await a.page.mouse.move(box.x + cx + 2, box.y + cy);
  expect(await magnifierAt(a)).toBeNull();
  await pickTool(a, 'point');
  await a.page.mouse.move(box.x + cx, box.y + cy);
  await a.page.mouse.move(box.x + cx + 2, box.y + cy);
  await expect.poll(async () => magnifierAt(a), { message: '拡大鏡が出ない' }).toEqual({ x: cx + 2 + 100, y: cy - 100 });
  await expect(a.testId('pano-magnifier')).toBeVisible();
  await a.shot('cloud-magnifier');
  await a.testId('measure-display-magnifier').uncheck();
  await a.page.mouse.move(box.x + cx, box.y + cy);
  await a.page.mouse.move(box.x + cx + 2, box.y + cy);
  await expect.poll(async () => magnifierAt(a)).toBeNull();
  await expect(a.testId('pano-magnifier')).toBeHidden();
});

test('FT-4972 補助平面を入れると、距離(横)の 1 点目を置いた後にその高さの水平の面が出て、終えると消える。切っている間は出ない', async () => {
  const { a, at } = await open('ft-4972');
  const planes = a.page.locator('.measure-svg path.m-fill.plane');
  await pickTool(a, 'distanceHorizontal');
  await clickPoint(a, at, 'A');
  const box = await view(a);
  await a.page.mouse.move(box.x + at.D.x, box.y + at.D.y);
  await a.page.waitForTimeout(300);
  await expect(planes).toHaveCount(0);
  await a.page.keyboard.press('Escape');
  await a.testId('measure-display-plane').check();
  await pickTool(a, 'distanceHorizontal');
  await clickPoint(a, at, 'A');
  await a.page.mouse.move(box.x + at.D.x, box.y + at.D.y);
  await expect(planes, '補助平面が出ない').toHaveCount(1);
  await a.shot('helper-plane');
  await clickPoint(a, at, 'D');
  await expect.poll(async () => (await measureState(a)).items.length).toBe(1);
  await expect(planes).toHaveCount(0);
});
