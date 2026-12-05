// 簡易物理の機能試験(e2e/model-physics.spec.ts・model-physics-ops.spec.ts・model-physics-ops-2.spec.ts)の共通の補助。
// 前半は model-physics.spec.ts から切り出した口の読み方・置き方・ドラッグ、後半は機能試験仕様 §2.19 の手順 PH・PC・PD・PS・PR・判定 J・口 PHY。
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type Locator, expect } from '@playwright/test';
import { RENDERER_MODEL3D_EXPRESSION, type Model3dProbe, type PhysicsProbe, type PickProbe } from '../src/shared/test-probe.ts';
import type { FakeIvion } from './fake-ivion/server.ts';
import type { AppHandle } from './support/app.ts';
import { chooseViewOp, type CropBox3, MAP_SITE_BOX, placeSiteCrop, toggleCrop } from './support/crop.ts';
import { decodePng, type Image } from './support/pixels.ts';

export interface ProbeCrop {
  readonly box: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number } | null;
  readonly edit: boolean;
  readonly handles: readonly { readonly kind: string; readonly id: string; readonly x: number; readonly y: number; readonly onScreen: boolean }[];
}
export type Px = { x: number; y: number };
export type Vec3 = readonly [number, number, number];

/**
 * 簡易物理の索引のファイル(<userData>/model-physics/<インスタンス ID か記録の鍵>/<サイトの鍵>.bin。詳細設計 §65.5.2)の、置き場からの相対パスごとの更新の時刻と大きさ。
 * under を渡せばその下だけ(bundle の記録の鍵など)。作り直すと書き直されるので、開き直して読んだだけのときは同じになる(FT-4701・FT-5097)。
 */
export function physicsIndexFiles(a: AppHandle, under = ''): Record<string, { readonly mtimeMs: number; readonly size: number }> {
  const root = join(a.userData, 'model-physics', under);
  const out: Record<string, { readonly mtimeMs: number; readonly size: number }> = {};
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.bin')) {
        const st = statSync(p);
        out[relative(root, p).replaceAll('\\', '/')] = { mtimeMs: st.mtimeMs, size: st.size };
      }
    }
  };
  walk(root);
  return out;
}

const pad4 = (b: Buffer, fill = 0): Buffer => (b.length % 4 === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]));

/** 直方体の GLB(8 頂点・12 面)。局所の頂点は min〜max。model-collision.spec.ts の cubeGlb と同じ作り。pbr を渡せば pbrMetallicRoughness をその値にする。 */
export function boxGlb(min: Vec3, max: Vec3, pbr?: { readonly baseColorFactor: readonly number[]; readonly metallicFactor: number; readonly roughnessFactor: number }): Buffer {
  const pos: number[] = [];
  for (let c = 0; c < 8; c++) pos.push(c & 4 ? max[0] : min[0], c & 2 ? max[1] : min[1], c & 1 ? max[2] : min[2]);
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
    materials: [{ pbrMetallicRoughness: pbr ?? { baseColorFactor: [0.2, 0.4, 1, 1] } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [...min], max: [...max] },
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

/** 辺 size m の立方体の GLB(原点が中心)。 */
export const cubeGlb = (size: number): Buffer => boxGlb([-size / 2, -size / 2, -size / 2], [size / 2, size / 2, size / 2]);

/** 機能試験仕様 §2.19 の形。c1 = 辺 1 m の立方体・c2 = 辺 2 m の立方体・s2 / s5 = 1 m × 1 m × 0.02 / 0.05 m の板(どれも原点が中心)、k1 = 辺 1 m で原点が底面の −x −y の角。 */
export type Shape = 'c1' | 'c2' | 's2' | 's5' | 'k1';
export function shapeGlb(shape: Shape): Buffer {
  switch (shape) {
    case 'c1':
      return cubeGlb(1);
    case 'c2':
      return cubeGlb(2);
    case 's2':
      return boxGlb([-0.5, -0.5, -0.01], [0.5, 0.5, 0.01]);
    case 's5':
      return boxGlb([-0.5, -0.5, -0.025], [0.5, 0.5, 0.025]);
    case 'k1':
      return boxGlb([0, 0, 0], [1, 1, 1]);
  }
}

export async function probe(a: AppHandle): Promise<Model3dProbe> {
  const p = (await a.page.evaluate(RENDERER_MODEL3D_EXPRESSION)) as Model3dProbe | null;
  if (p === null) throw new Error('3D モデルの試験の口がありません');
  return p;
}

export const pickAt = (a: AppHandle, at: Px): Promise<PickProbe | null> =>
  a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [at.x, at.y]) as Promise<PickProbe | null>;

export function project(a: AppHandle, p: Vec3): Promise<Px | null> {
  return a.page.evaluate((q) => (globalThis as unknown as { __siteVantageTestRenderer: { project(p: { x: number; y: number; z: number }): Px | null } }).__siteVantageTestRenderer.project(q), { x: p[0], y: p[1], z: p[2] });
}

export function probeCrop(a: AppHandle): Promise<ProbeCrop | null> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { crop(): ProbeCrop | null } }).__siteVantageTestRenderer?.crop() ?? null);
}

export async function chooseFile(a: AppHandle, open: () => Promise<void>, input: Locator, file: { name: string; buffer: Buffer }): Promise<void> {
  const chooser = a.page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
  await open();
  const c = await chooser;
  const payload = { name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer };
  if (c !== null) await c.setFiles(payload);
  else await input.setInputFiles(payload);
}

/** canvas の上で from を押し、to まで steps 回に分けて動かす。beforeUp を離す前に呼ぶ。 */
export async function drag(a: AppHandle, from: Px, to: Px, steps: number, beforeUp?: () => Promise<void>): Promise<void> {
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

/**
 * 簡易物理の節の本文を開く(既定は畳む。機能設計 §65.4)。節が出ていなければ何もしない(区画を閉じている間に待たない)。開いていれば何もしない。
 * 状態行・判定の行・詳細設定を読む補助はどれも先にこれを呼ぶ(区画を開き直すと畳んだ状態に戻るため)。
 */
export async function openPhysicsSection(a: AppHandle): Promise<void> {
  const c = a.testId('model-physics-collapse');
  if ((await c.count()) === 0) return;
  if ((await c.getAttribute('aria-expanded')) !== 'true') await c.click();
  await expect(c).toHaveAttribute('aria-expanded', 'true');
}

export const statusOf = async (a: AppHandle): Promise<{ state: string | null; points: number; text: string }> => {
  await openPhysicsSection(a);
  const s = a.testId('model-physics-status');
  return { state: await s.getAttribute('data-state'), points: Number(await s.getAttribute('data-points')), text: (await s.locator('p.line').first().innerText()).trim() };
};

/** 状態行の「索引: 構築済み(n 点・v <v> cm)」の n(v の既定は設定の既定 1 cm。2026-11-08 に 5 cm から変えた)。 */
export function readyCount(text: string, v = 1): number | null {
  // 辞書の括弧は ASCII の ( )(仕様の文の全角の括弧と同じ扱いにする)。
  const m = new RegExp(`^索引: 構築済み[((]([\\d,]+) 点・v ${v} cm[))]$`).exec(text);
  return m === null ? null : Number(m[1]!.replaceAll(',', ''));
}

export async function waitReady(a: AppHandle, timeout: number, v = 1): Promise<number> {
  await expect.poll(async () => { const st = await statusOf(a); return st.state === 'ready' && readyCount(st.text, v) !== null; }, { timeout }).toBe(true);
  const st = await statusOf(a);
  const n = readyCount(st.text, v);
  expect(n, st.text).not.toBeNull();
  return n!;
}

export const row = (p: Model3dProbe, title: string): Model3dProbe['rows'][number] => {
  const r = p.rows.find((x) => x.title === title);
  if (r === undefined) throw new Error(`行 ${title} がありません`);
  return r;
};

export const judgement = async (a: AppHandle): Promise<{ kind: string | null; contacts: number } | null> => {
  // 節を畳んだままだと判定の行が無く、当たっていても「出ていない」と読んでしまうので、先に開く。
  await openPhysicsSection(a);
  const j = a.testId('model-physics-judgement');
  if ((await j.count()) === 0) return null;
  return { kind: await j.getAttribute('data-kind'), contacts: Number(await j.getAttribute('data-contacts')) };
};

/** canvas のスクリーンショット(CSS px → 画素の倍率つき)。 */
export async function canvasImage(a: AppHandle): Promise<{ img: Image; scale: number }> {
  const canvas = a.testId('view-canvas');
  const img = decodePng(await canvas.screenshot());
  const box = (await canvas.boundingBox())!;
  return { img, scale: img.width / box.width };
}

/** CSS px の位置の 5 × 5 画素の平均の色。 */
export function colorAt(s: { img: Image; scale: number }, at: Px): [number, number, number] {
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
export function orangePixels(s: { img: Image }): number {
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
export async function redRatioOnModel(a: AppHandle, s: { img: Image; scale: number }, c: { x: number; y: number; z: number }, half = 0.5): Promise<number> {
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

/** 辺 size m(既定 1 m)の立方体か §2.19 の形を px の位置に「3D モデル読込」で置き、rows の title が loaded になるまで待つ。 */
export async function placeCube(a: AppHandle, at: Px, title: string, size: number | Shape = 1): Promise<void> {
  const canvas = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(canvas.x + at.x, canvas.y + at.y, { button: 'right' });
  await a.testId('view-menu').waitFor();
  await chooseFile(a, () => a.testId('view-menu-load').click(), a.testId('view-model-file'), { name: `${title}.glb`, buffer: typeof size === 'number' ? cubeGlb(size) : shapeGlb(size) });
  await a.testId('place-dialog').waitFor();
  await expect(a.testId('place-validation')).toContainText(/成功|succeeded/);
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(a)).rows.find((r) => r.title === title)?.loadState).toBe('loaded');
}

/** 選んだ行のロックを外し、移動のモードにする(ギズモを出す)。 */
export async function readyGizmo(a: AppHandle, title: string): Promise<void> {
  const p = await probe(a);
  const r = row(p, title);
  if (p.selectedId !== r.id) {
    await a.page.locator(`[data-testid="model3d-row"][data-id="${r.id}"]`).getByTestId('model3d-row-title').click();
    await expect.poll(async () => (await probe(a)).selectedId).toBe(r.id);
  }
  if (row(await probe(a), title).locked) await a.testId('model3d-ops-lock').click();
  await expect.poll(async () => row(await probe(a), title).locked).toBe(false);
  if ((await probe(a)).mode !== 'move') await a.testId('model3d-mode-move').click();
  const q = await probe(a);
  console.log(`gizmo: mode=${q.mode} selected=${q.selectedId} rows=${JSON.stringify(q.rows.map((r) => [r.title, r.locked, r.visible, r.loadState]))} handles=${q.gizmoHandles.length}`);
  await a.page.waitForTimeout(500);
  if ((await probe(a)).gizmoHandles.length === 0) {
    await a.shot('gizmo-missing');
    console.log(`gizmo: コンソール(末尾 20 行)\n${a.consoleLines.slice(-20).join('\n')}`);
  }
  await expect.poll(async () => (await probe(a)).gizmoHandles.length, { timeout: 10_000 }).toBeGreaterThan(0);
}

export const handle = async (a: AppHandle, name: string): Promise<Px> => {
  const h = (await probe(a)).gizmoHandles.find((g) => g.name === name);
  if (h === undefined) throw new Error(`ギズモのハンドル ${name} がありません`);
  return { x: h.x, y: h.y };
};

/**
 * XY の面のハンドル。移動のギズモに水平の回転を添えているときは口の xy(今の象限の面の中心)、
 * 添えていないときは局所 (0.3, 0.3, 0)(口は中央と軸の先 (0.5) だけを返すので、その差の 6 割ずつを足して近似する)。
 */
export async function xyHandle(a: AppHandle): Promise<Px> {
  const xy = (await probe(a)).gizmoHandles.find((g) => g.name === 'xy');
  if (xy !== undefined) return { x: xy.x, y: xy.y };
  const c = await handle(a, 'center');
  const x = await handle(a, 'x');
  const y = await handle(a, 'y');
  return { x: c.x + (x.x - c.x) * 0.6 + (y.x - c.x) * 0.6, y: c.y + (x.y - c.y) * 0.6 + (y.y - c.y) * 0.6 };
}

/** 仕様の許容の読みの丸めの余裕(拾う点は float32 で、床の 5 cm 格子の点がちょうど許容の端に来ると 0.10000002 のようになる)。 */
export const EPS = 1e-4;

/** 視点の向きを上から(view-orient-top)にして落ち着くのを待つ(床を拾う段の前。既定の視点では壁の近くの床が −y の壁の上端に隠れる)。 */
export async function topView(a: AppHandle): Promise<void> {
  await chooseViewOp(a.page, 'view-orient-top');
  await a.waitSettled();
  await a.page.waitForTimeout(300);
}

/** 床の点 p の画面の px と pickAt の結果(kind cloud・point の z 0.05 未満を確かめる)。 */
export async function floorAt(a: AppHandle, p: Vec3, label: string): Promise<{ at: Px; hit: PickProbe }> {
  const at = await project(a, p);
  const hit = at === null ? null : await pickAt(a, at);
  console.log(`${label} px=${JSON.stringify(at)} pick=${JSON.stringify(hit)}`);
  expect(hit?.kind).toBe('cloud');
  expect(hit!.point.z).toBeLessThan(0.05);
  return { at: at!, hit: hit! };
}

/** 掴んだ px から、目標の中心の px と今の中心の px の差だけ動かした px(FT-4705 の 2 段目と同じ形)。 */
export async function shifted(a: AppHandle, from: Px, target: Vec3, current: Vec3): Promise<Px> {
  const t = (await project(a, target))!;
  const c = (await project(a, current))!;
  return { x: from.x + (t.x - c.x), y: from.y + (t.y - c.y) };
}

/** 行を選んでロックを外し、回転のモードにする。 */
export async function rotateMode(a: AppHandle, title: string): Promise<void> {
  const p = await probe(a);
  const r = row(p, title);
  if (p.selectedId !== r.id) {
    await a.page.locator(`[data-testid="model3d-row"][data-id="${r.id}"]`).getByTestId('model3d-row-title').click();
    await expect.poll(async () => (await probe(a)).selectedId).toBe(r.id);
  }
  if (row(await probe(a), title).locked) await a.testId('model3d-ops-lock').click();
  await expect.poll(async () => row(await probe(a), title).locked).toBe(false);
  if ((await probe(a)).mode !== 'rotate') await a.testId('model3d-mode-rotate').click();
  await expect.poll(async () => (await probe(a)).mode).toBe('rotate');
}

export async function setRotateStep(a: AppHandle, deg: number): Promise<void> {
  const step = a.testId('model3d-rotate-step');
  await step.fill(String(deg));
  await step.dispatchEvent('change');
}

/** canvas の上で from を押し、legs の各 to まで steps 回ずつに分けて順に動かす。beforeUp を離す前に呼ぶ。 */
export async function dragPath(a: AppHandle, from: Px, legs: readonly { readonly to: Px; readonly steps: number }[], beforeUp?: () => Promise<void>): Promise<void> {
  const o = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(o.x + from.x, o.y + from.y);
  await a.page.mouse.down();
  let at = from;
  for (const leg of legs) {
    for (let i = 1; i <= leg.steps; i++) {
      await a.page.mouse.move(o.x + at.x + ((leg.to.x - at.x) * i) / leg.steps, o.y + at.y + ((leg.to.y - at.y) * i) / leg.steps);
      await a.page.waitForTimeout(30);
    }
    at = leg.to;
  }
  if (beforeUp !== undefined) await beforeUp();
  await a.page.mouse.up();
}

/** z まわりの角(度。2 atan2(|z|, w))。 */
export const zAngleDeg = (q: { z: number; w: number }): number => (2 * Math.atan2(Math.abs(q.z), Math.abs(q.w)) * 180) / Math.PI;

/** 符号つきの軸まわりの角(度。2 atan2(q.<軸>, q.w)。機能試験仕様 §2.19 の角)。 */
export const axisAngleDeg = (q: { x: number; y: number; z: number; w: number }, axis: 'x' | 'y' | 'z'): number => (2 * Math.atan2(q[axis], q.w) * 180) / Math.PI;

// ---- 機能試験仕様 §2.19 の手順と口 ----

export interface PhysicsSite {
  readonly name: string;
  readonly id: number;
}

/** 口 PHY: 上掛けのあるモデル(hit = 赤・outside = 灰)と描いている橙の接触点の数。 */
export async function physicsProbe(a: AppHandle): Promise<PhysicsProbe> {
  const p = (await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { physics?(): unknown } }).__siteVantageTestRenderer?.physics?.() ?? null)) as PhysicsProbe | null;
  if (p === null) throw new Error('簡易物理の試験の口(physics)がありません');
  return p;
}

/** 口 PHY の overlays を [題, 種類] の組の並びにする(題の順)。 */
export const overlaysOf = (p: PhysicsProbe): [string, string][] => p.overlays.map((o): [string, string] => [o.title, o.kind]).sort((x, y) => x[0].localeCompare(y[0]));

/** 判定 J: model-physics-judgement の data-kind(出ていなければ空文字)と data-contacts。 */
export async function judgeJ(a: AppHandle): Promise<{ kind: string; contacts: number }> {
  const j = await judgement(a);
  return { kind: j?.kind ?? '', contacts: j?.contacts ?? 0 };
}

/**
 * 手順 PH(サイト[, 箱]): ログイン(手順 L・G)の後、サイトを開いてクロップを入れ、手順 CB で箱(既定は (56, 64, 1.5)・(12, 8, 3)・yaw 0、ギズモも入れる)を置いて開き直し、
 * 3D モデルの区画で簡易物理を入れて構築済みまで待ち(上限 60 秒)、上からの向きにする。構築済みの点の数を返す。launchApp は呼び手が済ませる。
 */
export async function openPhysicsSite(a: AppHandle, fake: FakeIvion, site: PhysicsSite, box: CropBox3 = MAP_SITE_BOX, o: { readonly enable?: boolean; readonly open?: boolean; readonly alsoCrop?: readonly number[] } = {}): Promise<number> {
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  // 文言は ja で判定する(既定の言語は OS の言語に従うため)。
  await a.setLanguage('ja');
  await a.openSite(site.name);
  await a.waitSettled();
  await toggleCrop(a.page, true);
  await expect(a.testId('view-cropping')).toBeVisible();
  // alsoCrop のサイトにも同じ箱を置いておく(手順 CB を先に流す。どれも開き直すので、開くサイトの箱を最後に置く)。
  for (const id of o.alsoCrop ?? []) await placeSiteCrop(a, fake, fake.F1, 'inst1', id, box, { gizmo: true });
  await placeSiteCrop(a, fake, fake.F1, 'inst1', site.id, box, { gizmo: true });
  await a.openSite(site.name);
  await expect(a.testId('view-cropping')).toBeVisible();
  await a.waitSettled();
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
  if (o.open !== false) await openPhysicsSection(a);
  let n = 0;
  if (o.enable !== false) {
    await a.testId('model-physics-toggle').check();
    n = await waitReady(a, 60_000);
  }
  await topView(a);
  return n;
}

/** 点 p の px を pickAt して kind を確かめる(床に限らない。壁の上端・モデルの面)。 */
export async function pickPoint(a: AppHandle, p: Vec3, label: string, kind: 'cloud' | 'mesh' = 'cloud'): Promise<{ at: Px; hit: PickProbe }> {
  const at = await project(a, p);
  const hit = at === null ? null : await pickAt(a, at);
  console.log(`${label} px=${JSON.stringify(at)} pick=${JSON.stringify(hit)}`);
  expect(hit?.kind).toBe(kind);
  return { at: at!, hit: hit! };
}

/** 移動の刻み(mm)を model3d-move-step に入れる。 */
export async function setMoveStep(a: AppHandle, mm: number): Promise<void> {
  const step = a.testId('model3d-move-step');
  await step.fill(String(mm));
  await step.dispatchEvent('change');
}

/** model3d-move-<軸>-plus(times が負なら -minus)を |times| 回押す。 */
export async function pressMove(a: AppHandle, axis: 'x' | 'y' | 'z', times: number): Promise<void> {
  for (let i = 0; i < Math.abs(times); i++) await a.testId(`model3d-move-${axis}-${times > 0 ? 'plus' : 'minus'}`).click();
  await a.page.waitForTimeout(200);
}

/** 行を選んでロックを外し、移動のモード・座標系サイト・刻み 10 mm にして ± のボタンで position の x・y を (x, y) ± 0.01 m に合わせる(手順 PC の後半)。 */
export async function alignXY(a: AppHandle, title: string, x: number, y: number): Promise<void> {
  await readyGizmo(a, title);
  await a.testId('model3d-space-site').click();
  await setMoveStep(a, 10);
  for (const [axis, target] of [['x', x], ['y', y]] as const) {
    const cur = row(await probe(a), title).position[axis];
    await pressMove(a, axis, Math.round((target - cur) / 0.01));
  }
  const p = row(await probe(a), title).position;
  console.log(`PC ${title} 合わせた後 ${JSON.stringify(p)}`);
  expect(Math.abs(p.x - x)).toBeLessThanOrEqual(0.01 + EPS);
  expect(Math.abs(p.y - y)).toBeLessThanOrEqual(0.01 + EPS);
}

/** 手順 PC(名前, 形, x, y): 上からの向きで床 (x, y, 0) を拾って形を置き、± のボタンで (x, y) に合わせる。拾った点と合わせた後の position を返す。 */
export async function placeShape(a: AppHandle, title: string, shape: Shape, x: number, y: number): Promise<{ readonly hit: PickProbe; readonly position: { x: number; y: number; z: number } }> {
  const { at, hit } = await floorAt(a, [x, y, 0], `PC ${title}`);
  await placeCube(a, at, title, shape);
  await alignXY(a, title, x, y);
  return { hit, position: { ...row(await probe(a), title).position } };
}

/** 置いた行を選んで移動のモード(ロックを外す)にする(PD の前。選び直すとき)。 */
export const selectMove = (a: AppHandle, title: string): Promise<void> => readyGizmo(a, title);

/** 位置を読む(コピー)。 */
export const positionOf = async (a: AppHandle, title: string): Promise<{ x: number; y: number; z: number }> => ({ ...row(await probe(a), title).position });

/** 四元数を読む(コピー)。 */
export const quaternionOf = async (a: AppHandle, title: string): Promise<{ x: number; y: number; z: number; w: number }> => ({ ...row(await probe(a), title).quaternion });

/**
 * 手順 PD(ハンドル, 目標[, 回数]): ハンドルの px から、目標の中心(position)の px と今の中心の px の差だけ回数(既定 20)に分けて動かして離す。beforeUp は離す前に呼ぶ。
 * ハンドルは gizmoHandles の x・y・z・center と、XY の面(xy。xyHandle の近似)。尺度のモードの x・y・z も同じ名前。選んでいる行が title であること。
 */
export async function dragHandleTo(a: AppHandle, title: string, name: 'x' | 'y' | 'z' | 'xy' | 'center', target: Vec3, o: { readonly steps?: number; readonly beforeUp?: () => Promise<void> } = {}): Promise<void> {
  const from = name === 'xy' ? await xyHandle(a) : await handle(a, name);
  const cur = row(await probe(a), title).position;
  const to = await shifted(a, from, target, [cur.x, cur.y, cur.z]);
  console.log(`PD ${title} ${name} ${JSON.stringify(from)} → ${JSON.stringify(to)}(目標 ${JSON.stringify(target)} 今 ${JSON.stringify(cur)})`);
  await drag(a, from, to, o.steps ?? 20, o.beforeUp);
  await a.page.waitForTimeout(300);
}

/**
 * 手順 PD の回転の輪: 輪(rx・ry・rz。口の 45° の点)を掴み、中心のまわりに deg 度分の弧に沿って回数(既定 20)に分けて動かして離す。
 * 弧は輪の画面の楕円(中央 + (A − 中央) cos φ + (B − 中央) sin φ。A・B は輪の 0°・90° の軸の点: rx は y・z、ry は x・z、rz は x・y)の φ = 45° から 45° + deg。
 * 上からの向きでは X・Y まわりの輪が線に潰れて弧が定まらないので、rx・ry は鳥瞰などの視点で使う。回転のモードであること。
 */
export async function dragRing(a: AppHandle, ring: 'rx' | 'ry' | 'rz', deg: number, o: { readonly steps?: number; readonly beforeUp?: () => Promise<void> } = {}): Promise<void> {
  await expect.poll(async () => (await probe(a)).gizmoHandles.some((h) => h.name === ring), { timeout: 10_000 }).toBe(true);
  const [an, bn] = ring === 'rx' ? ['y', 'z'] : ring === 'ry' ? ['x', 'z'] : ['x', 'y'];
  const c = await handle(a, 'center');
  const A = await handle(a, an);
  const B = await handle(a, bn);
  const start = await handle(a, ring);
  const onRing = (phi: number): Px => {
    const r = (phi * Math.PI) / 180;
    return { x: c.x + (A.x - c.x) * Math.cos(r) + (B.x - c.x) * Math.sin(r), y: c.y + (A.y - c.y) * Math.cos(r) + (B.y - c.y) * Math.sin(r) };
  };
  const steps = o.steps ?? 20;
  console.log(`PD 輪 ${ring} ${deg}° 中央=${JSON.stringify(c)} ${an}=${JSON.stringify(A)} ${bn}=${JSON.stringify(B)} 掴む=${JSON.stringify(start)} 楕円の 45°=${JSON.stringify(onRing(45))}`);
  await dragPath(a, start, Array.from({ length: steps }, (_, i) => ({ to: onRing(45 + (deg * (i + 1)) / steps), steps: 1 })), o.beforeUp);
  await a.page.waitForTimeout(300);
}

/** 手順 PS の項目(省いた項目は変えない)。長さは cm。 */
export interface PhysicsSettingsPatch {
  readonly slide?: boolean;
  readonly stack?: boolean;
  readonly targetCloud?: boolean;
  readonly targetModels?: boolean;
  readonly outside?: 'stop' | 'free';
  readonly fallback?: 'boxBottom' | 'floorZ';
  readonly clearanceCm?: number;
  readonly stepCm?: number;
  /** 底面の格子の間隔(cm。model-physics-grid)。 */
  readonly gridCm?: number;
  /** 支持に要る格子の割合(%。model-physics-support)。 */
  readonly supportPercent?: number;
  readonly voxelCm?: number;
  /** 索引の方式(model-physics-mode。機能設計 §65.9.1)。 */
  readonly mode?: IndexMode;
}

/** 索引の方式(代表点 / ビットマップ)。 */
export type IndexMode = 'points' | 'bitmap';

/** 状態行の「索引: 構築済み(n ボクセル・v <v> cm・ビットマップ)」の n(機能設計 §65.4)。 */
export function readyBitmapCount(text: string, v = 1): number | null {
  const m = new RegExp(`^索引: 構築済み[((]([\\d,]+) ボクセル・v ${v} cm・ビットマップ[))]$`).exec(text);
  return m === null ? null : Number(m[1]!.replaceAll(',', ''));
}

/** 方式 mode・v <v> cm の構築済みまで待って数を返す(points は waitReady と同じ)。 */
export async function waitReadyMode(a: AppHandle, timeout: number, v: number, mode: IndexMode): Promise<number> {
  if (mode === 'points') return waitReady(a, timeout, v);
  await expect.poll(async () => { const st = await statusOf(a); return st.state === 'ready' && readyBitmapCount(st.text, v) !== null; }, { timeout }).toBe(true);
  const st = await statusOf(a);
  const n = readyBitmapCount(st.text, v);
  expect(n, st.text).not.toBeNull();
  return n!;
}

/** model-physics-settings を開く(開いていれば何もしない)。 */
export async function openPhysicsSettings(a: AppHandle): Promise<void> {
  await openPhysicsSection(a);
  const toggle = a.testId('model-physics-settings');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** 手順 PS: model-physics-settings を開いて欄を変える。v・方式を変えたら構築済み(v <v> cm・その方式の形)まで待つ(上限 60 秒)。v と方式を両方変えるときは v を先に変えて待ってから方式を変える。 */
export async function setPhysics(a: AppHandle, s: PhysicsSettingsPatch): Promise<void> {
  await openPhysicsSection(a);
  const toggle = a.testId('model-physics-settings');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const check = async (id: string, v: boolean | undefined): Promise<void> => {
    if (v !== undefined) await a.testId(id).setChecked(v);
  };
  await check('model-physics-slide', s.slide);
  await check('model-physics-stack', s.stack);
  await check('model-physics-target-cloud', s.targetCloud);
  await check('model-physics-target-models', s.targetModels);
  if (s.outside !== undefined) await a.testId('model-physics-outside').selectOption(s.outside);
  if (s.fallback !== undefined) await a.testId('model-physics-fallback').selectOption(s.fallback);
  if (s.clearanceCm !== undefined) await a.testId('model-physics-clearance').fill(String(s.clearanceCm));
  if (s.stepCm !== undefined) await a.testId('model-physics-step').fill(String(s.stepCm));
  if (s.gridCm !== undefined) await a.testId('model-physics-grid').fill(String(s.gridCm));
  if (s.supportPercent !== undefined) await a.testId('model-physics-support').fill(String(s.supportPercent));
  if (s.voxelCm !== undefined) {
    await a.testId('model-physics-voxel').fill(String(s.voxelCm));
    // 方式は今の選択欄の値(既定は代表点)。
    await waitReadyMode(a, 60_000, s.voxelCm, (await a.testId('model-physics-mode').inputValue()) as IndexMode);
  }
  if (s.mode !== undefined) {
    await a.testId('model-physics-mode').selectOption(s.mode);
    await expect(a.testId('model-physics-mode')).toHaveValue(s.mode);
    await waitReadyMode(a, 60_000, Number(await a.testId('model-physics-voxel').inputValue()), s.mode);
  }
  await a.page.waitForTimeout(300);
}

/** 再配置の基準点(model3d-reloc-pivot の data-pivot)。 */
export type RelocPivot = 'origin' | 'top' | 'bottom' | 'pos-x' | 'neg-x' | 'pos-y' | 'neg-y';

/**
 * 手順 PR(制限, 基準点[, 合わせる], 点): 選んでいる行(title)を再配置のモードにし、制限(horizontal・vertical)・基準点・合わせるを選び、点の px を Ctrl + 左クリックする。
 * limit が null(制限なし)は、2 つの制限のボタンの aria-pressed がどちらも偽の状態にする(作り方は仕様が要確認としている。押した制限をもう一度押して外す形を試し、外れなければ落とす)。
 */
export async function relocate(a: AppHandle, title: string, limit: 'horizontal' | 'vertical' | null, pivot: RelocPivot, at: Px, o: { readonly align?: boolean } = {}): Promise<void> {
  await readyGizmo(a, title);
  await a.testId('model3d-mode-relocate').click();
  await expect.poll(async () => (await probe(a)).mode).toBe('relocate');
  const pressed = async (id: string): Promise<boolean> => (await a.testId(id).getAttribute('aria-pressed')) === 'true';
  if (limit !== null) {
    if (!(await pressed(`model3d-reloc-limit-${limit}`))) await a.testId(`model3d-reloc-limit-${limit}`).click();
    await expect(a.testId(`model3d-reloc-limit-${limit}`)).toHaveAttribute('aria-pressed', 'true');
  } else {
    for (const l of ['horizontal', 'vertical']) if (await pressed(`model3d-reloc-limit-${l}`)) await a.testId(`model3d-reloc-limit-${l}`).click();
    for (const l of ['horizontal', 'vertical']) await expect(a.testId(`model3d-reloc-limit-${l}`)).toHaveAttribute('aria-pressed', 'false');
  }
  const pv = a.page.locator(`[data-testid="model3d-reloc-pivot"][data-pivot="${pivot}"]`);
  if ((await pv.getAttribute('aria-pressed')) !== 'true') await pv.click();
  await expect(pv).toHaveAttribute('aria-pressed', 'true');
  if (o.align !== undefined && limit !== 'vertical' && (await pressed('model3d-reloc-align')) !== o.align) await a.testId('model3d-reloc-align').click();
  const canvas = (await a.testId('view-canvas').boundingBox())!;
  await a.page.keyboard.down('Control');
  await a.page.mouse.click(canvas.x + at.x, canvas.y + at.y);
  await a.page.keyboard.up('Control');
  await a.page.waitForTimeout(500);
}

/** ライブラリのタブで GLB を登録する(model3d.spec.ts の registerLibraryItem と同じ。category が既存なら選び、無ければ新しいカテゴリとして作る)。終わったら 3D モデルの区画へ戻す。 */
export async function registerLibraryItem(a: AppHandle, file: { name: string; buffer: Buffer }, category = '簡易物理'): Promise<string> {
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
  return (await a.testId('library-item').last().getAttribute('data-id'))!;
}

/** library-item(先頭)を view-canvas の点の px へドラッグ&ドロップし(model3d.spec.ts と同じく dragstart・dragover・drop を送る)、配置ダイアログで置いて loaded まで待つ。 */
export async function dropLibraryItem(a: AppHandle, at: Px, title: string): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const before = (await probe(a)).rows.filter((r) => r.title === title).length;
  const dataTransfer = await a.page.evaluateHandle(() => new DataTransfer());
  await a.testId('library-item').first().dispatchEvent('dragstart', { dataTransfer });
  const point = { clientX: box.x + at.x, clientY: box.y + at.y };
  await a.testId('view-canvas').dispatchEvent('dragover', { dataTransfer, ...point });
  await a.testId('view-canvas').dispatchEvent('drop', { dataTransfer, ...point });
  await a.testId('place-dialog').waitFor();
  await expect(a.testId('place-submit')).toBeEnabled();
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(a)).rows.filter((r) => r.title === title && r.loadState === 'loaded').length).toBe(before + 1);
}

/** 口 PT: タイルの一辺(m)・キャッシュの塊の大きさ(バイト)を差し替える(機能試験仕様 §2.19。test-hooks ビルドだけ。再起動で既定に戻る)。口が出るまで待ってから呼ぶ。 */
export async function physicsTuning(a: AppHandle, t: { readonly tile?: number; readonly chunk?: number }): Promise<void> {
  type Hook = { __siteVantageTestRenderer?: { physicsTuning?(v: unknown): void } };
  await expect.poll(() => a.page.evaluate(() => typeof (globalThis as unknown as Hook).__siteVantageTestRenderer?.physicsTuning === 'function'), { timeout: 30_000 }).toBe(true);
  await a.page.evaluate((v) => (globalThis as unknown as Hook).__siteVantageTestRenderer!.physicsTuning!(v), t);
}

/** model-physics-status の状態行(p.line)の文字が変わるたびにレンダラ側で集め始める(MutationObserver。100 ms の読み取りでは拾えない速い構築の途中の行を逃さない)。 */
export async function startStatusRecorder(a: AppHandle): Promise<void> {
  await openPhysicsSection(a);
  await a.page.evaluate(() => {
    const g = globalThis as unknown as { __svStatusLog?: string[]; __svStatusObs?: MutationObserver };
    g.__svStatusObs?.disconnect();
    const log: string[] = [];
    g.__svStatusLog = log;
    const read = (): void => {
      const t = document.querySelector('[data-testid="model-physics-status"] p.line')?.textContent?.trim() ?? null;
      if (t !== null && log[log.length - 1] !== t) log.push(t);
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    g.__svStatusObs = obs;
  });
}

/** startStatusRecorder が集めた状態行の並びを返して止める。 */
export async function stopStatusRecorder(a: AppHandle): Promise<string[]> {
  return a.page.evaluate(() => {
    const g = globalThis as unknown as { __svStatusLog?: string[]; __svStatusObs?: MutationObserver };
    g.__svStatusObs?.disconnect();
    return [...(g.__svStatusLog ?? [])];
  });
}
