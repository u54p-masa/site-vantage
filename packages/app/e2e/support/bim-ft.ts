// 部材の当てはめ・オブジェクト化の機能試験(ft-bim.spec.ts・ft-bim-residual.spec.ts)の共通の補助(機能試験仕様 §2.11)。
// 起動、部屋の座標と部材の呼び名(南・北・西・東の壁、角柱・丸柱、箱 A〜C)、行と詳細の操作、確かめのダイアログ、IFC・GLB の読み。見本の補助(support/bim.ts)を使う。
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { MESH_INFERENCE_PYTHON } from '../fake-inference/install.ts';
import { BIM_OBJECTS_SITE_NAME, BIM_SITE_NAME, type BimRoomSite, bimRoomSite } from '../fake-ivion/bim-room.ts';
import { FakeIvion } from '../fake-ivion/server.ts';
import { AppHandle, REPO_ROOT, WAIT_MS } from './app.ts';
import { readBimRecord, roomInstall } from './bim.ts';
import { JA_ENV } from './ft.ts';

export interface BimCase {
  readonly app: AppHandle;
  readonly fake: FakeIvion;
  readonly room: BimRoomSite;
  readonly workDir: string;
  readonly siteName: string;
  readonly siteId: number;
  /** 環境 I の環境変数(推論の部品なしで起こし直すときに外す)。 */
  readonly env: Readonly<Record<string, string>>;
}

/** 作業フォルダを作り直し、部屋の偽 IVION と環境 I のアプリを起こして F1 に手順 G。部屋はまだ開かない。 */
export async function startBimCase(caseId: string, o: { readonly objects: boolean; readonly spacing: number | null; readonly catalog?: boolean }): Promise<BimCase> {
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', caseId);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(join(workDir, 'out'), { recursive: true });
  const room = bimRoomSite({ objects: o.objects, spacing: o.spacing });
  const fake = await FakeIvion.start(o.catalog === true ? { extraSites: [room.site] } : { catalog: 'none', extraSites: [room.site] });
  fake.setSiteModel(room.site.id, room.siteModel);
  const install = roomInstall(workDir);
  const app = new AppHandle({ caseId, extraEnv: { ...JA_ENV, ...install.env } });
  await app.launch();
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  return { app, fake, room, workDir, siteName: o.objects ? BIM_OBJECTS_SITE_NAME : BIM_SITE_NAME, siteId: room.site.id, env: install.env };
}

/** 部屋の座標(サイト座標から原点を引いた値)。 */
export const relOf = (c: BimCase) => (p: readonly number[], i: number): number => p[i]! - c.room.dump.meta.origin[i]!;

export type Member = {
  readonly id: string;
  readonly kind: string;
  readonly seq: number;
  readonly state: string;
  readonly params: any;
  readonly fitted?: any;
  readonly defaultThickness?: boolean;
  readonly external?: Record<string, unknown> | null;
  readonly name?: string | null;
  readonly box?: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number };
  readonly touching?: readonly string[];
  readonly points?: number;
  readonly mesh?: unknown;
  readonly marks?: unknown;
  readonly evidence?: any;
};

export async function record(c: BimCase): Promise<{ members: Member[]; runs: any[] }> {
  const r = await readBimRecord(c.app, c.siteId);
  if (r === null) throw new Error('部材の記録がありません');
  return r as unknown as { members: Member[]; runs: any[] };
}

export type Side = 'south' | 'north' | 'west' | 'east';
/** 呼び名の壁(§2.11: 基準線の両端の部屋の座標が辺から ±0.2)。 */
export function wallOf(c: BimCase, members: readonly Member[], side: Side): Member | undefined {
  const rel = relOf(c);
  const [axis, v] = side === 'south' ? [1, 0] : side === 'north' ? [1, 6] : side === 'west' ? [0, 0] : [0, 8];
  return members.find((m) => m.kind === 'wall' && Math.abs(rel(m.params.start, axis) - v) < 0.2 && Math.abs(rel(m.params.end, axis) - v) < 0.2);
}

/** 位置 (x, y)(部屋の座標)に近い柱。 */
export function columnAt(c: BimCase, members: readonly Member[], x: number, y: number, tol = 0.2): Member | undefined {
  const rel = relOf(c);
  return members.find((m) => m.kind === 'column' && Math.hypot(rel(m.params.position, 0) - x, rel(m.params.position, 1) - y) < tol);
}

export const ofKind = (members: readonly Member[], kind: string): Member[] => members.filter((m) => m.kind === kind);

/** 箱 A〜C(機能設計 §19.13.1。部屋の座標の中心と 3 辺)。 */
export const BOXES = {
  A: { center: [4.0, 0.9, 0.4], size: [1.0, 0.6, 0.8] },
  B: { center: [6.6, 1.6, 0.6], size: [0.5, 0.5, 1.2] },
  C: { center: [0.15, 4.0, 1.05], size: [0.3, 0.8, 0.5] },
} as const;
export type BoxName = keyof typeof BOXES;

/** 外接箱の中心が箱の中にあるオブジェクト。 */
export function objectIn(c: BimCase, members: readonly Member[], name: BoxName): Member | undefined {
  const rel = relOf(c);
  const b = BOXES[name];
  return members.find((m) => m.kind === 'object' && m.box !== undefined && [0, 1, 2].every((i) => Math.abs(rel(m.box!.center, i) - b.center[i]!) <= b.size[i]! / 2));
}

/** 箱の中心(部屋の座標)を外接箱(鉛直の軸の周りの角 yaw を持つ)が含むか。 */
export function boxContains(c: BimCase, m: Member, name: BoxName): boolean {
  const rel = relOf(c);
  const b = BOXES[name];
  const d = [0, 1, 2].map((i) => b.center[i]! - rel(m.box!.center, i));
  const t = m.box!.yaw;
  const local = [d[0]! * Math.cos(t) + d[1]! * Math.sin(t), -d[0]! * Math.sin(t) + d[1]! * Math.cos(t), d[2]!];
  return [0, 1, 2].every((i) => Math.abs(local[i]!) <= m.box!.size[i]! / 2 + 1e-6);
}

/** 箱の軸にそろえた外接箱(部屋の座標。箱 B は向き 30° を外接する)。 */
const BOX_YAW: Record<BoxName, number> = { A: 0, B: Math.PI / 6, C: 0 };
function boxAabb(n: BoxName): { lo: number[]; hi: number[] } {
  const b = BOXES[n];
  const t = BOX_YAW[n];
  const hx = (b.size[0] / 2) * Math.abs(Math.cos(t)) + (b.size[1] / 2) * Math.abs(Math.sin(t));
  const hy = (b.size[0] / 2) * Math.abs(Math.sin(t)) + (b.size[1] / 2) * Math.abs(Math.cos(t));
  const h = [hx, hy, b.size[2] / 2];
  return { lo: b.center.map((v, i) => v - h[i]!), hi: b.center.map((v, i) => v + h[i]!) };
}

/** 箱を柱・床・天井と見た当てはめの部材か(手順 VO。部材の軸にそろえた外接箱(床・天井は部屋の側の帯 3 cm を含む)が、どれかの箱の外接箱と各軸 2 cm より深く重なる。床・天井は輪郭の外接矩形が箱の外接箱に収まるものだけ)。 */
export function boxMember(c: BimCase, m: Member): boolean {
  const rel = relOf(c);
  const z0 = c.room.dump.meta.origin[2]!;
  let lo: number[];
  let hi: number[];
  if (m.kind === 'column') {
    const s = m.params.section;
    const r = s.shape === 'circle' ? s.diameter / 2 : Math.hypot(s.width, s.depth) / 2;
    const x = rel(m.params.position, 0);
    const y = rel(m.params.position, 1);
    lo = [x - r, y - r, m.params.bottom - z0];
    hi = [x + r, y + r, m.params.top - z0];
  } else if (m.kind === 'floor' || m.kind === 'ceiling') {
    const o = m.params.outline as number[][];
    const xs = o.map((v) => rel(v, 0));
    const ys = o.map((v) => rel(v, 1));
    const h = m.params.height - z0;
    const t = m.params.thickness;
    // 説明の域(機能設計 §19.4.3)の部屋の側の帯 3 cm を含める。
    lo = [Math.min(...xs), Math.min(...ys), m.kind === 'floor' ? h - t : h - 0.03];
    hi = [Math.max(...xs), Math.max(...ys), m.kind === 'floor' ? h + 0.03 : h + t];
  } else return false;
  const slab = m.kind !== 'column';
  return (Object.keys(BOXES) as BoxName[]).some((n) => {
    const b = boxAabb(n);
    // 床・天井は輪郭の外接矩形が箱の外接箱(各辺 5 cm 広げた)に収まるものだけ(部屋の床・天井は箱の底と帯で重なるが、箱より広い)。
    if (slab && ![0, 1].every((i) => lo[i]! >= b.lo[i]! - 0.05 && hi[i]! <= b.hi[i]! + 0.05)) return false;
    return [0, 1, 2].every((i) => Math.min(hi[i]!, b.hi[i]!) - Math.max(lo[i]!, b.lo[i]!) > 0.02);
  });
}

/** 手順 VO: 残りを一覧のまとめての操作で承認してから、箱の部材を却下する。却下した行は一覧の既定の絞り込み(却下を除く。機能設計 §17.9.3)で消えるので、却下の小札を入れてチェックを外し、小札を戻す。 */
export async function rejectBoxesApproveRest(c: BimCase): Promise<void> {
  const members = (await record(c)).members;
  const boxed = members.filter((m) => boxMember(c, m)).map((m) => m.id);
  const rest = members.filter((m) => !boxed.includes(m.id)).map((m) => m.id);
  console.log(`手順 VO: 却下 ${boxed.length} 件・承認 ${rest.length} 件`);
  for (const m of members) if (boxed.includes(m.id)) console.log(`手順 VO: 却下 ${m.kind} ${JSON.stringify(m.params, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v)).slice(0, 200)}`);
  for (const id of rest) await check(c, id);
  await c.app.testId('bim-bulk').locator('button').first().click();
  await expect.poll(async () => (await record(c)).members.filter((m) => rest.includes(m.id)).every((m) => m.state === 'approved'), { timeout: WAIT_MS }).toBe(true);
  for (const id of rest) await check(c, id, false);
  if (boxed.length === 0) return;
  for (const id of boxed) await check(c, id);
  await c.app.testId('bim-bulk').locator('button').nth(1).click();
  await expect.poll(async () => (await record(c)).members.filter((m) => boxed.includes(m.id)).every((m) => m.state === 'rejected'), { timeout: WAIT_MS }).toBe(true);
  const rejected = stateChip(c, '却下');
  await setChip(rejected, true);
  for (const id of boxed) await check(c, id, false);
  await setChip(rejected, false);
}

export const row = (c: BimCase, id: string): Locator => c.app.page.locator(`[data-testid="bim-member-row"][data-id="${id}"]`);
/** 行を押す(名前の所)。 */
export async function pressRow(c: BimCase, id: string): Promise<void> {
  await row(c, id).locator('.mname').click();
  await expect(c.app.page.locator(`[data-testid="bim-detail"][data-id="${id}"], [data-testid="bim-object-detail"][data-id="${id}"]`)).toBeVisible({ timeout: WAIT_MS });
}
export async function check(c: BimCase, id: string, on = true): Promise<void> {
  const box = row(c, id).locator('input[type="checkbox"]');
  if (on) await box.check();
  else await box.uncheck();
}
export async function back(c: BimCase): Promise<void> {
  await c.app.testId('bim-back').click();
  await expect(c.app.testId('bim-count')).toBeVisible();
}

/** 種類の小札(bim-filter-kinds の中の「壁」など)と状態の小札。 */
export const kindChip = (c: BimCase, label: string): Locator => c.app.testId('bim-filter-kinds').getByRole('button', { name: label, exact: true });
export const stateChip = (c: BimCase, label: string): Locator => c.app.testId('bim-filter-states').getByRole('button', { name: label, exact: true });
export async function setChip(chip: Locator, on: boolean): Promise<void> {
  const isOn = await chip.evaluate((b) => b.classList.contains('on'));
  if (isOn !== on) await chip.click();
  await expect(chip).toHaveClass(on ? /\bon\b/ : /^(?!.*\bon\b)/);
}
/** 種類の小札を labels だけ入れた状態にする。 */
export async function onlyKinds(c: BimCase, labels: readonly string[]): Promise<void> {
  const all = await c.app.testId('bim-filter-kinds').getByRole('button').allInnerTexts();
  for (const l of all.map((x) => x.trim())) await setChip(kindChip(c, l), labels.includes(l));
}
export async function allKinds(c: BimCase): Promise<void> {
  const all = await c.app.testId('bim-filter-kinds').getByRole('button').allInnerTexts();
  for (const l of all.map((x) => x.trim())) await setChip(kindChip(c, l), true);
}

/** bim-menu を開く(details)。 */
export async function openMenu(c: BimCase): Promise<void> {
  const m = c.app.testId('bim-menu');
  if ((await m.getAttribute('open')) === null) await m.locator('summary').click();
}

/** 確かめのダイアログの文を読んで了承する(出なければ null)。 */
export async function confirmDialog(c: BimCase, timeout = 5_000): Promise<string | null> {
  try {
    await expect(c.app.testId('dialog')).toBeVisible({ timeout });
  } catch {
    return null;
  }
  const body = await c.app.testId('dialog').innerText();
  await c.app.testId('dialog-confirm').click();
  // 閉じるか、続けて別の確かめ(文が違う)が出るまで待つ。
  await expect.poll(async () => (await c.app.testId('dialog').count()) === 0 || (await c.app.testId('dialog').innerText({ timeout: 500 }).catch(() => body)) !== body).toBe(true);
  return body;
}

/** 保存のダイアログ(§2.11): 既定の名前を控え、作業フォルダの out/ の下のその名前(name を渡せばその名前)を返す。 */
export async function stubSave(c: BimCase, name?: string): Promise<void> {
  await c.app.app.evaluate(({ dialog }, o) => {
    const g = globalThis as unknown as { __ftSaveDefaults?: string[] };
    g.__ftSaveDefaults ??= [];
    (dialog as unknown as { showSaveDialog: (...args: unknown[]) => Promise<{ canceled: boolean; filePath: string }> }).showSaveDialog = async (...args: unknown[]) => {
      const opts = (args.length > 1 ? args[1] : args[0]) as { defaultPath?: string } | undefined;
      const def = String(opts?.defaultPath ?? '');
      g.__ftSaveDefaults!.push(def);
      const base = o.name ?? def.split(/[\\/]/).at(-1)!;
      return { canceled: false, filePath: `${o.out}/${base}` };
    };
  }, { out: join(c.workDir, 'out'), name: name ?? null });
}
export async function saveDefaults(c: BimCase): Promise<string[]> {
  return c.app.app.evaluate(() => (globalThis as unknown as { __ftSaveDefaults?: string[] }).__ftSaveDefaults ?? []);
}

/** 書き出しを押して bim-result が exported(か失敗)になるまで待つ。 */
export async function exportAs(c: BimCase, kind: 'ifc' | 'glb'): Promise<string> {
  const before = (await c.app.testId('bim-result').count()) > 0 ? await c.app.testId('bim-result').innerText() : null;
  const calls = (await saveDefaults(c)).length;
  await openMenu(c);
  await c.app.testId(`bim-export-${kind}`).click();
  await c.app.page.waitForTimeout(1_000);
  // 前の結果の行が残っているので、保存のダイアログが呼ばれたら書き出しの終わり(exported)を、呼ばれなければ行が変わるのを待つ。
  await expect.poll(async () => {
    if ((await c.app.testId('bim-exporting').count()) > 0) return 'running';
    const kindNow = (await c.app.testId('bim-result').count()) > 0 ? await c.app.testId('bim-result').getAttribute('data-kind') : null;
    const text = (await c.app.testId('bim-result').count()) > 0 ? await c.app.testId('bim-result').innerText() : null;
    if ((await saveDefaults(c)).length > calls) return kindNow === 'exported' || kindNow === 'exportFailed' ? 'done' : 'running';
    return text !== null && text !== before ? 'done' : 'running';
  }, { timeout: 300_000, intervals: [300] }).toBe('done');
  return c.app.testId('bim-result').innerText();
}

const IFC_READ = `
import json, sys
import ifcopenshell
import ifcopenshell.validate
import ifcopenshell.util.element as ue
path = sys.argv[1]
f = ifcopenshell.open(path)
logger = ifcopenshell.validate.json_logger()
ifcopenshell.validate.validate(f, logger)
errors = [s for s in logger.statements if s.get('level', 'error') in ('error', 'ERROR')]
counts = {}
for e in f.by_type('IfcProduct'):
    counts[e.is_a()] = counts.get(e.is_a(), 0) + 1
elements = []
for e in f.by_type('IfcElement'):
    ps = ue.get_psets(e).get('SiteVantage_Member', {})
    st = ue.get_container(e)
    rep = []
    if e.Representation is not None:
        for r in e.Representation.Representations:
            rep.append([r.RepresentationType, [i.is_a() for i in r.Items]])
    elements.append({'type': e.is_a(), 'name': e.Name, 'guid': e.GlobalId, 'predefined': getattr(e, 'PredefinedType', None), 'pset': {k: v for k, v in ps.items() if k != 'id'}, 'storey': st.Name if st is not None and st.is_a('IfcBuildingStorey') else None, 'rep': rep})
voids = [[r.RelatingBuildingElement.GlobalId, r.RelatedOpeningElement.GlobalId] for r in f.by_type('IfcRelVoidsElement')]
fills = [[r.RelatingOpeningElement.GlobalId, r.RelatedBuildingElement.GlobalId] for r in f.by_type('IfcRelFillsElement')]
print(json.dumps({'schema': f.schema, 'errors': len(errors), 'errorSamples': [str(x)[:200] for x in errors[:5]], 'counts': counts, 'elements': elements, 'voids': voids, 'fills': fills}, default=str))
`;

export interface IfcInfo {
  readonly schema: string;
  readonly errors: number;
  readonly errorSamples: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
  readonly elements: readonly { type: string; name: string; guid: string; predefined: string | null; pset: Record<string, unknown>; storey: string | null; rep: [string, string[]][] }[];
  readonly voids: readonly [string, string][];
  readonly fills: readonly [string, string][];
}

/** IFC を読む(§2.11): inference/.venv の IfcOpenShell。 */
export function readIfc(path: string): IfcInfo {
  const out = execFileSync(MESH_INFERENCE_PYTHON, ['-I', '-c', IFC_READ, path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(out.trim().split('\n').at(-1)!) as IfcInfo;
}

/** ID の GlobalId(ID の UUID を IfcOpenShell の guid の compress で縮めた値)。 */
export function globalIds(ids: readonly string[]): string[] {
  const code = 'import json,sys,uuid\nimport ifcopenshell.guid as g\nprint(json.dumps([g.compress(uuid.UUID(x).hex) for x in json.loads(sys.argv[1])]))';
  return JSON.parse(execFileSync(MESH_INFERENCE_PYTHON, ['-I', '-c', code, JSON.stringify(ids)], { encoding: 'utf8' }).trim()) as string[];
}

/** GLB を読む(§2.11): JSON の塊。 */
export function readGlb(path: string): { nodes: { name?: string; mesh?: number; extras?: Record<string, unknown> }[]; meshes: { primitives: { attributes: Record<string, number>; material?: number }[] }[]; materials: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[] } {
  const b = readFileSync(path);
  const len = b.readUInt32LE(12);
  return JSON.parse(b.toString('utf8', 20, 20 + len));
}
