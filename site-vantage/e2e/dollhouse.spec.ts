// ドールハウス・オービット・階の切り取り・点の大きさの方式・背景色の見本(正常系。機能試験仕様 §2.13、機能設計 §11・§2.5.2・§2.6)。
// (1) ドールハウス棟(dollhouse-room.ts。法線 normal_oct16 を持つ 12 × 8 × 3 m の部屋)で、オービットで外から見ると手前の壁の色が出て、
//     ドールハウスにするとその位置が奥の壁か床の色に替わり、視点は動かない。法線の無い Alpha 現場はドールハウスでも画面が変わらない。
// (2) Alpha 現場に階 3 つの site_model を置き、階の切り取りの入切・スライダー・階の選択で上のノードを外す(以前のドールハウスの見本の流れ)。
// (3) 点の大きさの方式は既定で減衰で、近い点ほど大きく描かれる。背景は既定で黒で、プリセットで替わり、再起動の後も残る。
// (4) 屋根つきの棟(dollhouse-room.ts の dollhouseRoofSite)で、ドールハウスの間は上から見て描かない屋根の点を拾わない(FT-1609)。
// ケース全部の実装と結果の記録は試験実行者の担当。表示の状態はレンダラの試験の口(shared/test-probe.ts の dollhouse)で読む。
import { expect, test } from '@playwright/test';
import { DOLLHOUSE_COLORS, DOLLHOUSE_ROOF_SITE_NAME, DOLLHOUSE_ROOM, DOLLHOUSE_SITE_NAME, dollhouseRoofSite, dollhouseRoomSite, dollhouseSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { decodePng, type Image } from './support/pixels.ts';
import { chooseViewOp, closeDisplaySettings, openDisplayDetail, openDisplaySettings } from './support/display.ts';

interface ProbeDollhouse {
  readonly mode: string;
  readonly camera: string;
  readonly cut: boolean;
  readonly ceiling: number | null;
  readonly orbit: { readonly target: readonly number[]; readonly distance: number; readonly yaw: number; readonly pitch: number } | null;
  readonly floors: number;
  readonly withNormals: number;
  readonly backfacing: number;
}
type Vec3 = readonly [number, number, number];

/** Alpha 現場の見本の階(以前のドールハウスの見本と同じ)。 */
const SITE_MODEL = [
  {
    name: 'Building A',
    children: [
      { name: '1F', scs_z_min: 0, scs_z_max: 4 },
      { name: '2F', scs_z_min: 4, scs_z_max: 8 },
      { name: '3F', scs_z_min: 8, scs_z_max: 12 },
    ],
  },
];
/** Alpha 現場の全部のノードを描いたときと、z が 8〜16 の子を除いたときの表示点数。 */
const ALL = 18_000;
const LOWER = 10_000;

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ extraSites: [dollhouseRoomSite(), dollhouseRoofSite()] });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

function probeDollhouse(a: AppHandle): Promise<ProbeDollhouse> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { dollhouse(): ProbeDollhouse | null } }).__siteVantageTestRenderer.dollhouse()!);
}

/** 口 V の視点の位置(点群の表示でも読める)。 */
function viewPosition(a: AppHandle): Promise<readonly number[]> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { panoView(): { position: number[] | null } | null } }).__siteVantageTestRenderer.panoView()!.position!);
}

function project(a: AppHandle, p: Vec3): Promise<{ x: number; y: number } | null> {
  return a.page.evaluate((q) => (globalThis as unknown as { __siteVantageTestRenderer: { project(p: { x: number; y: number; z: number }): { x: number; y: number } | null } }).__siteVantageTestRenderer.project(q), { x: p[0], y: p[1], z: p[2] });
}

/** view-canvas のスクリーンショット(CSS px → 画素の倍率つき)。 */
async function canvasImage(a: AppHandle): Promise<{ img: Image; scale: number }> {
  const canvas = a.testId('view-canvas');
  const img = decodePng(await canvas.screenshot());
  const box = (await canvas.boundingBox())!;
  return { img, scale: img.width / box.width };
}

/** CSS px の位置の 5 × 5 画素の平均の色。 */
function colorAt(img: Image, scale: number, x: number, y: number): [number, number, number] {
  const cx = Math.round(x * scale);
  const cy = Math.round(y * scale);
  const sum = [0, 0, 0];
  let n = 0;
  for (let j = cy - 2; j <= cy + 2; j++) for (let i = cx - 2; i <= cx + 2; i++) {
    if (i < 0 || j < 0 || i >= img.width || j >= img.height) continue;
    for (let k = 0; k < 3; k++) sum[k]! += img.rgb[(j * img.width + i) * 3 + k]!;
    n++;
  }
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n];
}

/** CSS px の位置の 9 × 9 画素のうち、点の画素(背景の黒でない画素)の平均の色。点の画素が無ければ null。 */
function pointColorAt(img: Image, scale: number, x: number, y: number): [number, number, number] | null {
  const cx = Math.round(x * scale);
  const cy = Math.round(y * scale);
  const sum = [0, 0, 0];
  let n = 0;
  for (let j = cy - 4; j <= cy + 4; j++) for (let i = cx - 4; i <= cx + 4; i++) {
    if (i < 0 || j < 0 || i >= img.width || j >= img.height) continue;
    const o = (j * img.width + i) * 3;
    if (img.rgb[o]! + img.rgb[o + 1]! + img.rgb[o + 2]! <= 60) continue;
    for (let k = 0; k < 3; k++) sum[k]! += img.rgb[o + k]!;
    n++;
  }
  return n === 0 ? null : [sum[0]! / n, sum[1]! / n, sum[2]! / n];
}


/** 色を部屋の面の色のうち最も近いものの名前に分ける(点の縁の暗い画素で平均がくすんでも面を取り違えないため、色の向きで比べる)。 */
function surfaceOf(c: readonly number[] | null): string {
  if (c === null) return 'background';
  const unit = (v: readonly number[]): number[] => {
    const l = Math.hypot(v[0]!, v[1]!, v[2]!);
    return v.map((x) => x / l);
  };
  const u = unit(c);
  let best = 'background';
  let score = -Infinity;
  for (const [name, color] of Object.entries(DOLLHOUSE_COLORS)) {
    const w = unit(color);
    const d = u[0]! * w[0]! + u[1]! * w[1]! + u[2]! * w[2]!;
    if (d > score) [best, score] = [name, d];
  }
  return best;
}

/** canvas で最も多い色(背景の色。8 段に丸めて数える)。 */
function modeColor(img: Image): [number, number, number] {
  const counts = new Map<number, number>();
  for (let i = 0; i < img.rgb.length; i += 3) {
    const k = ((img.rgb[i]! >> 3) << 10) | ((img.rgb[i + 1]! >> 3) << 5) | (img.rgb[i + 2]! >> 3);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const k = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  return [((k >> 10) & 31) * 8, ((k >> 5) & 31) * 8, (k & 31) * 8];
}

/** 背景でない画素の割合(矩形の中。背景は黒の近く)。 */
function coverage(img: Image, x0: number, y0: number, x1: number, y1: number): number {
  let lit = 0;
  let all = 0;
  for (let y = Math.floor(y0); y < y1; y++) for (let x = Math.floor(x0); x < x1; x++) {
    const o = (y * img.width + x) * 3;
    all++;
    if (img.rgb[o]! + img.rgb[o + 1]! + img.rgb[o + 2]! > 60) lit++;
  }
  return lit / all;
}

/** オービットの視点の位置(注視点 − 向き × 距離)。 */
function orbitEye(o: NonNullable<ProbeDollhouse['orbit']>): Vec3 {
  const r = Math.PI / 180;
  const d: Vec3 = [Math.cos(o.pitch * r) * Math.cos(o.yaw * r), Math.cos(o.pitch * r) * Math.sin(o.yaw * r), Math.sin(o.pitch * r)];
  return [o.target[0]! - d[0] * o.distance, o.target[1]! - d[1] * o.distance, o.target[2]! - d[2] * o.distance];
}

/** カメラに最も向いている壁(外向きの向きとカメラへの向きの内積が最大)の中央(サイト座標)と色。 */
function nearWall(eye: Vec3): { readonly point: Vec3; readonly color: readonly number[]; readonly name: string } {
  const R = DOLLHOUSE_ROOM;
  const center = dollhouseSite([R.x / 2, R.y / 2, R.z / 2]);
  const walls = [
    { name: 'px', out: [1, 0, 0], point: [R.x, R.y / 2, R.z / 2], color: DOLLHOUSE_COLORS.px },
    { name: 'nx', out: [-1, 0, 0], point: [0, R.y / 2, R.z / 2], color: DOLLHOUSE_COLORS.nx },
    { name: 'py', out: [0, 1, 0], point: [R.x / 2, R.y, R.z / 2], color: DOLLHOUSE_COLORS.py },
    { name: 'ny', out: [0, -1, 0], point: [R.x / 2, 0, R.z / 2], color: DOLLHOUSE_COLORS.ny },
  ] as const;
  const to = [eye[0] - center[0], eye[1] - center[1]];
  const best = [...walls].sort((a, b) => b.out[0] * to[0]! + b.out[1] * to[1]! - (a.out[0] * to[0]! + a.out[1] * to[1]!))[0]!;
  return { point: dollhouseSite(best.point as unknown as Vec3), color: best.color, name: best.name };
}

async function openRoom(a: AppHandle): Promise<void> {
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(DOLLHOUSE_SITE_NAME);
  await a.waitSettled();
}

test('ドールハウスの見本 外から見ると手前の壁が消えて奥が見え、視点は動かず、オービット・階の切り取りと互いに独立する', async () => {
  app = await launchApp({ caseId: 'dollhouse-sample' });
  await openRoom(app);
  // 階の切り取りは断面の区画に在る(機能設計 §21.11)。
  await app.openSection('clip');

  // 通常・一人称・階の切り取りは切りで始まり、描いている点は全部が法線を持つ。
  let p = await probeDollhouse(app);
  expect(p).toMatchObject({ mode: 'normal', camera: 'firstPerson', cut: false, ceiling: null, orbit: null });
  expect(p.withNormals).toBe(await app.drawnPoints());
  await expect(app.testId('view-dollhouse-toggle')).toHaveAttribute('aria-pressed', 'false');
  // 上部の道具の並び(FT-1608): 点群 / パノラマは左端、全体を表示は右端。点群の表示の道具は
  // ドールハウス → オービット → オルソ → クロップの順のアイコンの入切の組。全体を表示もアイコンだけ(入切でない)。
  const canvasBox = (await app.testId('view-canvas').boundingBox())!;
  const kindBox = (await app.testId('view-kind-cloud').boundingBox())!;
  const fitBox = (await app.testId('view-fit').boundingBox())!;
  // 2026-11-06 の中央パネルのレイアウト(§58)から、帯の左端にはペインのメニュー(≡)が入るので、点群 / パノラマはその右 8 px。
  const menuBox = (await app.testId('pane-menu-top-left').boundingBox())!;
  expect(Math.abs(menuBox.x - canvasBox.x - 8)).toBeLessThanOrEqual(1);
  expect(Math.abs(kindBox.x - (menuBox.x + menuBox.width) - 8)).toBeLessThanOrEqual(1);
  expect(Math.abs(kindBox.y - fitBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(canvasBox.x + canvasBox.width - (fitBox.x + fitBox.width) - 8)).toBeLessThanOrEqual(1);
  const group = app.testId('view-cloud-tools');
  const order = await group.locator('button').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order).toEqual(['view-dollhouse-toggle', 'view-orbit', 'view-projection', 'view-crop']);
  for (const id of order) {
    const btn = app.testId(id!);
    expect((await btn.innerText()).trim(), id!).toBe('');
    await expect(btn.locator('svg')).toHaveCount(1);
    await expect(btn).toHaveAttribute('aria-pressed', /^(true|false)$/);
    const title = await btn.getAttribute('title');
    expect(title, id!).toBeTruthy();
    expect(await btn.getAttribute('aria-label'), id!).toBe(title);
  }
  // 組は隙間なく並ぶ(隣り合うボタンの境目の重なりは 1 px)。
  const boxes = await Promise.all(order.map(async (id) => (await app!.testId(id!).boundingBox())!));
  for (let i = 1; i < boxes.length; i++) expect(Math.abs(boxes[i]!.x - (boxes[i - 1]!.x + boxes[i - 1]!.width))).toBeLessThanOrEqual(1.5);
  await expect(app.testId('view-dollhouse-toggle')).toHaveAttribute('title', /^(ドールハウス|Dollhouse)$/);
  const fit = app.testId('view-fit');
  expect((await fit.innerText()).trim()).toBe('');
  await expect(fit.locator('svg')).toHaveCount(1);
  expect(await fit.getAttribute('aria-pressed')).toBeNull();
  expect(await fit.getAttribute('aria-label')).toBe(await fit.getAttribute('title'));
  await expect(app.testId('view-mode-normal')).toHaveCount(0);
  await expect(app.testId('view-mode-dollhouse')).toHaveCount(0);
  await expect(app.testId('floor-cut-toggle')).not.toBeChecked();
  await expect(app.testId('floor-cut-floor')).toBeDisabled();

  // オービット(FT-1602): 入れても視点は動かず、全体を表示は今の向き(斜めに見下ろす)のまま箱を収める。表示の種類は通常のまま。
  const posBefore = await viewPosition(app);
  await app.testId('view-orbit').click();
  await expect.poll(async () => (await probeDollhouse(app!)).camera).toBe('orbit');
  const posAfter = await viewPosition(app);
  posAfter.forEach((v, i) => expect(v).toBeCloseTo(posBefore[i]!, 5));
  const orbitBefore = (await probeDollhouse(app)).orbit!;
  await app.testId('view-fit').click();
  await app.waitSettled();
  p = await probeDollhouse(app);
  expect(p.mode).toBe('normal');
  expect(p.orbit!.pitch).toBeLessThan(0);
  expect(p.orbit!.pitch).toBeCloseTo(orbitBefore.pitch, 6);
  expect(p.orbit!.yaw).toBeCloseTo(orbitBefore.yaw, 6);
  await expect(app.testId('view-orbit-mode')).toBeVisible();
  await expect(app.testId('view-dollhouse')).toHaveCount(0);

  // 手前の壁の中央の色(FT-1600)。
  const wall = nearWall(orbitEye(p.orbit!));
  const at = (await project(app, wall.point))!;
  expect(at).not.toBeNull();
  let shot = await canvasImage(app);
  const before = pointColorAt(shot.img, shot.scale, at.x, at.y)!;
  console.log(`dollhouse: 手前の壁 ${wall.name} 期待 ${wall.color.join(',')} 通常 ${before.map((v) => v.toFixed(0)).join(',')}`);
  expect(surfaceOf(before)).toBe(wall.name);
  await app.shot('orbit-normal');

  // ドールハウス: 手前の壁が消え、その位置に奥の壁か床が見える。視点は動かない。
  await app.testId('view-dollhouse-toggle').click();
  await expect.poll(async () => (await probeDollhouse(app!)).mode).toBe('dollhouse');
  await app.waitSettled();
  const inDollhouse = await probeDollhouse(app);
  expect(inDollhouse.orbit).toEqual(p.orbit);
  expect(inDollhouse.backfacing).toBeGreaterThan(0);
  await expect(app.testId('view-dollhouse')).toBeVisible();
  await expect(app.testId('view-dollhouse-toggle')).toHaveAttribute('aria-pressed', 'true');
  shot = await canvasImage(app);
  const after = pointColorAt(shot.img, shot.scale, at.x, at.y);
  console.log(`dollhouse: ドールハウス ${after?.map((v) => v.toFixed(0)).join(',') ?? '背景'}・裏側 ${inDollhouse.backfacing} / ${inDollhouse.withNormals} 点`);
  // 手前の壁の色が消える(奥の壁・床か、何も無ければ背景)。
  expect(surfaceOf(after)).not.toBe(wall.name);
  await app.shot('orbit-dollhouse');

  // 階の切り取りを入れてもドールハウスとオービットは変わらない(FT-1604)。
  await app.testId('floor-cut-toggle').check();
  await expect.poll(async () => (await probeDollhouse(app!)).cut).toBe(true);
  expect(await probeDollhouse(app)).toMatchObject({ mode: 'dollhouse', camera: 'orbit', cut: true });
  await expect(app.testId('floor-cut-floor')).toBeEnabled();
  const posOrbit = await viewPosition(app);
  await app.testId('view-orbit').click();
  await expect.poll(async () => (await probeDollhouse(app!)).camera).toBe('firstPerson');
  expect(await probeDollhouse(app)).toMatchObject({ mode: 'dollhouse', cut: true });
  // 切っても視点は動かない(FT-1602)。
  (await viewPosition(app)).forEach((v, i) => expect(v).toBeCloseTo(posOrbit[i]!, 5));
  await app.testId('floor-cut-toggle').uncheck();
  await expect.poll(async () => (await probeDollhouse(app!)).cut).toBe(false);
  expect(await probeDollhouse(app)).toMatchObject({ mode: 'dollhouse', camera: 'firstPerson' });

  // 通常へ戻すと手前の壁が戻る(オービットを入れ直すと同じ視点)。
  await app.testId('view-orbit').click();
  await app.testId('view-dollhouse-toggle').click();
  await expect.poll(async () => (await probeDollhouse(app!)).mode).toBe('normal');
  await expect(app.testId('view-dollhouse-toggle')).toHaveAttribute('aria-pressed', 'false');
  await app.waitSettled();
  shot = await canvasImage(app);
  const back = (await project(app, wall.point))!;
  expect(surfaceOf(pointColorAt(shot.img, shot.scale, back.x, back.y))).toBe(wall.name);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('ドールハウスの見本 法線の無い Alpha 現場はドールハウスでも画面が変わらない', async () => {
  app = await launchApp({ caseId: 'dollhouse-no-normals' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  expect((await probeDollhouse(app)).withNormals).toBe(0);
  const before = await app.testId('view-canvas').screenshot();
  await app.testId('view-dollhouse-toggle').click();
  await expect.poll(async () => (await probeDollhouse(app!)).mode).toBe('dollhouse');
  await app.waitSettled();
  expect((await probeDollhouse(app)).backfacing).toBe(0);
  const after = await app.testId('view-canvas').screenshot();
  const a = decodePng(before);
  const b = decodePng(after);
  // 右上の道具(押した見た目が替わる)と左下の地図を避けた、中央の半分の画素を比べる。
  let diff = 0;
  for (let y = Math.floor(a.height / 4); y < (a.height * 3) / 4; y++) for (let x = Math.floor(a.width / 4); x < (a.width * 3) / 4; x++) for (let k = 0; k < 3; k++) {
    const o = (y * a.width + x) * 3 + k;
    if (Math.abs(a.rgb[o]! - b.rgb[o]!) > 2) diff++;
  }
  expect(diff).toBe(0);
});

test('階の切り取りの見本 既定で切りで、入れると高さのスライダーと階の選択で上のノードを外し、切ると戻る', async () => {
  app = await launchApp({ caseId: 'floor-cut-sample' });
  fake.setSiteModel(101, SITE_MODEL);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openSection('clip');
  const ceilingIs = async (h: number | null): Promise<void> => {
    await expect.poll(async () => (await probeDollhouse(app!)).ceiling).toBe(h);
    await app!.waitSettled();
  };

  await expect.poll(async () => (await probeDollhouse(app!)).floors).toBe(3);
  await expect(app.testId('floor-cut-toggle')).not.toBeChecked();
  await expect(app.testId('floor-cut-floor')).toBeDisabled();
  await expect(app.testId('floor-cut-height')).toBeDisabled();
  expect(await app.drawnPoints()).toBe(ALL);

  // 入れる: 既定は床の最も高い 3F の床 + 2.5 m = 10.5 m。8 m より上なので全部描く。
  await app.testId('floor-cut-toggle').check();
  await ceilingIs(10.5);
  await expect(app.testId('view-floor-cut')).toContainText('10.5');
  await expect(app.testId('floor-cut-height-value')).toContainText('10.5');
  expect(await app.drawnPoints()).toBe(ALL);
  expect((await probeDollhouse(app)).mode).toBe('normal');

  // スライダー: 段 50 = 5.0 m で z 8〜16 の子を外す。右の端は切らない。
  await app.testId('floor-cut-height').fill('50');
  await ceilingIs(5);
  expect(await app.drawnPoints()).toBe(LOWER);
  await app.shot('slider-5m');
  const max = Number(await app.testId('floor-cut-height').getAttribute('max'));
  await app.testId('floor-cut-height').fill(String(max));
  await ceilingIs(null);
  await expect(app.testId('floor-cut-floor')).toHaveValue('none');
  expect(await app.drawnPoints()).toBe(ALL);

  // 階の選択: 1F → 2.5 m、3F → 10.5 m。
  await app.testId('floor-cut-floor').selectOption({ label: '1F' });
  await ceilingIs(2.5);
  await expect(app.testId('floor-cut-height')).toHaveValue('25');
  expect(await app.drawnPoints()).toBe(LOWER);
  await app.testId('floor-cut-floor').selectOption({ label: '3F' });
  await ceilingIs(10.5);
  expect(await app.drawnPoints()).toBe(ALL);
  await app.testId('floor-cut-floor').selectOption({ label: '1F' });
  await ceilingIs(2.5);

  // 切ると上を除かず、高さは覚えておく(入れ直すと 2.5 m)。
  await app.testId('floor-cut-toggle').uncheck();
  await ceilingIs(null);
  await expect(app.testId('view-floor-cut')).toHaveCount(0);
  expect(await app.drawnPoints()).toBe(ALL);
  await app.testId('floor-cut-toggle').check();
  await ceilingIs(2.5);
});

test('点の大きさと背景色の見本 既定は減衰と黒で、減衰では近い点が大きく、背景色は再起動の後も残る', async () => {
  app = await launchApp({ caseId: 'point-size-background-sample' });
  await openRoom(app);
  // 点の大きさと背景色は 3D 表示の帯の表示設定のポップオーバー(2026-11-07 に右パネルの表示の区画から移した。機能設計 §47.2)。
  // ポップオーバーは 3D 表示の左上に重なるので、画素を読む前に閉じる。
  await openDisplayDetail(app.page);
  await expect(app.testId('point-size-mode')).toHaveValue('attenuated');
  await expect(app.testId('point-size-value')).toHaveText('0.70');
  await closeDisplaySettings(app.page);

  // 背景は既定で黒(左上の隅は部屋の外)。
  let shot = await canvasImage(app);
  expect(modeColor(shot.img).every((v) => v <= 10)).toBe(true);

  // 部屋の中へ寄る: オービットのホイールで注視点(部屋の中心)の近くまで寄り、床を近くから見下ろす。
  await chooseViewOp(app.page, 'view-orbit');
  await expect.poll(async () => (await probeDollhouse(app!)).camera).toBe('orbit');
  const box = (await app.testId('view-canvas').boundingBox())!;
  await app.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 12; i++) await app.page.mouse.wheel(0, -300);
  await expect.poll(async () => (await probeDollhouse(app!)).orbit!.distance).toBeLessThan(2);
  await app.waitSettled();
  // 画面の下 1/4(近い床)の覆い方を、減衰と固定で比べる。
  const near = async (): Promise<number> => {
    const s = await canvasImage(app!);
    return coverage(s.img, s.img.width * 0.25, s.img.height * 0.75, s.img.width * 0.75, s.img.height * 0.95);
  };
  const attenuated = await near();
  await app.shot('near-attenuated');
  await openDisplayDetail(app.page);
  await app.testId('point-size-mode').selectOption('fixed');
  await expect(app.testId('point-size-value')).toHaveText('2 px');
  await closeDisplaySettings(app.page);
  await app.page.waitForTimeout(500);
  const fixed = await near();
  await app.shot('near-fixed');
  console.log(`point-size: 近い床の覆い 減衰 ${attenuated.toFixed(3)} 固定 ${fixed.toFixed(3)}`);
  expect(attenuated).toBeGreaterThan(fixed * 2);

  // 背景色: 白のプリセット。
  await openDisplaySettings(app.page);
  await app.testId('background-preset-white').click();
  await closeDisplaySettings(app.page);
  await app.page.waitForTimeout(300);
  shot = await canvasImage(app);
  const corner = (): [number, number, number] => modeColor(shot.img);
  expect(corner().every((v) => v >= 240)).toBe(true);
  await app.shot('background-white');

  // 再起動の後も白と固定が残る。
  await app.close();
  await app.launch();
  await app.selectInstance('inst1');
  await expect(app.testId('site-list').or(app.testId('login-start'))).toBeVisible();
  if ((await app.testId('login-start').count()) > 0) {
    await app.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await app.testId('site-list').waitFor();
  }
  await app.openSite(DOLLHOUSE_SITE_NAME);
  await app.waitSettled();
  await openDisplayDetail(app.page);
  await expect(app.testId('point-size-mode')).toHaveValue('fixed');
  await closeDisplaySettings(app.page);
  await app.page.waitForTimeout(300);
  shot = await canvasImage(app);
  expect(corner().every((v) => v >= 240)).toBe(true);

  // 既定に戻すと黒。
  await openDisplaySettings(app.page);
  await app.testId('background-reset').click();
  await closeDisplaySettings(app.page);
  await app.page.waitForTimeout(300);
  shot = await canvasImage(app);
  expect(corner().every((v) => v <= 10)).toBe(true);
});

/** 口の measurePick(計測のクリックと同じ拾い方)。 */
function measurePick(a: AppHandle, at: { x: number; y: number }): Promise<{ point: number[] } | null> {
  return a.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: { measurePick(x: number, y: number): { point: number[] } | null } }).__siteVantageTestRenderer.measurePick(x!, y!), [at.x, at.y]);
}

/** 口の measure() の計測の点。 */
function measurePoints(a: AppHandle): Promise<number[][][]> {
  return a.page.evaluate(() => ((globalThis as unknown as { __siteVantageTestRenderer: { measure(): { items: { points: number[][] }[] } } }).__siteVantageTestRenderer.measure().items.map((i) => i.points)));
}

test('FT-1609 ドールハウスの間は上から見て描いていない屋根の点を拾わず、屋根の中央のクリックで置いた計測の点がその下の床か壁になる', async () => {
  app = await launchApp({ caseId: 'dollhouse-pick' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite(DOLLHOUSE_ROOF_SITE_NAME);
  await app.waitSettled();
  // 先に計測の区画を開く(右パネルの幅で描く面が変わるので、画面の位置はその後に求める)。
  await app.openSection('measure');
  await app.testId('view-orbit').click();
  await expect.poll(async () => (await probeDollhouse(app!)).camera).toBe('orbit');
  await app.testId('view-fit').click();
  await app.waitSettled();
  // 全体を表示は今の向きのまま箱を収める(2026-11-06 の「全体を表示」の改め。FT-1602 と同じ)。屋根を上から斜めに見下ろしていればよい。
  expect((await probeDollhouse(app)).orbit!.pitch).toBeLessThan(0);
  const R = DOLLHOUSE_ROOM;
  const at = (await project(app, dollhouseSite([R.x / 2, R.y / 2, R.z])))!;
  expect(at).not.toBeNull();

  // 通常: 屋根の中央で屋根の点を拾う。
  const normal = await measurePick(app, at);
  expect(normal).not.toBeNull();
  expect(normal!.point[2]).toBeCloseTo(R.z, 1);

  // ドールハウス: 屋根は描かれず(法線は部屋の内側 −z で、上から見ると裏側)、同じ位置で拾うのはその下の床か奥の壁の点。
  await app.testId('view-dollhouse-toggle').click();
  await expect.poll(async () => (await probeDollhouse(app!)).mode).toBe('dollhouse');
  await app.waitSettled();
  const hidden = await measurePick(app, at);
  console.log(`dollhouse-pick: 通常 z=${normal!.point[2]!.toFixed(3)}・ドールハウス z=${hidden?.point[2]?.toFixed(3) ?? 'なし'}`);
  expect(hidden).not.toBeNull();
  expect(hidden!.point[2]).toBeLessThan(R.z - 0.2);
  await app.shot('dollhouse-pick');

  // 計測の点を 1 つ置く道具で同じ位置をクリックすると、置いた点も屋根でない。
  await app.testId('measure-kind-point').click();
  const box = (await app.testId('view-canvas').boundingBox())!;
  await app.page.mouse.click(box.x + at.x, box.y + at.y);
  await expect.poll(async () => (await measurePoints(app!)).length).toBe(1);
  const placed = (await measurePoints(app))[0]![0]!;
  expect(placed[2]).toBeLessThan(R.z - 0.2);
  for (let k = 0; k < 3; k++) expect(placed[k]).toBeCloseTo(hidden!.point[k]!, 3);

  // ドールハウスを切ると、同じ位置で屋根の点を拾う。
  await app.page.keyboard.press('Escape');
  await app.testId('view-dollhouse-toggle').click();
  await expect.poll(async () => (await probeDollhouse(app!)).mode).toBe('normal');
  await app.waitSettled();
  expect((await measurePick(app, at))!.point[2]).toBeCloseTo(R.z, 1);
});
