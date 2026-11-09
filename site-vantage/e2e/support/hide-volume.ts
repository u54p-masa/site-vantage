// スペースクリアの機能試験の共通の手順(機能試験仕様 §2.20 の手順 HR / HF / HA / HB / HD / HM・口 HO / HS / HH / HG)。
// 見本は e2e/hide-volume.spec.ts(FT-4400〜FT-4406)と e2e/hide-volume-2.spec.ts(FT-4410〜FT-4428)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Locator, expect } from '@playwright/test';
import type { HideHandleProbeValue, HideSessionProbe, HideVolumeProbe, PickProbe } from '../../src/shared/test-probe.ts';
import { DOLLHOUSE_SITE_NAME, dollhouseRoomSite } from '../fake-ivion/dollhouse-room.ts';
import { FakeIvion } from '../fake-ivion/server.ts';
import { drag, pickAt, project, type Px, type Vec3 } from '../physics-helpers.ts';
import { AppHandle } from './app.ts';
import { closeViewMenu, viewOp } from './crop.ts';
import { JA_ENV, waitStill } from './ft.ts';

export const R = 'globalThis.__siteVantageTestRenderer';
export const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);

/** 口 HO・HS・HH・HG(hideVolume() の全体)。 */
export async function hv(a: AppHandle): Promise<HideVolumeProbe> {
  const p = (await a.page.evaluate(`${R}.hideVolume()`)) as HideVolumeProbe | null;
  if (p === null) throw new Error('スペースクリアの試験の口がありません');
  return p;
}
export const session = async (a: AppHandle): Promise<HideSessionProbe | null> => (await hv(a)).session;
export async function mustSession(a: AppHandle): Promise<HideSessionProbe> {
  const s = await session(a);
  if (s === null) throw new Error('セッションがありません');
  return s;
}

/** 立ち上げ(偽 IVION にドールハウス棟を足す)。 */
export async function startDollhouse(caseId: string): Promise<{ fake: FakeIvion; app: AppHandle }> {
  const fake = await FakeIvion.start({ extraSites: [dollhouseRoomSite()] });
  const app = new AppHandle({ caseId, extraEnv: { ...JA_ENV } });
  const { rmSync } = await import('node:fs');
  rmSync(app.workDir, { recursive: true, force: true });
  await app.launch();
  return { fake, app };
}

/**
 * 視点の向きの選択肢を押す。セッションの間もいつでも押せる(機能設計 hide-volume.md §62.4.8)ので、押せなければ expect で落とす。
 */
export async function tryOrient(a: AppHandle, id: 'view-orient-top' | 'view-orient-bird', label = ''): Promise<boolean> {
  const item = await viewOp(a.page, id);
  await expect(item).toBeVisible();
  await expect(item, `向きの選択肢 ${id} が押せる(${label}、session=${(await session(a)) !== null})`).toBeEnabled();
  await item.click();
  await closeViewMenu(a.page);
  await a.waitSettled();
  await waitStill(a);
  return true;
}

/** 視点の向きを上からにして落ち着くのを待つ(押せなければ落とす)。 */
export const topView = (a: AppHandle, label = ''): Promise<boolean> => tryOrient(a, 'view-orient-top', label);
export const birdView = (a: AppHandle, label = ''): Promise<boolean> => tryOrient(a, 'view-orient-bird', label);

/** 手順 HR の後半(サイトを開いた後): 区画を開き、view-fit を押して上からの向きにする。 */
export async function afterOpen(a: AppHandle): Promise<void> {
  await a.waitSettled();
  await a.openSection('hideVolume');
  await a.testId('view-fit').click();
  await a.waitSettled();
  await topView(a);
}

/** 手順 HR(ドールハウス棟)。 */
export async function stepHR(a: AppHandle, fake: FakeIvion, site = DOLLHOUSE_SITE_NAME): Promise<void> {
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite(site);
  await afterOpen(a);
}

/** §2.1 の再起動: 閉じて同じ user-data で起こし直し、F1 を選んでサイトを開く(手順 HR の残りまで)。 */
export async function reopen(a: AppHandle, fake: FakeIvion, site = DOLLHOUSE_SITE_NAME): Promise<void> {
  await a.close();
  await a.launch();
  await a.selectInstance('inst1');
  await expect(a.testId('site-list').or(a.testId('login-start'))).toBeVisible();
  if ((await a.testId('login-start').count()) > 0) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await a.openSite(site);
  await afterOpen(a);
}

/**
 * 壁の緑・赤の画素(§2.20)。仕様の「G が R・B の 4 倍を超える」は、ドールハウス棟の緑の壁 (40, 200, 60) が B の 4 倍(240)に届かず数えられないので、
 * 緑は G が R・B の 2.5 倍を超える画素で数える(2026-11-06 の FT-4404・FT-4406 の見本と同じ)。赤は R が G・B の 4 倍を超える画素(枠線の水色 (0, 229, 255)・マゼンタはどちらにも入らない)。
 */
export async function wallColors(a: AppHandle): Promise<{ green: number; red: number }> {
  await a.waitSettled();
  await waitStill(a);
  const { image, exclude } = await a.canvasShot();
  let green = 0;
  let red = 0;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (exclude.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) continue;
      const i = (y * image.width + x) * 3;
      const [r, g, b] = [image.rgb[i]!, image.rgb[i + 1]!, image.rgb[i + 2]!];
      if (g > 80 && g > 2.5 * r && g > 2.5 * b) green++;
      else if (r > 80 && r > 4 * g && r > 4 * b) red++;
    }
  }
  return { green, red };
}

/** 手順 HF: view-fit で数え、上からへ戻す。 */
export async function stepHF<T>(a: AppHandle, count: () => Promise<T>): Promise<T> {
  await a.testId('view-fit').click();
  await a.waitSettled();
  await waitStill(a);
  const v = await count();
  await topView(a, 'HF');
  return v;
}
export const hfColors = (a: AppHandle): Promise<{ green: number; red: number }> => stepHF(a, () => wallColors(a));
export const hfAll = (a: AppHandle): Promise<{ green: number; red: number; points: number }> => stepHF(a, async () => ({ ...(await wallColors(a)), points: await a.drawnPoints() }));

/** 画面の px を canvas の左上起点からページの座標へ。 */
export async function pagePx(a: AppHandle, at: Px): Promise<Px> {
  const o = (await a.testId('view-canvas').boundingBox())!;
  return { x: o.x + at.x, y: o.y + at.y };
}

/**
 * p を画面へ写し、その px の pickAt(kind cloud)を返す。仕様の「p から 0.05 m 以内」は、上からの向きの pickAt が表示の点(間引き後)から拾うため
 * 床の 5 cm 格子より粗く 0.1〜0.15 m ずれる(common_causes[10] と同じ)ので、0.2 m 以内で見る。以後の判定は当たった点 q を基準にする。
 */
export async function pickNear(a: AppHandle, p: Vec3, label: string, tol = 0.2): Promise<{ at: Px; q: Vec3; hit: PickProbe }> {
  const at = await project(a, p);
  expect(at, `${label} の project`).not.toBeNull();
  const hit = await pickAt(a, at!);
  console.log(`${label} p=${JSON.stringify(p)} px=${JSON.stringify(at)} pick=${JSON.stringify(hit)}`);
  expect(hit?.kind, `${label} の pickAt`).toBe('cloud');
  const q: Vec3 = [hit!.point.x, hit!.point.y, hit!.point.z];
  expect(Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]), `${label} の当たりの距離`).toBeLessThanOrEqual(tol + 1e-4);
  return { at: at!, q, hit: hit! };
}

/** 手順 HA(p): 右クリックの「スペースクリアを追加」で置く。q を返す。 */
export async function stepHA(a: AppHandle, p: Vec3, label = 'HA'): Promise<Vec3> {
  const { at, q } = await pickNear(a, p, label);
  const pg = await pagePx(a, at);
  await a.page.mouse.click(pg.x, pg.y, { button: 'right' });
  await a.testId('view-menu-hide-volume').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(true);
  await a.page.waitForTimeout(300);
  return q;
}

/** 手順 HB(p): 「追加」の後に左クリックで置く。q を返す。 */
export async function stepHB(a: AppHandle, p: Vec3 | Px, label = 'HB'): Promise<Vec3> {
  await a.testId('hide-volume-add').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  let at: Px;
  let q: Vec3;
  if (Array.isArray(p)) ({ at, q } = await pickNear(a, p as Vec3, label));
  else {
    at = p as Px;
    const hit = await pickAt(a, at);
    expect(hit?.kind).toBe('cloud');
    q = [hit!.point.x, hit!.point.y, hit!.point.z];
  }
  const pg = await pagePx(a, at);
  await a.page.mouse.click(pg.x, pg.y);
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(true);
  await a.page.waitForTimeout(300);
  return q;
}

/** q の矩形(§2.20)の頂点。 */
export const qRect = (q: Vec3): [number, number][] => [
  [q[0] - 1, q[1] - 1],
  [q[0] + 1, q[1] - 1],
  [q[0] + 1, q[1] + 1],
  [q[0] - 1, q[1] + 1],
];
export const nearXY = (got: readonly (readonly number[])[], want: readonly (readonly number[])[], tol: number): boolean =>
  got.length === want.length && got.every((v, i) => Math.abs(v[0]! - want[i]![0]!) <= tol + 1e-6 && Math.abs(v[1]! - want[i]![1]!) <= tol + 1e-6);

/** q の矩形か(shape rect・頂点・底面 qz・上面 qz + 1。±0.01 m)。 */
export function isQRect(s: HideSessionProbe | null, q: Vec3, tol = 0.01): boolean {
  return s !== null && s.shape === 'rect' && nearXY(s.vertices, qRect(q), tol) && Math.abs((s.bottom ?? NaN) - q[2]) <= tol && Math.abs((s.top ?? NaN) - (q[2] + 1)) <= tol;
}

/** 矩形の中心・幅・奥行・向き θ(度)。 */
export function rectOf(v: readonly (readonly number[])[]): { cx: number; cy: number; w: number; d: number; theta: number } {
  const cx = v.reduce((s, p) => s + p[0]!, 0) / v.length;
  const cy = v.reduce((s, p) => s + p[1]!, 0) / v.length;
  const w = Math.hypot(v[1]![0]! - v[0]![0]!, v[1]![1]! - v[0]![1]!);
  const d = Math.hypot(v[2]![0]! - v[1]![0]!, v[2]![1]! - v[1]![1]!);
  const theta = (Math.atan2(v[1]![1]! - v[0]![1]!, v[1]![0]! - v[0]![0]!) * 180) / Math.PI;
  return { cx, cy, w, d, theta };
}

/** 符号付きの面積(反時計回りで正)。 */
export const signedArea = (v: readonly (readonly number[])[]): number => v.reduce((s, p, i) => { const n = v[(i + 1) % v.length]!; return s + p[0]! * n[1]! - n[0]! * p[1]!; }, 0) / 2;

/** 口 HH のハンドル。corner の index 0〜3 = (−,−)・(+,−)・(+,+)・(−,+)。 */
export type HandleRef = { kind: 'corner' | 'vertex' | 'mid' | 'height'; index?: number } | { gizmo: string };
export const CORNER = { mm: { kind: 'corner', index: 0 }, pm: { kind: 'corner', index: 1 }, pp: { kind: 'corner', index: 2 }, mp: { kind: 'corner', index: 3 } } as const satisfies Record<string, HandleRef>;
export const HEIGHT: HandleRef = { kind: 'height', index: 0 };

export async function handlePx(a: AppHandle, h: HandleRef): Promise<Px> {
  const p = await hv(a);
  if ('gizmo' in h) {
    const g = p.gizmoHandles.find((x) => x.name === h.gizmo);
    if (g === undefined) throw new Error(`ギズモのハンドル ${h.gizmo} がありません(${JSON.stringify(p.gizmoHandles.map((x) => x.name))})`);
    return { x: g.x, y: g.y };
  }
  const found = p.handles.find((x) => x.kind === h.kind && (h.index === undefined || x.index === h.index));
  if (found === undefined) throw new Error(`ハンドル ${h.kind} ${h.index} がありません(${JSON.stringify(p.handles)})`);
  return { x: found.x, y: found.y };
}

export const handlesOf = async (a: AppHandle, kind?: HideHandleProbeValue['kind']): Promise<readonly HideHandleProbeValue[]> => (await hv(a)).handles.filter((h) => kind === undefined || h.kind === kind);

/**
 * 手順 HD(h, t[, 離さずに]): h の px で押し、t の px まで 10 回に分けて動かして離す。hold なら beforeUp を呼んでから離す。
 * ギズモのハンドルは、掴む点がモデルの中心から画面でハンドルの長さだけ離れているので、§2.19 の手順 PD と同じく「目標の中心の px と今の中心の px の差」だけ動かす(center は底面の中心)。
 */
export async function stepHD(a: AppHandle, h: HandleRef, t: Vec3, o: { beforeUp?: () => Promise<void>; steps?: number } = {}): Promise<void> {
  const from = await handlePx(a, h);
  let to: Px;
  if ('gizmo' in h) {
    const s = await mustSession(a);
    const cx = s.vertices.reduce((x, p) => x + p[0], 0) / s.vertices.length;
    const cy = s.vertices.reduce((x, p) => x + p[1], 0) / s.vertices.length;
    const tp = (await project(a, t))!;
    const cp = (await project(a, [cx, cy, s.bottom!]))!;
    to = { x: from.x + (tp.x - cp.x), y: from.y + (tp.y - cp.y) };
  } else {
    const tp = await project(a, t);
    expect(tp, `HD の目標 ${JSON.stringify(t)} の project`).not.toBeNull();
    to = tp!;
  }
  console.log(`HD ${JSON.stringify(h)} ${JSON.stringify(from)} → ${JSON.stringify(to)}(目標 ${JSON.stringify(t)})`);
  await drag(a, from, to, o.steps ?? 10, o.beforeUp);
  await a.page.waitForTimeout(300);
}

/** 押して動かさずに離す(canvas の px)。 */
export async function tap(a: AppHandle, at: Px): Promise<void> {
  const pg = await pagePx(a, at);
  await a.page.mouse.move(pg.x, pg.y);
  await a.page.mouse.down();
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
}

/**
 * 手順 HM(緑の壁を囲む)。V0(vertices・bottom・top)と q と保存前の name・shape を返す。
 * 角の HD の後、セッションのまま鳥瞰にしてから高さの HD を行う。
 */
export async function stepHM(a: AppHandle): Promise<{ q: Vec3; v0: { vertices: [number, number][]; bottom: number; top: number }; name: string; shape: string | null }> {
  const q = await stepHA(a, [50.5, 64, 0], 'HM');
  await stepHD(a, CORNER.mm, [q[0] - 1, 59.5, q[2]]);
  await stepHD(a, CORNER.pp, [q[0] + 1, 68.5, q[2]]);
  await birdView(a, 'HM');
  await stepHD(a, HEIGHT, [q[0], 64, 3.5]);
  const s = await mustSession(a);
  const v0 = { vertices: s.vertices.map((v) => [v[0], v[1]] as [number, number]), bottom: s.bottom!, top: s.top! };
  console.log(`HM V0=${JSON.stringify(v0)} name=${s.name} shape=${s.shape}`);
  await op(a, 'hide-volume-save').click();
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();
  await topView(a, 'HM の後');
  return { q, v0, name: s.name, shape: s.shape };
}

/** settings.json の hideVolumes。 */
export interface SavedVolume { id: string; name: string; shape?: string; vertices: [number, number][]; bottom: number; top: number; enabled: boolean }
export function hideRows(a: AppHandle): { instanceId: string; siteId: string | number; volumes: SavedVolume[] }[] {
  try {
    const s = JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')) as { hideVolumes?: { instanceId: string; siteId: string | number; volumes: SavedVolume[] }[] };
    return s.hideVolumes ?? [];
  } catch {
    return [];
  }
}
/** F1・ドールハウス棟(ID 150)の行の立体の列(行が無ければ null)。 */
export function dollhouseVolumes(a: AppHandle, siteId = 150): SavedVolume[] | null {
  const r = hideRows(a).filter((x) => String(x.siteId) === String(siteId));
  return r.length === 0 ? null : r[0]!.volumes;
}

/** 操作パネルの宿(埋め込みか窓)の中の data-testid。 */
export function op(a: AppHandle, id: string): Locator {
  return a.page.locator('[data-testid="hide-volume-embed"], [data-testid="hide-volume-floating"]').getByTestId(id);
}

export const ariaDisabled = async (l: Locator): Promise<boolean> => (await l.getAttribute('aria-disabled')) === 'true';
/**
 * ツールチップ(§2.20): 引き金にポインタを載せて 1200 ms 待ち、document.body の sv-tooltip-bubble の文を読む(出なければ '')。
 * 読んだらポインタを (2, 2) へ外し、吹き出しが消えるのを待つ(1 つずつ読む)。
 */
export async function tooltip(l: Locator, waitMs = 1200): Promise<string> {
  const page = l.page();
  // 既にポインタが載っていると hover では pointerenter が来ないので、いったん外してから載せる。
  await page.mouse.move(2, 2);
  await page.waitForTimeout(150);
  await l.hover();
  await page.waitForTimeout(waitMs);
  const bubble = page.locator('body > sv-tooltip-bubble');
  const text = (await bubble.count()) === 0 ? '' : ((await bubble.first().textContent()) ?? '').trim();
  await page.mouse.move(2, 2);
  await expect.poll(async () => await bubble.count(), { timeout: 2_000 }).toBe(0).catch(() => undefined);
  return text;
}

/** 行の部品(n 行目の hide-volume-row の中の testid)。 */
export const rowPart = (a: AppHandle, n: number, id: string): Locator => a.testId('hide-volume-row').nth(n).getByTestId(id);
export const pressed = async (l: Locator): Promise<boolean> => (await l.getAttribute('aria-pressed')) === 'true';

/** 行の除去・形状の表示のトグルを want にする(違えば押して待つ)。 */
export async function setRowToggle(a: AppHandle, n: number, id: 'hide-volume-toggle' | 'hide-volume-outline-toggle', want: boolean): Promise<void> {
  const l = rowPart(a, n, id);
  if ((await pressed(l)) !== want) await l.click();
  await expect(l).toHaveAttribute('aria-pressed', String(want));
  await a.page.waitForTimeout(300);
}

/**
 * 判定 HW(立体を見る視点。§2.20): 箱の中心 C について、仰角 45° の見下ろし(±0.5°)、C の px が view-canvas の中央(±2 px)、C と position の距離 1 m 以上、8 隅の px が view-canvas の中。
 * before を渡すと「(向き)」も見る: C から position への水平の向きが、移る前の view の position への向きと同じ(±0.5°)。
 */
export async function judgeHW(
  a: AppHandle,
  vol: { vertices: readonly (readonly number[])[]; bottom: number; top: number },
  before?: { position: readonly number[] } | null,
): Promise<{ ok: boolean; detail: Record<string, unknown> }> {
  const xs = vol.vertices.map((p) => p[0]!);
  const ys = vol.vertices.map((p) => p[1]!);
  const min: Vec3 = [Math.min(...xs), Math.min(...ys), vol.bottom];
  const max: Vec3 = [Math.max(...xs), Math.max(...ys), vol.top];
  const C: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const v = (await viewOf(a))!;
  const box = (await a.testId('view-canvas').boundingBox())!;
  const cp = await project(a, C);
  const corners: (Px | null)[] = [];
  for (const z of [min[2], max[2]]) for (const [x, y] of [[min[0], min[1]], [max[0], min[1]], [max[0], max[1]], [min[0], max[1]]] as const) corners.push(await project(a, [x, y, z]));
  const dist = Math.hypot(v.position[0] - C[0], v.position[1] - C[1], v.position[2] - C[2]);
  const elev = (Math.atan2(v.position[2] - C[2], Math.hypot(v.position[0] - C[0], v.position[1] - C[1])) * 180) / Math.PI;
  const az = (p: readonly number[]): number => (Math.atan2(p[1]! - C[1], p[0]! - C[0]) * 180) / Math.PI;
  const dAz = before == null ? null : ((((az(v.position) - az(before.position)) % 360) + 540) % 360) - 180;
  const checks = {
    pitch: Math.abs(Math.abs(v.pitch) - 45) <= 0.5 && v.pitch < 0,
    elev: Math.abs(elev - 45) <= 0.5,
    center: cp !== null && Math.abs(cp.x - box.width / 2) <= 2 && Math.abs(cp.y - box.height / 2) <= 2,
    dist: dist >= 1 - 1e-6,
    corners: corners.every((c) => c !== null && c.x >= 0 && c.y >= 0 && c.x <= box.width && c.y <= box.height),
    azimuth: dAz === null || Math.abs(dAz) <= 0.5,
  };
  return { ok: Object.values(checks).every(Boolean), detail: { checks, view: v, C, cp, size: [box.width, box.height], dist, elev, dAz, corners } };
}

/** 移動・回転の刻みの欄を変える。 */
export async function setStep(a: AppHandle, id: 'hide-volume-move-step' | 'hide-volume-rotate-step', v: number): Promise<void> {
  const l = op(a, id);
  await l.fill(String(v));
  await l.dispatchEvent('change');
  await a.page.waitForTimeout(200);
}

export async function pressN(a: AppHandle, id: string, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await op(a, id).click();
    await a.page.waitForTimeout(150);
  }
}

/** モードを選ぶ。 */
export async function mode(a: AppHandle, m: 'move' | 'rotate' | 'relocate' | 'shape' | 'attributes'): Promise<void> {
  const b = op(a, `hide-volume-mode-${m}`);
  if ((await b.count()) === 0 || !(await b.isVisible())) await op(a, 'hide-volume-mode-expand').click();
  await b.click();
  await expect.poll(async () => (await session(a))?.mode ?? null, { timeout: 10_000 }).toBe(m);
  await a.page.waitForTimeout(300);
}

/** Ctrl + 左クリック(canvas の px)。 */
export async function ctrlClick(a: AppHandle, at: Px): Promise<void> {
  const pg = await pagePx(a, at);
  await a.page.keyboard.down('Control');
  await a.page.mouse.click(pg.x, pg.y);
  await a.page.keyboard.up('Control');
  await a.page.waitForTimeout(500);
}

/** 中心(底面の中心)の世界の座標。 */
export async function centerOf(a: AppHandle): Promise<Vec3> {
  const s = await mustSession(a);
  return [s.vertices.reduce((x, p) => x + p[0], 0) / s.vertices.length, s.vertices.reduce((x, p) => x + p[1], 0) / s.vertices.length, s.bottom!];
}

/**
 * 回転の輪(rz)を掴み、中心のまわりに上から見て反時計回りに deg 度分の弧に沿って steps 回に分けて動かす。
 * 弧は、掴む点の水平面 z = 底面 の上の中心からのずれを世界の座標で deg 回した点を画面へ写して求める(視点の向きに依らない)。
 */
export async function dragRingZ(a: AppHandle, deg: number, o: { steps?: number; beforeUp?: () => Promise<void> } = {}): Promise<void> {
  const c = await centerOf(a);
  const g = await handlePx(a, { gizmo: 'rz' });
  const cs = (await project(a, c))!;
  const xs = (await project(a, [c[0] + 1, c[1], c[2]]))!;
  const ys = (await project(a, [c[0], c[1] + 1, c[2]]))!;
  const ex = { x: xs.x - cs.x, y: xs.y - cs.y };
  const ey = { x: ys.x - cs.x, y: ys.y - cs.y };
  const det = ex.x * ey.y - ey.x * ex.y;
  const dx = g.x - cs.x;
  const dy = g.y - cs.y;
  const u = (dx * ey.y - ey.x * dy) / det;
  const v = (ex.x * dy - dx * ex.y) / det;
  const at = (phi: number): Px => {
    const r = (phi * Math.PI) / 180;
    const uu = u * Math.cos(r) - v * Math.sin(r);
    const vv = u * Math.sin(r) + v * Math.cos(r);
    return { x: cs.x + ex.x * uu + ey.x * vv, y: cs.y + ex.y * uu + ey.y * vv };
  };
  const steps = o.steps ?? 20;
  const pg = await pagePx(a, g);
  await a.page.mouse.move(pg.x, pg.y);
  await a.page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const p = await pagePx(a, at((deg * i) / steps));
    await a.page.mouse.move(p.x, p.y);
    await a.page.waitForTimeout(30);
  }
  if (o.beforeUp !== undefined) await o.beforeUp();
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
}

/** 口 D の view。 */
export const viewOf = async (a: AppHandle): Promise<{ position: readonly [number, number, number]; yaw: number; pitch: number } | null> =>
  ((await a.page.evaluate(`${R}.dollhouse()`)) as { view: { position: [number, number, number]; yaw: number; pitch: number } | null } | null)?.view ?? null;

/** 行の頂点の数(2 行目の「{count} 頂点」)。 */
export async function rowVertexCount(row: Locator): Promise<number | null> {
  const m = /(\d+)\s*(頂点|vertices)/.exec(await row.innerText());
  return m === null ? null : Number(m[1]);
}
