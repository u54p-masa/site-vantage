// 簡易物理と 3D モデルの操作の組み合わせ(機能試験 FT-4756〜FT-4780、test-functional/model-physics-ops-2.yml。共通の手順は test-functional.md §2.19)。
// FT-4730〜FT-4755 は model-physics-ops.spec.ts。各ケースは手順 PH から始めて自己完結させる(1 ケース 1 test、題に ID を名乗る)。
// 見本の部屋はドールハウス棟(面はサイト座標で −x 50・+x 62・−y 60・+y 68・床 0)と斜め仕切り棟(仕切り x + y = 122)。補助は physics-helpers.ts。
import { expect, test } from '@playwright/test';
import { DOLLHOUSE_SITE_ID, DOLLHOUSE_SITE_NAME, DOLLHOUSE_SLANT_SITE_ID, DOLLHOUSE_SLANT_SITE_NAME, dollhouseRoofSite, dollhouseRoomSite, dollhouseSlantSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { chooseViewOp } from './support/crop.ts';
import {
  type PhysicsSite,
  type Px,
  type Vec3,
  axisAngleDeg,
  dragHandleTo,
  dragRing,
  EPS,
  floorAt,
  handle,
  judgeJ,
  openPhysicsSite,
  overlaysOf,
  physicsProbe,
  pickAt,
  placeShape,
  positionOf,
  pressMove,
  probe,
  project,
  quaternionOf,
  readyGizmo,
  relocate,
  rotateMode,
  row,
  setMoveStep,
  setPhysics,
  setRotateStep,
  topView,
  waitReady,
} from './physics-helpers.ts';

const ROOM: PhysicsSite = { name: DOLLHOUSE_SITE_NAME, id: DOLLHOUSE_SITE_ID };
const SLANT: PhysicsSite = { name: DOLLHOUSE_SLANT_SITE_NAME, id: DOLLHOUSE_SLANT_SITE_ID };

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

/** アプリを起動して手順 PH を済ませる(箱を変えるケースは box を渡す)。 */
async function start(caseId: string, site: PhysicsSite = ROOM, box?: Parameters<typeof openPhysicsSite>[3]): Promise<AppHandle> {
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
const near3 = (p: P3, q: P3, tol: number, label: string): void => {
  for (const k of ['x', 'y', 'z'] as const) near(p[k], q[k], tol, `${label}.${k}`);
};

/** 判定 J の data-kind が kind になるのを待つ(空は出ていない)。 */
const expectKind = async (a: AppHandle, kind: string): Promise<void> => {
  await expect.poll(async () => (await judgeJ(a)).kind, { timeout: 10_000 }).toBe(kind);
};

/** 口 PHY の overlays に [題, 種類] の組がすべて入るのを待つ。 */
const expectOverlays = async (a: AppHandle, pairs: readonly [string, string][]): Promise<void> => {
  await expect.poll(async () => { const o = overlaysOf(await physicsProbe(a)); return pairs.every(([t, k]) => o.some(([ot, ok]) => ot === t && ok === k)); }, { timeout: 10_000 }).toBe(true);
};
const expectNoOverlays = async (a: AppHandle): Promise<void> => {
  await expect.poll(async () => overlaysOf(await physicsProbe(a)), { timeout: 10_000 }).toEqual([]);
};

/** 点 p の画面の px を pickAt する(壁の上端・モデルの面など。kind は判定しない)。 */
async function pickPoint(a: AppHandle, p: Vec3, label: string): Promise<{ at: Px; hit: P3 & { kind: string } }> {
  const at = await project(a, p);
  expect(at, `${label} の px`).not.toBeNull();
  const hit = await pickAt(a, at!);
  console.log(`${label} p=${JSON.stringify(p)} px=${JSON.stringify(at)} pick=${JSON.stringify(hit)}`);
  expect(hit, `${label} の pickAt`).not.toBeNull();
  return { at: at!, hit: { ...hit!.point, kind: hit!.kind } };
}

/** 回転のモードで刻みを deg にして model3d-rotate-<軸>-plus を 1 回押す。 */
async function rotatePlus(a: AppHandle, title: string, axis: 'x' | 'y' | 'z', deg: number): Promise<void> {
  const before = await quaternionOf(a, title);
  await rotateMode(a, title);
  await setRotateStep(a, deg);
  await a.testId(`model3d-rotate-${axis}-plus`).click();
  await expect.poll(async () => Math.abs((await quaternionOf(a, title))[axis] - before[axis])).toBeGreaterThan(0.01);
  await a.page.waitForTimeout(300);
}

/** 鳥瞰の向きにして落ち着くのを待つ。 */
async function birdView(a: AppHandle): Promise<void> {
  await chooseViewOp(a.page, 'view-orient-bird');
  await a.waitSettled();
  await a.page.waitForTimeout(300);
}

/** 3D モデルの区画の設定の窓で「アンロックを同時変形する」を入れて閉じる。 */
async function setSimultaneous(a: AppHandle, on: boolean): Promise<void> {
  await a.page.locator('[data-testid="model3d-settings-open"]:visible').first().click();
  await a.testId('model3d-settings').waitFor();
  await a.testId('model3d-settings-simultaneous').setChecked(on);
  await a.page.keyboard.press('Escape');
  await expect(a.testId('model3d-settings')).toHaveCount(0);
}

type ViewD = { readonly position: readonly [number, number, number]; readonly yaw: number; readonly pitch: number };
/** 口 D の view(今の視点の位置と yaw・pitch。度)。 */
async function viewOf(a: AppHandle): Promise<ViewD> {
  const v = await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { dollhouse?(): { view: unknown } | null } }).__siteVantageTestRenderer?.dollhouse?.()?.view ?? null);
  if (v === null) throw new Error('口 D の view がありません');
  return v as ViewD;
}
/** yaw の差(度。−180〜180 に折り返す)。 */
const yawDiff = (y: number, y0: number): number => ((((y - y0 + 540) % 360) + 360) % 360) - 180;

/** view-canvas のうちモデル(pickAt が mesh)とギズモのハンドル・モデルの原点から 120 px 以上離れた点を探す。 */
async function emptyCanvasPoint(a: AppHandle, preferRight = false): Promise<Px> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const p = await probe(a);
  const avoid: Px[] = [...p.gizmoHandles.map((h) => ({ x: h.x, y: h.y })), ...p.rows.flatMap((r) => (r.originPx === null ? [] : [{ x: r.originPx.x, y: r.originPx.y }]))];
  for (const [fx0, fy] of [[0.15, 0.5], [0.85, 0.5], [0.5, 0.85], [0.15, 0.85], [0.85, 0.85], [0.5, 0.15], [0.15, 0.15], [0.85, 0.15]] as const) {
    // 左へ動かすときは右寄りから掴む(動かす 200 px が canvas の外へ出ないように)。
    const fx = preferRight ? 1 - fx0 : fx0;
    const at = { x: box.width * fx, y: box.height * fy };
    if (avoid.some((q) => Math.hypot(q.x - at.x, q.y - at.y) < 120)) continue;
    const hit = await pickAt(a, at);
    if (hit?.kind === 'mesh') continue;
    return at;
  }
  throw new Error('モデルとギズモの無い所が見つからない');
}

/**
 * view-canvas のモデルとギズモの無い所を左ドラッグ(修飾キーなし。オービットの回転)して yaw を回す。done が真になった時点で離す。
 * 1 回のドラッグは横へ 5 px ずつ最大 40 回(200 px)で、足りなければ同じ点から押し直す(最大 20 回)。
 */
async function orbitYaw(a: AppHandle, done: (v: ViewD) => boolean, label: string, dir: 1 | -1 = 1): Promise<ViewD> {
  const from = await emptyCanvasPoint(a, dir < 0);
  const o = (await a.testId('view-canvas').boundingBox())!;
  const v0 = await viewOf(a);
  console.log(`${label} オービット 掴む ${JSON.stringify(from)} 前 ${JSON.stringify(v0)}`);
  let v = v0;
  for (let k = 0; k < 20 && !done(v); k++) {
    await a.page.mouse.move(o.x + from.x, o.y + from.y);
    await a.page.mouse.down();
    for (let i = 1; i <= 40; i++) {
      await a.page.mouse.move(o.x + from.x + dir * 5 * i, o.y + from.y);
      await a.page.waitForTimeout(30);
      v = await viewOf(a);
      if (done(v)) break;
    }
    await a.page.mouse.up();
    await a.page.waitForTimeout(200);
  }
  await a.waitSettled();
  await a.page.waitForTimeout(300);
  v = await viewOf(a);
  console.log(`${label} オービット 後 ${JSON.stringify(v)} yaw の差 ${yawDiff(v.yaw, v0.yaw).toFixed(2)}°`);
  return v;
}

const rowLocator = async (a: AppHandle, title: string) => a.page.locator(`[data-testid="model3d-row"][data-id="${row(await probe(a), title).id}"]`);

// ---- 移動の ± のボタン・取り消し ----

test('FT-4756 移動の ± のボタンは壁や床へ食い込んでも止めず落とさず、当たっている表示にする', async () => {
  const a = await start('FT-4756');
  await placeShape(a, 'box-a', 'c1', 56, 67.3);
  const P = await positionOf(a, 'box-a');
  await setMoveStep(a, 100);
  await pressMove(a, 'y', 3);
  const p1 = await positionOf(a, 'box-a');
  console.log(`FT-4756 P=${JSON.stringify(P)} y+3 → ${JSON.stringify(p1)} J=${JSON.stringify(await judgeJ(a))} PHY=${JSON.stringify(await physicsProbe(a))}`);
  near(p1.y, P.y + 0.3, 0.001, 'y');
  near(p1.z, P.z, 0.001, 'z');
  await expectKind(a, 'hit');
  await expectOverlays(a, [['box-a', 'hit']]);
  await pressMove(a, 'z', -1);
  const p2 = await positionOf(a, 'box-a');
  console.log(`FT-4756 z−1 → ${JSON.stringify(p2)} J=${JSON.stringify(await judgeJ(a))}`);
  near(p2.z, P.z - 0.1, 0.001, 'z(床へ食い込んだまま)');
  await expectKind(a, 'hit');
  await a.shot('ft4756');
});

test('FT-4757 壁で止まっている移動のドラッグを Escape で取り消すと押した時の位置へ戻り、赤が消える', async () => {
  const a = await start('FT-4757');
  await placeShape(a, 'box-a', 'c1', 56, 66);
  const P0 = await positionOf(a, 'box-a');
  let before = { kind: '', contacts: 0 };
  let after: { p: P3; j: { kind: string; contacts: number }; o: [string, string][] } | null = null;
  await dragHandleTo(a, 'box-a', 'y', [56, 69, 0.52], {
    beforeUp: async () => {
      await a.page.waitForTimeout(300);
      before = await judgeJ(a);
      // 切り分けの記録: Escape を押す時のフォーカスとカメラの種類(firstPerson・orbit)。
      const diag = await a.page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        const d = (window as unknown as { __siteVantageTestRenderer?: { dollhouse(): { camera: string } | null } }).__siteVantageTestRenderer?.dollhouse();
        return { focus: el === null ? null : `${el.tagName}#${el.getAttribute('data-testid') ?? ''}`, camera: d?.camera ?? null };
      });
      console.log(`FT-4757 Escape の時 ${JSON.stringify(diag)}`);
      await a.page.keyboard.press('Escape');
      await a.page.waitForTimeout(500);
      after = { p: await positionOf(a, 'box-a'), j: await judgeJ(a), o: overlaysOf(await physicsProbe(a)) };
      console.log(`FT-4757 Escape の前 J=${JSON.stringify(before)} 後 ${JSON.stringify(after)}`);
    },
  });
  expect(before.kind).toBe('hit');
  expect(after).not.toBeNull();
  near3(after!.p, P0, 0.001, 'position');
  expect(after!.j.kind).toBe('');
  expect(after!.o).toEqual([]);
});

// ---- 回転・尺度 × 対象 ----

test('FT-4758 床の上の立方体を X まわりの輪で傾けようとすると床で留まり、持ち上げてから傾けて離すと角が床に接するよう落とし直す', async () => {
  const a = await start('FT-4758');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  // X まわりの輪は上からの向きでは線に潰れるので鳥瞰にし、向きのボタンは yaw を保つ(鳥瞰でも X まわりの輪が潰れる)ので、左ドラッグのオービットで yaw を 90° 回す。
  await birdView(a);
  const yaw0 = (await viewOf(a)).yaw;
  const v = await orbitYaw(a, (w) => Math.abs(yawDiff(w.yaw, yaw0)) >= 90, 'FT-4758');
  within(Math.abs(yawDiff(v.yaw, yaw0)), 80, 100, 'yaw の変わり');
  await rotateMode(a, 'box-a');
  let angle0 = 0;
  let j0 = { kind: '', contacts: 0 };
  await dragRing(a, 'rx', 30, {
    beforeUp: async () => {
      await a.page.waitForTimeout(300);
      angle0 = axisAngleDeg(await quaternionOf(a, 'box-a'), 'x');
      j0 = await judgeJ(a);
      console.log(`FT-4758 離す前 角=${angle0.toFixed(2)}° J=${JSON.stringify(j0)}`);
    },
  });
  const p1 = await positionOf(a, 'box-a');
  console.log(`FT-4758 離した後 ${JSON.stringify(p1)}`);
  expect(Math.abs(angle0)).toBeLessThan(1);
  expect(j0.kind).toBe('hit');
  near(p1.z - 0.5, 0.02, 0.005, '底');

  await readyGizmo(a, 'box-a');
  await setMoveStep(a, 100);
  await pressMove(a, 'z', 5);
  await rotateMode(a, 'box-a');
  await dragRing(a, 'rx', 30);
  const p2 = await positionOf(a, 'box-a');
  // 弧の向き(符号)は視点で決まるので大きさで見る。
  const theta = Math.abs(axisAngleDeg(await quaternionOf(a, 'box-a'), 'x'));
  const r = (theta * Math.PI) / 180;
  const lowest = p2.z - 0.5 * (Math.cos(r) + Math.sin(r));
  console.log(`FT-4758 持ち上げて傾けた後 ${JSON.stringify(p2)} θ=${theta.toFixed(2)}° 最も低い所=${lowest.toFixed(4)}`);
  within(theta, 26, 34, 'X まわりの角');
  within(lowest, 0, 0.05, '最も低い所');
  await a.shot('ft4758');
});

test('FT-4759 Z まわりの輪で隣の立方体へ食い込む向きへ回すと、食い込む手前の角度で留まり両方に赤が出る', async () => {
  const a = await start('FT-4759');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await placeShape(a, 'box-b', 'c1', 57.1, 64);
  await rotateMode(a, 'box-a');
  let angle = 0;
  let j = { kind: '', contacts: 0 };
  let o: [string, string][] = [];
  await dragRing(a, 'rz', 45, {
    beforeUp: async () => {
      await a.page.waitForTimeout(300);
      angle = axisAngleDeg(await quaternionOf(a, 'box-a'), 'z');
      j = await judgeJ(a);
      o = overlaysOf(await physicsProbe(a));
      console.log(`FT-4759 離す前 角=${angle.toFixed(2)}° J=${JSON.stringify(j)} overlays=${JSON.stringify(o)}`);
      await a.shot('ft4759');
    },
  });
  within(Math.abs(angle), 9, 14.1, 'Z まわりの角の大きさ');
  expect(j.kind).toBe('hit');
  expect(o).toEqual(expect.arrayContaining([['box-a', 'hit'], ['box-b', 'hit']]));
});

test('FT-4760 回転の ± のボタンは壁へ食い込んでも止めず落とさず、当たっている表示にする', async () => {
  const a = await start('FT-4760');
  await placeShape(a, 'box-a', 'c1', 56, 67.4);
  const P = await positionOf(a, 'box-a');
  await rotatePlus(a, 'box-a', 'z', 45);
  const p = await positionOf(a, 'box-a');
  const angle = axisAngleDeg(await quaternionOf(a, 'box-a'), 'z');
  console.log(`FT-4760 P=${JSON.stringify(P)} 後 ${JSON.stringify(p)} 角=${angle.toFixed(2)}° J=${JSON.stringify(await judgeJ(a))}`);
  near(angle, 45, 0.1, 'Z まわりの角');
  near3(p, P, 0.001, 'position');
  await expectKind(a, 'hit');
});

test('FT-4761 原点が中心に無いモデルを Z まわりの輪で回すと原点のまわりに回り、外接箱の角が −x の壁の手前の角度で留まる', async () => {
  const a = await start('FT-4761');
  await placeShape(a, 'box-k', 'k1', 50.6, 64);
  const P0 = await positionOf(a, 'box-k');
  await rotateMode(a, 'box-k');
  let angle = 0;
  let p: P3 = P0;
  let j = { kind: '', contacts: 0 };
  // dragRing の弧は輪の x の点から y の点へ向かう向き(上から見て反時計回り)。中心は口の center(モデルの原点)。45° に留める(最後に試す姿勢を索引の範囲 x 49.8 以上に収める)。
  await dragRing(a, 'rz', 45, {
    beforeUp: async () => {
      await a.page.waitForTimeout(300);
      angle = axisAngleDeg(await quaternionOf(a, 'box-k'), 'z');
      p = await positionOf(a, 'box-k');
      j = await judgeJ(a);
      console.log(`FT-4761 P0=${JSON.stringify(P0)} 離す前 角=${angle.toFixed(2)}° position=${JSON.stringify(p)} J=${JSON.stringify(j)}`);
      await a.shot('ft4761');
    },
  });
  within(angle, 31.4, 36.5, 'Z まわりの角');
  near3(p, P0, 0.001, 'position');
  expect(j.kind).toBe('hit');
});

test('FT-4762 尺度のドラッグは壁へ食い込んでも止めずに当たっている表示にし、離すとその大きさで落とし直す', async () => {
  const a = await start('FT-4762');
  await placeShape(a, 'box-a', 'c1', 60.5, 64);
  const P0 = await positionOf(a, 'box-a');
  await a.testId('model3d-mode-scale').click();
  await expect.poll(async () => (await probe(a)).mode).toBe('scale');
  if ((await a.testId('model3d-scale-lock').getAttribute('aria-pressed')) === 'true') await a.testId('model3d-scale-lock').click();
  await expect(a.testId('model3d-scale-lock')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await probe(a)).gizmoHandles.some((h) => h.name === 'x'), { timeout: 10_000 }).toBe(true);
  // x のハンドルを、中央から x のハンドルへ向かう向きへ 4 px ずつ、scale.x が 3 以上になるまで(上限 300 回)動かす。
  const c = await handle(a, 'center');
  const hx = await handle(a, 'x');
  const len = Math.hypot(hx.x - c.x, hx.y - c.y);
  const d = { x: (hx.x - c.x) / len, y: (hx.y - c.y) / len };
  const o = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(o.x + hx.x, o.y + hx.y);
  await a.page.mouse.down();
  let sx = 1;
  for (let i = 1; i <= 300 && sx < 3; i++) {
    await a.page.mouse.move(o.x + hx.x + d.x * 4 * i, o.y + hx.y + d.y * 4 * i);
    await a.page.waitForTimeout(30);
    sx = row(await probe(a), 'box-a').scale.x;
  }
  await a.page.waitForTimeout(300);
  const before = await judgeJ(a);
  console.log(`FT-4762 離す前 scale=${JSON.stringify(row(await probe(a), 'box-a').scale)} J=${JSON.stringify(before)}`);
  await a.shot('ft4762-before-up');
  await a.page.mouse.up();
  await a.page.waitForTimeout(500);
  expect(sx).toBeGreaterThanOrEqual(3);
  expect(before.kind).toBe('hit');
  const r = row(await probe(a), 'box-a');
  console.log(`FT-4762 離した後 position=${JSON.stringify(r.position)} scale=${JSON.stringify(r.scale)} J=${JSON.stringify(await judgeJ(a))}`);
  near(r.position.x, P0.x, 0.01, 'x');
  near(r.position.y, P0.y, 0.01, 'y');
  near(r.position.z - 0.5 * r.scale.z, 0.02, 0.005, '底');
  await expectKind(a, 'hit');
});

test('FT-4763 尺度の ± のボタンと数値の入力は床へ食い込んでも止めず落とさず、Z の軸のドラッグを離すと落とし直す', async () => {
  const a = await start('FT-4763');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  const P = await positionOf(a, 'box-a');
  await a.testId('model3d-mode-scale').click();
  await expect.poll(async () => (await probe(a)).mode).toBe('scale');
  await a.testId('model3d-scale-factor').fill('1.4');
  await a.testId('model3d-scale-factor').dispatchEvent('change');
  await a.testId('model3d-scale-enlarge').click();
  await expect.poll(async () => row(await probe(a), 'box-a').scale.x).toBeGreaterThan(1.2);
  await a.page.waitForTimeout(300);
  const r1 = row(await probe(a), 'box-a');
  console.log(`FT-4763 拡大 scale=${JSON.stringify(r1.scale)} position=${JSON.stringify(r1.position)} J=${JSON.stringify(await judgeJ(a))}`);
  near3(r1.scale, { x: 1.4, y: 1.4, z: 1.4 }, 0.001, 'scale');
  near3(r1.position, P, 0.001, 'position');
  await expectKind(a, 'hit');

  if ((await a.testId('model3d-scale-lock').getAttribute('aria-pressed')) === 'true') await a.testId('model3d-scale-lock').click();
  await expect(a.testId('model3d-scale-lock')).toHaveAttribute('aria-pressed', 'false');
  await a.testId('model3d-scale-z').fill('0.5');
  await a.testId('model3d-scale-z').dispatchEvent('change');
  await expect.poll(async () => row(await probe(a), 'box-a').scale.z).toBeLessThan(1);
  await a.page.waitForTimeout(300);
  const r2 = row(await probe(a), 'box-a');
  console.log(`FT-4763 z 0.5 scale=${JSON.stringify(r2.scale)} position=${JSON.stringify(r2.position)}`);
  near(r2.scale.z, 0.5, 0.001, 'scale.z');
  near3(r2.position, r1.position, 0.001, 'position');

  // Z の矢印は上からの向きでは中央と重なって掴めないので鳥瞰で掴む(FT-4709 と同じ)。
  await birdView(a);
  await readyGizmo(a, 'box-a');
  await dragHandleTo(a, 'box-a', 'z', [P.x, P.y, P.z + 0.1]);
  const p3 = await positionOf(a, 'box-a');
  console.log(`FT-4763 Z のドラッグの後 ${JSON.stringify(p3)} 底=${(p3.z - 0.25).toFixed(4)}`);
  near(p3.z - 0.25, 0.02, 0.005, '底');
});

// ---- 再配置 × 移動制限 × 基準点 × 対象 ----

test('FT-4764 再配置(水平・原点)で床を指すと、その x・y へ動いて床へ落とす', async () => {
  const a = await start('FT-4764');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await setMoveStep(a, 100);
  await pressMove(a, 'z', 5);
  const q = await floorAt(a, [53, 62, 0], 'FT-4764 Q');
  await relocate(a, 'box-a', 'horizontal', 'origin', q.at);
  const p = await positionOf(a, 'box-a');
  console.log(`FT-4764 後 ${JSON.stringify(p)} J=${JSON.stringify(await judgeJ(a))}`);
  near(p.x, q.hit.point.x, 0.01, 'x');
  near(p.y, q.hit.point.y, 0.01, 'y');
  near(p.z - 0.5, 0.02, 0.005, '底');
  await expectKind(a, '');
});

test('FT-4765 再配置(水平・+Y の面)で +y の壁を指すと、+y の面が壁からクリアランスだけ離れた位置に付き、床へ落とす', async () => {
  const a = await start('FT-4765');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  const q = await pickPoint(a, [55, 68, 3], 'FT-4765 Q');
  await relocate(a, 'box-a', 'horizontal', 'pos-y', q.at);
  const p = await positionOf(a, 'box-a');
  console.log(`FT-4765 後 ${JSON.stringify(p)} J=${JSON.stringify(await judgeJ(a))}`);
  within(p.y + 0.5, 67.975, 67.985, '+y の面');
  near(p.x, q.hit.x, 0.01, 'x');
  near(p.z - 0.5, 0.02, 0.005, '底');
  await expectKind(a, '');
});

test('FT-4766 再配置(水平)の基準点 −X・+X・−Y の面で各々の壁を指すと、その面が壁からクリアランスだけ離れて付く', async () => {
  const a = await start('FT-4766');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  const q1 = await pickPoint(a, [50, 63, 3], 'FT-4766 Q1');
  await relocate(a, 'box-a', 'horizontal', 'neg-x', q1.at);
  const p1 = await positionOf(a, 'box-a');
  console.log(`FT-4766 −X ${JSON.stringify(p1)}`);
  within(p1.x - 0.5, 50.015, 50.025, '−x の面');
  near(p1.y, q1.hit.y, 0.01, 'y');
  near(p1.z - 0.5, 0.02, 0.005, '底');

  const q2 = await pickPoint(a, [62, 65, 3], 'FT-4766 Q2');
  await relocate(a, 'box-a', 'horizontal', 'pos-x', q2.at);
  const p2 = await positionOf(a, 'box-a');
  console.log(`FT-4766 +X ${JSON.stringify(p2)}`);
  within(p2.x + 0.5, 61.975, 61.985, '+x の面');
  near(p2.y, q2.hit.y, 0.01, 'y');

  const q3 = await pickPoint(a, [57, 60, 3], 'FT-4766 Q3');
  await relocate(a, 'box-a', 'horizontal', 'neg-y', q3.at);
  const p3 = await positionOf(a, 'box-a');
  console.log(`FT-4766 −Y ${JSON.stringify(p3)}`);
  within(p3.y - 0.5, 60.015, 60.025, '−y の面');
  near(p3.x, q3.hit.x, 0.01, 'x');
});

test('FT-4767 再配置(垂直)は落とさず位置を変えた後の当たりを示し、基準点が底なら底を、上なら上面を、指した点の高さへ合わせる', async () => {
  const a = await start('FT-4767');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  const P = await positionOf(a, 'box-a');
  // 立方体の外の床 (57.5, 64, 0) を拾う(真下の床は上からの向きでは立方体の上面に隠れる)。
  const q1 = await floorAt(a, [57.5, 64, 0], 'FT-4767 Q1');
  await relocate(a, 'box-a', 'vertical', 'bottom', q1.at);
  const p1 = await positionOf(a, 'box-a');
  console.log(`FT-4767 底 ${JSON.stringify(p1)} J=${JSON.stringify(await judgeJ(a))}`);
  near(p1.z - 0.5, q1.hit.point.z, 0.01, '底');
  near(p1.x, P.x, 0.001, 'x');
  near(p1.y, P.y, 0.001, 'y');
  await expectKind(a, 'hit');

  const q2 = await pickPoint(a, [55, 68, 3], 'FT-4767 Q2');
  await relocate(a, 'box-a', 'vertical', 'top', q2.at);
  const p2 = await positionOf(a, 'box-a');
  console.log(`FT-4767 上 ${JSON.stringify(p2)}`);
  near(p2.z + 0.5, q2.hit.z, 0.01, '上面');
  near(p2.x, P.x, 0.001, 'x');
  near(p2.y, P.y, 0.001, 'y');
});

test('FT-4768 再配置(垂直・原点)で別の立方体の上面を指すと、中心がその高さへ動き、落とさない', async () => {
  const a = await start('FT-4768');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await placeShape(a, 'box-b', 'c1', 53, 63);
  const P = await positionOf(a, 'box-a');
  const q = await pickPoint(a, [53, 63, 1.02], 'FT-4768 Q');
  await relocate(a, 'box-a', 'vertical', 'origin', q.at);
  const p = await positionOf(a, 'box-a');
  console.log(`FT-4768 後 ${JSON.stringify(p)} J=${JSON.stringify(await judgeJ(a))}`);
  near(p.z, q.hit.z, 0.01, 'z');
  near(p.x, P.x, 0.001, 'x');
  near(p.y, P.y, 0.001, 'y');
  await expectKind(a, '');
});

test('FT-4769 再配置(水平・+X の面・選択面に合わせる)で斜めの仕切りを指すと、45° 回って +X の面が仕切りからクリアランスだけ離れて付く', async () => {
  const a = await start('FT-4769', SLANT);
  await placeShape(a, 'box-a', 'c1', 57, 62);
  const q = await pickPoint(a, [58, 64, 3], 'FT-4769 Q');
  await relocate(a, 'box-a', 'horizontal', 'pos-x', q.at, { align: true });
  const p = await positionOf(a, 'box-a');
  const angle = axisAngleDeg(await quaternionOf(a, 'box-a'), 'z');
  console.log(`FT-4769 後 ${JSON.stringify(p)} 角=${angle.toFixed(2)}° x+y=${(p.x + p.y).toFixed(4)} J=${JSON.stringify(await judgeJ(a))}`);
  near(angle, 45, 1, 'Z まわりの角');
  within(p.x + p.y, 121.255, 121.275, 'x + y');
  near(p.z - 0.5, 0.02, 0.005, '底');
  await expectKind(a, '');
  await a.shot('ft4769');
});

test('FT-4770 再配置(水平・−X の面・選択面に合わせる)で 30° 回した立方体の面を指すと、その面の向きに回って面からクリアランスだけ離れて付く', async () => {
  const a = await start('FT-4770');
  await placeShape(a, 'box-w', 'c2', 53, 64);
  await rotatePlus(a, 'box-w', 'z', 30);
  await topView(a);
  await placeShape(a, 'box-a', 'c1', 57, 61);
  const W = await positionOf(a, 'box-w');
  const n = { x: Math.cos(Math.PI / 6), y: Math.sin(Math.PI / 6) };
  // 鳥瞰の向きのボタンは yaw を保つので +x の面が裏を向く。左ドラッグを左へ動かすオービットで yaw を回し、カメラを +x 側(+x の壁 62 の外)へ移してから拾う(右へ動かすとカメラは −x 側へ行く)。
  await birdView(a);
  const v = await orbitYaw(a, (w) => w.position[0] > 62, 'FT-4770', -1);
  expect(v.position[0], 'オービットの後のカメラの x').toBeGreaterThan(62);
  // box-w の +x の面の点を拾う(面の中心から始め、面の上で少しずらした点も試す。box-w の面(mesh)で n の向きの距離が 1 に近い点を採る)。
  let face: { at: Px; hit: P3 & { kind: string } } | null = null;
  const t = { x: -n.y, y: n.x };
  for (const [s, dz] of [[0, 0], [0, -0.4], [0, 0.4], [0.4, 0], [-0.4, 0]] as const) {
    const c: Vec3 = [53 + n.x + t.x * s, 64 + n.y + t.y * s, 1.02 + dz];
    const at = await project(a, c);
    const hit = at === null ? null : await pickAt(a, at);
    const dn = hit === null ? 0 : (hit.point.x - W.x) * n.x + (hit.point.y - W.y) * n.y;
    console.log(`FT-4770 面の候補 ${JSON.stringify(c)} px=${JSON.stringify(at)} pick=${JSON.stringify(hit)} n の距離=${dn.toFixed(3)}`);
    if (at !== null && hit !== null && hit.kind === 'mesh' && Math.abs(dn - 1) <= 0.05) {
      face = { at, hit: { ...hit.point, kind: hit.kind } };
      break;
    }
  }
  await a.shot('ft4770-face');
  expect(face, 'box-w の +x の面を拾えない').not.toBeNull();
  await relocate(a, 'box-a', 'horizontal', 'neg-x', face!.at, { align: true });
  const p = await positionOf(a, 'box-a');
  const angle = axisAngleDeg(await quaternionOf(a, 'box-a'), 'z');
  const dn = (p.x - W.x) * n.x + (p.y - W.y) * n.y;
  console.log(`FT-4770 後 ${JSON.stringify(p)} 角=${angle.toFixed(2)}° n の距離=${dn.toFixed(4)} J=${JSON.stringify(await judgeJ(a))}`);
  near(angle, 30, 1, 'Z まわりの角');
  within(dn, 1.5, 1.53, '(box-a − box-w)・n');
  near(p.z - 0.5, 0.02, 0.005, '底');
});

test('FT-4771 傾けた立方体を再配置(水平・原点)で床へ動かすと、傾きを保ったまま角が床に接するよう落とす', async () => {
  const a = await start('FT-4771');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await rotatePlus(a, 'box-a', 'x', 30);
  await readyGizmo(a, 'box-a');
  await setMoveStep(a, 100);
  await pressMove(a, 'z', 5);
  const q = await floorAt(a, [53, 62, 0], 'FT-4771 Q');
  await relocate(a, 'box-a', 'horizontal', 'origin', q.at);
  const p = await positionOf(a, 'box-a');
  const angle = axisAngleDeg(await quaternionOf(a, 'box-a'), 'x');
  console.log(`FT-4771 後 ${JSON.stringify(p)} 角=${angle.toFixed(2)}° 最も低い所=${(p.z - 0.683).toFixed(4)}`);
  near(p.x, q.hit.point.x, 0.01, 'x');
  near(p.y, q.hit.point.y, 0.01, 'y');
  within(p.z - 0.683, 0, 0.05, '最も低い所');
  near(angle, 30, 0.1, 'X まわりの角');
});

test('FT-4772 Z まわりに 30° 回した立方体を再配置(水平・+Y の面)で +y の壁へ付けると、外接箱の +y の端が壁からクリアランスだけ離れる', async () => {
  const a = await start('FT-4772');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await rotatePlus(a, 'box-a', 'z', 30);
  const q = await pickPoint(a, [55, 68, 3], 'FT-4772 Q');
  await relocate(a, 'box-a', 'horizontal', 'pos-y', q.at);
  const p = await positionOf(a, 'box-a');
  const angle = axisAngleDeg(await quaternionOf(a, 'box-a'), 'z');
  console.log(`FT-4772 後 ${JSON.stringify(p)} 角=${angle.toFixed(2)}° y+0.683=${(p.y + 0.683).toFixed(4)} J=${JSON.stringify(await judgeJ(a))}`);
  within(p.y + 0.683, 67.975, 67.985, '外接箱の +y の端');
  expect(Math.abs(p.x - q.hit.x)).toBeLessThanOrEqual(0.3 + EPS);
  near(angle, 30, 0.1, 'Z まわりの角');
  near(p.z - 0.5, 0.02, 0.005, '底');
  await expectKind(a, '');
});

test('FT-4773 原点が中心に無いモデルを再配置すると、水平・原点では原点が指した x・y へ動いて落とし、垂直・底では落とさず位置を変えた後の当たりを示す', async () => {
  const a = await start('FT-4773');
  await placeShape(a, 'box-k', 'k1', 56, 64);
  await setMoveStep(a, 100);
  await pressMove(a, 'z', 5);
  const q1 = await floorAt(a, [53, 62, 0], 'FT-4773 Q1');
  await relocate(a, 'box-k', 'horizontal', 'origin', q1.at);
  const p1 = await positionOf(a, 'box-k');
  console.log(`FT-4773 水平・原点 ${JSON.stringify(p1)}`);
  near(p1.x, q1.hit.point.x, 0.01, '原点の x');
  near(p1.y, q1.hit.point.y, 0.01, '原点の y');
  near(p1.z, 0.02, 0.005, '原点の z(底)');

  // 立方体の外の床 (Q1.x + 2, Q1.y + 0.5, 0) を拾う(真下の床は上からの向きでは立方体の上面に隠れる)。
  const q2 = await floorAt(a, [q1.hit.point.x + 2, q1.hit.point.y + 0.5, 0], 'FT-4773 Q2');
  await relocate(a, 'box-k', 'vertical', 'bottom', q2.at);
  const p2 = await positionOf(a, 'box-k');
  console.log(`FT-4773 垂直・底 ${JSON.stringify(p2)} J=${JSON.stringify(await judgeJ(a))}`);
  near(p2.z, q2.hit.point.z, 0.01, '原点の z');
  near(p2.x, p1.x, 0.001, 'x');
  near(p2.y, p1.y, 0.001, 'y');
  await expectKind(a, 'hit');
});

test('FT-4774 ± のボタンで索引の範囲の外へ出すと判定なしの灰色になり、再配置で範囲へ戻すと床へ落とす', async () => {
  const a = await start('FT-4774', ROOM, { center: [54, 64, 1.5], size: [8, 8, 3], yaw: 0 });
  await setPhysics(a, { outside: 'free' });
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await setMoveStep(a, 100);
  await pressMove(a, 'x', 25);
  const p1 = await positionOf(a, 'box-a');
  console.log(`FT-4774 x+25 ${JSON.stringify(p1)} J=${JSON.stringify(await judgeJ(a))} PHY=${JSON.stringify(await physicsProbe(a))}`);
  near(p1.x, 58.5, 0.001, 'x');
  await expectKind(a, 'outside');
  await expectOverlays(a, [['box-a', 'outside']]);

  const q = await floorAt(a, [53, 63, 0], 'FT-4774 Q');
  await relocate(a, 'box-a', 'horizontal', 'origin', q.at);
  const p2 = await positionOf(a, 'box-a');
  console.log(`FT-4774 再配置 ${JSON.stringify(p2)} J=${JSON.stringify(await judgeJ(a))}`);
  near(p2.x, q.hit.point.x, 0.01, 'x');
  near(p2.y, q.hit.point.y, 0.01, 'y');
  near(p2.z - 0.5, 0.02, 0.005, '底');
  await expectKind(a, '');
});

// ---- 同時変形・相手のロックと表示 ----

test('FT-4775 同時変形が ON のときは簡易物理を挟まず、両方の立方体が止まらずに同じだけ動いて壁へ食い込み、離すと両方に赤が出る', async () => {
  const a = await start('FT-4775');
  await placeShape(a, 'box-a', 'c1', 54, 65);
  await placeShape(a, 'box-b', 'c1', 56, 65);
  await setSimultaneous(a, true);
  await readyGizmo(a, 'box-a');
  const A0 = await positionOf(a, 'box-a');
  const B0 = await positionOf(a, 'box-b');
  await dragHandleTo(a, 'box-a', 'y', [54, 67.6, 0.52]);
  const A1 = await positionOf(a, 'box-a');
  const B1 = await positionOf(a, 'box-b');
  console.log(`FT-4775 box-a ${JSON.stringify(A0)} → ${JSON.stringify(A1)} box-b ${JSON.stringify(B0)} → ${JSON.stringify(B1)} PHY=${JSON.stringify(await physicsProbe(a))}`);
  near(A1.y, 67.6, 0.05, 'box-a の y');
  near(B1.y - B0.y, A1.y - A0.y, 0.01, 'box-b の y の増分');
  near(B1.x, B0.x, 0.005, 'box-b の x');
  near(B1.z, B0.z, 0.005, 'box-b の z');
  await expectOverlays(a, [['box-a', 'hit'], ['box-b', 'hit']]);
  await a.shot('ft4775');
});

test('FT-4776 同時変形が ON のとき、回転の ± のボタンは両方を回し、止めず落とさない', async () => {
  const a = await start('FT-4776');
  await placeShape(a, 'box-a', 'c1', 54, 64);
  await placeShape(a, 'box-b', 'c1', 56, 64);
  await setSimultaneous(a, true);
  const za = (await positionOf(a, 'box-a')).z;
  const zb = (await positionOf(a, 'box-b')).z;
  await rotatePlus(a, 'box-a', 'z', 30);
  const angA = axisAngleDeg(await quaternionOf(a, 'box-a'), 'z');
  const angB = axisAngleDeg(await quaternionOf(a, 'box-b'), 'z');
  const pa = await positionOf(a, 'box-a');
  const pb = await positionOf(a, 'box-b');
  console.log(`FT-4776 角 a=${angA.toFixed(2)}° b=${angB.toFixed(2)}° z a ${za}→${pa.z} b ${zb}→${pb.z}`);
  near(angA, 30, 0.1, 'box-a の Z まわりの角');
  near(angB, 30, 0.1, 'box-b の Z まわりの角');
  near(pa.z, za, 0.001, 'box-a の z');
  near(pb.z, zb, 0.001, 'box-b の z');
});

test('FT-4777 ロックした立方体は相手として当たって止め、非表示にした立方体は相手にしない', async () => {
  const a = await start('FT-4777');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  await placeShape(a, 'box-b', 'c1', 58, 64);
  if (!row(await probe(a), 'box-b').locked) await (await rowLocator(a, 'box-b')).getByTestId('model3d-row-lock').click();
  await expect.poll(async () => row(await probe(a), 'box-b').locked).toBe(true);
  const B0 = await positionOf(a, 'box-b');
  await readyGizmo(a, 'box-a');
  let o: [string, string][] = [];
  await dragHandleTo(a, 'box-a', 'x', [58, 64, 0.52], {
    beforeUp: async () => {
      await a.page.waitForTimeout(300);
      o = overlaysOf(await physicsProbe(a));
      console.log(`FT-4777 離す前 overlays=${JSON.stringify(o)}`);
    },
  });
  const p1 = await positionOf(a, 'box-a');
  const B1 = await positionOf(a, 'box-b');
  console.log(`FT-4777 ロックの相手 box-a=${JSON.stringify(p1)} box-b ${JSON.stringify(B0)} → ${JSON.stringify(B1)}`);
  expect(o).toEqual(expect.arrayContaining([['box-a', 'hit'], ['box-b', 'hit']]));
  within(p1.x + 0.5, 57.45, 57.5, '+x の面');
  near3(B1, B0, 0.001, 'box-b の position');

  await (await rowLocator(a, 'box-b')).getByTestId('model3d-row-visible').click();
  await expect.poll(async () => row(await probe(a), 'box-b').visible).toBe(false);
  await readyGizmo(a, 'box-a');
  await dragHandleTo(a, 'box-a', 'x', [58, 64, 0.52]);
  const p2 = await positionOf(a, 'box-a');
  console.log(`FT-4777 非表示の相手 box-a=${JSON.stringify(p2)} J=${JSON.stringify(await judgeJ(a))}`);
  near(p2.x, 58, 0.05, 'x');
  await expectKind(a, '');
});

// ---- 保存・キャンセル・複製 ----

test('FT-4778 落として止めた位置を保存して開き直すと同じ位置で読まれ、落とし直されない', async () => {
  const a = await start('FT-4778');
  await placeShape(a, 'box-a', 'c1', 56, 66);
  await dragHandleTo(a, 'box-a', 'y', [56, 69, 0.52]);
  const Pa = await positionOf(a, 'box-a');
  await a.testId('model3d-ops-save').click();
  await expect.poll(async () => row(await probe(a), 'box-a').unsaved, { timeout: 15_000 }).toBe(false);
  await expect(a.testId('model3d-row-dirty')).toHaveCount(0);

  await a.openSite('Alpha 現場');
  await a.waitSettled();
  await a.openSite(DOLLHOUSE_SITE_NAME);
  await expect(a.testId('view-cropping')).toBeVisible();
  await a.waitSettled();
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
  await waitReady(a, 60_000);
  await expect.poll(async () => (await probe(a)).rows.some((r) => r.title === 'box-a'), { timeout: 15_000 }).toBe(true);
  if (!row(await probe(a), 'box-a').visible) await (await rowLocator(a, 'box-a')).getByTestId('model3d-row-visible').click();
  await expect.poll(async () => row(await probe(a), 'box-a').loadState, { timeout: 30_000 }).toBe('loaded');
  await a.page.waitForTimeout(500);
  const p = await positionOf(a, 'box-a');
  console.log(`FT-4778 Pa=${JSON.stringify(Pa)} 開き直した後 ${JSON.stringify(p)} J=${JSON.stringify(await judgeJ(a))}`);
  near3(p, Pa, 0.001, 'position');
  await expectKind(a, '');
});

test('FT-4779 壁で止めた後にキャンセルすると、保存した位置へ戻り未保存の印が消える', async () => {
  const a = await start('FT-4779');
  await placeShape(a, 'box-a', 'c1', 56, 66);
  await a.testId('model3d-ops-save').click();
  await expect.poll(async () => row(await probe(a), 'box-a').unsaved, { timeout: 15_000 }).toBe(false);
  const Ps = await positionOf(a, 'box-a');
  await readyGizmo(a, 'box-a');
  await dragHandleTo(a, 'box-a', 'y', [56, 69, 0.52]);
  await a.testId('model3d-ops-cancel').click();
  await a.testId('dialog').waitFor();
  await a.testId('dialog-confirm').click();
  await expect(a.testId('dialog')).toHaveCount(0);
  await expect.poll(async () => row(await probe(a), 'box-a').unsaved).toBe(false);
  const p = await positionOf(a, 'box-a');
  console.log(`FT-4779 Ps=${JSON.stringify(Ps)} キャンセルの後 ${JSON.stringify(p)}`);
  near3(p, Ps, 0.001, 'position');
  await expect(a.testId('model3d-row-dirty')).toHaveCount(0);
});

test('FT-4780 落とした立方体を複製すると X・Y に +1 m ずらした位置に置かれ、落とし直されない', async () => {
  const a = await start('FT-4780');
  await placeShape(a, 'box-a', 'c1', 56, 64);
  const P = await positionOf(a, 'box-a');
  const id = row(await probe(a), 'box-a').id;
  await (await rowLocator(a, 'box-a')).getByTestId('model3d-row-check').check();
  await a.testId('model3d-bulk-duplicate').click();
  await expect.poll(async () => (await probe(a)).rows.length, { timeout: 15_000 }).toBe(2);
  await a.page.waitForTimeout(500);
  const copy = (await probe(a)).rows.find((r) => r.id !== id)!;
  console.log(`FT-4780 P=${JSON.stringify(P)} 複製 ${JSON.stringify(copy.position)} unsaved=${copy.unsaved}`);
  near3(copy.position, { x: P.x + 1, y: P.y + 1, z: P.z }, 0.001, '複製の position');
});
