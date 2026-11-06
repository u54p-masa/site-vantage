// 3D モデルの簡易物理の正常系(機能試験 FT-4700〜FT-4705、機能設計 §65)。偽 IVION のドールハウス棟(ID 150。部屋はサイト座標で x 50〜62・y 60〜68・z 0〜3、床 z = 0)を
// クロップし、簡易物理を入れて索引を作り、辺 1 m の立方体を床と立方体の上に置いて接地を、取っ手と軸のドラッグで縁・壁・壁ずりを見る。
// ケースは前のケースの状態を引き継ぐので 1 本の test に FT-4700 → FT-4705 を順に並べる(各段を test.step で名乗る)。
// 位置は 3D モデルの試験の口 model3d() の rows、画面の px は口 project・pickAt、箱は口 crop()、当たりの印は model-physics-judgement の data-kind・data-contacts で読む。
import { type Locator, expect, test } from '@playwright/test';
import { RENDERER_MODEL3D_EXPRESSION, type Model3dProbe, type PickProbe } from '../src/shared/test-probe.ts';
import { DOLLHOUSE_POINTS, DOLLHOUSE_SITE_NAME, dollhouseRoomSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { decodePng, type Image } from './support/pixels.ts';

interface ProbeCrop {
  readonly box: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number } | null;
  readonly edit: boolean;
  readonly handles: readonly { readonly kind: string; readonly id: string; readonly x: number; readonly y: number; readonly onScreen: boolean }[];
}
type Px = { x: number; y: number };
type Vec3 = readonly [number, number, number];

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ extraSites: [dollhouseRoomSite()] });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

const pad4 = (b: Buffer, fill = 0): Buffer => (b.length % 4 === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]));

/** 辺 size m の立方体の GLB(8 頂点・12 面。原点が中心)。model-collision.spec.ts と同じ。 */
function cubeGlb(size: number): Buffer {
  const h = size / 2;
  const pos: number[] = [];
  for (let c = 0; c < 8; c++) pos.push(c & 4 ? h : -h, c & 2 ? h : -h, c & 1 ? h : -h);
  const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  const posBuf = Buffer.from(new Float32Array(pos).buffer);
  const idxBuf = pad4(Buffer.from(new Uint16Array(idx).buffer));
  const bin = Buffer.concat([posBuf, idxBuf]);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.2, 0.4, 1, 1] } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-h, -h, -h], max: [h, h, h] },
      { bufferView: 1, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBuf.length },
      { buffer: 0, byteOffset: posBuf.length, byteLength: idx.length * 2 },
    ],
    buffers: [{ byteLength: bin.length }],
  };
  const jsonBuf = pad4(Buffer.from(JSON.stringify(json)), 0x20);
  const head = (len: number, type: number): Buffer => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8);
  return Buffer.concat([header, head(jsonBuf.length, 0x4e4f534a), jsonBuf, head(bin.length, 0x004e4942), bin]);
}

async function probe(a: AppHandle): Promise<Model3dProbe> {
  const p = (await a.page.evaluate(RENDERER_MODEL3D_EXPRESSION)) as Model3dProbe | null;
  if (p === null) throw new Error('3D モデルの試験の口がありません');
  return p;
}

const pickAt = (a: AppHandle, at: Px): Promise<PickProbe | null> =>
  a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [at.x, at.y]) as Promise<PickProbe | null>;

function project(a: AppHandle, p: Vec3): Promise<Px | null> {
  return a.page.evaluate((q) => (globalThis as unknown as { __siteVantageTestRenderer: { project(p: { x: number; y: number; z: number }): Px | null } }).__siteVantageTestRenderer.project(q), { x: p[0], y: p[1], z: p[2] });
}

function probeCrop(a: AppHandle): Promise<ProbeCrop | null> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { crop(): ProbeCrop | null } }).__siteVantageTestRenderer?.crop() ?? null);
}

async function chooseFile(a: AppHandle, open: () => Promise<void>, input: Locator, file: { name: string; buffer: Buffer }): Promise<void> {
  const chooser = a.page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
  await open();
  const c = await chooser;
  const payload = { name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer };
  if (c !== null) await c.setFiles(payload);
  else await input.setInputFiles(payload);
}

/** canvas の上で from を押し、to まで steps 回に分けて動かす。beforeUp を離す前に呼ぶ。 */
async function drag(a: AppHandle, from: Px, to: Px, steps: number, beforeUp?: () => Promise<void>): Promise<void> {
  const o = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(o.x + from.x, o.y + from.y);
  await a.page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await a.page.mouse.move(o.x + from.x + ((to.x - from.x) * i) / steps, o.y + from.y + ((to.y - from.y) * i) / steps);
    await a.page.waitForTimeout(30);
  }
  if (beforeUp !== undefined) await beforeUp();
  await a.page.mouse.up();
}

const statusOf = async (a: AppHandle): Promise<{ state: string | null; points: number; text: string }> => {
  const s = a.testId('model-physics-status');
  return { state: await s.getAttribute('data-state'), points: Number(await s.getAttribute('data-points')), text: (await s.locator('p.line').first().innerText()).trim() };
};

/** 状態行の「索引: 構築済み(n 点・v 5 cm)」の n。 */
function readyCount(text: string): number | null {
  // 辞書の括弧は ASCII の ( )(仕様の文の全角の括弧と同じ扱いにする)。
  const m = /^索引: 構築済み[((]([\d,]+) 点・v 5 cm[))]$/.exec(text);
  return m === null ? null : Number(m[1]!.replaceAll(',', ''));
}

async function waitReady(a: AppHandle, timeout: number): Promise<number> {
  await expect.poll(async () => (await statusOf(a)).state, { timeout }).toBe('ready');
  const st = await statusOf(a);
  const n = readyCount(st.text);
  expect(n, st.text).not.toBeNull();
  return n!;
}

const row = (p: Model3dProbe, title: string): Model3dProbe['rows'][number] => {
  const r = p.rows.find((x) => x.title === title);
  if (r === undefined) throw new Error(`行 ${title} がありません`);
  return r;
};

const judgement = async (a: AppHandle): Promise<{ kind: string | null; contacts: number } | null> => {
  const j = a.testId('model-physics-judgement');
  if ((await j.count()) === 0) return null;
  return { kind: await j.getAttribute('data-kind'), contacts: Number(await j.getAttribute('data-contacts')) };
};

/** canvas のスクリーンショット(CSS px → 画素の倍率つき)。 */
async function canvasImage(a: AppHandle): Promise<{ img: Image; scale: number }> {
  const canvas = a.testId('view-canvas');
  const img = decodePng(await canvas.screenshot());
  const box = (await canvas.boundingBox())!;
  return { img, scale: img.width / box.width };
}

/** CSS px の位置の 5 × 5 画素の平均の色。 */
function colorAt(s: { img: Image; scale: number }, at: Px): [number, number, number] {
  const cx = Math.round(at.x * s.scale);
  const cy = Math.round(at.y * s.scale);
  const sum = [0, 0, 0];
  let n = 0;
  for (let j = cy - 2; j <= cy + 2; j++) for (let i = cx - 2; i <= cx + 2; i++) {
    if (i < 0 || j < 0 || i >= s.img.width || j >= s.img.height) continue;
    for (let k = 0; k < 3; k++) sum[k]! += s.img.rgb[(j * s.img.width + i) * 3 + k]!;
    n++;
  }
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n];
}

/** 接触点の橙(0xff8c00)に近い画素の数(全体)。部屋の黄の壁(230, 210, 40)・赤の壁(220, 40, 40)は g で外れる。 */
function orangePixels(s: { img: Image }): number {
  let n = 0;
  for (let i = 0; i < s.img.rgb.length; i += 3) {
    const r = s.img.rgb[i]!;
    const g = s.img.rgb[i + 1]!;
    const b = s.img.rgb[i + 2]!;
    if (r > 220 && g > 110 && g < 170 && b < 60) n++;
  }
  return n;
}

/** 立方体の 8 隅の画面の px の外接矩形の中の点のうち、色が赤寄り(r > b)の画素の割合。上掛けの無い青い立方体は 0 に近い。 */
async function redRatioOnModel(a: AppHandle, s: { img: Image; scale: number }, c: { x: number; y: number; z: number }, half = 0.5): Promise<number> {
  const corners: Px[] = [];
  for (let k = 0; k < 8; k++) {
    const p = await project(a, [c.x + (k & 1 ? half : -half), c.y + (k & 2 ? half : -half), c.z + (k & 4 ? half : -half)]);
    if (p !== null) corners.push(p);
  }
  const at = await project(a, [c.x, c.y, c.z]);
  if (at === null) return 0;
  // 中心の周りの外接矩形の 4 割の範囲(縁の背景を避ける)。
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const w = (Math.max(...xs) - Math.min(...xs)) * 0.2;
  const h = (Math.max(...ys) - Math.min(...ys)) * 0.2;
  let red = 0;
  let all = 0;
  for (let y = Math.round((at.y - h) * s.scale); y <= Math.round((at.y + h) * s.scale); y++) for (let x = Math.round((at.x - w) * s.scale); x <= Math.round((at.x + w) * s.scale); x++) {
    if (x < 0 || y < 0 || x >= s.img.width || y >= s.img.height) continue;
    const o = (y * s.img.width + x) * 3;
    all++;
    if (s.img.rgb[o]! > s.img.rgb[o + 2]! + 10) red++;
  }
  return all === 0 ? 0 : red / all;
}

/** 立方体を px の位置に「3D モデル読込」で置き、rows の title が loaded になるまで待つ。 */
async function placeCube(a: AppHandle, at: Px, title: string): Promise<void> {
  const canvas = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(canvas.x + at.x, canvas.y + at.y, { button: 'right' });
  await a.testId('view-menu').waitFor();
  await chooseFile(a, () => a.testId('view-menu-load').click(), a.testId('view-model-file'), { name: `${title}.glb`, buffer: cubeGlb(1) });
  await a.testId('place-dialog').waitFor();
  await expect(a.testId('place-validation')).toContainText(/成功|succeeded/);
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(a)).rows.find((r) => r.title === title)?.loadState).toBe('loaded');
}

/** 選んだ行のロックを外し、移動のモードにする(ギズモを出す)。 */
async function readyGizmo(a: AppHandle, title: string): Promise<void> {
  const p = await probe(a);
  const r = row(p, title);
  if (p.selectedId !== r.id) {
    await a.page.locator(`[data-testid="model3d-row"][data-id="${r.id}"]`).getByTestId('model3d-row-title').click();
    await expect.poll(async () => (await probe(a)).selectedId).toBe(r.id);
  }
  if (row(await probe(a), title).locked) await a.testId('model3d-ops-lock').click();
  await expect.poll(async () => row(await probe(a), title).locked).toBe(false);
  if ((await probe(a)).mode !== 'move') await a.testId('model3d-mode-move').click();
  // ロックの解除・選択・モードの切り替えでは描き直されず、ギズモ(口の gizmoHandles も描く前の同期で決まる)が次の描画まで出ない
  // (簡易物理とは別の既存の振る舞い。2026-11-06 の実施で確認)。canvas の下寄りでホイールを 1 刻み戻して描き直させる。
  const c = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(c.x + c.width / 2, c.y + c.height * 0.8);
  await a.page.mouse.wheel(0, -1);
  await a.page.waitForTimeout(200);
  await a.page.mouse.wheel(0, 1);
  const q = await probe(a);
  console.log(`gizmo: mode=${q.mode} selected=${q.selectedId} rows=${JSON.stringify(q.rows.map((r) => [r.title, r.locked, r.visible, r.loadState]))} handles=${q.gizmoHandles.length}`);
  await a.page.waitForTimeout(500);
  if ((await probe(a)).gizmoHandles.length === 0) {
    await a.shot('gizmo-missing');
    console.log(`gizmo: コンソール(末尾 20 行)\n${a.consoleLines.slice(-20).join('\n')}`);
  }
  await expect.poll(async () => (await probe(a)).gizmoHandles.length, { timeout: 10_000 }).toBeGreaterThan(0);
}

const handle = async (a: AppHandle, name: string): Promise<Px> => {
  const h = (await probe(a)).gizmoHandles.find((g) => g.name === name);
  if (h === undefined) throw new Error(`ギズモのハンドル ${name} がありません`);
  return { x: h.x, y: h.y };
};

/** XY の面のハンドル(局所 (0.3, 0.3, 0)。口は中央と軸の先 (0.5) だけを返すので、その差の 6 割ずつを足して近似する)。 */
async function xyHandle(a: AppHandle): Promise<Px> {
  const c = await handle(a, 'center');
  const x = await handle(a, 'x');
  const y = await handle(a, 'y');
  return { x: c.x + (x.x - c.x) * 0.6 + (y.x - c.x) * 0.6, y: c.y + (x.y - c.y) * 0.6 + (y.y - c.y) * 0.6 };
}

test('FT-4700〜FT-4705 簡易物理: 索引・クロップなし・床への接地・積み重ね・箱の変更と縁・壁と壁ずり', async () => {
  test.setTimeout(20 * 60_000);
  app = await launchApp({ caseId: 'model-physics' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  // 文言は ja で判定する(既定の言語は OS の言語に従うため)。
  await app.setLanguage('ja');
  await app.openSite(DOLLHOUSE_SITE_NAME);
  await app.waitSettled();
  console.log(`renderer: ${await app.webglRenderer()}`);

  // 手順 C: クロップを入れ、サイトの箱にそろえる。
  await app.openSection('clip');
  await app.testId('crop-toggle').check();
  await expect(app.testId('view-cropping')).toBeVisible();
  await app.testId('crop-reset').click();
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
      if ((await app!.testId('model-physics-status').count()) > 0) {
        st = await statusOf(app!);
        seen.add(st.text);
        if (st.state === 'ready') break;
      }
      if (Date.now() > deadline) break;
      await app!.page.waitForTimeout(100);
    }
    console.log(`FT-4701 seen=${JSON.stringify([...seen])}`);
    expect([...seen].some((t) => t.includes('構築中'))).toBe(false);
    expect(st.state).toBe('ready');
    expect(readyCount(st.text)).toBe(n0);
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
