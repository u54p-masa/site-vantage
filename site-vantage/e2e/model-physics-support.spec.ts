// 簡易物理の接地の除外範囲と控え・当たったまま始まるドラッグ・離した後の箱の縁の判定(機能試験 FT-4797・FT-4799・FT-4840〜FT-4843・FT-4886、test-functional/model-physics-support.yml。共通の手順は test-functional.md §2.19)。
// 各ケースは手順 PH から始めて自己完結させる(1 ケース 1 test、題に ID を名乗る)。
// 見本の部屋はドールハウス棟(面はサイト座標で −x 50・+x 62・−y 60・+y 68・床 0)と足元棟(同じ部屋に床のばらつき・ケーブル・壁際のケーブル・出っ張りなどを足す。§2.13)。補助は physics-helpers.ts。
import { expect, test } from '@playwright/test';
import { DOLLHOUSE_FOOT_SITE_ID, DOLLHOUSE_FOOT_SITE_NAME, DOLLHOUSE_SITE_ID, DOLLHOUSE_SITE_NAME, dollhouseFootSite, dollhouseRoomSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { type CropBox3, chooseViewOp } from './support/crop.ts';
import { type PhysicsSite, EPS, dragHandleTo, dragRing, floorAt, judgeJ, openPhysicsSite, overlaysOf, physicsProbe, placeShape, positionOf, pressMove, quaternionOf, relocate, rotateMode, selectMove, setMoveStep, topView, zAngleDeg } from './physics-helpers.ts';

const ROOM: PhysicsSite = { name: DOLLHOUSE_SITE_NAME, id: DOLLHOUSE_SITE_ID };
const FOOT: PhysicsSite = { name: DOLLHOUSE_FOOT_SITE_NAME, id: DOLLHOUSE_FOOT_SITE_ID };

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ extraSites: [dollhouseRoomSite(), dollhouseFootSite()] });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

/** 床より 1.1 m 下まで広げた箱(箱の底面は z −1.1)。落下先に置いた c1 の上面 −0.1 が床からクリアランスより離れ、落ちた位置で床の点に当たらない(FT-4799)。 */
const FALL_BOX: CropBox3 = { center: [56, 64, 0.95], size: [12, 8, 4.1], yaw: 0 };

/** アプリを起動して手順 PH を済ませる(箱を変えるケースは box を渡す)。 */
async function start(caseId: string, site: PhysicsSite, box?: CropBox3): Promise<AppHandle> {
  test.setTimeout(8 * 60_000);
  app = await launchApp({ caseId });
  await openPhysicsSite(app, fake, site, box);
  return app;
}

type P3 = { x: number; y: number; z: number };

/** |actual − expected| ≤ tol(読みの丸めの余裕 EPS を足す)。 */
const near = (actual: number, expected: number, tol: number, label: string): void => {
  expect(Math.abs(actual - expected), `${label}: ${actual} と ${expected}(± ${tol})`).toBeLessThanOrEqual(tol + EPS);
};
const within = (v: number, lo: number, hi: number, label: string): void => {
  expect(v, `${label}: ${v}`).toBeGreaterThanOrEqual(lo - EPS);
  expect(v, `${label}: ${v}`).toBeLessThanOrEqual(hi + EPS);
};
const atMost = (v: number, hi: number, label: string): void => {
  expect(v, `${label}: ${v}`).toBeLessThanOrEqual(hi + EPS);
};

/** 判定 J の data-kind が kind になるのを待つ(空は出ていない)。 */
const expectKind = async (a: AppHandle, kind: string): Promise<void> => {
  await expect.poll(async () => (await judgeJ(a)).kind, { timeout: 10_000 }).toBe(kind);
};

/** 鳥瞰の向きにして落ち着くのを待つ。 */
async function birdView(a: AppHandle): Promise<void> {
  await chooseViewOp(a.page, 'view-orient-bird');
  await a.waitSettled();
  await a.page.waitForTimeout(300);
}

/** 底の高さ(立方体 c1 の中心 − 0.5)。 */
const bottom = (p: P3): number => p.z - 0.5;

/** 1 cm の刻みで axis の向き(sign)へ ± のボタンを押し、until が真になったら止める(上限 times 回)。止めた position を返す。 */
async function pressUntil(a: AppHandle, title: string, axis: 'x' | 'y' | 'z', sign: 1 | -1, until: (p: P3, j: { kind: string }) => boolean, times = 200): Promise<P3> {
  await setMoveStep(a, 10);
  for (let i = 0; i < times; i++) {
    await pressMove(a, axis, sign);
    const p = await positionOf(a, title);
    if (until(p, await judgeJ(a))) return p;
  }
  throw new Error(`${title} の ${axis} を ${times} 回押しても止める条件にならない`);
}

test('FT-4797 床のばらつきと段差の高さ以下のケーブルの上に置いても持ち上がらず、段差より高い出っ張りには当たる', async () => {
  const a = await start('FT-4797', FOOT);
  await placeShape(a, 'box-g', 'c1', 53, 62);
  await birdView(a);
  const g0 = await positionOf(a, 'box-g');
  await dragHandleTo(a, 'box-g', 'z', [g0.x, g0.y, g0.z + 0.1]);
  const g = await positionOf(a, 'box-g');
  console.log(`FT-4797 box-g ${JSON.stringify(g)} J=${JSON.stringify(await judgeJ(a))}`);
  near(bottom(g), 0.03, 0.005, 'box-g の底');
  expect((await judgeJ(a)).contacts).toBe(0);
  expect(overlaysOf(await physicsProbe(a))).toEqual([]);
  await topView(a);
  await placeShape(a, 'box-h', 'c1', 56, 62);
  const h = await positionOf(a, 'box-h');
  console.log(`FT-4797 box-h ${JSON.stringify(h)} J=${JSON.stringify(await judgeJ(a))}`);
  near(bottom(h), 0.02, 0.005, 'box-h の底');
  await expectKind(a, 'hit');
  expect((await judgeJ(a)).contacts).toBeGreaterThanOrEqual(1);
  expect(overlaysOf(await physicsProbe(a))).toContainEqual(['box-h', 'hit']);
});

test('FT-4799 床にクリアランスより近く当たったまま置かれた立方体を水平にドラッグすると、止まらずに動き、床の上へ戻らず落下先(箱の底)まで落ち、再配置のクリックで床の上へ戻る', async () => {
  const a = await start('FT-4799', ROOM, FALL_BOX);
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await setMoveStep(a, 10);
  await pressMove(a, 'z', -1);
  const p0 = await positionOf(a, 'box-a');
  near(bottom(p0), 0.01, 0.005, '下げた底');
  await expectKind(a, 'hit');
  let before: P3 | null = null;
  await dragHandleTo(a, 'box-a', 'x', [54, p0.y, p0.z], { beforeUp: async () => void (before = await positionOf(a, 'box-a')) });
  const after = await positionOf(a, 'box-a');
  console.log(`FT-4799 離す前 ${JSON.stringify(before)} 離した後 ${JSON.stringify(after)}`);
  for (const [label, p] of [['離す前', before!], ['離した後', after]] as const) {
    near(p.x, 54, 0.05, `${label} x`);
    // 床を支持に選ばず、床 + クリアランスへ戻らずに箱の底(z −1.1)まで落ちる。
    near(bottom(p), -1.1, 0.003, `${label} 底`);
  }
  await expectKind(a, '');
  // 再配置のクリック(水平)で床の点 Q から落とし直すと床の上へ戻る。
  const q = await floorAt(a, [58.5, 65.5, 0], 'FT-4799 Q');
  await relocate(a, 'box-a', 'horizontal', 'origin', q.at);
  const r = await positionOf(a, 'box-a');
  console.log(`FT-4799 再配置の後 ${JSON.stringify(r)} Q=${JSON.stringify(q.hit.point)}`);
  near(r.x, q.hit.point.x, 0.01, '再配置の x');
  near(r.y, q.hit.point.y, 0.01, '再配置の y');
  near(bottom(r), 0.02, 0.005, '再配置の底');
  await expectKind(a, '');
});

test('FT-4840 壁にめり込んだ立方体は、壁へ押してもめり込みが深くならず、底が上がらず、壁に沿って滑らず、沿う軸と離れる向きへは動いて壁の外へ抜け出せる', async () => {
  const a = await start('FT-4840', ROOM);
  await placeShape(a, 'box-a', 'c1', 56, 67.3);
  const pa = await pressUntil(a, 'box-a', 'y', 1, (p) => p.y + 0.5 > 68.005);
  console.log(`FT-4840 めり込んだ位置 ${JSON.stringify(pa)}`);
  within(pa.y + 0.5, 68.005, 68.016, '+y の面');
  await expectKind(a, 'hit');
  await selectMove(a, 'box-a');
  let before: P3 | null = null;
  let jPush = '';
  await dragHandleTo(a, 'box-a', 'xy', [pa.x + 0.3, 69, pa.z], {
    beforeUp: async () => {
      before = await positionOf(a, 'box-a');
      jPush = (await judgeJ(a)).kind;
    },
  });
  const after = await positionOf(a, 'box-a');
  console.log(`FT-4840 壁へ押す 離す前 ${JSON.stringify(before)} J=${jPush} 離した後 ${JSON.stringify(after)}`);
  // 止めた移動は当たりを出す(機能設計 §65.8)。
  expect(jPush).toBe('hit');
  for (const [label, p] of [['離す前', before!], ['離した後', after]] as const) {
    atMost(p.y, pa.y + 0.001, `${label} y`);
    near(p.x, pa.x, 0.002, `${label} x`);
    atMost(p.z, pa.z + 0.002, `${label} z`);
  }
  let jAlong = '';
  await dragHandleTo(a, 'box-a', 'x', [pa.x - 1, pa.y, pa.z], { beforeUp: async () => void (jAlong = (await judgeJ(a)).kind) });
  const along = await positionOf(a, 'box-a');
  // 当たったまま始まった移動で、当たりが悪くならない向きへ動けたときは当たりを出さない(離す前・離した後とも。機能設計 §65.8)。
  console.log(`FT-4840 沿う 離す前 J=${jAlong} 離した後 ${JSON.stringify(along)} J=${JSON.stringify(await judgeJ(a))}`);
  expect(jAlong).toBe('');
  await expectKind(a, '');
  near(along.x, pa.x - 1, 0.05, '沿う x');
  atMost(along.y, pa.y + 0.001, '沿う y');
  atMost(along.z, pa.z + 0.002, '沿う z');
  await dragHandleTo(a, 'box-a', 'y', [along.x, 66.5, pa.z]);
  const out = await positionOf(a, 'box-a');
  near(out.y, 66.5, 0.05, '離れた y');
  near(bottom(out), 0.02, 0.005, '離れた底');
  await expectKind(a, '');
});

test('FT-4841 壁際の段差より低いケーブルのすぐ横に置き直した立方体は当たりにならず、壁へ向けたドラッグでケーブルの手前で止まらずに壁の手前まで近づける', async () => {
  const a = await start('FT-4841', FOOT);
  await placeShape(a, 'box-m', 'c1', 57, 61);
  const p1 = await pressUntil(a, 'box-m', 'y', -1, (p) => p.y - 0.5 <= 60.215);
  console.log(`FT-4841 ケーブルの横 ${JSON.stringify(p1)} J=${JSON.stringify(await judgeJ(a))}`);
  within(p1.y - 0.5, 60.205 + 1e-6, 60.215, '−y の面');
  await expectKind(a, 'hit');
  await birdView(a);
  await dragHandleTo(a, 'box-m', 'z', [p1.x, p1.y, p1.z + 0.1]);
  const p2 = await positionOf(a, 'box-m');
  near(bottom(p2), 0.02, 0.005, '置き直した底');
  near(p2.y - 0.5, p1.y - 0.5, 0.002, '置き直した −y の面');
  await expectKind(a, '');
  await topView(a);
  await dragHandleTo(a, 'box-m', 'y', [p2.x, 59.5, p2.z]);
  const p3 = await positionOf(a, 'box-m');
  console.log(`FT-4841 壁へ ${JSON.stringify(p3)}`);
  within(p3.y - 0.5, 60.02, 60.07, '壁の手前の −y の面');
  near(bottom(p3), 0.02, 0.005, '壁の手前の底');
});

test('FT-4842 置き直した直後に数えない足元の低い物の点は、± のボタンで動かすと数え、元の位置へ戻しても数えたままで、落とし直すと再び数えない', async () => {
  const a = await start('FT-4842', FOOT);
  await placeShape(a, 'box-g', 'c1', 53, 62);
  await birdView(a);
  const g0 = await positionOf(a, 'box-g');
  await dragHandleTo(a, 'box-g', 'z', [g0.x, g0.y, g0.z + 0.1]);
  const P1 = await positionOf(a, 'box-g');
  near(bottom(P1), 0.03, 0.005, '置き直した底');
  await expectKind(a, '');
  await setMoveStep(a, 10);
  await pressMove(a, 'x', 1);
  console.log(`FT-4842 +x ${JSON.stringify(await positionOf(a, 'box-g'))} J=${JSON.stringify(await judgeJ(a))}`);
  await expectKind(a, 'hit');
  expect((await judgeJ(a)).contacts).toBeGreaterThanOrEqual(1);
  await pressMove(a, 'x', -1);
  const back = await positionOf(a, 'box-g');
  for (const k of ['x', 'y', 'z'] as const) near(back[k], P1[k], 0.001, `戻した ${k}`);
  await expectKind(a, 'hit');
  expect((await judgeJ(a)).contacts).toBeGreaterThanOrEqual(1);
  await dragHandleTo(a, 'box-g', 'z', [back.x, back.y, back.z + 0.1]);
  near(bottom(await positionOf(a, 'box-g')), 0.03, 0.005, '落とし直した底');
  await expectKind(a, '');
});

test('FT-4843 壁にクリアランスより近く当たったまま置かれた立方体は、Z まわりの輪で回すと始めの角度に留まり、Z の軸では壁に沿って上へ動ける', async () => {
  const a = await start('FT-4843', ROOM);
  await placeShape(a, 'box-a', 'c1', 56, 67.3);
  const pa = await pressUntil(a, 'box-a', 'y', 1, (_p, j) => j.kind === 'hit');
  await rotateMode(a, 'box-a');
  let qBefore: { x: number; y: number; z: number; w: number } | null = null;
  let jBefore = '';
  await dragRing(a, 'rz', 30, {
    beforeUp: async () => {
      qBefore = await quaternionOf(a, 'box-a');
      jBefore = (await judgeJ(a)).kind;
    },
  });
  const qAfter = await quaternionOf(a, 'box-a');
  console.log(`FT-4843 回転 離す前 ${JSON.stringify(qBefore)} 離した後 ${JSON.stringify(qAfter)}`);
  expect(zAngleDeg(qBefore!)).toBeLessThan(1);
  expect(zAngleDeg(qAfter)).toBeLessThan(1);
  expect(jBefore).toBe('hit');
  await birdView(a);
  await selectMove(a, 'box-a');
  let before: P3 | null = null;
  await dragHandleTo(a, 'box-a', 'z', [pa.x, pa.y, pa.z + 0.3], { beforeUp: async () => void (before = await positionOf(a, 'box-a')) });
  const after = await positionOf(a, 'box-a');
  console.log(`FT-4843 Z の軸 離す前 ${JSON.stringify(before)} 離した後 ${JSON.stringify(after)}`);
  expect(before!.z).toBeGreaterThanOrEqual(pa.z + 0.1 - EPS);
  near(before!.x, pa.x, 0.003, '離す前 x');
  near(before!.y, pa.y, 0.003, '離す前 y');
  near(bottom(after), 0.02, 0.005, '離した後の底');
});

/** x 53〜59 の箱(索引の範囲はその 0.2 m 外の 59.2 まで)。範囲の縁の近くの床に立方体を置ける。 */
const EDGE_BOX: CropBox3 = { center: [56, 64, 1.5], size: [6, 8, 3], yaw: 0 };

test('FT-4886 箱の縁の近くで回して縁で止めた立方体は、離した後も落とし直しで位置が変わらなければ「箱の縁で止めました」のまま', async () => {
  const a = await start('FT-4886', ROOM, EDGE_BOX);
  await placeShape(a, 'box-e', 'c1', 58.6, 64);
  const p0 = await positionOf(a, 'box-e');
  console.log(`FT-4886 置いた位置 ${JSON.stringify(p0)} J=${JSON.stringify(await judgeJ(a))}`);
  near(bottom(p0), 0.02, 0.005, '置いた底');
  await expectKind(a, '');
  await rotateMode(a, 'box-e');
  let jBefore = '';
  await dragRing(a, 'rz', 30, { beforeUp: async () => void (jBefore = (await judgeJ(a)).kind) });
  const q = await quaternionOf(a, 'box-e');
  const p1 = await positionOf(a, 'box-e');
  console.log(`FT-4886 回した 離す前 J=${jBefore} 離した後 q=${JSON.stringify(q)} p=${JSON.stringify(p1)} 角 ${zAngleDeg(q)}° J=${JSON.stringify(await judgeJ(a))}`);
  expect(jBefore).toBe('edge');
  expect(zAngleDeg(q)).toBeLessThan(29);
  near(p1.x, p0.x, 0.002, '離した後 x');
  near(p1.y, p0.y, 0.002, '離した後 y');
  near(bottom(p1), 0.02, 0.005, '離した後の底');
  // 離した後の落とし直しで位置が変わらないので、縁の判定を保つ(機能設計 §65.8)。
  await a.page.waitForTimeout(500);
  expect((await judgeJ(a)).kind).toBe('edge');
});
