// 3D モデルの配置とライブラリの見本(詳細設計 §14.10・機能設計 §13.10〜§13.14)。偽 IVION でサイトを開き、ローカルの保存先(<userData>/model3d)で試す。
// ケース全部の実装と結果の記録は試験実行者の担当。GLB の検体は試験の中で作る(立方体 1 つ、任意で埋め込みの PNG のテクスチャ)。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { type Locator, expect, test } from '@playwright/test';
import { RENDERER_MODEL3D_EXPRESSION, type Model3dProbe, type PickProbe } from '../src/shared/test-probe.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { setPlacePosition } from './support/misc.ts';
import { chooseViewOp } from './support/crop.ts';
import { dragCanvas } from './support/ft.ts';
import { canvasImage, colorAt, project } from './physics-helpers.ts';
import type { Image } from './support/pixels.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start();
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

// ---- 検体 ----

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 単色の 4×4 の PNG(cubeGlb の埋め込みのテクスチャ用。詳細設計 §14.5.3 の CSP の確認に使える)。 */
export function solidPng(rgb: readonly [number, number, number]): Buffer {
  const size = 4;
  const raw = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set(rgb, y * (1 + size * 3) + 1 + x * 3);
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const pad4 = (b: Buffer, fill = 0): Buffer => (b.length % 4 === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]));

/** 辺 size m の立方体の GLB(面ごとの 24 頂点・UV つき)。texture を渡せば baseColorTexture に埋め込む。pbr を渡せば pbrMetallicRoughness をその値にする(texture より先)。 */
function cubeGlb(size = 1, texture?: Buffer, pbr?: { readonly baseColorFactor: readonly number[]; readonly metallicFactor: number; readonly roughnessFactor: number }): Buffer {
  const h = size / 2;
  const faces: [number[], number[], number[]][] = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[-1, 0, 0], [0, -1, 0], [0, 0, 1]],
    [[0, 1, 0], [-1, 0, 0], [0, 0, 1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  faces.forEach(([n, u, v], f) => {
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      for (let i = 0; i < 3; i++) pos.push((n[i]! + su * u[i]! + sv * v[i]!) * h);
      uv.push((su + 1) / 2, (sv + 1) / 2);
    }
    idx.push(f * 4, f * 4 + 1, f * 4 + 2, f * 4, f * 4 + 2, f * 4 + 3);
  });
  const posBuf = Buffer.from(new Float32Array(pos).buffer);
  const uvBuf = Buffer.from(new Float32Array(uv).buffer);
  const idxBuf = pad4(Buffer.from(new Uint16Array(idx).buffer));
  const img = texture === undefined ? Buffer.alloc(0) : pad4(texture);
  const bin = Buffer.concat([posBuf, uvBuf, idxBuf, img]);
  const views = [
    { buffer: 0, byteOffset: 0, byteLength: posBuf.length },
    { buffer: 0, byteOffset: posBuf.length, byteLength: uvBuf.length },
    { buffer: 0, byteOffset: posBuf.length + uvBuf.length, byteLength: idx.length * 2 },
    ...(texture === undefined ? [] : [{ buffer: 0, byteOffset: posBuf.length + uvBuf.length + idxBuf.length, byteLength: texture.length }]),
  ];
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: pbr ?? (texture === undefined ? { baseColorFactor: [0.2, 0.4, 1, 1] } : { baseColorTexture: { index: 0 } }) }],
    ...(texture === undefined ? {} : { textures: [{ source: 0 }], images: [{ bufferView: 3, mimeType: 'image/png' }] }),
    accessors: [
      { bufferView: 0, componentType: 5126, count: pos.length / 3, type: 'VEC3', min: [-h, -h, -h], max: [h, h, h] },
      { bufferView: 1, componentType: 5126, count: uv.length / 2, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
    bufferViews: views,
    buffers: [{ byteLength: bin.length }],
  };
  const jsonBuf = pad4(Buffer.from(JSON.stringify(json)), 0x20);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8);
  const chunkHead = (len: number, type: number): Buffer => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  return Buffer.concat([header, chunkHead(jsonBuf.length, 0x4e4f534a), jsonBuf, chunkHead(bin.length, 0x004e4942), bin]);
}

// ---- 手順 ----

async function probe(a: AppHandle): Promise<Model3dProbe> {
  const p = (await a.page.evaluate(RENDERER_MODEL3D_EXPRESSION)) as Model3dProbe | null;
  if (p === null) throw new Error('3D モデルの試験の口がありません');
  return p;
}

/** 点群に当たる canvas の点(px)を格子で探す。 */
async function findCloudPixel(a: AppHandle): Promise<{ x: number; y: number }> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  for (let gy = 1; gy < 10; gy++) {
    for (let gx = 1; gx < 10; gx++) {
      const x = Math.round((box.width * gx) / 10);
      const y = Math.round((box.height * gy) / 10);
      const hit = (await a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [x, y])) as PickProbe | null;
      if (hit?.kind === 'cloud') return { x, y };
    }
  }
  throw new Error('点群に当たる位置が見つかりません');
}

/** canvas の (x, y) を右クリックして 3D 表示のメニューを開く。 */
async function openViewMenu(a: AppHandle, at: { x: number; y: number }): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + at.x, box.y + at.y, { button: 'right' });
  await a.testId('view-menu').waitFor();
}

/** ファイルの選択を開く操作をして、ファイルを渡す。 */
async function chooseFile(a: AppHandle, open: () => Promise<void>, input: Locator, file: { name: string; buffer: Buffer }): Promise<void> {
  const chooser = a.page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
  await open();
  const c = await chooser;
  const payload = { name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer };
  if (c !== null) await c.setFiles(payload);
  else await input.setInputFiles(payload);
}

/** ログインし直す(トークンが残っていればサイトの一覧が出る)。 */
async function ensureSiteList(a: AppHandle): Promise<void> {
  await a.testId('instance-row').filter({ hasText: 'inst1' }).waitFor();
  if ((await a.testId('site-list').count()) === 0 && (await a.testId('login-start').count()) === 0) await a.selectInstance('inst1');
  await expect(a.testId('site-list').or(a.testId('login-start'))).toBeVisible();
  if (await a.testId('login-start').isVisible()) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
}

async function openAlpha(a: AppHandle): Promise<void> {
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
}

test('3D モデルの見本 (a) GLB を置き、数値で動かして保存し、再起動して位置が戻る', async () => {
  app = await launchApp({ caseId: 'model3d-place' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await openAlpha(app);

  // 原点に置く(メニュー → ファイルの選択 → 配置ダイアログ)。「原点を合わせて読込」は 2026-11-07 に廃止したので、「3D モデルを追加」で開いて位置を原点にする。
  const at = await findCloudPixel(app);
  await openViewMenu(app, at);
  await chooseFile(app, () => app!.testId('view-menu-load').click(), app.testId('view-model-file'), { name: 'cube.glb', buffer: cubeGlb() });
  await app.testId('place-dialog').waitFor();
  await setPlacePosition(app, { x: 0, y: 0, z: 0 });
  await expect(app.testId('place-title')).toHaveValue('cube');
  await expect(app.testId('place-validation')).toContainText(/成功|succeeded/);
  await app.testId('place-submit').click();
  await expect(app.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(app!)).rows.map((r) => [r.title, r.loadState, r.visible])).toEqual([['cube', 'loaded', true]]);
  const placed = (await probe(app)).rows[0]!;
  expect(placed.position).toEqual({ x: 0, y: 0, z: 0 });
  expect((await probe(app)).selectedId).toBe(placed.id);

  // ロックを外し、移動量 100 mm で X+ を 2 回(未保存の印が付く)。
  await app.testId('model3d-row-lock').click();
  await app.testId('model3d-move-step').fill('100');
  await app.testId('model3d-move-step').dispatchEvent('change');
  await app.testId('model3d-move-x-plus').click();
  await app.testId('model3d-move-x-plus').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.position.x).toBeCloseTo(0.2, 6);
  expect((await probe(app)).rows[0]!.unsaved).toBe(true);
  await expect(app.testId('model3d-row-dirty')).toHaveCount(1);
  expect((await probe(app)).gizmoHandles.length).toBeGreaterThan(0);

  await app.testId('model3d-save-all').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.unsaved).toBe(false);
  await app.shot('saved');

  // 再起動して同じサイトを開くと、保存した位置で一覧に載る(非表示・ロックで始まる)。
  await app.close();
  await app.launch();
  await ensureSiteList(app);
  await openAlpha(app);
  await expect.poll(async () => (await probe(app!)).rows.map((r) => [r.id, r.visible, r.locked])).toEqual([[placed.id, false, true]]);
  expect((await probe(app)).rows[0]!.position.x).toBeCloseTo(0.2, 6);
  await app.testId('model3d-row-visible').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.loadState).toBe('loaded');
  expect((await probe(app)).rows[0]!.position.x).toBeCloseTo(0.2, 6);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('3D モデルの見本 (b) ライブラリへ登録し、そこから置く', async () => {
  app = await launchApp({ caseId: 'model3d-library' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();

  // 登録(新しいカテゴリを作りながら)。
  await app.openSection('library');
  await app.testId('library-list').waitFor();
  await chooseFile(app, () => app!.testId('library-add').click(), app.testId('library-add-file'), { name: 'pump.glb', buffer: cubeGlb(0.5) });
  await app.testId('item-dialog').waitFor();
  await expect(app.testId('item-title')).toHaveValue('pump');
  await app.testId('item-new-category').fill('設備');
  await expect(app.testId('item-validation')).toHaveCount(0);
  await expect(app.testId('item-submit')).toBeEnabled();
  await app.testId('item-submit').click();
  await expect(app.testId('item-dialog')).toHaveCount(0);
  await expect(app.testId('library-item')).toHaveCount(1);
  await expect(app.testId('library-item')).toContainText('pump');
  await expect(app.testId('library-item')).toHaveClass(/selected/);
  await expect(app.testId('library-category')).toContainText('設備');

  // 選んだアイテムを 3D 表示のメニュー「ライブラリから追加」で置く。
  const at = await findCloudPixel(app);
  const hit = (await app.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(x!, y!), [at.x, at.y])) as PickProbe;
  await openViewMenu(app, at);
  await app.testId('view-menu-library').click();
  await app.testId('place-dialog').waitFor();
  await expect(app.testId('place-title')).toHaveValue('pump');
  await expect(app.testId('place-pos-x')).toHaveValue(String(hit.point.x));
  await expect(app.testId('place-submit')).toBeEnabled();
  await app.testId('place-submit').click();
  await app.openSection('models');
  await expect.poll(async () => (await probe(app!)).rows.map((r) => [r.title, r.loadState])).toEqual([['pump', 'loaded']]);
  const row = (await probe(app)).rows[0]!;
  expect(row.position.x).toBeCloseTo(hit.point.x, 6);
  expect(row.position.z).toBeCloseTo(hit.point.z, 6);
  await app.shot('placed-from-library');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

// ---- 正常系の操作(ドロップ・属性編集・複製・削除・キャンセル・カテゴリ) ----

/** ライブラリのタブで GLB を登録する(category が既存なら選び、無ければ新しいカテゴリとして作る)。 */
async function registerLibraryItem(a: AppHandle, file: { name: string; buffer: Buffer }, category: string): Promise<void> {
  await a.openSection('library');
  await a.testId('library-list').waitFor();
  const before = await a.testId('library-item').count();
  await chooseFile(a, () => a.testId('library-add').click(), a.testId('library-add-file'), file);
  await a.testId('item-dialog').waitFor();
  const known = await a.testId('item-category').locator('option', { hasText: category }).count();
  if (known > 0) await a.testId('item-category').selectOption(category);
  else await a.testId('item-new-category').fill(category);
  await expect(a.testId('item-submit')).toBeEnabled();
  await a.testId('item-submit').click();
  await expect(a.testId('item-dialog')).toHaveCount(0);
  await expect(a.testId('library-item')).toHaveCount(before + 1);
}

/** 原点に GLB を置き、読み込みが終わるまで待つ。置いた行を返す。 */
async function placeAtOrigin(a: AppHandle, name: string, buffer: Buffer = cubeGlb(), position = { x: 0, y: 0, z: 0 }): Promise<Model3dProbe['rows'][number]> {
  const at = await findCloudPixel(a);
  await openViewMenu(a, at);
  await chooseFile(a, () => a.testId('view-menu-load').click(), a.testId('view-model-file'), { name, buffer });
  await a.testId('place-dialog').waitFor();
  await setPlacePosition(a, position);
  await expect(a.testId('place-validation')).toContainText(/成功|succeeded/);
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  const title = name.replace(/\.[^.]+$/, '');
  await expect.poll(async () => (await probe(a)).rows.find((r) => r.title === title)?.loadState).toBe('loaded');
  return (await probe(a)).rows.find((r) => r.title === title)!;
}

const rowOf = (a: AppHandle, id: string): Locator => a.page.locator(`[data-testid="model3d-row"][data-id="${id}"]`);

/** 隠す前後で変わった画素(差の和が 24 を超え、選択の枠の青でないもの)の数と、隠す前の RGB のチャネルごとの 90 パーセンタイル(光の当たる明るい面の色)。窓は (cx, cy) を中心とする一辺 2r+1 px。 */
function modelPixels(shown: Image, hidden: Image, cx: number, cy: number, r: number): { count: number; p90: [number, number, number] } {
  const ch: [number[], number[], number[]] = [[], [], []];
  for (let y = Math.max(0, cy - r); y <= Math.min(shown.height - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(shown.width - 1, cx + r); x++) {
      const i = (y * shown.width + x) * 3;
      const [sr, sg, sb] = [shown.rgb[i]!, shown.rgb[i + 1]!, shown.rgb[i + 2]!];
      const diff = Math.abs(sr - hidden.rgb[i]!) + Math.abs(sg - hidden.rgb[i + 1]!) + Math.abs(sb - hidden.rgb[i + 2]!);
      if (diff <= 24 || sb > sr) continue;
      ch[0].push(sr);
      ch[1].push(sg);
      ch[2].push(sb);
    }
  }
  const p90 = (v: number[]): number => v.sort((p, q) => p - q)[Math.floor(v.length * 0.9)] ?? 0;
  return { count: ch[0].length, p90: [p90(ch[0]), p90(ch[1]), p90(ch[2])] };
}

test('FT-3505 橙の GLB を 3D 表示へ置くと、面が黒でなく橙に見える(光源と出力が IVION + mmview2 と同じ)', async () => {
  app = await launchApp({ caseId: 'FT-3505' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await openAlpha(app);
  const placed = await placeAtOrigin(app, 'orange.glb', cubeGlb(2, undefined, { baseColorFactor: [1, 0.4, 0.05, 1], metallicFactor: 0, roughnessFactor: 1 }));

  // 行をダブルクリックしてモデルへ視点を移し、隠す前後の画を撮って、モデルの原点のまわりで変わった画素(モデルの面)の明るい側の色を読む。
  await rowOf(app, placed.id).dblclick();
  await app.waitSettled();
  const origin = (await probe(app)).rows.find((r) => r.id === placed.id)!.originPx;
  expect(origin).not.toBeNull();
  const shown = (await app.canvasShot()).image;
  await app.shot('orange-shown');
  await rowOf(app, placed.id).getByTestId('model3d-row-visible').click();
  await expect.poll(async () => (await probe(app!)).rows.find((r) => r.id === placed.id)!.visible).toBe(false);
  await app.waitSettled();
  const hidden = (await app.canvasShot()).image;
  const face = modelPixels(shown, hidden, Math.round(origin!.x), Math.round(origin!.y), 100);
  console.log(`FT-3505 model pixels: ${JSON.stringify(face)}`);

  expect(face.count).toBeGreaterThan(1000);
  // mmview2 の 1 組だけの光源で線形のまま出すと、光の当たる面でも R が 0x2b 前後(ほぼ黒)。IVION の平行光 3 本を足すと (172, 71, 12) 前後の橙になる。
  expect(Math.max(...face.p90)).toBeGreaterThan(0x40);
  expect(face.p90[0]).toBeGreaterThan(face.p90[1]);
  expect(face.p90[1]).toBeGreaterThan(face.p90[2]);
});

test('FT-3506 配置した箱の枠(バウンディングボックス)は、箱の面の後ろにある辺が隠れる(深度を比べる)', async () => {
  app = await launchApp({ caseId: 'FT-3506' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await openAlpha(app);
  // 辺 2 m の橙の箱を床の上(z 1)に置く(置いた直後はロック中で選択中。ギズモは出ない)。鳥瞰(ピッチ −45°。方位は今のまま = Alpha 現場の既定の斜め)でモデルへ視点を移すと、見える面が 3 つ・隠れる辺が 3 本の一般の向きになる。
  const placed = await placeAtOrigin(app, 'orange.glb', cubeGlb(2, undefined, { baseColorFactor: [1, 0.4, 0.05, 1], metallicFactor: 0, roughnessFactor: 1 }), { x: 0, y: 0, z: 1 });
  expect((await probe(app)).rows[0]!.locked).toBe(true);
  // 既定の方位は軸に沿う(左右の面が辺に見えて辺が重なる)ので、先に左ドラッグ(一人称の look。300 px で約 45°)で方位を回しておく。鳥瞰は方位を保ち、視点を移す(dblclick)も向きを保つので、視点が箱の x・y の範囲の外に出て、見える面が 3 つの一般の向きになる。
  await dragCanvas(app, 300, 0);
  await app.waitSettled();
  await chooseViewOp(app.page, 'view-orient-bird');
  await app.waitSettled();
  await rowOf(app, placed.id).dblclick();
  await app.waitSettled();
  await app.page.waitForTimeout(300);

  // 12 本の辺の中点(サイト座標)を画面へ写し、拾う口で手前に箱の面があるか(中点から 0.3 m より遠い面に当たる = 隠れる辺)を分ける。
  type P3 = [number, number, number];
  const segs: [P3, P3][] = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) segs.push([[a, b, 0], [a, b, 2]], [[a, -1, 1 + b], [a, 1, 1 + b]], [[-1, a, 1 + b], [1, a, 1 + b]]);
  const at = (seg: [P3, P3], t: number): P3 => [seg[0][0] + (seg[1][0] - seg[0][0]) * t, seg[0][1] + (seg[1][1] - seg[0][1]) * t, seg[0][2] + (seg[1][2] - seg[0][2]) * t];
  const pickAt = async (px: { x: number; y: number }): Promise<PickProbe | null> => (await app!.page.evaluate(([qx, qy]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): PickProbe | null } }).__siteVantageTestRenderer.pickAt(qx!, qy!), [px.x, px.y])) as PickProbe | null;
  const edges: { seg: [P3, P3]; hidden: boolean }[] = [];
  for (const seg of segs) {
    const mid = at(seg, 0.5);
    const px = await project(app, mid);
    expect(px).not.toBeNull();
    const hit = await pickAt(px!);
    const dist = hit === null ? Infinity : Math.hypot(hit.point.x - mid[0], hit.point.y - mid[1], hit.point.z - mid[2]);
    edges.push({ seg, hidden: hit?.kind === 'mesh' && dist > 0.3 });
  }
  expect(edges.filter((e) => e.hidden)).toHaveLength(3);

  // バウンディングボックス(橙 0xffaa00・不透明度 1)を出した画(S1)と出していない画(S0)を、辺の上の点の 5 × 5 画素の平均で比べる。
  const without = await canvasImage(app);
  await app.testId('model3d-look-bbox').click();
  await app.waitSettled();
  await app.page.waitForTimeout(300);
  const withBox = await canvasImage(app);
  await app.shot('bbox-hidden-edges');
  const diffAt = (px: { x: number; y: number }): number => {
    const a = colorAt(without, px);
    const b = colorAt(withBox, px);
    return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
  };
  // 隠れる辺: 辺の上の 1/4・1/2・3/4 の点のうち、S0 の 5 × 5 画素が平らな(面の内側で輪郭に掛からない)点では枠の線が描かれない(面の色のまま)。平らな点が 1 つも無い辺は判定できないので落とす。
  const hiddenChecks: { seg: P3; flat: boolean; diff: number }[] = [];
  for (const e of edges.filter((e) => e.hidden)) {
    let flatPoints = 0;
    for (const t of [0.25, 0.5, 0.75]) {
      const px = (await project(app, at(e.seg, t)))!;
      const flat = windowSpread(without, px) < 12;
      const diff = diffAt(px);
      hiddenChecks.push({ seg: at(e.seg, t), flat, diff });
      if (flat) {
        flatPoints++;
        expect(diff, `hidden edge point ${JSON.stringify(at(e.seg, t))}`).toBeLessThanOrEqual(6);
      }
    }
    // 深度を比べない旧い設定では、置いた直後から出ている選択の枠(青・50%)の後ろの辺が S0 に描かれ、平らな点が無くなる。
    expect(flatPoints, `hidden edge ${JSON.stringify(e.seg)} has no flat sample (selection frame drawn behind faces?)`).toBeGreaterThan(0);
  }
  // 見える辺: 中点で線が描かれる(9 本のうち 6 本以上)。
  const visibleDiffs: number[] = [];
  for (const e of edges.filter((e) => !e.hidden)) visibleDiffs.push(diffAt((await project(app, at(e.seg, 0.5)))!));
  console.log(`FT-3506 hidden: ${JSON.stringify(hiddenChecks)} visible: ${JSON.stringify(visibleDiffs)}`);
  expect(visibleDiffs.filter((d) => d >= 10).length).toBeGreaterThanOrEqual(6);
});

/** CSS px の位置の 5 × 5 画素の、チャネルごとの最大と最小の差の最大(平らな面なら小さい)。 */
function windowSpread(s: { img: Image; scale: number }, at: { x: number; y: number }): number {
  const cx = Math.round(at.x * s.scale);
  const cy = Math.round(at.y * s.scale);
  const min = [255, 255, 255];
  const max = [0, 0, 0];
  for (let j = cy - 2; j <= cy + 2; j++) for (let i = cx - 2; i <= cx + 2; i++) {
    if (i < 0 || j < 0 || i >= s.img.width || j >= s.img.height) continue;
    for (let k = 0; k < 3; k++) {
      const v = s.img.rgb[(j * s.img.width + i) * 3 + k]!;
      min[k] = Math.min(min[k]!, v);
      max[k] = Math.max(max[k]!, v);
    }
  }
  return Math.max(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
}

/** userData の下の .json のうち text を含むものの数(保存先のファイルで確かめる)。 */
function jsonFilesContaining(dir: string, text: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) n += jsonFilesContaining(path, text);
    else if (entry.name.endsWith('.json') && readFileSync(path, 'utf8').includes(text)) n++;
  }
  return n;
}

test('3D モデル: ライブラリのアイテムを 3D 表示へドラッグ&ドロップして、落とした点に置く', async () => {
  app = await launchApp({ caseId: 'model3d-drop' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await registerLibraryItem(app, { name: 'valve.glb', buffer: cubeGlb(0.5) }, '設備');
  const itemId = (await app.testId('library-item').getAttribute('data-id'))!;

  // アイテムの dragstart が型 application/x-sv-library-item に ID を載せ、3D 表示の drop がその点で配置ダイアログを開く。
  const at = await findCloudPixel(app);
  const hit = (await app.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(x!, y!), [at.x, at.y])) as PickProbe;
  const box = (await app.testId('view-canvas').boundingBox())!;
  const dataTransfer = await app.page.evaluateHandle(() => new DataTransfer());
  await app.testId('library-item').dispatchEvent('dragstart', { dataTransfer });
  expect(await dataTransfer.evaluate((d) => d.getData('application/x-sv-library-item'))).toBe(itemId);
  const point = { clientX: box.x + at.x, clientY: box.y + at.y };
  await app.testId('view-canvas').dispatchEvent('dragover', { dataTransfer, ...point });
  await app.testId('view-canvas').dispatchEvent('drop', { dataTransfer, ...point });
  await app.testId('place-dialog').waitFor();
  await expect(app.testId('place-title')).toHaveValue('valve');
  await expect(app.testId('place-pos-x')).toHaveValue(String(hit.point.x));
  await expect(app.testId('place-pos-z')).toHaveValue(String(hit.point.z));
  await expect(app.testId('place-submit')).toBeEnabled();
  await app.testId('place-submit').click();
  await expect(app.testId('place-dialog')).toHaveCount(0);
  await app.openSection('models');
  await expect.poll(async () => (await probe(app!)).rows.map((r) => [r.title, r.loadState])).toEqual([['valve', 'loaded']]);
  const row = (await probe(app)).rows[0]!;
  expect(row.position.x).toBeCloseTo(hit.point.x, 6);
  expect(row.position.y).toBeCloseTo(hit.point.y, 6);
  expect(row.position.z).toBeCloseTo(hit.point.z, 6);
  expect(row.unsaved).toBe(false);
  await app.shot('dropped-from-library');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('3D モデル: 属性を編集し、複製(X・Y に +1 m)・削除(確認あり)・キャンセル(未保存の変形を戻す)をする', async () => {
  app = await launchApp({ caseId: 'model3d-ops' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await openAlpha(app);
  const placed = await placeAtOrigin(app, 'cube.glb');
  expect(placed.unsaved).toBe(false);

  // 属性の編集: タイトルとメモを変えて OK で保存する(未保存の印は付かない)。
  const memo = `e2e-memo-${Date.now()}`;
  await rowOf(app, placed.id).getByTestId('model3d-row-edit').click();
  await app.testId('place-dialog').waitFor();
  await expect(app.testId('place-title')).toHaveValue('cube');
  await app.testId('place-title').fill('cube-edited');
  await app.testId('place-memo').fill(memo);
  await expect(app.testId('place-submit')).toBeEnabled();
  await app.testId('place-submit').click();
  await expect(app.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(app!)).rows.map((r) => [r.id, r.title, r.unsaved])).toEqual([[placed.id, 'cube-edited', false]]);
  await expect(rowOf(app, placed.id).getByTestId('model3d-row-title')).toHaveText('cube-edited');
  expect(jsonFilesContaining(app.userData, memo)).toBeGreaterThan(0);

  // 複製: 保存済みの位置から X・Y に +1 m ずらした新しい行ができる(Z と回転は同じ)。
  await rowOf(app, placed.id).getByTestId('model3d-row-check').check();
  await app.testId('model3d-bulk-duplicate').click();
  await expect.poll(async () => (await probe(app!)).rows.length).toBe(2);
  const copy = (await probe(app)).rows.find((r) => r.id !== placed.id)!;
  expect(copy.title).toBe('cube-edited');
  expect(copy.position.x).toBeCloseTo(1, 6);
  expect(copy.position.y).toBeCloseTo(1, 6);
  expect(copy.position.z).toBeCloseTo(0, 6);
  expect(copy.quaternion).toEqual(placed.quaternion);
  expect(copy.unsaved).toBe(false);
  await expect(app.testId('model3d-row')).toHaveCount(2);

  // 削除: 確認でキャンセルすれば残り、確定で消える(複製した方だけ)。
  if (await rowOf(app, placed.id).getByTestId('model3d-row-check').isChecked()) await rowOf(app, placed.id).getByTestId('model3d-row-check').uncheck();
  await rowOf(app, copy.id).getByTestId('model3d-row-check').check();
  await app.testId('model3d-bulk-remove').click();
  await app.testId('dialog').waitFor();
  await expect(app.testId('dialog-body')).toContainText('1');
  await app.testId('dialog-cancel').click();
  await expect(app.testId('dialog')).toHaveCount(0);
  expect((await probe(app)).rows.map((r) => r.id).sort()).toEqual([placed.id, copy.id].sort());
  await app.testId('model3d-bulk-remove').click();
  await app.testId('dialog').waitFor();
  await app.testId('dialog-confirm').click();
  await expect(app.testId('dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(app!)).rows.map((r) => r.id)).toEqual([placed.id]);
  await expect(app.testId('model3d-row')).toHaveCount(1);
  await app.testId('model3d-refresh').click();
  await expect.poll(async () => (await probe(app!)).rows.map((r) => r.id)).toEqual([placed.id]);

  // キャンセル: ロックを外して X+ に 100 mm 動かし(未保存)、キャンセルを確定すると保存済みの位置に戻る。
  await rowOf(app, placed.id).click();
  await expect.poll(async () => (await probe(app!)).selectedId).toBe(placed.id);
  if ((await probe(app)).rows[0]!.locked) await rowOf(app, placed.id).getByTestId('model3d-row-lock').click();
  await app.testId('model3d-move-step').fill('100');
  await app.testId('model3d-move-step').dispatchEvent('change');
  await app.testId('model3d-move-x-plus').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.position.x).toBeCloseTo(0.1, 6);
  expect((await probe(app)).rows[0]!.unsaved).toBe(true);
  await app.testId('model3d-ops-cancel').click();
  await app.testId('dialog').waitFor();
  await app.testId('dialog-confirm').click();
  await expect(app.testId('dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(app!)).rows[0]!.unsaved).toBe(false);
  expect((await probe(app)).rows[0]!.position.x).toBeCloseTo(0, 6);
  await expect(app.testId('model3d-row-dirty')).toHaveCount(0);
  await app.shot('ops-done');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('3D モデル: ライブラリのカテゴリの名前を変え、空のカテゴリとアイテムを含むカテゴリ(名前の一致の確認)を削除する', async () => {
  app = await launchApp({ caseId: 'model3d-category' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await registerLibraryItem(app, { name: 'pump.glb', buffer: cubeGlb(0.5) }, '設備');
  await registerLibraryItem(app, { name: 'tank.glb', buffer: cubeGlb(0.8) }, '設備');
  const options = async (): Promise<string[]> => (await app!.testId('library-category').locator('option').allTextContents()).slice(1).map((s) => s.trim());

  // カテゴリの追加(空のカテゴリ)。
  await app.testId('library-category-add').click();
  await app.testId('name-dialog').waitFor();
  await app.testId('name-dialog-input').fill('空き');
  await app.testId('name-dialog-ok').click();
  await expect(app.testId('name-dialog')).toHaveCount(0);
  await expect.poll(options).toEqual(expect.arrayContaining(['設備', '空き']));

  // 名前の変更: 既存の名前は入力欄の下に理由を出して閉じない。新しい名前で確定すると、アイテムは新しい名前のカテゴリに属する。
  await app.testId('library-category').selectOption('設備');
  await expect(app.testId('library-item')).toHaveCount(2);
  await app.testId('library-category-rename').click();
  await app.testId('name-dialog').waitFor();
  await expect(app.testId('name-dialog-input')).toHaveValue('設備');
  await app.testId('name-dialog-input').fill('空き');
  await app.testId('name-dialog-ok').click();
  await expect(app.testId('name-dialog-error')).toBeVisible();
  await app.testId('name-dialog-input').fill('機器');
  await app.testId('name-dialog-ok').click();
  await expect(app.testId('name-dialog')).toHaveCount(0);
  await expect.poll(options).toEqual(expect.arrayContaining(['機器', '空き']));
  expect(await options()).not.toContain('設備');
  await expect(app.testId('library-category')).toHaveValue('機器');
  await expect(app.testId('library-item')).toHaveCount(2);

  // 空のカテゴリの削除: 入力の一致の欄は無く、確定で消える。
  await app.testId('library-category').selectOption('空き');
  await expect(app.testId('library-item')).toHaveCount(0);
  await app.testId('library-category-remove').click();
  await app.testId('dialog').waitFor();
  await expect(app.testId('dialog-match')).toHaveCount(0);
  await app.testId('dialog-confirm').click();
  await expect(app.testId('dialog')).toHaveCount(0);
  await expect.poll(options).toEqual(['機器']);

  // アイテムを含むカテゴリの削除: カテゴリ名を打つまで確定を押せない。違う名前では押せず、一致で押すとアイテムごと消える。
  await app.testId('library-category').selectOption('機器');
  await app.testId('library-category-remove').click();
  await app.testId('dialog').waitFor();
  await expect(app.testId('dialog-body')).toContainText('2');
  await expect(app.testId('dialog')).toContainText('pump');
  await expect(app.testId('dialog')).toContainText('tank');
  await expect(app.testId('dialog-confirm')).toBeDisabled();
  await app.testId('dialog-match').fill('機');
  await expect(app.testId('dialog-confirm')).toBeDisabled();
  await app.testId('dialog-match').fill('機器');
  await expect(app.testId('dialog-confirm')).toBeEnabled();
  await app.testId('dialog-confirm').click();
  await expect(app.testId('dialog')).toHaveCount(0);
  await expect.poll(options).toEqual([]);
  await app.testId('library-category').selectOption('');
  await expect(app.testId('library-item')).toHaveCount(0);
  await app.shot('categories-removed');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

// ---- mmview2 の見た目の写し(機能設計 §13.27。test-functional/model3d-clone.yml) ----

test('FT-3500 3D モデルの区画が mmview2 と同じ見出し・保存バー・アイコンのコマンドバー・行で出て、行のアイコンで表示とロックを切り替えられる', async () => {
  app = await launchApp({ caseId: 'FT-3500' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await openAlpha(app);
  const placed = await placeAtOrigin(app, 'cube.glb');

  await expect(app.testId('model3d-panel-head')).toBeVisible();
  await expect(app.testId('model3d-search')).toBeVisible();
  await expect(app.testId('model3d-refresh')).toBeVisible();
  await expect(app.testId('model3d-save-all')).toHaveText(/All changes are saved\.|全ての変更は保存済です。/);
  const order = ['model3d-select-all', 'model3d-clear-selection', 'model3d-sort', 'model3d-bulk-show', 'model3d-bulk-hide', 'model3d-bulk-unlock', 'model3d-bulk-lock', 'model3d-bulk-duplicate', 'model3d-bulk-remove'];
  const xs: number[] = [];
  for (const id of order) {
    const b = app.testId(id);
    await expect(b).toBeVisible();
    expect((await b.innerText()).trim(), id).toBe('');
    xs.push((await b.boundingBox())!.x);
  }
  expect([...xs].sort((a, b) => a - b)).toEqual(xs);

  const row = rowOf(app, placed.id);
  await expect(row.getByTestId('model3d-row-title')).toHaveClass(/shown/);
  await row.getByTestId('model3d-row-lock').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.locked).toBe(false);
  await expect(row.getByTestId('model3d-row-lock')).toHaveClass(/\bon\b/);
  await row.getByTestId('model3d-row-visible').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.visible).toBe(false);
  await expect(row.getByTestId('model3d-row-lock')).toHaveCount(0);
  await expect(row.getByTestId('model3d-row-title')).not.toHaveClass(/shown/);
  await row.getByTestId('model3d-row-visible').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.loadState).toBe('loaded');
  await expect(row.getByTestId('model3d-row-lock')).toHaveCount(1);
  await app.shot('panel');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-3501 操作パネルがショートカットと移動の op-block で出て、プリセットと ±X で動かし、基準設定の知らせと基準変位が出る', async () => {
  app = await launchApp({ caseId: 'FT-3501' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await openAlpha(app);
  const placed = await placeAtOrigin(app, 'cube.glb');
  await rowOf(app, placed.id).getByTestId('model3d-row-lock').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.locked).toBe(false);

  for (const m of ['move', 'rotate', 'scale', 'relocate']) await expect(app.testId(`model3d-mode-${m}`)).toBeVisible();
  await expect(app.testId('model3d-mode-deform')).toHaveCount(0);
  await expect(app.testId('model3d-mode-move')).toHaveAttribute('aria-pressed', 'true');

  await app.testId('model3d-baseline-set').click();
  await expect(app.testId('model3d-base-notice')).toBeVisible();
  await app.testId('model3d-move-preset').filter({ hasText: '10cm' }).click();
  await expect(app.testId('model3d-move-step')).toHaveValue('100');
  await app.testId('model3d-move-x-plus').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.position.x).toBeCloseTo(0.1, 6);
  expect((await probe(app)).rows[0]!.unsaved).toBe(true);
  await expect(app.testId('model3d-disp')).toContainText('(0.100, 0.000, 0.000)');
  await expect(app.testId('model3d-ops-save')).toBeVisible();
  await expect(app.testId('model3d-ops-cancel')).toBeVisible();
  await app.shot('ops');
  await app.testId('model3d-mode-relocate').click();
  await expect(app.testId('model3d-reloc-pivot')).toHaveCount(3);
  await app.testId('model3d-reloc-limit-horizontal').click();
  await expect(app.testId('model3d-reloc-pivot')).toHaveCount(5);
  await app.shot('ops-relocate');
  await app.testId('model3d-mode-scale').click();
  await app.shot('ops-scale');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-3502 ライブラリの区画が mmview2 と同じ見出しの検索・カテゴリのアイコン・表示形式の切り替え・操作の行で出る', async () => {
  app = await launchApp({ caseId: 'FT-3502' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await registerLibraryItem(app, { name: 'pump.glb', buffer: cubeGlb(0.5) }, '設備');
  await expect(app.testId('library-panel-head')).toBeVisible();

  await app.testId('library-view-list').click();
  await expect(app.testId('library-view-list')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('library-item-meta')).toHaveText('設備 / pump.glb');
  await app.shot('library-list');
  await app.testId('library-view-icon-l').click();
  await expect(app.testId('library-item-meta')).toHaveCount(0);
  await expect(app.testId('library-item')).toHaveCount(1);

  await app.testId('library-search').fill('no-such-item');
  await expect(app.testId('library-item')).toHaveCount(0);
  await app.testId('library-search-clear').click();
  await expect(app.testId('library-search')).toHaveValue('');
  await expect(app.testId('library-item')).toHaveCount(1);
  await app.testId('library-category').selectOption('設備');
  for (const id of ['library-category-add', 'library-category-rename', 'library-category-remove']) await expect(app.testId(id)).toBeVisible();
  expect((await app.testId('library-category-rename').innerText()).trim()).toBe('');
  await app.shot('library');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-3503 配置ダイアログが mmview2 と同じ見出しの行・4 節・プレビューのツールバーで開き、プレビューをアイコンにして読み込める', async () => {
  app = await launchApp({ caseId: 'FT-3503' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await openAlpha(app);
  const at = await findCloudPixel(app);
  await openViewMenu(app, at);
  await expect(app.testId('view-menu-load')).toHaveText(/^(Add 3D model|3Dモデルを追加)$/);
  await expect(app.testId('view-menu-load-origin')).toHaveCount(0);
  await expect(app.testId('view-menu-library')).toHaveText(/^(Add from 3D model library|3Dモデルライブラリから追加)$/);
  await expect(app.testId('view-menu-draw-polygon')).toHaveText(/^(Add polygon|多角形を追加)$/);
  await expect(app.testId('view-menu-draw-rect')).toHaveText(/^(Add rectangle|矩形を追加)$/);
  await app.shot('view-menu');
  await chooseFile(app, () => app!.testId('view-menu-load').click(), app.testId('view-model-file'), { name: 'cube.glb', buffer: cubeGlb() });
  await app.testId('place-dialog').waitFor();
  await expect(app.testId('place-dialog-title')).toHaveText(/^(Load CAD model|CADモデル読込)$/);
  const header = app.testId('place-dialog').locator('header.dialog-header');
  await expect(header.getByTestId('place-cancel')).toBeVisible();
  await expect(header.getByTestId('place-submit')).toBeVisible();
  await expect(app.testId('place-dialog').locator('h4.section-title')).toHaveCount(4);
  for (const id of ['model-preview-edges', 'model-preview-axes', 'model-preview-background']) await expect(app.testId(id)).toBeVisible();
  await expect(app.testId('model-preview-axes')).toBeChecked();
  await expect(app.testId('place-validation')).toContainText(/成功|succeeded/);
  await expect(app.testId('place-icon-capture')).toBeEnabled();
  await app.testId('place-icon-capture').check();
  await expect(app.testId('place-icon-sample')).toBeVisible();
  await app.testId('place-icon-recapture').click();
  await app.shot('place-dialog');
  await app.testId('place-submit').click();
  await expect(app.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(app!)).rows.map((r) => r.loadState)).toEqual(['loaded']);
  const row = (await probe(app)).rows[0]!;
  await expect(rowOf(app, row.id).locator('img.poi-icon')).toHaveCount(1);
  await app.shot('placed-with-icon');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-3504 アイテムの追加ダイアログが mmview2 と同じ見出しの行・2 節・サムネイルの並びで開き、現在の表示をサムネイルにして登録できる', async () => {
  app = await launchApp({ caseId: 'FT-3504' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openSection('library');
  await app.testId('library-list').waitFor();
  await chooseFile(app, () => app!.testId('library-add').click(), app.testId('library-add-file'), { name: 'pump.glb', buffer: cubeGlb(0.5) });
  await app.testId('item-dialog').waitFor();
  await expect(app.testId('item-dialog-title')).toHaveText(/^(Register in CAD model library|CADモデルライブラリ登録)$/);
  const header = app.testId('item-dialog').locator('header.dialog-header');
  await expect(header.getByTestId('item-cancel')).toBeVisible();
  await expect(header.getByTestId('item-submit')).toBeVisible();
  await expect(app.testId('item-dialog').locator('h4.section-title')).toHaveCount(2);
  await app.testId('item-thumbnail-capture').click();
  await expect(app.testId('item-thumbnail-preview')).toBeVisible();
  await app.testId('item-new-category').fill('設備');
  await app.shot('item-dialog');
  await expect(app.testId('item-submit')).toBeEnabled();
  await app.testId('item-submit').click();
  await expect(app.testId('item-dialog')).toHaveCount(0);
  await expect(app.testId('library-thumb')).toHaveCount(1);
  await app.shot('library-with-thumb');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});
