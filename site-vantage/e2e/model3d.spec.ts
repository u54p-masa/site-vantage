// 3D モデルの配置とライブラリの見本(詳細設計 §14.10・機能設計 §13.10〜§13.14)。偽 IVION でサイトを開き、ローカルの保存先(<userData>/model3d)で試す。
// ケース全部の実装と結果の記録は試験実行者の担当。GLB の検体は試験の中で作る(立方体 1 つ、任意で埋め込みの PNG のテクスチャ)。
import { deflateSync } from 'node:zlib';
import { type Locator, expect, test } from '@playwright/test';
import { RENDERER_MODEL3D_EXPRESSION, type Model3dProbe, type PickProbe } from '../src/shared/test-probe.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';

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

/** 辺 size m の立方体の GLB(面ごとの 24 頂点・UV つき)。texture を渡せば baseColorTexture に埋め込む。 */
function cubeGlb(size = 1, texture?: Buffer): Buffer {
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
    materials: [{ pbrMetallicRoughness: texture === undefined ? { baseColorFactor: [0.2, 0.4, 1, 1] } : { baseColorTexture: { index: 0 } } }],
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
  await a.testId('right-tab-models').click();
  await a.testId('model3d-list').waitFor();
}

test('3D モデルの見本 (a) GLB を置き、数値で動かして保存し、再起動して位置が戻る', async () => {
  app = await launchApp({ caseId: 'model3d-place' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await openAlpha(app);

  // 原点に置く(メニュー → ファイルの選択 → 配置ダイアログ)。
  const at = await findCloudPixel(app);
  await openViewMenu(app, at);
  await chooseFile(app, () => app!.testId('view-menu-load-origin').click(), app.testId('view-model-file'), { name: 'cube.glb', buffer: cubeGlb() });
  await app.testId('place-dialog').waitFor();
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
  await app.testId('right-tab-library').click();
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
  await app.testId('right-tab-models').click();
  await expect.poll(async () => (await probe(app!)).rows.map((r) => [r.title, r.loadState])).toEqual([['pump', 'loaded']]);
  const row = (await probe(app)).rows[0]!;
  expect(row.position.x).toBeCloseTo(hit.point.x, 6);
  expect(row.position.z).toBeCloseTo(hit.point.z, 6);
  await app.shot('placed-from-library');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

