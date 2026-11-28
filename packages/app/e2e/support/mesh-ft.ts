// メッシュ化・タイル化メッシュの機能試験(ft-mesh.spec.ts・ft-mesh-tiled.spec.ts)の共通の補助(機能試験仕様 §2.9・§2.10)。
// 偽 IVION と環境 I の起動、手順 MB、口 R・口 T・口 P、手順 MP・SD、PLY の読み、画の半分の切り出し。見本の補助(support/mesh.ts)を使う。
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { MeshLayerProbe, MeshRunProbe, MeshTiledLayerProbe, MeshTiledRunProbe, PickProbe, ProbePixel, ProbePoint } from '../../src/shared/test-probe.ts';
import { MESH_INFERENCE_PYTHON, writeFakeInstall } from '../fake-inference/install.ts';
import { type MeshRoomKind, type MeshRoomSite, meshRoomSite } from '../fake-ivion/mesh-room.ts';
import { FakeIvion } from '../fake-ivion/server.ts';
import { AppHandle, REPO_ROOT, WAIT_MS } from './app.ts';
import { JA_ENV } from './ft.ts';
import type { Image } from './pixels.ts';
import { mainHook, placeCropBox, relaunch } from './mesh.ts';

export interface MeshCase {
  readonly app: AppHandle;
  readonly fake: FakeIvion;
  readonly room: MeshRoomSite;
  readonly workDir: string;
}

export interface MeshCaseOptions {
  readonly kind: MeshRoomKind;
  /** 点の間隔(見本と同じく時間を縮める)。 */
  readonly spacing: number;
  /** 手順 I の形(null は手順 I を行わない)。 */
  readonly variant: 'gpu' | 'cpu' | null;
  /** 手順 MB を行うか。 */
  readonly crop: boolean;
  /** §2.3 の既定のサイト(Alpha 現場など)も配るか。 */
  readonly catalog?: boolean;
}

/** 作業フォルダを作り直し、部屋の偽 IVION と(手順 I の)アプリを起こし、F1 に手順 G、(手順 MB の後に)部屋を開いて落ち着くまで待つ。 */
export async function startMeshCase(caseId: string, o: MeshCaseOptions): Promise<MeshCase> {
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', caseId);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(join(workDir, 'out'), { recursive: true });
  const room = await meshRoomSite(o.kind, join(workDir, 'room'), { spacing: o.spacing });
  const fake = await FakeIvion.start(o.catalog === true ? { extraSites: [room.site] } : { catalog: 'none', extraSites: [room.site] });
  fake.setSiteModel(room.id, room.siteModel);
  const install = o.variant === null ? null : writeFakeInstall(workDir, { prompts: {} }, { inference: 'mesh', variant: o.variant });
  const app = new AppHandle({ caseId, extraEnv: { ...JA_ENV, ...(install?.env ?? {}) } });
  await app.launch();
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  if (o.crop) await placeCropBox(app, fake, fake.F1, 'inst1', room.id, room.crop);
  await openMeshRoom(app, room, o.crop);
  return { app, fake, room, workDir };
}

/** 部屋を開いて落ち着くのを待つ(箱を置いていれば view-cropping も)。 */
export async function openMeshRoom(app: AppHandle, room: MeshRoomSite, cropped: boolean): Promise<void> {
  await app.openSite(room.name);
  if (cropped) await expect(app.testId('view-cropping')).toBeVisible({ timeout: WAIT_MS });
  await app.waitSettled();
}

/** アプリを閉じて同じ user-data で手順 L をやり直し、F1 に入り直して部屋を開く。 */
export async function restartMesh(c: MeshCase, cropped: boolean): Promise<void> {
  await c.app.close();
  await relaunch(c.app, c.fake, 'inst1');
  await openMeshRoom(c.app, c.room, cropped);
}

/** 節が使える(usable か done)になるまで待ち、メッシュ化の区画を開く。 */
export async function openMesh(app: AppHandle): Promise<void> {
  await app.openSection('mesh');
  await expect(app.testId('mesh-section')).toHaveAttribute('data-state', /usable|done/, { timeout: WAIT_MS });
}

/** 条件の区画を開く(畳まれていれば)。 */
export async function openConditions(app: AppHandle): Promise<void> {
  const d = app.testId('mesh-conditions');
  if ((await d.getAttribute('open')) === null) await d.locator('summary').click();
}

export const meshRun = (a: AppHandle): Promise<MeshRunProbe | null> => mainHook<MeshRunProbe | null>(a, 'meshRun');
export const meshLayer = (a: AppHandle): Promise<MeshLayerProbe | null> => mainHook<MeshLayerProbe | null>(a, 'meshLayer');
export const meshTiledRun = (a: AppHandle): Promise<MeshTiledRunProbe | null> => mainHook<MeshTiledRunProbe | null>(a, 'meshTiledRun');
export const meshTiledLayer = (a: AppHandle): Promise<MeshTiledLayerProbe | null> => mainHook<MeshTiledLayerProbe | null>(a, 'meshTiledLayer');
/** 推論の部品の状態(口 ai)。 */
export const aiProbe = (a: AppHandle): Promise<unknown> => mainHook<unknown>(a, 'ai');

/** 手順 MR: mesh-run を押し、mesh-result(か失敗)が出るまで待つ。失敗なら節の文字を添えて落とす。 */
export async function runMesh(app: AppHandle, timeout = 1_800_000): Promise<void> {
  await expect(app.testId('mesh-run')).toBeEnabled({ timeout: WAIT_MS });
  await app.testId('mesh-run').click();
  await waitMeshResult(app, timeout);
}

export async function waitMeshResult(app: AppHandle, timeout = 1_800_000): Promise<void> {
  await expect(app.testId('mesh-result').or(app.testId('mesh-failure'))).toBeVisible({ timeout });
  expect(await app.testId('mesh-failure').count(), await app.testId('mesh-section').innerText()).toBe(0);
  await expect(app.testId('mesh-progress')).toHaveCount(0, { timeout: WAIT_MS });
}

/** 口 P の pickAt。 */
export const pickAt = (a: AppHandle, x: number, y: number): Promise<PickProbe | null> =>
  a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [x, y]) as Promise<PickProbe | null>;
/** 口 P の project。 */
export const project = (a: AppHandle, p: ProbePoint): Promise<ProbePixel | null> =>
  a.page.evaluate((q) => (globalThis as unknown as { __siteVantageTestRenderer: { project(p: unknown): unknown } }).__siteVantageTestRenderer.project(q), p) as Promise<ProbePixel | null>;

/** 手順 MP: view-canvas を 32 px の格子で pickAt し、kind が mesh の画素を中央に近い順に返す(canvas の左上からの px)。 */
export async function meshPixels(a: AppHandle): Promise<{ x: number; y: number }[]> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const cells: { x: number; y: number; d: number }[] = [];
  for (let y = 16; y < box.height; y += 32) for (let x = 16; x < box.width; x += 32) cells.push({ x, y, d: Math.hypot(x - box.width / 2, y - box.height / 2) });
  cells.sort((p, q) => p.d - q.d);
  const out: { x: number; y: number }[] = [];
  for (const c of cells) if ((await pickAt(a, c.x, c.y))?.kind === 'mesh') out.push({ x: c.x, y: c.y });
  return out;
}

/**
 * 手順 MP の代わり: 口 P の pickAt はメッシュ化の層の面を mesh と返さない(3D モデルだけを mesh と返す)ので、面を削るモードで格子の画素を押して
 * mesh-selected が出る画素を中央に近い順に max 個集める(押すたびに Escape で選びを外す)。面を削るモードは入れたままで返す。
 */
export async function selectablePixels(a: AppHandle, max = 12): Promise<{ x: number; y: number }[]> {
  if (!(await a.testId('mesh-select-mode').evaluate((b) => b.classList.contains('on')))) await a.testId('mesh-select-mode').click();
  const box = (await a.testId('view-canvas').boundingBox())!;
  const cells: { x: number; y: number; d: number }[] = [];
  for (let y = 48; y < box.height - 48; y += 64) for (let x = 48; x < box.width - 48; x += 64) cells.push({ x, y, d: Math.hypot(x - box.width / 2, y - box.height / 2) });
  cells.sort((p, q) => p.d - q.d);
  const out: { x: number; y: number }[] = [];
  for (const c of cells) {
    await a.page.mouse.click(box.x + c.x, box.y + c.y);
    await a.page.waitForTimeout(150);
    if ((await a.testId('mesh-selected').count()) > 0) {
      out.push({ x: c.x, y: c.y });
      await a.page.keyboard.press('Escape');
      if (out.length >= max) break;
    }
  }
  return out;
}

/** canvas の左上からの px を押す(Shift を添えられる)。 */
export async function clickCanvas(a: AppHandle, p: { x: number; y: number }, shift = false): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  if (shift) await a.page.keyboard.down('Shift');
  await a.page.mouse.click(box.x + p.x, box.y + p.y);
  if (shift) await a.page.keyboard.up('Shift');
}

/** 選んだ面の数(mesh-selected の「選んだ面 N」。無ければ 0)。 */
export async function selectedFaces(a: AppHandle): Promise<number> {
  if ((await a.testId('mesh-selected').count()) === 0) return 0;
  const m = /([\d,]+)/.exec(await a.testId('mesh-selected').innerText());
  return m === null ? 0 : Number(m[1]!.replaceAll(',', ''));
}

/** 統計の行(mesh-result の中の .stat 等の行。結果の innerText を行に割る)。 */
export async function resultText(a: AppHandle): Promise<string> {
  return a.testId('mesh-result').innerText();
}

/** 統計の「面の数 N」と「人 N」を読む。 */
export function statsNumbers(text: string): { faces: number | null; manual: number | null } {
  const faces = /面の数 ([\d,]+)/.exec(text);
  const manual = /人 ([\d,]+)/.exec(text);
  return { faces: faces === null ? null : Number(faces[1]!.replaceAll(',', '')), manual: manual === null ? null : Number(manual[1]!.replaceAll(',', '')) };
}

/** 手順 SD: 保存のダイアログを、path を返し渡された既定のファイル名を控える形に差し替える。控えは savedDefaults で読む。 */
export async function stubSaveDialogCapture(a: AppHandle, path: string): Promise<void> {
  await a.app.evaluate(({ dialog }, p) => {
    const g = globalThis as unknown as { __ftSaveDefaults?: string[] };
    g.__ftSaveDefaults = [];
    (dialog as unknown as { showSaveDialog: (...args: unknown[]) => Promise<{ canceled: boolean; filePath: string }> }).showSaveDialog = async (...args: unknown[]) => {
      const opts = (args.length > 1 ? args[1] : args[0]) as { defaultPath?: string } | undefined;
      g.__ftSaveDefaults!.push(String(opts?.defaultPath ?? ''));
      return { canceled: false, filePath: p };
    };
  }, path);
}

export async function savedDefaults(a: AppHandle): Promise<string[]> {
  return a.app.evaluate(() => (globalThis as unknown as { __ftSaveDefaults?: string[] }).__ftSaveDefaults ?? []);
}

export interface PlyInfo {
  readonly format: string;
  readonly vertexProps: readonly string[];
  readonly vertices: number;
  readonly faces: number;
  readonly colors: number;
  readonly min: readonly number[];
  readonly max: readonly number[];
  /** box を渡したとき、頂点が箱の局所座標で辺からはみ出した最大(m。負なら内)。 */
  readonly outside: number | null;
}

const PLY_READ = `
import json, sys
import numpy as np
import open3d as o3d
path = sys.argv[1]
fmt = ''
props = []
in_vertex = False
with open(path, 'rb') as f:
    while True:
        line = f.readline().decode('ascii', 'replace').strip()
        if line.startswith('format'):
            fmt = line.split()[1]
        elif line.startswith('element'):
            in_vertex = line.split()[1] == 'vertex'
        elif line.startswith('property') and in_vertex:
            parts = line.split()
            props.append(parts[1] + ' ' + parts[2])
        if line == 'end_header' or line == '':
            break
m = o3d.io.read_triangle_mesh(path)
v = np.asarray(m.vertices)
outside = None
if len(sys.argv) > 2 and len(v):
    b = json.loads(sys.argv[2])
    c = np.array(b['center']); h = np.array(b['size']) / 2; t = b['yaw']
    d = v - c
    lx = d[:, 0] * np.cos(t) + d[:, 1] * np.sin(t)
    ly = -d[:, 0] * np.sin(t) + d[:, 1] * np.cos(t)
    loc = np.stack([lx, ly, d[:, 2]], axis=1)
    outside = float((np.abs(loc) - h).max())
print(json.dumps({'outside': outside, 'format': fmt, 'vertexProps': props, 'vertices': int(len(v)), 'faces': int(len(np.asarray(m.triangles))), 'colors': int(len(np.asarray(m.vertex_colors))), 'min': v.min(axis=0).tolist() if len(v) else [], 'max': v.max(axis=0).tolist() if len(v) else []}))
`;

/** PLY の読み(§2.9): inference/.venv の Python で頭書きと Open3D の数・座標を読む。 */
export function readPly(path: string, box?: { center: readonly number[]; size: readonly number[]; yaw: number }): PlyInfo {
  const out = execFileSync(MESH_INFERENCE_PYTHON, ['-I', '-c', PLY_READ, path, ...(box === undefined ? [] : [JSON.stringify(box)])], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(out.trim().split('\n').at(-1)!) as PlyInfo;
}

/** 画の左右の半分。 */
export function half(image: Image, side: 'left' | 'right'): Image {
  const w = Math.floor(image.width / 2);
  const x0 = side === 'left' ? 0 : image.width - w;
  const rgb = new Uint8Array(w * image.height * 3);
  for (let y = 0; y < image.height; y++) rgb.set(image.rgb.subarray((y * image.width + x0) * 3, (y * image.width + x0 + w) * 3), y * w * 3);
  return { width: w, height: image.height, rgb };
}
