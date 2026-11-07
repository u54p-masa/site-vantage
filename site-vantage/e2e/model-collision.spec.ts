// 3D モデルと点群の干渉チェックの正常系(機能試験 FT-4300〜FT-4302、機能設計 §61)。偽 IVION の Alpha 現場に辺 4 m の立方体を点群に重ねて置く。
import { type Locator, expect, test } from '@playwright/test';
import { RENDERER_MODEL3D_EXPRESSION, type Model3dProbe, type PickProbe } from '../src/shared/test-probe.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { openCollisionMode } from './support/misc.ts';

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

const pickAt = (a: AppHandle, x: number, y: number): Promise<PickProbe | null> =>
  a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [x, y]) as Promise<PickProbe | null>;

/** 点群に当たる canvas の点(px)を、中央に近い順に格子で探す。 */
async function findCloudPixel(a: AppHandle): Promise<{ x: number; y: number }> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const cells: { x: number; y: number; d: number }[] = [];
  for (let gy = 1; gy < 10; gy++) for (let gx = 1; gx < 10; gx++) cells.push({ x: Math.round((box.width * gx) / 10), y: Math.round((box.height * gy) / 10), d: Math.hypot(gx - 5, gy - 5) });
  cells.sort((p, q) => p.d - q.d);
  for (const c of cells) if ((await pickAt(a, c.x, c.y))?.kind === 'cloud') return c;
  throw new Error('点群に当たる位置が見つかりません');
}

async function chooseFile(a: AppHandle, open: () => Promise<void>, input: Locator, file: { name: string; buffer: Buffer }): Promise<void> {
  const chooser = a.page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
  await open();
  const c = await chooser;
  const payload = { name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer };
  if (c !== null) await c.setFiles(payload);
  else await input.setInputFiles(payload);
}

test('干渉チェック: 点群に重ねたモデルで干渉あり・赤い点・クラスター、高精度で帯、モードを離れると捨てて、点群の外では 0 点', async () => {
  app = await launchApp({ caseId: 'model-collision' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openSection('models');
  await app.testId('model3d-list').waitFor();

  // FT-4300: 点群に当たる点に辺 4 m の立方体を置き、ロックを外して操作モード「干渉チェック」を選ぶ。
  const at = await findCloudPixel(app);
  const canvas = (await app.testId('view-canvas').boundingBox())!;
  await app.page.mouse.click(canvas.x + at.x, canvas.y + at.y, { button: 'right' });
  await app.testId('view-menu').waitFor();
  await chooseFile(app, () => app!.testId('view-menu-load').click(), app.testId('view-model-file'), { name: 'box4.glb', buffer: cubeGlb(4) });
  await app.testId('place-dialog').waitFor();
  await expect(app.testId('place-validation')).toContainText(/成功|succeeded/);
  await app.testId('place-submit').click();
  await expect(app.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(app!)).rows.map((r) => [r.title, r.loadState, r.visible])).toEqual([['box4', 'loaded', true]]);
  const id = (await probe(app)).rows[0]!.id;
  expect((await probe(app)).selectedId).toBe(id);
  await expect(app.testId('model3d-mode-collision')).toHaveCount(0); // ロック中は選べないので並べない(機能設計 §61.4.1)
  await app.testId('model3d-ops-lock').click();
  await openCollisionMode(app);

  const block = app.testId('model-collision');
  await expect(block).toBeVisible();
  await expect(block).toHaveAttribute('data-mode', 'box');
  await expect(app.testId('model-collision-mode-box')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('model-collision-ground')).toHaveValue('0.05');
  await expect(app.testId('model-collision-margin')).toHaveValue('0');
  await expect(app.testId('model-collision-exclude-bottom')).not.toBeChecked();
  await expect(app.testId('model-collision-flash')).toBeChecked();
  await expect(app.testId('model-collision-run')).not.toHaveAttribute('aria-disabled', 'true');
  await app.testId('model-collision-run').click();
  const result = app.testId('model-collision-result');
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(result).toContainText(/干渉あり|Collision/);
  const hits = Number(await result.getAttribute('data-hits'));
  expect(hits).toBeGreaterThan(0);
  expect(Number(await result.getAttribute('data-drawn'))).toBe(Math.min(hits, 200_000));
  await expect(app.testId('model-collision-note')).toContainText(/読んだノード|Nodes read/);
  await expect(app.testId('model-collision-clusters')).toBeVisible();
  expect(await app.testId('model-collision-cluster').count()).toBeGreaterThan(0);
  await app.shot('collision-hit');

  // FT-4301: 「モデルを非表示」は一覧の表示を変えない。方式を高精度へ替えると結果を捨て、実行すると判定の帯が出る。
  await app.testId('model-collision-hide-model').check();
  expect((await probe(app)).rows[0]!.visible).toBe(true);
  await app.shot('collision-hidden-model');
  await app.testId('model-collision-mode-mesh').click();
  await expect(block).toHaveAttribute('data-mode', 'mesh');
  await expect(result).toHaveCount(0);
  await expect(app.testId('model-collision-hide-model')).toBeChecked();
  // 高精度は表面から d(表面マージン。0 以下なら 0.005 m)以内の点だけを数える(機能設計 §61.5.4)。偽 IVION の点は箱の中に散っていて表面の 5 mm 以内にほぼ無いので、表面マージンを 0.5 m にする。
  await app.testId('model-collision-margin').fill('0.5');
  await expect(app.testId('model-collision-margin')).toHaveValue('0.5');
  await app.testId('model-collision-run').click();
  await expect(result).toBeVisible({ timeout: 120_000 });
  await expect(result).toHaveAttribute('data-verdict', 'hit');
  await expect(result).toContainText(/クラスター|clusters/);
  expect(Number(await result.getAttribute('data-hits'))).toBeGreaterThan(0);
  await expect(app.testId('model-collision-clusters')).toBeVisible();
  await app.shot('collision-mesh');

  // FT-4302: 操作モードを離れると結果を捨てて隠したモデルが戻る。点群の外へ動かして戻り、実行すると 0 点。
  await app.testId('model-collision-mode-box').click();
  await app.testId('model3d-mode-move').click();
  await expect(block).toHaveCount(0);
  await app.testId('model3d-move-step').fill('100000');
  await app.testId('model3d-move-step').dispatchEvent('change');
  await app.testId('model3d-move-z-plus').click();
  await expect.poll(async () => (await probe(app!)).rows[0]!.position.z).toBeGreaterThan(90);
  await openCollisionMode(app);
  await expect(result).toHaveCount(0);
  await expect(app.testId('model-collision-hide-model')).not.toBeChecked();
  await app.testId('model-collision-run').click();
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(result).toContainText(/干渉はありませんでした|No collision/);
  await expect(result).toHaveAttribute('data-hits', '0');
  await expect(result).toHaveAttribute('data-drawn', '0');
  await expect(app.testId('model-collision-clusters')).toHaveCount(0);
  await app.shot('collision-clear');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});
