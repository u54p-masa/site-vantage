// 簡易物理と 3D モデルの操作の組み合わせ(機能試験 FT-4730〜FT-4755、機能試験仕様 §2.19、機能設計 §65)。FT-4756〜FT-4780 は model-physics-ops-2.spec.ts。
// 1 ケース 1 test で、どのケースも手順 PH(サイトを開いてクロップし、簡易物理を入れて構築済みまで待ち、上からの向きにする)から自己完結する。
// 手順 PC・PD・PS・PR・判定 J・口 PHY は physics-helpers.ts。部屋の面はサイト座標で −x 50・+x 62・−y 60・+y 68・床 0。立方体 c1 は原点が中心なので底は z − 0.5。
import { expect, test } from '@playwright/test';
import { DOLLHOUSE_ROOF_SITE_ID, DOLLHOUSE_ROOF_SITE_NAME, DOLLHOUSE_SITE_ID, DOLLHOUSE_SITE_NAME, DOLLHOUSE_SLANT_SITE_ID, DOLLHOUSE_SLANT_SITE_NAME, dollhouseRoofSite, dollhouseRoomSite, dollhouseSlantSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import {
  type PhysicsSite,
  axisAngleDeg,
  dragHandleTo,
  dropLibraryItem,
  EPS,
  floorAt,
  judgeJ,
  openPhysicsSite,
  overlaysOf,
  physicsProbe,
  pickPoint,
  placeCube,
  placeShape,
  positionOf,
  pressMove,
  probe,
  project,
  quaternionOf,
  readyGizmo,
  registerLibraryItem,
  relocate,
  rotateMode,
  selectMove,
  setMoveStep,
  setPhysics,
  setRotateStep,
  shapeGlb,
  statusOf,
  topView,
  waitReady,
} from './physics-helpers.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { chooseViewOp, setDollhouse, toggleCrop } from './support/crop.ts';

const DH: PhysicsSite = { name: DOLLHOUSE_SITE_NAME, id: DOLLHOUSE_SITE_ID };
const ROOF: PhysicsSite = { name: DOLLHOUSE_ROOF_SITE_NAME, id: DOLLHOUSE_ROOF_SITE_ID };
const SLANT: PhysicsSite = { name: DOLLHOUSE_SLANT_SITE_NAME, id: DOLLHOUSE_SLANT_SITE_ID };
/** FT-4739・FT-4740 の箱(索引の範囲の x の上端は 58 + 0.2)。 */
const NARROW_BOX = { center: [54, 64, 1.5] as [number, number, number], size: [8, 8, 3] as [number, number, number], yaw: 0 };

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ extraSites: [dollhouseRoomSite(), dollhouseRoofSite(), dollhouseSlantSite()] });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

/** 1 ケースの起こし(launchApp)。 */
async function start(caseId: string): Promise<AppHandle> {
  test.setTimeout(10 * 60_000);
  app = await launchApp({ caseId });
  return app;
}

/** 範囲の判定(下限・上限を含む)。 */
function within(v: number, lo: number, hi: number, label: string): void {
  expect(v, `${label} = ${v}`).toBeGreaterThanOrEqual(lo - EPS);
  expect(v, `${label} = ${v}`).toBeLessThanOrEqual(hi + EPS);
}
const near = (v: number, c: number, tol: number, label: string): void => within(v, c - tol, c + tol, label);

test('FT-4730 簡易物理が切なら、配置は落とさず、Y のドラッグは壁を通り抜け、再配置も落とさない', async () => {
  const a = await start('mpo-4730');
  await openPhysicsSite(a, fake, DH);
  await a.testId('model-physics-toggle').uncheck();
  await expect(a.testId('model-physics-toggle')).not.toBeChecked();
  const { hit: P, position: A } = await placeShape(a, 'box-a', 'c1', 56, 66);
  near(A.z, P.point.z, 0.01, 'za');
  await dragHandleTo(a, 'box-a', 'y', [A.x, 69, A.z]);
  const s = await positionOf(a, 'box-a');
  near(s.y, 69, 0.05, 'y');
  expect((await judgeJ(a)).kind).toBe('');
  expect((await physicsProbe(a)).overlays).toEqual([]);
  await setMoveStep(a, 100);
  await pressMove(a, 'z', 3);
  const q = await floorAt(a, [53, 62, 0], 'FT-4730 Q');
  await relocate(a, 'box-a', 'horizontal', 'origin', q.at);
  const r = await positionOf(a, 'box-a');
  console.log(`FT-4730 再配置の後 ${JSON.stringify(r)} Q=${JSON.stringify(q.hit.point)}`);
  near(r.x, q.hit.point.x, 0.01, 'x');
  near(r.y, q.hit.point.y, 0.01, 'y');
  near(r.z, A.z + 0.3, 0.001, 'z');
});

test('FT-4731 壁に食い込んで赤が出ている間に簡易物理を切ると赤が消え、入れ直すと ± のボタンの判定が戻る', async () => {
  const a = await start('mpo-4731');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 56, 67.3);
  await setMoveStep(a, 100);
  await pressMove(a, 'y', 3);
  const p1 = await positionOf(a, 'box-a');
  const j1 = await judgeJ(a);
  const o1 = overlaysOf(await physicsProbe(a));
  console.log(`FT-4731 押し込んだ後 ${JSON.stringify(p1)} J=${JSON.stringify(j1)} PHY=${JSON.stringify(o1)}`);
  near(p1.y, 67.6, 0.001, 'y');
  expect(j1.kind).toBe('hit');
  expect(o1).toContainEqual(['box-a', 'hit']);

  await a.testId('model-physics-toggle').uncheck();
  await a.page.waitForTimeout(300);
  expect((await judgeJ(a)).kind).toBe('');
  expect((await physicsProbe(a)).overlays).toEqual([]);

  await a.testId('model-physics-toggle').check();
  await waitReady(a, 60_000);
  await pressMove(a, 'y', -2);
  const j3 = await judgeJ(a);
  await pressMove(a, 'y', 1);
  const j4 = await judgeJ(a);
  console.log(`FT-4731 y 67.4 で ${JSON.stringify(j3)}、y 67.5 で ${JSON.stringify(j4)}`);
  expect(j3.kind).toBe('');
  expect(j4.kind).toBe('hit');
});

test('FT-4732 クロップを切ると状態が「クロップなし」になり、ドラッグは壁を通り抜け、再配置は落とさず、入れ直すと索引を用意する', async () => {
  const a = await start('mpo-4732');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 56, 66);
  await toggleCrop(a.page, false);
  await expect(a.testId('model-physics-toggle')).toBeChecked();
  await expect.poll(async () => (await statusOf(a)).text).toBe('索引: クロップなし');
  await expect(a.testId('model-physics')).toContainText('簡易物理にはクロップが必要です。');

  await selectMove(a, 'box-a');
  await dragHandleTo(a, 'box-a', 'y', [56, 69, 0.52]);
  near((await positionOf(a, 'box-a')).y, 69, 0.05, 'y');
  expect((await judgeJ(a)).kind).toBe('');

  await setMoveStep(a, 100);
  await pressMove(a, 'z', 3);
  const q = await floorAt(a, [53, 62, 0], 'FT-4732 Q');
  await relocate(a, 'box-a', 'horizontal', 'origin', q.at);
  const r = await positionOf(a, 'box-a');
  near(r.x, q.hit.point.x, 0.01, 'x');
  near(r.y, q.hit.point.y, 0.01, 'y');
  near(r.z - 0.5, 0.32, 0.005, '底');

  await toggleCrop(a.page, true);
  const seen: string[] = [];
  const deadline = Date.now() + 60_000;
  for (;;) {
    const st = await statusOf(a);
    seen.push(st.text);
    if (st.state === 'ready' && st.text !== '索引: クロップなし') break;
    if (Date.now() > deadline) break;
    await a.page.waitForTimeout(1000);
  }
  console.log(`FT-4732 入れ直した後の状態行 ${JSON.stringify([...new Set(seen)])}`);
  await waitReady(a, 1_000);
});

test('FT-4733 作り直しを中止して「箱が変わりました」の間も、古い索引で壁の手前で止まり、置いたモデルは床へ落とす', async () => {
  const a = await start('mpo-4733');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 56, 66);
  await a.testId('model-physics-rebuild').click();
  const cancelled = await a
    .testId('model-physics-cancel')
    .click({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  // 仕様: cancel が押せる前に構築済みになったら blocked として報告する。
  test.skip(!cancelled, 'FT-4733 blocked: model-physics-cancel が押せる前に構築済みになった');
  await expect.poll(async () => (await statusOf(a)).text).toBe('索引: 箱が変わりました(古い箱で判定中)');

  await selectMove(a, 'box-a');
  let j = { kind: '', contacts: 0 };
  await dragHandleTo(a, 'box-a', 'y', [56, 69, 0.52], { beforeUp: async () => void (j = await judgeJ(a)) });
  expect(j.kind).toBe('hit');
  within((await positionOf(a, 'box-a')).y + 0.5, 67.93, 67.98, '+y の面');

  const b = await placeShape(a, 'box-b', 'c1', 53, 63);
  near(b.position.z - 0.5, 0.02, 0.005, 'box-b の底');
});

test('FT-4734 壁ずりが切なら斜めのドラッグは壁の手前で止まるだけで、入に戻すと壁に沿って滑る', async () => {
  const a = await start('mpo-4734');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { slide: false });
  await placeShape(a, 'box-a', 'c1', 56, 66);
  await dragHandleTo(a, 'box-a', 'y', [56, 69, 0.52]);
  const Yw = (await positionOf(a, 'box-a')).y;
  within(Yw + 0.5, 67.93, 67.98, 'Yw + 0.5');

  let j = { kind: '', contacts: 0 };
  await dragHandleTo(a, 'box-a', 'xy', [53, 69, 0.52], { beforeUp: async () => void (j = await judgeJ(a)) });
  const s2 = await positionOf(a, 'box-a');
  console.log(`FT-4734 壁ずり切 J=${JSON.stringify(j)} ${JSON.stringify(s2)}`);
  expect(j.kind).toBe('hit');
  near(s2.x, 56, 0.05, 'x');
  near(s2.y, Yw, 0.01, 'y');

  await setPhysics(a, { slide: true });
  await dragHandleTo(a, 'box-a', 'xy', [s2.x - 3, 69, 0.52]);
  const s3 = await positionOf(a, 'box-a');
  console.log(`FT-4734 壁ずり入 ${JSON.stringify(s3)} x の減り ${(s2.x - s3.x).toFixed(3)}`);
  expect(s2.x - s3.x).toBeGreaterThanOrEqual(2);
  near(s3.y, Yw, 0.01, 'y');
});

test('FT-4735 積み重ねが切なら、立方体の上面を指して置いても再配置しても床へ落ち、重なって当たりになる', async () => {
  const a = await start('mpo-4735');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await setPhysics(a, { stack: false });
  const top = (await project(a, [56, 64, 1.02]))!;
  await placeCube(a, top, 'box-b', 'c1');
  const b = await positionOf(a, 'box-b');
  const jb = await judgeJ(a);
  const ob = overlaysOf(await physicsProbe(a));
  console.log(`FT-4735 box-b=${JSON.stringify(b)} J=${JSON.stringify(jb)} PHY=${JSON.stringify(ob)}`);
  near(b.z - 0.5, 0.02, 0.005, 'box-b の底');
  expect(jb.kind).toBe('hit');
  expect(ob).toContainEqual(['box-a', 'hit']);
  expect(ob).toContainEqual(['box-b', 'hit']);

  await placeShape(a, 'box-c', 'c1', 58.5, 64);
  await setMoveStep(a, 100);
  await pressMove(a, 'z', 15);
  await relocate(a, 'box-c', 'horizontal', 'origin', (await project(a, [56, 64, 1.02]))!);
  const c = await positionOf(a, 'box-c');
  const oc = overlaysOf(await physicsProbe(a));
  console.log(`FT-4735 box-c=${JSON.stringify(c)} PHY=${JSON.stringify(oc)}`);
  near(c.x, 56, 0.05, 'box-c の x');
  near(c.y, 64, 0.05, 'box-c の y');
  near(c.z - 0.5, 0.02, 0.005, 'box-c の底');
  expect(oc).toContainEqual(['box-c', 'hit']);

  await setPhysics(a, { stack: true });
  await placeCube(a, (await project(a, [56, 64, 1.02]))!, 'box-d', 'c1');
  const d = await positionOf(a, 'box-d');
  console.log(`FT-4735 box-d=${JSON.stringify(d)}`);
  near(d.z - 0.5, 1.04, 0.005, 'box-d の底');
});

test('FT-4736 当たり判定の相手が点群だけなら、モデルとは重なってよく、壁では止まる', async () => {
  const a = await start('mpo-4736');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await placeShape(a, 'box-b', 'c1', 58, 64);
  await setPhysics(a, { targetModels: false });
  await selectMove(a, 'box-a');
  let j = { kind: '', contacts: 0 };
  await dragHandleTo(a, 'box-a', 'x', [58, 64, 0.52], { beforeUp: async () => void (j = await judgeJ(a)) });
  expect(j.kind).toBe('');
  near((await positionOf(a, 'box-a')).x, 58, 0.05, 'x');
  await dragHandleTo(a, 'box-a', 'y', [58, 69, 0.52]);
  within((await positionOf(a, 'box-a')).y + 0.5, 67.93, 67.98, '+y の面');
});

test('FT-4737 当たり判定の相手がモデルだけなら、壁は通り抜け、モデルの手前で止まり、置くと箱の底面まで落ちる', async () => {
  const a = await start('mpo-4737');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await placeShape(a, 'box-b', 'c1', 58, 64);
  await setPhysics(a, { targetCloud: false });
  await selectMove(a, 'box-a');
  let j = { kind: '', contacts: 0 };
  let o: [string, string][] = [];
  await dragHandleTo(a, 'box-a', 'x', [58, 64, 0.52], {
    beforeUp: async () => {
      j = await judgeJ(a);
      o = overlaysOf(await physicsProbe(a));
    },
  });
  const s = await positionOf(a, 'box-a');
  console.log(`FT-4737 J=${JSON.stringify(j)} PHY=${JSON.stringify(o)} ${JSON.stringify(s)}`);
  expect(j.kind).toBe('hit');
  expect(o).toContainEqual(['box-a', 'hit']);
  expect(o).toContainEqual(['box-b', 'hit']);
  within(s.x + 0.5, 57.45, 57.5, '+x の面');
  // 目標は索引の範囲の中で、壁 68 を跨ぐ。
  await dragHandleTo(a, 'box-a', 'y', [s.x, 67.6, 0.52]);
  near((await positionOf(a, 'box-a')).y, 67.6, 0.05, 'y');
  const c = await placeShape(a, 'box-c', 'c1', 53, 62);
  near(c.position.z - 0.5, 0, 0.005, 'box-c の底');
});

test('FT-4738 当たり判定の相手がどちらも切なら、何にも当たらず、置く・再配置は箱の底面まで落とす', async () => {
  const a = await start('mpo-4738');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { targetCloud: false });
  await setPhysics(a, { targetModels: false });
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await placeShape(a, 'box-b', 'c1', 58, 64);
  const A = await positionOf(a, 'box-a');
  near(A.z - 0.5, 0, 0.005, 'box-a の底');
  await selectMove(a, 'box-a');
  const js: string[] = [];
  await dragHandleTo(a, 'box-a', 'x', [58, 64, A.z], { beforeUp: async () => void js.push((await judgeJ(a)).kind) });
  // Y の軸のハンドルへ持ち替えて 2 回目(目標は索引の範囲の中で縁に当てない)。
  await dragHandleTo(a, 'box-a', 'y', [58, 67.6, A.z], { beforeUp: async () => void js.push((await judgeJ(a)).kind) });
  const s = await positionOf(a, 'box-a');
  console.log(`FT-4738 途中の J ${JSON.stringify(js)} ${JSON.stringify(s)}`);
  expect(js).toEqual(['', '']);
  near(s.x, 58, 0.05, 'x');
  near(s.y, 67.6, 0.05, 'y');
  await setMoveStep(a, 100);
  await pressMove(a, 'z', 5);
  const q = await floorAt(a, [53, 62, 0], 'FT-4738 Q');
  await relocate(a, 'box-a', 'horizontal', 'origin', q.at);
  const r = await positionOf(a, 'box-a');
  near(r.x, q.hit.point.x, 0.01, 'x');
  near(r.y, q.hit.point.y, 0.01, 'y');
  near(r.z - 0.5, 0, 0.005, '底');
});

test('FT-4739 箱の外へのドラッグが止める(既定)なら、XY のドラッグは箱の縁で止まって縁に沿って滑り、赤は出さない', async () => {
  const a = await start('mpo-4739');
  await openPhysicsSite(a, fake, DH, NARROW_BOX);
  await placeShape(a, 'box-a', 'c1', 55, 63);
  let j = { kind: '', contacts: 0 };
  let o: [string, string][] = [];
  await dragHandleTo(a, 'box-a', 'x', [60, 63, 0.52], {
    beforeUp: async () => {
      j = await judgeJ(a);
      o = overlaysOf(await physicsProbe(a));
    },
  });
  const s = await positionOf(a, 'box-a');
  console.log(`FT-4739 J=${JSON.stringify(j)} PHY=${JSON.stringify(o)} ${JSON.stringify(s)}`);
  expect(j.kind).toBe('edge');
  expect(o).toEqual([]);
  within(s.x + 0.5, 58.15, 58.2, '+x の面');
  await dragHandleTo(a, 'box-a', 'xy', [60, 66, 0.52]);
  const t = await positionOf(a, 'box-a');
  within(t.x + 0.5, 58.15, 58.2, '+x の面');
  within(t.y, 65.5, 66.1, 'y');
});

test('FT-4740 箱の外へのドラッグが判定なしで出すなら、外では灰色になり、範囲へ戻ると判定と落とし直しが戻る', async () => {
  const a = await start('mpo-4740');
  await openPhysicsSite(a, fake, DH, NARROW_BOX);
  await setPhysics(a, { outside: 'free' });
  await placeShape(a, 'box-a', 'c1', 55, 63);
  await setMoveStep(a, 100);
  await pressMove(a, 'z', 3);
  let j = { kind: '', contacts: 0 };
  let o: [string, string][] = [];
  await dragHandleTo(a, 'box-a', 'x', [60, 63, 0.82], {
    beforeUp: async () => {
      j = await judgeJ(a);
      o = overlaysOf(await physicsProbe(a));
      await a.shot('ft4740-outside');
    },
  });
  const s = await positionOf(a, 'box-a');
  console.log(`FT-4740 外 J=${JSON.stringify(j)} PHY=${JSON.stringify(o)} ${JSON.stringify(s)}`);
  expect(j.kind).toBe('outside');
  expect(o).toContainEqual(['box-a', 'outside']);
  near(s.x, 60, 0.05, 'x');
  // 範囲の中にいる間の移動で落とし直されている。
  near(s.z - 0.5, 0.02, 0.005, '底');
  await dragHandleTo(a, 'box-a', 'x', [56, 63, 0.82]);
  const t = await positionOf(a, 'box-a');
  near(t.x, 56, 0.05, 'x');
  near(t.z - 0.5, 0.02, 0.005, '底');
  expect((await judgeJ(a)).kind).toBe('');
});

test('FT-4741 支持面が無いとき、落下先が箱の底面なら箱の底へ、フロアの Z なら階の床へ置く', async () => {
  const a = await start('mpo-4741');
  fake.setSiteModel(DOLLHOUSE_SITE_ID, [{ name: 'Building A', children: [{ name: '1F', scs_z_min: 0, scs_z_max: 3 }] }]);
  await openPhysicsSite(a, fake, DH, { center: [56, 64, 1.75], size: [12, 8, 2.5], yaw: 0 });
  const { at, hit: P } = await pickPoint(a, [56, 68, 3], 'FT-4741 P');
  await placeCube(a, at, 'box-a', 'c1');
  const A = await positionOf(a, 'box-a');
  console.log(`FT-4741 P=${JSON.stringify(P.point)} box-a=${JSON.stringify(A)}`);
  near(A.y + 0.5, 67.98, 0.01, 'y + 0.5');
  near(A.x, P.point.x, 0.01, 'x');
  near(A.z - 0.5, 0.5, 0.005, '底');

  await setPhysics(a, { fallback: 'floorZ' });
  // 上からの向きでは Z の矢印が中央と重なって掴めないので、鳥瞰に替えてから掴む(仕様の手順 PD は向きを書いていない)。
  await chooseViewOp(a.page, 'view-orient-bird');
  await a.waitSettled();
  await selectMove(a, 'box-a');
  await dragHandleTo(a, 'box-a', 'z', [A.x, A.y, A.z + 0.1]);
  const s = await positionOf(a, 'box-a');
  console.log(`FT-4741 フロアの Z ${JSON.stringify(s)}`);
  near(s.z - 0.5, 0, 0.005, '底');
});

test('FT-4742 クリアランスを 10 cm にすると、床の上 10 cm に置かれ、壁の 10 cm 手前で止まる', async () => {
  const a = await start('mpo-4742');
  await openPhysicsSite(a, fake, DH);
  await setPhysics(a, { clearanceCm: 10 });
  const { position: A } = await placeShape(a, 'box-a', 'c1', 56, 66);
  near(A.z - 0.5, 0.1, 0.005, '底');
  await dragHandleTo(a, 'box-a', 'y', [56, 69, A.z]);
  within((await positionOf(a, 'box-a')).y + 0.5, 67.85, 67.9, '+y の面');
});

test('FT-4743 段差の既定 3 cm で、2 cm の板はドラッグで乗り越えて上に乗り、5 cm の板の手前では止まる', async () => {
  const a = await start('mpo-4743');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'slab-a', 's2', 56, 64);
  await placeShape(a, 'slab-b', 's5', 53, 64);
  await placeShape(a, 'box-a', 'c1', 56, 62);
  await selectMove(a, 'box-a');
  await dragHandleTo(a, 'box-a', 'y', [56, 64, 0.52]);
  const s1 = await positionOf(a, 'box-a');
  console.log(`FT-4743 slab-a の上 ${JSON.stringify(s1)}`);
  near(s1.y, 64, 0.05, 'y');
  near(s1.z - 0.5, 0.06, 0.005, '底');
  let j = { kind: '', contacts: 0 };
  let o: [string, string][] = [];
  await dragHandleTo(a, 'box-a', 'x', [52, 64, s1.z], {
    beforeUp: async () => {
      j = await judgeJ(a);
      o = overlaysOf(await physicsProbe(a));
    },
  });
  const s2 = await positionOf(a, 'box-a');
  console.log(`FT-4743 slab-b の手前 J=${JSON.stringify(j)} PHY=${JSON.stringify(o)} ${JSON.stringify(s2)}`);
  expect(j.kind).toBe('hit');
  expect(o).toContainEqual(['slab-b', 'hit']);
  within(s2.x - 0.5, 53.5, 53.55, '−x の面');
  near(s2.z - 0.5, 0.02, 0.005, '底');
});

test('FT-4744 段差を 0 cm にすると 2 cm の板の手前で止まり、6 cm にすると 5 cm の板にも乗る', async () => {
  const a = await start('mpo-4744');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'slab-a', 's2', 56, 64);
  await placeShape(a, 'slab-b', 's5', 53, 64);
  await placeShape(a, 'box-a', 'c1', 56, 62);
  await setPhysics(a, { stepCm: 0 });
  await selectMove(a, 'box-a');
  await dragHandleTo(a, 'box-a', 'y', [56, 64, 0.52]);
  within((await positionOf(a, 'box-a')).y + 0.5, 63.45, 63.5, '+y の面');

  await setPhysics(a, { stepCm: 6 });
  await dragHandleTo(a, 'box-a', 'y', [56, 64, (await positionOf(a, 'box-a')).z]);
  const s1 = await positionOf(a, 'box-a');
  near(s1.z - 0.5, 0.06, 0.005, '1 つ目の底');
  await dragHandleTo(a, 'box-a', 'x', [53, 64, s1.z]);
  const s2 = await positionOf(a, 'box-a');
  console.log(`FT-4744 ${JSON.stringify(s1)} → ${JSON.stringify(s2)}`);
  near(s2.x, 53, 0.05, 'x');
  near(s2.z - 0.5, 0.09, 0.005, '2 つ目の底');
});

test('FT-4745 v を 10 cm にすると索引が作り直されて点が減り、壁の手前で止まり、v はサイトごとに保たれる', async () => {
  const a = await start('mpo-4745');
  const n1 = await openPhysicsSite(a, fake, DH, undefined, { alsoCrop: [SLANT.id] });
  // 見本の点は 5 cm の格子なので、10 cm のボクセルに格子点が 2 × 2 入る。
  await setPhysics(a, { voxelCm: 10 });
  const n10 = await waitReady(a, 60_000, 10);
  console.log(`FT-4745 n1=${n1} n10=${n10}`);
  expect(n10).toBeLessThan(n1);
  await placeShape(a, 'box-a', 'c1', 56, 66);
  await dragHandleTo(a, 'box-a', 'y', [56, 69, 0.52]);
  within((await positionOf(a, 'box-a')).y + 0.5, 67.93, 67.98, '+y の面');

  await a.openSite(SLANT.name);
  // 置いた box-a が未保存なので「未保存の変更」の確かめが出る。変更を捨てて進む(後片付け §2.6 と同じ)。
  await a.testId('dialog-confirm').click();
  await a.waitSettled();
  await a.openSection('models');
  await waitReady(a, 60_000, 1);
  const settings = a.testId('model-physics-settings');
  if ((await settings.getAttribute('aria-expanded')) !== 'true') await settings.click();
  await expect(a.testId('model-physics-voxel')).toHaveValue('1');
  await a.openSite(DH.name);
  await a.waitSettled();
  await a.openSection('models');
  await waitReady(a, 60_000, 10);
});

test('FT-4746 壁の上端を指して置くと、壁から半分の幅 + クリアランス離れた床の上に置かれる(+y と −x の壁)', async () => {
  const a = await start('mpo-4746');
  await openPhysicsSite(a, fake, DH);
  const p = await pickPoint(a, [56, 68, 3], 'FT-4746 P');
  await placeCube(a, p.at, 'box-a', 'c1');
  const A = await positionOf(a, 'box-a');
  console.log(`FT-4746 P=${JSON.stringify(p.hit.point)} box-a=${JSON.stringify(A)}`);
  near(A.y, 67.48, 0.01, 'box-a の y');
  near(A.x, p.hit.point.x, 0.01, 'box-a の x');
  near(A.z - 0.5, 0.02, 0.005, 'box-a の底');
  const q = await pickPoint(a, [50, 63, 3], 'FT-4746 Q');
  await placeCube(a, q.at, 'box-b', 'c1');
  const B = await positionOf(a, 'box-b');
  console.log(`FT-4746 Q=${JSON.stringify(q.hit.point)} box-b=${JSON.stringify(B)}`);
  near(B.x, 50.52, 0.01, 'box-b の x');
  near(B.y, q.hit.point.y, 0.01, 'box-b の y');
  near(B.z - 0.5, 0.02, 0.005, 'box-b の底');
  expect((await judgeJ(a)).kind).toBe('');
});

test('FT-4747 置いた立方体の横の面を指して置くと、その面から半分の幅 + クリアランス離れた床の上に置かれる', async () => {
  const a = await start('mpo-4747');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 51.5, 64);
  await chooseViewOp(a.page, 'view-orient-bird');
  await a.waitSettled();
  // カメラの側にある y の面(向き s = ±1)を指す。カメラの向きは口で読めないので、両方の面の中央を拾い、box-a の面(kind mesh・y が 64 + 0.5 s ± 0.01)を返したほうを s とする。
  let found: { s: number; at: { x: number; y: number }; hit: Awaited<ReturnType<typeof pickPoint>>['hit'] } | null = null;
  for (const sgn of [-1, 1]) {
    const at = await project(a, [51.5, 64 + 0.5 * sgn, 0.52]);
    const h = at === null ? null : ((await a.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(x!, y!), [at.x, at.y])) as Awaited<ReturnType<typeof pickPoint>>['hit'] | null);
    console.log(`FT-4747 s=${sgn} px=${JSON.stringify(at)} pick=${JSON.stringify(h)}`);
    if (at !== null && h !== null && h.kind === 'mesh' && Math.abs(h.point.y - (64 + 0.5 * sgn)) <= 0.01) {
      found = { s: sgn, at, hit: h };
      break;
    }
  }
  expect(found, 'box-a のカメラの側の y の面を拾えない').not.toBeNull();
  const { s: sgn, at, hit: P } = found!;
  near(P.point.y, 64 + 0.5 * sgn, 0.01, 'P.y');
  await placeCube(a, at, 'box-b', 'c1');
  const B = await positionOf(a, 'box-b');
  console.log(`FT-4747 s=${sgn} P=${JSON.stringify(P.point)} box-b=${JSON.stringify(B)}`);
  near(B.y, 64 + 1.02 * sgn, 0.01, 'box-b の y');
  near(B.x, P.point.x, 0.01, 'box-b の x');
  near(B.z - 0.5, 0.02, 0.005, 'box-b の底');
  expect((await judgeJ(a)).kind).toBe('');
});

test('FT-4748 3D 表示のメニューの「3D モデルライブラリから追加」で置いたモデルも床へ落とす', async () => {
  const a = await start('mpo-4748');
  await openPhysicsSite(a, fake, DH);
  await registerLibraryItem(a, { name: 'lib-c1.glb', buffer: shapeGlb('c1') });
  await expect(a.testId('library-item').last()).toHaveClass(/selected/);
  await a.openSection('models');
  await topView(a);
  const { at, hit: P } = await floorAt(a, [54, 63, 0], 'FT-4748 P');
  const canvas = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(canvas.x + at.x, canvas.y + at.y, { button: 'right' });
  await a.testId('view-menu').waitFor();
  await a.testId('view-menu-library').click();
  await a.testId('place-dialog').waitFor();
  await expect(a.testId('place-submit')).toBeEnabled();
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(a)).rows.find((r) => r.title === 'lib-c1')?.loadState).toBe('loaded');
  const s = await positionOf(a, 'lib-c1');
  console.log(`FT-4748 P=${JSON.stringify(P.point)} lib-c1=${JSON.stringify(s)}`);
  near(s.x, P.point.x, 0.01, 'x');
  near(s.y, P.point.y, 0.01, 'y');
  near(s.z - 0.5, 0.02, 0.005, '底');
  expect((await judgeJ(a)).kind).toBe('');
});

test('FT-4749 ライブラリのアイテムを床と立方体の上面へドロップして置くと、それぞれ床と上面へ落とす', async () => {
  const a = await start('mpo-4749');
  await openPhysicsSite(a, fake, DH);
  await registerLibraryItem(a, { name: 'lib-c1.glb', buffer: shapeGlb('c1') });
  await a.openSection('models');
  await topView(a);
  await placeShape(a, 'box-a', 'c1', 56, 64);
  const { at, hit: P } = await floorAt(a, [58, 63, 0], 'FT-4749 P');
  // library-item はライブラリのタブにあるので、開いてからドロップする。
  await a.openSection('library');
  await dropLibraryItem(a, at, 'lib-c1');
  const libs = (): Promise<{ x: number; y: number; z: number }[]> => probe(a).then((p) => p.rows.filter((r) => r.title === 'lib-c1').map((r) => ({ ...r.position })));
  const s1 = (await libs())[0]!;
  console.log(`FT-4749 床 P=${JSON.stringify(P.point)} ${JSON.stringify(s1)}`);
  near(s1.x, P.point.x, 0.01, '1 つ目の x');
  near(s1.y, P.point.y, 0.01, '1 つ目の y');
  near(s1.z - 0.5, 0.02, 0.005, '1 つ目の底');
  await dropLibraryItem(a, (await project(a, [56, 64, 1.02]))!, 'lib-c1');
  const s2 = (await libs())[1]!;
  console.log(`FT-4749 上面 ${JSON.stringify(s2)}`);
  near(s2.x, 56, 0.05, '2 つ目の x');
  near(s2.y, 64, 0.05, '2 つ目の y');
  near(s2.z - 0.5, 1.04, 0.005, '2 つ目の底');
});

test('FT-4750 原点が中心に無いモデルも外接箱の底で床へ落とし、ドラッグでは外接箱の面で壁の手前に止まる', async () => {
  const a = await start('mpo-4750');
  await openPhysicsSite(a, fake, DH);
  const { position: K } = await placeShape(a, 'box-k', 'k1', 56, 64);
  near(K.z, 0.02, 0.005, '原点の z');
  await dragHandleTo(a, 'box-k', 'y', [56, 69, K.z]);
  const s1 = await positionOf(a, 'box-k');
  within(s1.y + 1, 67.93, 67.98, '原点の y + 1');
  await dragHandleTo(a, 'box-k', 'x', [48, s1.y, s1.z]);
  within((await positionOf(a, 'box-k')).x, 50.02, 50.07, '原点の x');
});

test('FT-4751 Z の軸で上げると屋根の手前で留まって赤が出て、離すと床へ落とし直す', async () => {
  const a = await start('mpo-4751');
  await openPhysicsSite(a, fake, ROOF);
  // 床が拾えるようドールハウスの表示にする(上から見ると屋根は裏側で、ドールハウスの間は描かれず拾われない。FT-1609)。
  await setDollhouse(a.page, true);
  await a.waitSettled();
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await chooseViewOp(a.page, 'view-orient-bird');
  await a.waitSettled();
  await selectMove(a, 'box-a');
  let before = { x: 0, y: 0, z: 0 };
  let j = { kind: '', contacts: 0 };
  let o: [string, string][] = [];
  // 鳥瞰では Z の矢印のドラッグが求めた量の 0.8 倍ほどしか上がらないので、屋根 3 を越える目標にする(最後に試す姿勢は上面 3.2 の範囲の上端の中)。
  await dragHandleTo(a, 'box-a', 'z', [56, 64, 3.0], {
    steps: 60,
    beforeUp: async () => {
      before = await positionOf(a, 'box-a');
      j = await judgeJ(a);
      o = overlaysOf(await physicsProbe(a));
      await a.shot('ft4751-roof');
    },
  });
  console.log(`FT-4751 離す前 ${JSON.stringify(before)} J=${JSON.stringify(j)} PHY=${JSON.stringify(o)}`);
  within(before.z + 0.5, 2.93, 2.98, '上面');
  expect(j.kind).toBe('hit');
  expect(o).toContainEqual(['box-a', 'hit']);
  near((await positionOf(a, 'box-a')).z - 0.5, 0.02, 0.005, '離した後の底');
});

test('FT-4752 自由移動のドラッグは壁で最後に通れた位置に留まって滑らず、離すと Z の軸と同じく落とし直す', async () => {
  const a = await start('mpo-4752');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 56, 66);
  await setMoveStep(a, 100);
  await pressMove(a, 'z', 3);
  // 上からでは中心のハンドルと Z の矢印が重なるので鳥瞰に替える。
  await chooseViewOp(a.page, 'view-orient-bird');
  await a.waitSettled();
  await selectMove(a, 'box-a');
  let j = { kind: '', contacts: 0 };
  let b = { x: 0, y: 0, z: 0 };
  await dragHandleTo(a, 'box-a', 'center', [54, 69, 0.82], {
    beforeUp: async () => {
      j = await judgeJ(a);
      b = await positionOf(a, 'box-a');
    },
  });
  const s = await positionOf(a, 'box-a');
  console.log(`FT-4752 離す前 J=${JSON.stringify(j)} ${JSON.stringify(b)} 離した後 ${JSON.stringify(s)}`);
  expect(j.kind).toBe('hit');
  within(b.y + 0.5, 67.8, 67.98, '+y の面');
  expect(b.x).toBeGreaterThanOrEqual(54.9);
  near(s.z - 0.5, 0.02, 0.005, '離した後の底');
});

test('FT-4753 Z まわりに 30° 回した立方体を OBJECT 座標の X の軸で +x の壁へ動かすと、角が壁の手前で止まり壁に沿って +y へ滑る', async () => {
  const a = await start('mpo-4753');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 58, 64);
  await rotateMode(a, 'box-a');
  await setRotateStep(a, 30);
  await a.testId('model3d-rotate-z-plus').click();
  await a.page.waitForTimeout(300);
  near(axisAngleDeg(await quaternionOf(a, 'box-a'), 'z'), 30, 0.1, 'Z まわりの角');
  await readyGizmo(a, 'box-a');
  await a.testId('model3d-space-object').click();
  await a.page.waitForTimeout(300);
  await dragHandleTo(a, 'box-a', 'x', [61.464, 66, 0.52]);
  const s = await positionOf(a, 'box-a');
  const q = await quaternionOf(a, 'box-a');
  console.log(`FT-4753 ${JSON.stringify(s)} q=${JSON.stringify(q)}`);
  within(s.x + 0.683, 61.93, 61.995, 'x + 0.683');
  near(s.y, 66, 0.15, 'y');
  near(axisAngleDeg(q, 'z'), 30, 0.1, 'Z まわりの角');
});

test('FT-4754 Z まわりに 30° 回した立方体をサイト座標の Y の軸で +y の壁へ動かすと、角が壁の手前で止まる', async () => {
  const a = await start('mpo-4754');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 56, 65);
  await rotateMode(a, 'box-a');
  await setRotateStep(a, 30);
  await a.testId('model3d-rotate-z-plus').click();
  await a.page.waitForTimeout(300);
  await readyGizmo(a, 'box-a');
  await a.testId('model3d-space-site').click();
  await a.page.waitForTimeout(300);
  await dragHandleTo(a, 'box-a', 'y', [56, 69, 0.52]);
  const s = await positionOf(a, 'box-a');
  console.log(`FT-4754 ${JSON.stringify(s)}`);
  within(s.y + 0.683, 67.93, 67.995, 'y + 0.683');
  near(s.x, 56, 0.05, 'x');
});

test('FT-4755 X まわりに 30° 傾けた立方体を Y のドラッグで +y の壁へ動かすと、床へ落とし直されながら壁の手前で止まる', async () => {
  const a = await start('mpo-4755');
  await openPhysicsSite(a, fake, DH);
  await placeShape(a, 'box-a', 'c1', 56, 65);
  await rotateMode(a, 'box-a');
  await setRotateStep(a, 30);
  await a.testId('model3d-rotate-x-plus').click();
  await a.page.waitForTimeout(300);
  await readyGizmo(a, 'box-a');
  await dragHandleTo(a, 'box-a', 'y', [56, 69, (await positionOf(a, 'box-a')).z]);
  const s = await positionOf(a, 'box-a');
  const q = await quaternionOf(a, 'box-a');
  console.log(`FT-4755 ${JSON.stringify(s)} q=${JSON.stringify(q)}`);
  within(s.y + 0.683, 67.93, 67.995, 'y + 0.683');
  within(s.z - 0.683, 0, 0.05, '最も低い所');
  near(axisAngleDeg(q, 'x'), 30, 0.1, 'X まわりの角');
});
