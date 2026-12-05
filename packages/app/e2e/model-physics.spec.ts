// 3D モデルの簡易物理の正常系(機能試験 FT-4700〜FT-4709、機能設計 §65)。偽 IVION のドールハウス棟(ID 150。部屋はサイト座標で x 50〜62・y 60〜68・z 0〜3、床 z = 0)を
// クロップし、簡易物理を入れて索引を作り、辺 1 m の立方体を床と立方体の上に置いて接地を、取っ手と軸のドラッグで縁・壁・壁ずりを見る。
// ケースは前のケースの状態を引き継ぐので 1 本の test に FT-4700 → FT-4705 を順に並べる(各段を test.step で名乗る)。
// サイト座標の軸に平行でない壁の壁ずり(FT-4706・FT-4707)と、傾けた立方体の移動・回転と Z の軸のドラッグの止まり(FT-4708・FT-4709)は斜め仕切り棟(ID 152。同じ部屋に線 x + y = 122 の全高の仕切り)を使うので、別の test に FT-4706 → FT-4709 を並べる。
// 補助(口の読み方・置き方・ドラッグ)は physics-helpers.ts(model-physics-ops*.spec.ts と共通)。位置は 3D モデルの試験の口 model3d() の rows、画面の px は口 project・pickAt、箱は口 crop()、当たりの印は model-physics-judgement の data-kind・data-contacts で読む。
import { expect, test } from '@playwright/test';
import { DOLLHOUSE_POINTS, DOLLHOUSE_SITE_ID, DOLLHOUSE_SITE_NAME, DOLLHOUSE_SLANT_SITE_ID, DOLLHOUSE_SLANT_SITE_NAME, dollhouseRoomSite, dollhouseSlantSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { chooseViewOp, MAP_SITE_BOX, placeSiteCrop, toggleCrop } from './support/crop.ts';
import {
  type Px,
  type Vec3,
  canvasImage,
  colorAt,
  dragPath,
  drag,
  EPS,
  floorAt,
  handle,
  judgement,
  orangePixels,
  physicsIndexFiles,
  pickAt,
  placeCube,
  probe,
  probeCrop,
  project,
  readyCount,
  readyGizmo,
  redRatioOnModel,
  rotateMode,
  row,
  setRotateStep,
  shifted,
  statusOf,
  topView,
  waitReady,
  xyHandle,
  zAngleDeg,
} from './physics-helpers.ts';


let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ extraSites: [dollhouseRoomSite(), dollhouseSlantSite()] });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});


test('FT-4700〜FT-4705 簡易物理: 索引・クロップなし・床への接地・積み重ね・箱の変更と縁・壁と壁ずり', async () => {
  test.setTimeout(20 * 60_000);
  app = await launchApp({ caseId: 'model-physics' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  // 文言は ja で判定する(既定の言語は OS の言語に従うため)。
  await app.setLanguage('ja');
  await app.openSite(DOLLHOUSE_SITE_NAME);
  await app.waitSettled();
  console.log(`renderer: ${await app.webglRenderer()}`);

  // 手順 C: 帯の view-crop でクロップを入れ、手順 CB でサイトの箱を置いて開き直す(面の丸を出すためギズモも入れる。2026-11-07 に右パネルの断面の区画と矩形のリセットを除いた)。
  await toggleCrop(app.page, true);
  await expect(app.testId('view-cropping')).toBeVisible();
  await placeSiteCrop(app, fake, fake.F1, 'inst1', DOLLHOUSE_SITE_ID, MAP_SITE_BOX, { gizmo: true });
  await app.openSite(DOLLHOUSE_SITE_NAME);
  await expect(app.testId('view-cropping')).toBeVisible();
  await app.waitSettled();
  const B0 = (await probeCrop(app))!.box!;
  console.log(`B0 ${JSON.stringify(B0)}`);

  await app.openSection('models');
  await app.testId('model3d-list').waitFor();
  const t0 = Date.now();
  let n0 = 0;
  let mark = Date.now();
  const took = (id: string): void => {
    console.log(`${id}: ${((Date.now() - mark) / 1000).toFixed(1)} s`);
    mark = Date.now();
  };

  await test.step('FT-4700 クロップ中に入れると索引が作られ構築済みになる', async () => {
    await expect(app!.testId('model-physics')).toBeVisible();
    await expect(app!.testId('model-physics-toggle')).not.toBeChecked();
    expect((await statusOf(app!)).text).toBe('索引: 未構築');
    await expect(app!.testId('model-physics-rebuild')).toHaveAttribute('aria-disabled', 'true');
    await expect(app!.testId('model-physics-settings')).toHaveAttribute('aria-expanded', 'false');
    await app!.testId('model-physics-toggle').check();
    n0 = await waitReady(app!, 60_000);
    console.log(`FT-4700 n0=${n0} DOLLHOUSE_POINTS=${DOLLHOUSE_POINTS}`);
    expect(n0).toBeGreaterThanOrEqual(1);
    expect(n0).toBeLessThanOrEqual(DOLLHOUSE_POINTS);
    await expect(app!.testId('model-physics-status')).not.toContainText('読めないノード');
    await expect(app!.testId('model-physics-rebuild')).not.toHaveAttribute('aria-disabled', 'true');
    await app!.shot('ft4700-ready');
    took('FT-4700');
  });

  await test.step('FT-4701 クロップの無いサイトでは「クロップなし」、開き直すと作り直さずに構築済み', async () => {
    // FT-4700 で作った索引のファイル(書き終えるのを待つ)。開き直して読んだだけなら書き直されない(FT-5097 と同じ見方)。
    await expect.poll(() => Object.keys(physicsIndexFiles(app!)).length, { message: '索引のファイルが書かれない' }).toBe(1);
    const written = physicsIndexFiles(app!);
    console.log(`FT-4701 files=${JSON.stringify(written)}`);
    await app!.openSite('Alpha 現場');
    await app!.waitSettled();
    await app!.openSection('models');
    await expect(app!.testId('model-physics-toggle')).toBeChecked();
    await expect.poll(async () => (await statusOf(app!)).text).toBe('索引: クロップなし');
    await expect(app!.testId('model-physics')).toContainText('簡易物理にはクロップが必要です。');
    await app!.shot('ft4701-nocrop');

    await app!.openSite(DOLLHOUSE_SITE_NAME);
    const seen = new Set<string>();
    const deadline = Date.now() + 30_000;
    let st = { state: null as string | null, points: 0, text: '' };
    for (;;) {
      if ((await app!.testId('model-physics-collapse').count()) > 0) {
        st = await statusOf(app!);
        // ディスクから読む間(loading)も文は「構築中 0%」になるので、作り直しは状態行の data-state(building)で見る。
        seen.add(`${st.state}: ${st.text}`);
        if (st.state === 'ready') break;
      }
      if (Date.now() > deadline) break;
      await app!.page.waitForTimeout(100);
    }
    console.log(`FT-4701 seen=${JSON.stringify([...seen])}`);
    expect([...seen].filter((t) => t.startsWith('building:')), '索引を作り直した').toEqual([]);
    expect(st.state).toBe('ready');
    expect(readyCount(st.text)).toBe(n0);
    // 見本の索引は数秒で作れて building を見逃しうるので、索引のファイルの時刻と大きさが同じことでも見る。
    expect(physicsIndexFiles(app!), '索引のファイルが書き直された').toEqual(written);
    await app!.waitSettled();
    const box = (await probeCrop(app!))!.box!;
    for (let k = 0; k < 3; k++) {
      expect(Math.abs(box.center[k]! - B0.center[k]!)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(box.size[k]! - B0.size[k]!)).toBeLessThanOrEqual(0.01);
    }
    expect(Math.abs(box.yaw - B0.yaw)).toBeLessThanOrEqual(0.001);
    took('FT-4701');
  });

  let A0 = { x: 0, y: 0, z: 0 };
  await test.step('FT-4702 床を指して置くと床 + クリアランスに接地する', async () => {
    let at = await project(app!, [56, 64, 0]);
    let hit = at === null ? null : await pickAt(app!, at);
    console.log(`FT-4702 px=${JSON.stringify(at)} pick=${JSON.stringify(hit)}`);
    if (hit === null || hit.kind !== 'cloud' || hit.point.z >= 0.05) {
      // 視点から床の中央が見えない(壁に隠れる・画面の外)ときは全体を表示で箱へ視点を当てて読み直す。
      await app!.testId('view-fit').click();
      await app!.waitSettled();
      at = await project(app!, [56, 64, 0]);
      hit = at === null ? null : await pickAt(app!, at);
      console.log(`FT-4702 (view-fit の後) px=${JSON.stringify(at)} pick=${JSON.stringify(hit)}`);
    }
    expect(hit?.kind).toBe('cloud');
    expect(hit!.point.z).toBeLessThan(0.05);
    const P = hit!.point;
    expect(Math.abs(P.x - 56)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(P.y - 64)).toBeLessThanOrEqual(0.5);
    await placeCube(app!, at!, 'box-a');
    const p = await probe(app!);
    expect(p.rows.map((r) => r.title)).toEqual(['box-a']);
    expect(p.selectedId).toBe(p.rows[0]!.id);
    const pos = p.rows[0]!.position;
    console.log(`FT-4702 P=${JSON.stringify(P)} box-a=${JSON.stringify(pos)} judgement=${JSON.stringify(await judgement(app!))}`);
    expect(Math.abs(pos.x - P.x)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(pos.y - P.y)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(pos.z - 0.5 - 0.02)).toBeLessThanOrEqual(0.005);
    const j = await judgement(app!);
    expect(j?.contacts ?? 0).toBe(0);
    await app!.page.waitForTimeout(300);
    const shot = await canvasImage(app!);
    const red = await redRatioOnModel(app!, shot, pos);
    console.log(`FT-4702 赤寄りの割合 ${red.toFixed(3)} 中心の色 ${colorAt(shot, (await project(app!, [pos.x, pos.y, pos.z]))!).map((v) => v.toFixed(0)).join(',')}`);
    expect(red).toBeLessThan(0.1);
    A0 = { ...pos };
    await app!.shot('ft4702-ground');
    took('FT-4702');
  });

  await test.step('FT-4703 置いた立方体の上面を指すとその上に積み重なる', async () => {
    const at = (await project(app!, [A0.x, A0.y, 1.02]))!;
    console.log(`FT-4703 px=${JSON.stringify(at)} pick=${JSON.stringify(await pickAt(app!, at))}`);
    await placeCube(app!, at, 'box-b');
    const p = await probe(app!);
    const a = row(p, 'box-a').position;
    const b = row(p, 'box-b').position;
    console.log(`FT-4703 box-a=${JSON.stringify(a)} box-b=${JSON.stringify(b)}`);
    expect(Math.abs(b.x - A0.x)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(b.y - A0.y)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(b.z - 0.5 - 1.04)).toBeLessThanOrEqual(0.005);
    for (const k of ['x', 'y', 'z'] as const) expect(Math.abs(a[k] - A0[k])).toBeLessThanOrEqual(0.001);
    await app!.shot('ft4703-stack');
    took('FT-4703');
  });

  let A1 = { x: 0, y: 0, z: 0 };
  await test.step('FT-4704 取っ手の間は「箱が変わりました」、離すと作り直し、+x へのドラッグは縁で止まる', async () => {
    const crop = (await probeCrop(app!))!;
    console.log(`FT-4704 crop edit=${crop.edit} handles=${crop.handles.map((h) => `${h.id}:${h.onScreen}`).join(' ')}`);
    let plus = crop.handles.find((h) => h.id === 'face:x+')!;
    let minus = crop.handles.find((h) => h.id === 'face:x-')!;
    if (!plus.onScreen || !minus.onScreen) {
      await app!.testId('view-fit').click();
      await app!.waitSettled();
      const c2 = (await probeCrop(app!))!;
      plus = c2.handles.find((h) => h.id === 'face:x+')!;
      minus = c2.handles.find((h) => h.id === 'face:x-')!;
    }
    let during = '';
    await drag(app!, plus, { x: minus.x + (plus.x - minus.x) * 0.8, y: minus.y + (plus.y - minus.y) * 0.8 }, 10, async () => {
      await app!.page.waitForTimeout(300);
      during = (await statusOf(app!)).text;
    });
    console.log(`FT-4704 離す前 ${during}`);
    expect(during).toBe('索引: 箱が変わりました(古い箱で判定中)');
    const n1 = await waitReady(app!, 60_000);
    const B1 = (await probeCrop(app!))!.box!;
    const Xe = B1.center[0]! + B1.size[0]! / 2;
    console.log(`FT-4704 n1=${n1} B1=${JSON.stringify(B1)} Xe=${Xe}`);
    expect(n1).toBeLessThan(n0);
    expect(B1.size[0]!).toBeLessThan(B0.size[0]! - 0.01);
    for (const k of [1, 2]) {
      expect(Math.abs(B1.size[k]! - B0.size[k]!)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(B1.center[k]! - B0.center[k]!)).toBeLessThanOrEqual(0.01);
    }

    await readyGizmo(app!, 'box-a');
    const before = row(await probe(app!), 'box-a').position;
    const from = await handle(app!, 'x');
    const to = (await project(app!, [Xe + 2, before.y, 0.52]))!;
    console.log(`FT-4704 X ハンドル ${JSON.stringify(from)} → ${JSON.stringify(to)} 前 ${JSON.stringify(before)}`);
    await drag(app!, from, to, 20);
    await app!.page.waitForTimeout(300);
    const a = row(await probe(app!), 'box-a').position;
    console.log(`FT-4704 box-a=${JSON.stringify(a)} 右端=${(a.x + 0.5).toFixed(4)} 判定=${JSON.stringify(await judgement(app!))}`);
    expect(a.x + 0.5).toBeLessThanOrEqual(Xe + 0.2);
    expect(a.x + 0.5).toBeGreaterThanOrEqual(Xe + 0.15);
    expect(Math.abs(a.y - before.y)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(a.z - before.z)).toBeLessThanOrEqual(0.01);
    A1 = { ...a };
    await app!.shot('ft4704-edge');
    took('FT-4704');
  });

  await test.step('FT-4705 壁へのドラッグは壁の手前で止まり赤と接触点、斜めは壁ずりで滑る', async () => {
    await readyGizmo(app!, 'box-a');
    const xa = A1.x;
    const za = A1.z;
    console.log(`FT-4705 ハンドル ${JSON.stringify((await probe(app!)).gizmoHandles)}`);
    await app!.shot('ft4705-gizmo');
    // Y の軸は +y 側の矢印が Z の矢印と画面で重なる(視点が −y 側の上から見下ろしていて +y と +z がどちらも画面の上へ向く)ので、
    // 手前の −y 側の矢印(局所 (0, −0.5, 0)。口の中央と +y の点の反対側)を掴む(2026-11-06 の実施で +y 側を掴むと Z が動いた)。
    const c = await handle(app!, 'center');
    const yp = await handle(app!, 'y');
    const from = { x: 2 * c.x - yp.x, y: 2 * c.y - yp.y };
    const to = (await project(app!, [xa, 70, za]))!;
    console.log(`FT-4705 Y ハンドル ${JSON.stringify(from)} → ${JSON.stringify(to)}`);
    let j: { kind: string | null; contacts: number } | null = null;
    let red = 0;
    let orange = 0;
    let orangeAfter = 0;
    await drag(app!, from, to, 20, async () => {
      await app!.page.waitForTimeout(300);
      j = await judgement(app!);
      console.log(`FT-4705 離す前の位置 ${JSON.stringify(row(await probe(app!), 'box-a').position)}`);
      const shot = await canvasImage(app!);
      red = await redRatioOnModel(app!, shot, row(await probe(app!), 'box-a').position);
      orange = orangePixels(shot);
      await app!.shot('ft4705-wall-hit');
    });
    await app!.page.waitForTimeout(300);
    const w = row(await probe(app!), 'box-a').position;
    orangeAfter = orangePixels(await canvasImage(app!));
    const Yw = w.y;
    console.log(`FT-4705 離す前 判定=${JSON.stringify(j)} 赤寄り=${red.toFixed(3)} 橙=${orange}(離した後 ${orangeAfter}) 離した後 ${JSON.stringify(w)} 奥の端=${(Yw + 0.5).toFixed(4)}`);
    expect(j).not.toBeNull();
    expect(j!.kind).toBe('hit');
    expect(j!.contacts).toBeGreaterThanOrEqual(1);
    expect(red).toBeGreaterThan(0.5);
    expect(orange).toBeGreaterThan(0);
    expect(Yw + 0.5).toBeLessThanOrEqual(67.98);
    expect(Yw + 0.5).toBeGreaterThanOrEqual(67.93);
    expect(Math.abs(w.x - xa)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(w.z - za)).toBeLessThanOrEqual(0.01);

    // 壁ずり: XY の面のハンドルを、(xa − 3, 70) と (xa, Yw) の画面の差だけ動かす。
    const fromXy = await xyHandle(app!);
    const p1 = (await project(app!, [xa - 3, 70, za]))!;
    const p0 = (await project(app!, [xa, Yw, za]))!;
    const toXy = { x: fromXy.x + (p1.x - p0.x), y: fromXy.y + (p1.y - p0.y) };
    console.log(`FT-4705 XY ハンドル ${JSON.stringify(fromXy)} → ${JSON.stringify(toXy)}`);
    await drag(app!, fromXy, toXy, 20);
    await app!.page.waitForTimeout(300);
    const s = row(await probe(app!), 'box-a').position;
    console.log(`FT-4705 壁ずりの後 ${JSON.stringify(s)} x の減り ${(xa - s.x).toFixed(3)}`);
    expect(Math.abs(s.y - Yw)).toBeLessThanOrEqual(0.01);
    expect(xa - s.x).toBeGreaterThanOrEqual(2);
    expect(Math.abs(s.z - za)).toBeLessThanOrEqual(0.01);
    await app!.shot('ft4705-slide');
    took('FT-4705');
  });

  expect(await app.findLeaks(fake.secrets())).toEqual([]);
  console.log(`total ${((Date.now() - t0) / 1000).toFixed(1)} s`);
});


test('FT-4706〜FT-4709 簡易物理: サイト座標の軸に斜めの仕切りと、45° 回した立方体の面に沿う壁ずり・傾けた立方体の移動・回転と Z の軸のドラッグの止まり', async () => {
  test.setTimeout(20 * 60_000);
  app = await launchApp({ caseId: 'model-physics-slant' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.setLanguage('ja');
  await app.openSite(DOLLHOUSE_SLANT_SITE_NAME);
  await app.waitSettled();

  // 手順 C: 帯の view-crop でクロップを入れ、手順 CB でサイトの箱(ドールハウス棟と同じ)を置いて開き直す。
  await toggleCrop(app.page, true);
  await expect(app.testId('view-cropping')).toBeVisible();
  await placeSiteCrop(app, fake, fake.F1, 'inst1', DOLLHOUSE_SLANT_SITE_ID, MAP_SITE_BOX, { gizmo: true });
  await app.openSite(DOLLHOUSE_SLANT_SITE_NAME);
  await expect(app.testId('view-cropping')).toBeVisible();
  await app.waitSettled();
  await app.openSection('models');
  await app.testId('model3d-list').waitFor();
  await app.testId('model-physics-toggle').check();
  const n = await waitReady(app, 60_000);
  console.log(`斜め仕切り棟 索引 ${n} 点`);
  const t0 = Date.now();

  await test.step('FT-4706 斜めの仕切りへ Y の軸だけでドラッグすると仕切りに沿って滑る', async () => {
    await topView(app!);
    const { at, hit } = await floorAt(app!, [57.5, 61.5, 0], 'FT-4706');
    const P = hit.point;
    expect(Math.abs(P.x - 57.5)).toBeLessThanOrEqual(0.15 + EPS);
    expect(Math.abs(P.y - 61.5)).toBeLessThanOrEqual(0.15 + EPS);
    await placeCube(app!, at, 'box-c');
    const c0 = row(await probe(app!), 'box-c').position;
    console.log(`FT-4706 P=${JSON.stringify(P)} box-c=${JSON.stringify(c0)}`);
    expect(Math.abs(c0.x - P.x)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(c0.y - P.y)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(c0.z - 0.5 - 0.02)).toBeLessThanOrEqual(0.005);

    await readyGizmo(app!, 'box-c');
    // 上からの向きなので Y の矢印は Z の矢印と重ならない(FT-4705 の斜めの視点の −y 側を掴む手当ては要らない)。
    const from = await handle(app!, 'y');
    const to = await shifted(app!, from, [c0.x, 67.5, c0.z], [c0.x, c0.y, c0.z]);
    console.log(`FT-4706 Y ハンドル ${JSON.stringify(from)} → ${JSON.stringify(to)}`);
    let j: { kind: string | null; contacts: number } | null = null;
    let red = 0;
    let orange = 0;
    await drag(app!, from, to, 20, async () => {
      await app!.page.waitForTimeout(300);
      j = await judgement(app!);
      const pos = row(await probe(app!), 'box-c').position;
      console.log(`FT-4706 離す前の位置 ${JSON.stringify(pos)}`);
      const shot = await canvasImage(app!);
      red = await redRatioOnModel(app!, shot, pos);
      orange = orangePixels(shot);
      await app!.shot('ft4706-slant-hit');
    });
    await app!.page.waitForTimeout(300);
    const s = row(await probe(app!), 'box-c').position;
    console.log(`FT-4706 離す前 判定=${JSON.stringify(j)} 赤寄り=${red.toFixed(3)} 橙=${orange} 離した後 ${JSON.stringify(s)} x+y=${(s.x + s.y).toFixed(4)} x−y=${(s.x - s.y).toFixed(4)}(期待 ${(c0.x - 67.5).toFixed(4)}) x の減り ${(c0.x - s.x).toFixed(3)}`);
    expect(j).not.toBeNull();
    expect(j!.kind).toBe('hit');
    expect(j!.contacts).toBeGreaterThanOrEqual(1);
    expect(red).toBeGreaterThan(0.5);
    expect(orange).toBeGreaterThan(0);
    expect(s.x + s.y).toBeGreaterThanOrEqual(120.9);
    expect(s.x + s.y).toBeLessThanOrEqual(120.99);
    expect(Math.abs(s.x - s.y - (c0.x - 67.5))).toBeLessThanOrEqual(0.25);
    expect(c0.x - s.x).toBeGreaterThanOrEqual(1.5);
    expect(Math.abs(s.z - c0.z)).toBeLessThanOrEqual(0.01);
    await app!.shot('ft4706-slide');
  });

  await test.step('FT-4707 45° 回した立方体の面へ X の軸だけでドラッグすると面に沿って滑る', async () => {
    // 視点の向きは FT-4706 の上からのまま。
    const w = await floorAt(app!, [53, 64, 0], 'FT-4707 box-w');
    await placeCube(app!, w.at, 'box-w', 2);
    // 回転: 行を選んでロックを外し、回転のモードで刻み 45° にして +Z を 1 回押す。
    await rotateMode(app!, 'box-w');
    await setRotateStep(app!, 45);
    await app!.testId('model3d-rotate-z-plus').click();
    await expect.poll(async () => Math.abs(row(await probe(app!), 'box-w').quaternion.z)).toBeGreaterThan(0.3);
    await app!.page.waitForTimeout(300);
    const W = row(await probe(app!), 'box-w');
    const W0 = { ...W.position };
    console.log(`FT-4707 box-w position=${JSON.stringify(W0)} quaternion=${JSON.stringify(W.quaternion)}`);
    expect(Math.abs(Math.abs(W.quaternion.z) - 0.383)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(Math.abs(W.quaternion.w) - 0.924)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(W0.z - 1 - 0.02)).toBeLessThanOrEqual(0.005);

    const e = await floorAt(app!, [W0.x + 3, W0.y - 0.8, 0], 'FT-4707 box-e');
    const Q = e.hit.point;
    expect(Math.abs(Q.x - (W0.x + 3))).toBeLessThanOrEqual(0.15 + EPS);
    expect(Math.abs(Q.y - (W0.y - 0.8))).toBeLessThanOrEqual(0.15 + EPS);
    await placeCube(app!, e.at, 'box-e');
    const E0 = row(await probe(app!), 'box-e').position;
    console.log(`FT-4707 Q=${JSON.stringify(Q)} box-e=${JSON.stringify(E0)}`);
    expect(Math.abs(E0.x - Q.x)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(E0.y - Q.y)).toBeLessThanOrEqual(0.01);

    await readyGizmo(app!, 'box-e');
    const from = await handle(app!, 'x');
    const to = await shifted(app!, from, [W0.x, E0.y, E0.z], [E0.x, E0.y, E0.z]);
    console.log(`FT-4707 X ハンドル ${JSON.stringify(from)} → ${JSON.stringify(to)}`);
    let j: { kind: string | null; contacts: number } | null = null;
    let redE = 0;
    let redW = 0;
    await drag(app!, from, to, 20, async () => {
      await app!.page.waitForTimeout(300);
      j = await judgement(app!);
      const p = await probe(app!);
      console.log(`FT-4707 離す前の位置 ${JSON.stringify(row(p, 'box-e').position)}`);
      const shot = await canvasImage(app!);
      redE = await redRatioOnModel(app!, shot, row(p, 'box-e').position);
      redW = await redRatioOnModel(app!, shot, row(p, 'box-w').position, 1);
      await app!.shot('ft4707-model-hit');
    });
    await app!.page.waitForTimeout(300);
    const p = await probe(app!);
    const s = row(p, 'box-e').position;
    const w1 = row(p, 'box-w').position;
    const base = W0.x - W0.y;
    console.log(`FT-4707 離す前 判定=${JSON.stringify(j)} 赤寄り box-e=${redE.toFixed(3)} box-w=${redW.toFixed(3)} 離した後 box-e=${JSON.stringify(s)} box-w=${JSON.stringify(w1)} ye−y=${(E0.y - s.y).toFixed(3)} (x−y)−(xw−yw)=${(s.x - s.y - base).toFixed(4)}`);
    expect(j).not.toBeNull();
    expect(j!.kind).toBe('hit');
    expect(redE).toBeGreaterThan(0.5);
    // box-w は box-e に一部隠れうるので、中心の周りの赤寄りの割合は box-e より緩く見る。
    expect(redW).toBeGreaterThan(0.3);
    expect(E0.y - s.y).toBeGreaterThanOrEqual(0.5);
    expect(E0.y - s.y).toBeLessThanOrEqual(1.1);
    expect(s.x - s.y).toBeGreaterThanOrEqual(base + 2.409);
    expect(s.x - s.y).toBeLessThanOrEqual(base + 2.7);
    expect(Math.abs(s.z - E0.z)).toBeLessThanOrEqual(0.01);
    for (const k of ['x', 'y', 'z'] as const) expect(Math.abs(w1[k] - W0[k])).toBeLessThanOrEqual(0.001);
    await app!.shot('ft4707-slide');
  });

  await test.step('FT-4708 X まわりに 30° 傾けた立方体を壁のそばの床に置いても水平のドラッグで 1 m 以上動ける', async () => {
    await topView(app!);
    const t = await floorAt(app!, [51.2, 66.8, 0], 'FT-4708');
    const T = t.hit.point;
    expect(Math.abs(T.x - 51.2)).toBeLessThanOrEqual(0.15 + EPS);
    expect(Math.abs(T.y - 66.8)).toBeLessThanOrEqual(0.15 + EPS);
    await placeCube(app!, t.at, 'box-t');
    await rotateMode(app!, 'box-t');
    await setRotateStep(app!, 30);
    await app!.testId('model3d-rotate-x-plus').click();
    await expect.poll(async () => Math.abs(row(await probe(app!), 'box-t').quaternion.x)).toBeGreaterThan(0.2);
    await app!.page.waitForTimeout(300);
    const R0 = row(await probe(app!), 'box-t');
    const T0 = { ...R0.position };
    const q0 = { ...R0.quaternion };
    console.log(`FT-4708 T=${JSON.stringify(T)} 回した後 box-t=${JSON.stringify(T0)} quaternion=${JSON.stringify(q0)} 判定=${JSON.stringify(await judgement(app!))}`);
    expect(Math.abs(Math.abs(q0.x) - 0.259)).toBeLessThanOrEqual(0.005);
    expect(Math.abs(Math.abs(q0.w) - 0.966)).toBeLessThanOrEqual(0.005);

    await readyGizmo(app!, 'box-t');
    await app!.testId('model3d-space-site').click();
    await app!.page.waitForTimeout(300);
    const from = await handle(app!, 'x');
    const to = await shifted(app!, from, [T0.x + 1.5, T0.y, T0.z], [T0.x, T0.y, T0.z]);
    console.log(`FT-4708 X ハンドル ${JSON.stringify(from)} → ${JSON.stringify(to)}`);
    await drag(app!, from, to, 20);
    await app!.page.waitForTimeout(300);
    const R1 = row(await probe(app!), 'box-t');
    const s = R1.position;
    const q1 = R1.quaternion;
    console.log(`FT-4708 離した後 box-t=${JSON.stringify(s)} quaternion=${JSON.stringify(q1)} x の増え ${(s.x - T0.x).toFixed(3)} 最も低い所 ${(s.z - 0.683).toFixed(4)} 判定=${JSON.stringify(await judgement(app!))}`);
    await app!.shot('ft4708-tilted-move');
    expect(s.x - T0.x).toBeGreaterThanOrEqual(1.0);
    expect(s.x - T0.x).toBeLessThanOrEqual(1.55);
    expect(Math.abs(s.y - T0.y)).toBeLessThanOrEqual(0.02);
    for (const k of ['x', 'y', 'z', 'w'] as const) expect(Math.abs(q1[k] - q0[k])).toBeLessThanOrEqual(0.005);
    expect(s.z - 0.683).toBeGreaterThanOrEqual(0);
    expect(s.z - 0.683).toBeLessThanOrEqual(0.05);
  });

  await test.step('FT-4709 回転のドラッグは壁へ食い込む手前の角度で止まり、Z の軸で下げると床の手前で止まる', async () => {
    await topView(app!);
    const f = await floorAt(app!, [57.5, 60.62, 0], 'FT-4709');
    const F = f.hit.point;
    await placeCube(app!, f.at, 'box-f');
    const yPlaced = row(await probe(app!), 'box-f').position.y;
    // y を 60.62 に合わせる: 移動のモードで刻み 10 mm にし、差を 1 cm 単位に丸めた回数だけ ±Y を押す。
    await readyGizmo(app!, 'box-f');
    const moveStep = app!.testId('model3d-move-step');
    await moveStep.fill('10');
    await moveStep.dispatchEvent('change');
    const presses = Math.round((60.62 - yPlaced) / 0.01);
    for (let i = 0; i < Math.abs(presses); i++) await app!.testId(presses > 0 ? 'model3d-move-y-plus' : 'model3d-move-y-minus').click();
    await app!.page.waitForTimeout(300);
    const F0 = { ...row(await probe(app!), 'box-f').position };
    // 0.5 (cos θ + sin θ) = yf − 60.02 を満たす θm(0〜45°)。cos θ + sin θ = √2 sin(θ + 45°)。
    const k = (F0.y - 60.02) / 0.5 / Math.SQRT2;
    const thetaM = k >= 1 ? 45 : (Math.asin(Math.min(Math.max(k, -1), 1)) * 180) / Math.PI - 45;
    console.log(`FT-4709 F=${JSON.stringify(F)} 置いた y=${yPlaced.toFixed(4)} 押した回数 ${presses} box-f=${JSON.stringify(F0)} θm=${thetaM.toFixed(2)}°`);
    // 上からの向きの拾いは表示点から拾うので 0.1〜0.2 m ずれる(合わせる段が吸収する。仕様 FT-4709)。
    expect(Math.abs(F.x - 57.5)).toBeLessThanOrEqual(0.3 + EPS);
    expect(Math.abs(F.y - 60.62)).toBeLessThanOrEqual(0.3 + EPS);
    expect(Math.abs(F0.y - 60.62)).toBeLessThanOrEqual(0.01 + EPS);
    expect(thetaM).toBeGreaterThanOrEqual(10);
    expect(thetaM).toBeLessThanOrEqual(16);

    // 回転のドラッグ: Z まわりの輪の 45° の点(口の rz)を掴み、輪の画面の楕円(中央 + (x − 中央) cos φ + (y − 中央) sin φ。x・y の点は輪の 0°・90°)に沿って φ を 45° から 90° まで 20 回に分けて動かす。
    await rotateMode(app!, 'box-f');
    await app!.page.waitForTimeout(500);
    await expect.poll(async () => (await probe(app!)).gizmoHandles.some((h) => h.name === 'rz'), { timeout: 10_000 }).toBe(true);
    const c = await handle(app!, 'center');
    const hx = await handle(app!, 'x');
    const hy = await handle(app!, 'y');
    const rz = await handle(app!, 'rz');
    const onRing = (deg: number): Px => {
      const r = (deg * Math.PI) / 180;
      return { x: c.x + (hx.x - c.x) * Math.cos(r) + (hy.x - c.x) * Math.sin(r), y: c.y + (hx.y - c.y) * Math.cos(r) + (hy.y - c.y) * Math.sin(r) };
    };
    console.log(`FT-4709 輪 中央=${JSON.stringify(c)} x=${JSON.stringify(hx)} y=${JSON.stringify(hy)} rz=${JSON.stringify(rz)} 楕円の 45°=${JSON.stringify(onRing(45))}`);
    const legs = Array.from({ length: 20 }, (_, i) => ({ to: onRing(45 + (45 * (i + 1)) / 20), steps: 1 }));
    let angle = 0;
    let j: { kind: string | null; contacts: number } | null = null;
    let red = 0;
    await dragPath(app!, rz, legs, async () => {
      await app!.page.waitForTimeout(300);
      const r = row(await probe(app!), 'box-f');
      angle = zAngleDeg(r.quaternion);
      j = await judgement(app!);
      const shot = await canvasImage(app!);
      red = await redRatioOnModel(app!, shot, r.position);
      console.log(`FT-4709 離す前 quaternion=${JSON.stringify(r.quaternion)} 角=${angle.toFixed(2)}° 判定=${JSON.stringify(j)} 赤寄り=${red.toFixed(3)}`);
      await app!.shot('ft4709-rotate-stop');
    });
    await app!.page.waitForTimeout(300);
    expect(angle).toBeGreaterThanOrEqual(thetaM - 4);
    expect(angle).toBeLessThanOrEqual(thetaM + 1);
    expect(j).not.toBeNull();
    expect(j!.kind).toBe('hit');
    expect(red).toBeGreaterThan(0.5);

    // Z の軸のドラッグ: 上からの向きでは Z の矢印が中央と重なって掴めないので、鳥瞰に替えてから移動のモードで掴む。
    await chooseViewOp(app!.page, 'view-orient-bird');
    await app!.waitSettled();
    await app!.page.waitForTimeout(300);
    await readyGizmo(app!, 'box-f');
    const zc = await handle(app!, 'center');
    const zh = await handle(app!, 'z');
    // (xf, yf, zf) は合わせた後の位置(回転のドラッグは位置を変えない)。上げ 10 回、続けて下げ 20 回を離さずに動かす。
    const fz: Vec3 = [F0.x, F0.y, F0.z];
    const upTarget: Vec3 = [fz[0], fz[1], fz[2] + 0.3];
    const up = await shifted(app!, zh, upTarget, fz);
    const down = await shifted(app!, up, [fz[0], fz[1], fz[2] - 0.5], upTarget);
    console.log(`FT-4709 Z ハンドル ${JSON.stringify(zh)}(中央 ${JSON.stringify(zc)})→ ${JSON.stringify(up)} → ${JSON.stringify(down)} 今 ${JSON.stringify(row(await probe(app!), 'box-f').position)}`);
    let zBefore = 0;
    await dragPath(app!, zh, [{ to: up, steps: 10 }, { to: down, steps: 20 }], async () => {
      await app!.page.waitForTimeout(300);
      zBefore = row(await probe(app!), 'box-f').position.z;
      console.log(`FT-4709 離す前の z ${zBefore.toFixed(4)} 底 ${(zBefore - 0.5).toFixed(4)} 判定=${JSON.stringify(await judgement(app!))}`);
      await app!.shot('ft4709-z-stop');
    });
    expect(zBefore - 0.5).toBeGreaterThanOrEqual(0.015);
    expect(zBefore - 0.5).toBeLessThanOrEqual(0.07);
  });

  expect(await app.findLeaks(fake.secrets())).toEqual([]);
  console.log(`total ${((Date.now() - t0) / 1000).toFixed(1)} s`);
});
