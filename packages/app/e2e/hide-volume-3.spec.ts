// スペースクリアの縞の塗りと塗る範囲(機能試験仕様 test-functional/hide-volume-3.yml の FT-4430〜FT-4436。床と同じ高さの縞と底辺・0 件の埋め込みの位置は hide-volume-8.yml の FT-4945〜FT-4947。共通の手順は §2.20 の手順 HA・HD・HY・HU、口 HS・HL)。
// 偽 IVION のドールハウス棟(ID 150。部屋 x 50〜62・y 60〜68・z 0〜3、床 z 0 が灰)で、手順 HR の後に置いて塗りを数える。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { HideFillFaceProbe } from '../src/shared/test-probe.ts';
import type { FakeIvion } from './fake-ivion/server.ts';
import { project, type Px, type Vec3 } from './physics-helpers.ts';
import type { AppHandle } from './support/app.ts';
import { wheel, waitStill } from './support/ft.ts';
import {
  HEIGHT, birdView, dollhouseVolumes, topView, hv, log, mode, mustSession, op, pagePx, pickNear, pressN, reopen, session, setRowToggle, setStep, startDollhouse, stepHA, stepHD, stepHR, tooltip,
} from './support/hide-volume.ts';

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

async function setup(caseId: string): Promise<AppHandle> {
  const s = await startDollhouse(caseId);
  fake = s.fake;
  app = s.app;
  await stepHR(app, fake);
  return app;
}

// ---- 判定の値(§2.20 の黄・黒の縞の画素。実測前の仮の値) ----
/** 黄: R と G がともに B より YELLOW_MARGIN 以上大きい。 */
const YELLOW_MARGIN = 40;
/** 黒の縞: 黄でなく R・G・B の差が 30 以内で、輝度が外側の床の平均の BLACK_RATIO 倍未満。 */
const BLACK_RATIO = 0.85;
const OUTLINE_CYAN: [number, number, number] = [0, 229, 255];

const isYellow = (r: number, g: number, b: number): boolean => r - b >= YELLOW_MARGIN && g - b >= YELLOW_MARGIN;
const lum = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

/** settings.json の panels.hideVolume.fill(無ければ null)。 */
function fillSetting(a: AppHandle): string | null {
  try {
    const s = JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')) as { panels?: { hideVolume?: { fill?: string } } };
    return s.panels?.hideVolume?.fill ?? null;
  } catch {
    return null;
  }
}

/** 口 HL。 */
const fillOf = async (a: AppHandle): Promise<{ mode: string; faces: readonly HideFillFaceProbe[] }> => (await hv(a)).fill;
const faceShape = (f: HideFillFaceProbe | undefined): { bottom: number; top: string; sides: number; preview: boolean } | null =>
  f === undefined ? null : { bottom: f.bottom, top: f.top, sides: f.sides, preview: f.preview };

// ---- 手順 HY ----
type Poly = Px[];

function inPoly(x: number, y: number, p: Poly): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i]!;
    const b = p[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function hull(pts: Px[]): Poly {
  const s = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Px, a: Px, b: Px): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Px[] = [];
  for (const p of s) { while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop(); lower.push(p); }
  const upper: Px[] = [];
  for (const p of [...s].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop(); upper.push(p); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

async function projectAll(a: AppHandle, pts: readonly Vec3[]): Promise<Poly> {
  const out: Poly = [];
  for (const p of pts) {
    const at = await project(a, p);
    expect(at, `project ${JSON.stringify(p)}`).not.toBeNull();
    out.push(at!);
  }
  return out;
}

/** 水平な矩形(中心 cx・cy、半幅 hx・hy、高さ z)の 4 隅。 */
const rect3 = (cx: number, cy: number, hx: number, hy: number, z: number): Vec3[] => [[cx - hx, cy - hy, z], [cx + hx, cy - hy, z], [cx + hx, cy + hy, z], [cx - hx, cy + hy, z]];

interface Shot { image: { width: number; height: number; rgb: Uint8Array }; exclude: readonly { x: number; y: number; width: number; height: number }[]; sx: number; sy: number }

async function shot(a: AppHandle): Promise<Shot> {
  await a.waitSettled();
  await waitStill(a);
  const { image, exclude } = await a.canvasShot();
  const box = (await a.testId('view-canvas').boundingBox())!;
  return { image, exclude, sx: image.width / box.width, sy: image.height / box.height };
}

interface Count { n: number; yellow: number; black: number; lumMean: number; gray: number }

/** 多角形 inc の中で exc の外の画素を数える(floorLum を渡すと黒の縞も数える)。 */
function countIn(s: Shot, inc: Poly, exc: Poly | null, floorLum: number | null): Count {
  const { image } = s;
  const P = inc.map((p) => ({ x: p.x * s.sx, y: p.y * s.sy }));
  const E = exc?.map((p) => ({ x: p.x * s.sx, y: p.y * s.sy })) ?? null;
  const x0 = Math.max(0, Math.floor(Math.min(...P.map((p) => p.x))));
  const x1 = Math.min(image.width - 1, Math.ceil(Math.max(...P.map((p) => p.x))));
  const y0 = Math.max(0, Math.floor(Math.min(...P.map((p) => p.y))));
  const y1 = Math.min(image.height - 1, Math.ceil(Math.max(...P.map((p) => p.y))));
  let n = 0, yellow = 0, black = 0, sum = 0, gray = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const cx = x + 0.5, cy = y + 0.5;
      if (!inPoly(cx, cy, P)) continue;
      if (E !== null && inPoly(cx, cy, E)) continue;
      if (s.exclude.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) continue;
      const i = (y * image.width + x) * 3;
      const [r, g, b] = [image.rgb[i]!, image.rgb[i + 1]!, image.rgb[i + 2]!];
      n++;
      sum += lum(r, g, b);
      const y_ = isYellow(r, g, b);
      if (y_) yellow++;
      const flat = Math.max(r, g, b) - Math.min(r, g, b) <= 30;
      if (!y_ && flat) gray++;
      if (floorLum !== null && !y_ && flat && lum(r, g, b) < BLACK_RATIO * floorLum) black++;
    }
  }
  return { n, yellow, black, lumMean: n === 0 ? 0 : sum / n, gray };
}

/** 外側の床の帯(0.1〜0.4 m 外)の平均の輝度(黄でなく灰の画素だけ)と、帯の数え。 */
async function outerBand(a: AppHandle, s: Shot, c: { cx: number; cy: number; hx: number; hy: number; z: number }): Promise<{ count: Count; floorLum: number }> {
  const outer = await projectAll(a, rect3(c.cx, c.cy, c.hx + 0.4, c.hy + 0.4, c.z));
  const inner = await projectAll(a, rect3(c.cx, c.cy, c.hx + 0.1, c.hy + 0.1, c.z));
  const count = countIn(s, outer, inner, null);
  // 床の平均は灰の画素の平均(帯の黄は期待で 0 だが、混ざっても床の値を歪めないよう灰だけで取る)。
  const P = outer.map((p) => ({ x: p.x * s.sx, y: p.y * s.sy }));
  const E = inner.map((p) => ({ x: p.x * s.sx, y: p.y * s.sy }));
  let sum = 0, k = 0;
  for (let y = 0; y < s.image.height; y++) for (let x = 0; x < s.image.width; x++) {
    if (!inPoly(x + 0.5, y + 0.5, P) || inPoly(x + 0.5, y + 0.5, E)) continue;
    const i = (y * s.image.width + x) * 3;
    const [r, g, b] = [s.image.rgb[i]!, s.image.rgb[i + 1]!, s.image.rgb[i + 2]!];
    if (isYellow(r, g, b) || Math.max(r, g, b) - Math.min(r, g, b) > 30) continue;
    sum += lum(r, g, b);
    k++;
  }
  return { count, floorLum: k === 0 ? 0 : sum / k };
}

/** 底面の内側(0.1 m 縮めた範囲)の数え(外側の床の輝度で黒の縞も)。 */
async function bottomInner(a: AppHandle, c: { cx: number; cy: number; hx: number; hy: number; z: number }, s?: Shot): Promise<{ inner: Count; band: Count; floorLum: number }> {
  const sh = s ?? (await shot(a));
  const { count: band, floorLum } = await outerBand(a, sh, c);
  const inner = countIn(sh, await projectAll(a, rect3(c.cx, c.cy, c.hx - 0.1, c.hy - 0.1, c.z)), null, floorLum);
  return { inner, band, floorLum };
}

/** 箱(8 隅の凸包)の黄の画素。 */
async function boxYellow(a: AppHandle, c: { cx: number; cy: number; hx: number; hy: number; z: number; top: number }): Promise<Count> {
  const sh = await shot(a);
  const pts = await projectAll(a, [...rect3(c.cx, c.cy, c.hx, c.hy, c.z), ...rect3(c.cx, c.cy, c.hx, c.hy, c.top)]);
  return countIn(sh, hull(pts), null, null);
}

/** 底面の 4 辺の px から 2 px 以内の枠線の水色((0, 229, 255) から各成分 ±30 以内)。 */
async function outlineCyanNearBottom(a: AppHandle, s: Shot, c: { cx: number; cy: number; hx: number; hy: number; z: number }): Promise<number> {
  const P = (await projectAll(a, rect3(c.cx, c.cy, c.hx, c.hy, c.z))).map((p) => ({ x: p.x * s.sx, y: p.y * s.sy }));
  const d2seg = (x: number, y: number, p: Px, q: Px): number => {
    const vx = q.x - p.x, vy = q.y - p.y;
    const t = Math.max(0, Math.min(1, ((x - p.x) * vx + (y - p.y) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(x - (p.x + t * vx), y - (p.y + t * vy));
  };
  const x0 = Math.max(0, Math.floor(Math.min(...P.map((p) => p.x)) - 3)), x1 = Math.min(s.image.width - 1, Math.ceil(Math.max(...P.map((p) => p.x)) + 3));
  const y0 = Math.max(0, Math.floor(Math.min(...P.map((p) => p.y)) - 3)), y1 = Math.min(s.image.height - 1, Math.ceil(Math.max(...P.map((p) => p.y)) + 3));
  let n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const near = P.some((p, i) => d2seg(x + 0.5, y + 0.5, p, P[(i + 1) % 4]!) <= 2 * s.sx);
    if (!near) continue;
    const i = (y * s.image.width + x) * 3;
    if (Math.abs(s.image.rgb[i]! - OUTLINE_CYAN[0]) <= 30 && Math.abs(s.image.rgb[i + 1]! - OUTLINE_CYAN[1]) <= 30 && Math.abs(s.image.rgb[i + 2]! - OUTLINE_CYAN[2]) <= 30) n++;
  }
  return n;
}

/** 保存した立体(1 つ目)のサイト座標の中心・半幅・底・上。 */
function savedBox(a: AppHandle, idx = 0): { id: string; cx: number; cy: number; hx: number; hy: number; z: number; top: number } {
  const v = dollhouseVolumes(a)![idx]!;
  // 版 2 の立体は基準の点からの局所の値(向き 0 の立体だけを使うので、基準の点を足せばサイト座標)。
  const [ox, oy, oz] = v.origin ?? [0, 0, 0];
  const xs = v.vertices.map((p) => p[0] + ox);
  const ys = v.vertices.map((p) => p[1] + oy);
  return { id: v.id, cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, hx: (Math.max(...xs) - Math.min(...xs)) / 2, hy: (Math.max(...ys) - Math.min(...ys)) / 2, z: v.bottom + oz, top: v.top + oz };
}

async function save(a: AppHandle): Promise<void> {
  await op(a, 'hide-volume-save').click();
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();
  await a.page.waitForTimeout(300);
}

/** 移動のモードで刻み 100 mm にして id を n 回押す。 */
async function moveZ(a: AppHandle, id: 'hide-volume-move-z-plus' | 'hide-volume-move-z-minus', n: number): Promise<void> {
  await mode(a, 'move');
  await setStep(a, 'hide-volume-move-step', 100);
  await pressN(a, id, n);
}

/** 手順 HU(p)。q を返す。保存の後に行の除去と形状の表示を入れる。 */
async function stepHU(a: AppHandle, p: Vec3): Promise<Vec3> {
  const q = await stepHA(a, p, 'HU');
  await moveZ(a, 'hide-volume-move-z-plus', 1);
  await save(a);
  await setRowToggle(a, 0, 'hide-volume-toggle', true);
  await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
  return q;
}

const fillBtn = (a: AppHandle) => a.testId('hide-volume-fill');
async function pressFill(a: AppHandle): Promise<void> {
  const before = await fillBtn(a).getAttribute('aria-pressed');
  await fillBtn(a).click();
  await expect(fillBtn(a)).not.toHaveAttribute('aria-pressed', before ?? '');
  await a.page.waitForTimeout(500);
}

test('FT-4430 初めて開いたときは底面のみで、形状の表示を入れた立体の底面が黄と黒の縞で塗られ、外は塗られず、底面の枠線は隠れない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4430');
  const q = await stepHU(a, [56, 64, 0]);
  const b = savedBox(a);
  // 1.
  const pressed = await fillBtn(a).getAttribute('aria-pressed');
  const title = await tooltip(fillBtn(a));
  const titleAttr = await fillBtn(a).getAttribute('title');
  const setting = fillSetting(a);
  const hl1 = await fillOf(a);
  // 2.
  const s = await shot(a);
  const c = await bottomInner(a, b, s);
  const cyan = await outlineCyanNearBottom(a, s, b);
  await a.shot('fill-bottom');
  // 3.
  await a.testId('hide-volume-row').first().getByTestId('hide-volume-name').hover();
  await a.page.waitForTimeout(500);
  const hl3 = await fillOf(a);
  const c3 = await bottomInner(a, b);
  log('FT-4430', { renderer: await a.webglRenderer(), q, b, pressed, title, titleAttr, setting, hl1, inner: c.inner, band: c.band, floorLum: c.floorLum, cyan, hl3, inner3: c3.inner });
  expect.soft(pressed).toBe('false');
  expect.soft(title).toBe('側面・上面も塗る');
  expect.soft(setting === null || setting === 'bottom', String(setting)).toBe(true);
  expect.soft(hl1.mode).toBe('bottom');
  expect.soft(hl1.faces.length).toBe(1);
  expect.soft(hl1.faces[0]).toMatchObject({ id: b.id, preview: false, bottom: 1, top: 'none', sides: 0 });
  expect.soft(c.inner.yellow).toBeGreaterThan(0);
  expect.soft(c.inner.black).toBeGreaterThan(0);
  expect.soft(c.band.yellow).toBe(0);
  expect.soft(cyan).toBeGreaterThan(0);
  expect.soft(hl3).toEqual(hl1);
  expect.soft(c3.inner.yellow).toBeGreaterThan(0);
});

test('FT-4431 凹形の多角形はへこみの部分が塗られず、寄っても縞の幅(m)が変わらない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4431');
  const q = await stepHA(a, [56, 64, 0], 'FT-4431');
  await op(a, 'hide-volume-convert-polygon').click();
  await expect.poll(async () => (await session(a))?.shape ?? null, { timeout: 10_000 }).toBe('polygon');
  await a.page.waitForTimeout(300);
  await stepHD(a, { kind: 'mid', index: 0 }, [q[0], q[1] + 0.5, q[2]]);
  const sv = await mustSession(a);
  await moveZ(a, 'hide-volume-move-z-plus', 1);
  await save(a);
  await setRowToggle(a, 0, 'hide-volume-toggle', true);
  await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
  const z = q[2] + 0.1;
  // 1.
  const s = await shot(a);
  const notch = countIn(s, await projectAll(a, rect3(q[0], q[1] - 0.6, 0.2, 0.2, z)), null, null);
  const inside = countIn(s, await projectAll(a, rect3(q[0] - 0.6, q[1] + 0.6, 0.2, 0.2, z)), null, null);
  await a.shot('concave');
  // 2. y = qy + 0.8 の線の黄の入れ替わり。
  const flips = async (): Promise<{ n: number; seq: string; pxPerM: number }> => {
    const sh = await shot(a);
    let prev: boolean | null = null;
    let n = 0;
    let seq = '';
    for (let i = 0; i <= 180; i++) {
      const x = q[0] - 0.9 + i * 0.01;
      const at = (await project(a, [x, q[1] + 0.8, z]))!;
      const px = Math.floor(at.x * sh.sx), py = Math.floor(at.y * sh.sy);
      const k = (py * sh.image.width + px) * 3;
      const yl = isYellow(sh.image.rgb[k]!, sh.image.rgb[k + 1]!, sh.image.rgb[k + 2]!);
      seq += yl ? 'Y' : '.';
      if (prev !== null && yl !== prev) n++;
      prev = yl;
    }
    const p0 = (await project(a, [q[0] - 0.9, q[1] + 0.8, z]))!;
    const p1 = (await project(a, [q[0] + 0.9, q[1] + 0.8, z]))!;
    return { n, seq, pxPerM: Math.hypot(p1.x - p0.x, p1.y - p0.y) / 1.8 };
  };
  const s1 = await flips();
  // 3.
  await wheel(a, 3);
  await a.waitSettled();
  const s2 = await flips();
  await a.shot('concave-zoom');
  log('FT-4431', { q, vertices: sv.vertices, shape: sv.shape, notch, inside, s1, s2 });
  expect.soft(sv.vertices.length).toBe(5);
  expect.soft(notch.yellow).toBe(0);
  expect.soft(inside.yellow).toBeGreaterThan(0);
  expect.soft(s1.n).toBeGreaterThanOrEqual(2);
  expect.soft(s2.pxPerM, 'ホイールで寄った').toBeGreaterThan(s1.pxPerM * 1.1);
  expect.soft(Math.abs(s2.n - s1.n), `S1 ${s1.n} S2 ${s2.n}`).toBeLessThanOrEqual(1);
});

test('FT-4432 トグル「側面・上面も塗る」を押すと全ての面が縞で塗られて設定に書かれ、もう一度押すと底面だけに戻り、除去の入切とチェックは変わらない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4432');
  await stepHU(a, [56, 64, 0]);
  await birdView(a, 'FT-4432');
  const b = savedBox(a);
  const state = async (): Promise<{ toggle: string | null; check: boolean }> => ({ toggle: await a.testId('hide-volume-toggle').first().getAttribute('aria-pressed'), check: await a.testId('hide-volume-row-check').first().isChecked() });
  // 1.
  const yb = await boxYellow(a, b);
  const st1 = await state();
  await a.shot('bird-bottom');
  // 2.
  await pressFill(a);
  const p2 = await fillBtn(a).getAttribute('aria-pressed');
  const hl2 = await fillOf(a);
  const set2 = fillSetting(a);
  const ya = await boxYellow(a, b);
  const st2 = await state();
  await a.shot('bird-all');
  // 3.
  await pressFill(a);
  const p3 = await fillBtn(a).getAttribute('aria-pressed');
  const hl3 = await fillOf(a);
  const set3 = fillSetting(a);
  const y3 = await boxYellow(a, b);
  log('FT-4432', { b, yb, st1, p2, hl2, set2, ya, st2, ratio: ya.yellow / yb.yellow, p3, hl3, set3, y3 });
  expect.soft(yb.yellow).toBeGreaterThan(0);
  expect.soft(st1).toEqual({ toggle: 'true', check: false });
  expect.soft(p2).toBe('true');
  expect.soft(hl2.mode).toBe('all');
  expect.soft(faceShape(hl2.faces.find((f) => f.id === b.id))).toEqual({ preview: false, bottom: 1, top: 'stripe', sides: 4 });
  expect.soft(set2).toBe('all');
  expect.soft(ya.yellow).toBeGreaterThanOrEqual(1.2 * yb.yellow);
  expect.soft(st2).toEqual(st1);
  expect.soft(p3).toBe('false');
  expect.soft(hl3.mode).toBe('bottom');
  expect.soft(faceShape(hl3.faces.find((f) => f.id === b.id))).toEqual({ preview: false, bottom: 1, top: 'none', sides: 0 });
  expect.soft(set3).toBe('bottom');
  expect.soft(Math.abs(y3.yellow - yb.yellow)).toBeLessThanOrEqual(0.1 * yb.yellow);
});

test('FT-4433 全面にしてアプリを開き直すと全面のままで、底面のみに戻して開き直すと底面のみのまま', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-4433');
  await stepHU(a, [56, 64, 0]);
  const b = savedBox(a);
  await pressFill(a);
  await reopen(a, fake!);
  await expect(a.testId('hide-volume-row')).toHaveCount(1);
  await a.page.waitForTimeout(500);
  const p1 = await fillBtn(a).getAttribute('aria-pressed');
  const hl1a = await fillOf(a);
  await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
  await expect.poll(async () => (await fillOf(a)).faces.length, { timeout: 15_000 }).toBeGreaterThan(0);
  const hl1 = await fillOf(a);
  await pressFill(a);
  await reopen(a, fake!);
  await expect(a.testId('hide-volume-row')).toHaveCount(1);
  const p2 = await fillBtn(a).getAttribute('aria-pressed');
  await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
  await expect.poll(async () => (await fillOf(a)).faces.length, { timeout: 15_000 }).toBeGreaterThan(0);
  const hl2 = await fillOf(a);
  log('FT-4433', { b, p1, hl1a, hl1, p2, hl2 });
  expect.soft(p1).toBe('true');
  expect.soft(hl1a).toEqual({ mode: 'all', faces: [] });
  expect.soft(hl1.mode).toBe('all');
  expect.soft(hl1.faces.find((f) => f.id === b.id)).toMatchObject({ top: 'stripe', sides: 4 });
  expect.soft(p2).toBe('false');
  expect.soft(hl2.mode).toBe('bottom');
  expect.soft(hl2.faces.find((f) => f.id === b.id)).toMatchObject({ top: 'none', sides: 0 });
});

test('FT-4434 トグルは一覧が空のときもセッション中も押せ、保存した立体とプレビューにまとめて効き、置く前と直している立体の保存した形は塗らない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4434');
  // 1.
  const rows0 = await a.testId('hide-volume-row').count();
  const dis1 = await fillBtn(a).getAttribute('aria-disabled');
  await pressFill(a);
  const p1 = await fillBtn(a).getAttribute('aria-pressed');
  const hl1 = await fillOf(a);
  // 2.
  await stepHA(a, [53, 64, 0], 'FT-4434');
  await save(a);
  await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
  const b = savedBox(a);
  await a.testId('hide-volume-add').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  await a.page.waitForTimeout(300);
  const hl2a = await fillOf(a);
  const { at } = await pickNear(a, [59, 64, 0], 'FT-4434 HB');
  const pg = await pagePx(a, at);
  await a.page.mouse.click(pg.x, pg.y);
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(true);
  await a.page.waitForTimeout(500);
  const hl2b = await fillOf(a);
  // 3.
  await pressFill(a);
  const p3 = await fillBtn(a).getAttribute('aria-pressed');
  const hl3 = await fillOf(a);
  const s3 = await mustSession(a);
  // 4.
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();
  await a.testId('hide-volume-row').first().getByTestId('hide-volume-edit').click();
  await expect.poll(async () => (await session(a))?.kind ?? null, { timeout: 15_000 }).toBe('edit');
  await a.page.waitForTimeout(500);
  const hl4 = await fillOf(a);
  const s4 = await mustSession(a);
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();
  log('FT-4434', { rows0, dis1, p1, hl1, b, hl2a, hl2b, p3, hl3, s3: { kind: s3.kind, placed: s3.placed, mode: s3.mode }, hl4, target4: s4.targetId });
  expect.soft(rows0).toBe(0);
  expect.soft(dis1).not.toBe('true');
  expect.soft(p1).toBe('true');
  expect.soft(hl1).toEqual({ mode: 'all', faces: [] });
  expect.soft(hl2a.faces.length).toBe(1);
  expect.soft(hl2a.faces[0]).toMatchObject({ id: b.id, preview: false, top: 'stripe', sides: 4 });
  expect.soft(hl2b.faces.length).toBe(2);
  expect.soft(faceShape(hl2b.faces.find((f) => f.preview))).toEqual({ preview: true, bottom: 1, top: 'stripe', sides: 4 });
  expect.soft(p3).toBe('false');
  expect.soft(hl3.mode).toBe('bottom');
  expect.soft(hl3.faces.length).toBe(2);
  for (const f of hl3.faces) expect.soft({ bottom: f.bottom, top: f.top, sides: f.sides }).toEqual({ bottom: 1, top: 'none', sides: 0 });
  expect.soft({ kind: s3.kind, placed: s3.placed, mode: s3.mode }).toEqual({ kind: 'create', placed: true, mode: 'shape' });
  expect.soft(hl4.faces.length).toBe(1);
  expect.soft(hl4.faces[0]).toMatchObject({ id: b.id, preview: true });
  expect.soft(s4.targetId).toBe(b.id);
});

test('FT-4435 上面の垂直変形の取っ手のドラッグ中はプレビューの上面が水色の面になり、全面では側面・底面が縞のままで、離すと縞の上面に戻る', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4435');
  const q = await stepHA(a, [56, 64, 0], 'FT-4435');
  await birdView(a, 'FT-4435');
  const pv = async (): Promise<ReturnType<typeof faceShape>> => faceShape((await fillOf(a)).faces.find((f) => f.preview));
  // 1.
  await pressFill(a);
  const f1 = await pv();
  // 2.
  let f2h: ReturnType<typeof faceShape> = null;
  let top2h: boolean | null = null;
  await stepHD(a, HEIGHT, [q[0], q[1], q[2] + 2], { beforeUp: async () => { await a.page.waitForTimeout(300); f2h = await pv(); top2h = (await mustSession(a)).topFill; } });
  const f2 = await pv();
  // 3.
  await pressFill(a);
  let f3h: ReturnType<typeof faceShape> = null;
  await stepHD(a, HEIGHT, [q[0], q[1], q[2] + 1.5], { beforeUp: async () => { await a.page.waitForTimeout(300); f3h = await pv(); } });
  const f3 = await pv();
  log('FT-4435', { q, f1, f2h, top2h, f2, f3h, f3, s: await mustSession(a) });
  expect.soft(f1).toEqual({ preview: true, bottom: 1, top: 'stripe', sides: 4 });
  expect.soft(f2h).toEqual({ preview: true, bottom: 1, top: 'plain', sides: 4 });
  expect.soft(top2h).toBe(true);
  expect.soft(f2).toEqual({ preview: true, bottom: 1, top: 'stripe', sides: 4 });
  expect.soft(f3h).toEqual({ preview: true, bottom: 1, top: 'plain', sides: 0 });
  expect.soft(f3).toEqual({ preview: true, bottom: 1, top: 'none', sides: 0 });
});

test('FT-4436 底面が点群の床の裏に入ると塗りが描かれず、床の上へ出すと描かれる', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4436');
  await stepHA(a, [56, 64, 0], 'FT-4436');
  await moveZ(a, 'hide-volume-move-z-minus', 5);
  await save(a);
  await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
  await expect(a.testId('hide-volume-toggle').first()).toHaveAttribute('aria-pressed', 'false');
  const b1 = savedBox(a);
  // 1.
  const hl1 = await fillOf(a);
  const c1 = await bottomInner(a, b1);
  await a.shot('under-floor');
  // 2.
  await a.testId('hide-volume-row').first().getByTestId('hide-volume-edit').click();
  await expect.poll(async () => (await session(a))?.kind ?? null, { timeout: 15_000 }).toBe('edit');
  await moveZ(a, 'hide-volume-move-z-plus', 6);
  await save(a);
  const t2 = await a.testId('hide-volume-toggle').first().getAttribute('aria-pressed');
  const o2 = await a.testId('hide-volume-outline-toggle').first().getAttribute('aria-pressed');
  const b2 = savedBox(a);
  const c2 = await bottomInner(a, b2);
  await a.shot('above-floor');
  log('FT-4436', { b1, hl1, y1: c1.inner, b2, t2, o2, y2: c2.inner, ratio: c1.inner.yellow / Math.max(1, c2.inner.yellow) });
  expect.soft(faceShape(hl1.faces.find((f) => f.id === b1.id))?.bottom).toBe(1);
  expect.soft(t2).toBe('false');
  expect.soft(o2).toBe('true');
  expect.soft(c2.inner.yellow).toBeGreaterThan(0);
  expect.soft(c1.inner.yellow).toBeLessThanOrEqual(0.05 * c2.inner.yellow);
});

test('参考(判定なし): 底面を床にじかに置いたときの縞の画素', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('ref-hide-fill-on-floor');
  const q = await stepHA(a, [56, 64, 0], 'ref');
  await save(a);
  const b = savedBox(a);
  const on = await bottomInner(a, b);
  await a.shot('on-floor-enabled');
  await a.testId('hide-volume-toggle').first().click();
  await expect(a.testId('hide-volume-toggle').first()).toHaveAttribute('aria-pressed', 'false');
  const off = await bottomInner(a, b);
  await a.shot('on-floor-disabled');
  // 比べに 0.1 m 浮かせたとき(FT-4430 の形)。
  await a.testId('hide-volume-toggle').first().click();
  await a.testId('hide-volume-row').first().getByTestId('hide-volume-edit').click();
  await expect.poll(async () => (await session(a))?.kind ?? null, { timeout: 15_000 }).toBe('edit');
  await moveZ(a, 'hide-volume-move-z-plus', 1);
  await save(a);
  const lifted = await bottomInner(a, savedBox(a));
  log('ref', { q, b, enabled: on, disabled: off, lifted });
});

/** 底面の内側の黄・黒と、底辺の 2 px 以内の水色(1 枚の画面で数える)。 */
async function floorCounts(a: AppHandle, b: ReturnType<typeof savedBox>): Promise<{ yellow: number; black: number; band: number; cyan: number }> {
  // 行にマウスが載ったままだと枠線がホバーのマゼンタになるので、左端の帯へ外してから撮る。
  await a.page.mouse.move(4, 600);
  await a.page.waitForTimeout(300);
  const s = await shot(a);
  const c = await bottomInner(a, b, s);
  return { yellow: c.inner.yellow, black: c.inner.black, band: c.band.yellow, cyan: await outlineCyanNearBottom(a, s, b) };
}

/** 1 行目を編集にして、刻み 50 mm で n 回(正で上、負で下)動かして保存する。 */
async function editMoveZ(a: AppHandle, n: number): Promise<void> {
  await a.testId('hide-volume-row').first().getByTestId('hide-volume-edit').click();
  await expect.poll(async () => (await session(a))?.kind ?? null, { timeout: 15_000 }).toBe('edit');
  await mode(a, 'move');
  await setStep(a, 'hide-volume-move-step', 50);
  await pressN(a, n > 0 ? 'hide-volume-move-z-plus' : 'hide-volume-move-z-minus', Math.abs(n));
  await save(a);
}

test('FT-4945 床にじかに置いた底面の縞と底辺の水色は、除去を切っても床の点に負けず、上からも鳥瞰でも床から 0.1 m 浮かせたときの 8 割以上が出る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-4945');
  const q = await stepHA(a, [56, 64, 0], 'FT-4945');
  await save(a);
  await setRowToggle(a, 0, 'hide-volume-toggle', false);
  await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
  const b0 = savedBox(a);
  // 1. 床の高さ(上から → 鳥瞰)
  const topFloor = await floorCounts(a, b0);
  await a.shot('floor-top');
  await birdView(a, 'FT-4945');
  const birdFloor = await floorCounts(a, b0);
  await a.shot('floor-bird');
  // 2. 0.1 m 浮かせる(鳥瞰 → 上から)
  await editMoveZ(a, 2);
  const b1 = savedBox(a);
  const birdLift = await floorCounts(a, b1);
  await a.shot('lifted-bird');
  await topView(a, 'FT-4945');
  const topLift = await floorCounts(a, b1);
  await a.shot('lifted-top');
  const t = await a.testId('hide-volume-toggle').first().getAttribute('aria-pressed');
  log('FT-4945', { renderer: await a.webglRenderer(), q, b0, b1, topFloor, birdFloor, birdLift, topLift, t });
  expect.soft(b0.z).toBeCloseTo(q[2], 3);
  expect.soft(b1.z).toBeCloseTo(q[2] + 0.1, 3);
  expect.soft(t).toBe('false');
  for (const [floor, lift] of [[topFloor, topLift], [birdFloor, birdLift]] as const) {
    expect.soft(lift.yellow).toBeGreaterThan(0);
    expect.soft(lift.cyan).toBeGreaterThan(0);
    expect.soft(floor.yellow).toBeGreaterThanOrEqual(0.8 * lift.yellow);
    expect.soft(floor.black).toBeGreaterThan(0);
    expect.soft(floor.cyan).toBeGreaterThanOrEqual(0.8 * lift.cyan);
    expect.soft(floor.band).toBe(0);
  }
});

test('FT-4946 床より 5 cm 下に置いた底面の縞は、鳥瞰でも床の点に隠れて描かれない', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-4946');
  await stepHA(a, [56, 64, 0], 'FT-4946');
  await save(a);
  await setRowToggle(a, 0, 'hide-volume-toggle', false);
  await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
  await birdView(a, 'FT-4946');
  await editMoveZ(a, -1);
  const b1 = savedBox(a);
  const under = await floorCounts(a, b1);
  await a.shot('under-5cm');
  await editMoveZ(a, 3);
  const b2 = savedBox(a);
  const lift = await floorCounts(a, b2);
  await a.shot('lifted-10cm');
  log('FT-4946', { b1, under, b2, lift });
  expect.soft(lift.yellow).toBeGreaterThan(0);
  expect.soft(under.yellow).toBeLessThanOrEqual(0.05 * lift.yellow);
});

/** 区画の host と埋め込みの箱と分割ハンドルの矩形。 */
async function embedBoxes(a: AppHandle): Promise<{ host: { top: number; bottom: number }; embed: { top: number; bottom: number }; split: { x: number; y: number } }> {
  const h = (await a.page.locator('sv-hide-volume-panel').boundingBox())!;
  const e = (await a.testId('hide-volume-embed').boundingBox())!;
  const sp = (await a.testId('hide-volume-embed-split').boundingBox())!;
  return { host: { top: h.y, bottom: h.y + h.height }, embed: { top: e.y, bottom: e.y + e.height }, split: { x: sp.x + sp.width / 2, y: sp.y + sp.height / 2 } };
}

/** 分割ハンドルを dy だけ縦にドラッグする。 */
async function dragSplit(a: AppHandle, from: { x: number; y: number }, dy: number): Promise<void> {
  await a.page.mouse.move(from.x, from.y);
  await a.page.mouse.down();
  await a.page.mouse.move(from.x, from.y + dy / 2, { steps: 4 });
  await a.page.mouse.move(from.x, from.y + dy, { steps: 4 });
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
}

test('FT-4947 一覧が空・該当なしでも、埋め込みの操作パネルは区画の下端に付き、分割ハンドルを上へ動かすと上端だけが動く', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4947');
  // 1. 空
  await expect(a.testId('hide-volume-empty')).toBeVisible();
  await a.testId('hide-volume-add').click();
  await expect(a.testId('hide-volume-embed')).toBeVisible();
  const e1 = await embedBoxes(a);
  await dragSplit(a, e1.split, -80);
  const e1b = await embedBoxes(a);
  await a.shot('empty-embed');
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();
  // 2. 該当なし
  await stepHA(a, [56, 64, 0], 'FT-4947');
  await save(a);
  await a.testId('hide-volume-search').fill('zzz-no-match');
  await expect(a.testId('hide-volume-no-match')).toBeVisible();
  await a.testId('hide-volume-add').click();
  await expect(a.testId('hide-volume-embed')).toBeVisible();
  const e2 = await embedBoxes(a);
  await dragSplit(a, e2.split, -60);
  const e2b = await embedBoxes(a);
  await a.shot('no-match-embed');
  log('FT-4947', { e1, e1b, e2, e2b });
  for (const e of [e1, e1b, e2, e2b]) expect.soft(Math.abs(e.embed.bottom - e.host.bottom)).toBeLessThanOrEqual(1);
  expect.soft(e1b.embed.top - e1.embed.top).toBeGreaterThanOrEqual(-83);
  expect.soft(e1b.embed.top - e1.embed.top).toBeLessThanOrEqual(-77);
  expect.soft(e2b.embed.top - e2.embed.top).toBeGreaterThanOrEqual(-63);
  expect.soft(e2b.embed.top - e2.embed.top).toBeLessThanOrEqual(-57);
});
