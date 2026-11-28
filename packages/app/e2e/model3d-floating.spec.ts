// 3D モデルの操作パネルの切り離しの正常系(機能試験 FT-4600、機能設計 §64)。偽 IVION の Alpha 現場に立方体を原点に置き、操作パネルを浮かせる。
import { type Locator, expect, test } from '@playwright/test';
import { RENDERER_MODEL3D_EXPRESSION, type Model3dProbe } from '../src/shared/test-probe.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { findCloudPixel, setPlacePosition } from './support/misc.ts';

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

const pad4 = (b: Buffer, fill = 0): Buffer => (b.length % 4 === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]));

/** 辺 size m の立方体の GLB(8 頂点・12 面)。 */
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

const xy = async (a: AppHandle): Promise<[number, number]> => {
  const w = a.testId('model3d-floating');
  return [Number(await w.getAttribute('data-x')), Number(await w.getAttribute('data-y'))];
};

async function dragHead(a: AppHandle, dx: number, dy: number): Promise<void> {
  const h = (await a.testId('model3d-floating-head').boundingBox())!;
  const x = h.x + 40;
  const y = h.y + h.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  await a.page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await a.page.mouse.move(x + dx, y + dy, { steps: 4 });
  await a.page.mouse.up();
}

test('操作パネルの切り離し: 浮かせて動かし、区画を替えても残り、開き直しても同じ位置、戻すと区画へ', async () => {
  app = await launchApp({ caseId: 'model3d-floating' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openSection('models');
  await app.testId('model3d-list').waitFor();

  // 原点に立方体を置く(選んだまま)。「原点を合わせて読込」は廃止したので、「3D モデルを追加」で開いたダイアログの位置を原点にする。
  const canvas = (await app.testId('view-canvas').boundingBox())!;
  const at = await findCloudPixel(app);
  await app.page.mouse.click(canvas.x + at.x, canvas.y + at.y, { button: 'right' });
  await app.testId('view-menu').waitFor();
  await chooseFile(app, () => app!.testId('view-menu-load').click(), app.testId('view-model-file'), { name: 'box.glb', buffer: cubeGlb(1) });
  await app.testId('place-dialog').waitFor();
  await setPlacePosition(app, { x: 0, y: 0, z: 0 });
  await expect(app.testId('place-validation')).toContainText(/成功|succeeded/);
  await app.testId('place-submit').click();
  await expect.poll(async () => (await probe(app!)).rows.map((r) => r.loadState)).toEqual(['loaded']);
  const id = (await probe(app)).rows[0]!.id;
  await expect(app.testId('model3d-ops-title')).toBeVisible();
  // 置いたモデルはロックされていて、ロック中の操作パネルはモードの入力を描かない(mmview2 と同じ)。ロックを外す。
  await app.testId('model3d-ops-lock').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.locked).toBe(false);

  // 切り離す。
  await app.testId('model3d-panel-float').click();
  const win = app.testId('model3d-floating');
  await expect(win).toBeVisible();
  await expect(app.testId('model3d-floating-note')).toBeVisible();
  await expect(win.getByTestId('model3d-move-step')).toBeVisible();
  await expect(win.getByTestId('model3d-panel-float')).toHaveCount(0);
  const [x0, y0] = await xy(app);

  // 動かす(挟まれない範囲と、はみ出す量)。
  await dragHead(app, 200, 120);
  await expect.poll(() => xy(app!)).toEqual([x0 + 200, y0 + 120]);
  await app.shot('floating-moved');
  await dragHead(app, 5000, 5000);
  const center = (await app.page.locator('sv-viewport').boundingBox())!;
  const box = (await win.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(center.x - 0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(center.x + center.width + 0.5);
  expect(box.y).toBeGreaterThanOrEqual(center.y - 0.5);
  expect(box.y).toBeLessThanOrEqual(center.y + center.height);
  // 動かしやすい位置へ戻しておく。
  await dragHead(app, -300, -200);
  const saved = await xy(app);

  // 区画を替えても残る。
  await app.openSection('poi');
  await expect(win).toBeVisible();
  await app.openSection('models');

  // 開き直しても同じ位置で浮く。
  await app.close();
  await app.launch();
  await ensureSiteList(app);
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openSection('models');
  await app.page.locator(`[data-testid="model3d-row"][data-id="${id}"]`).click();
  await expect(app.testId('model3d-floating')).toBeVisible();
  await expect.poll(() => xy(app!)).toEqual(saved);
  await expect(app.testId('model3d-floating-note')).toBeVisible();
  await app.shot('floating-relaunched');

  // 戻す。
  await app.testId('model3d-panel-dock').click();
  await expect(app.testId('model3d-floating')).toHaveCount(0);
  await expect(app.testId('model3d-floating-note')).toHaveCount(0);
  await expect(app.testId('model3d-ops-title')).toBeVisible();
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});
