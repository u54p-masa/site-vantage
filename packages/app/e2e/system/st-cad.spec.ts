// 総合試験 ST-418(受入)・ST-420(セキュリティ)・ST-419(性能の参考値。環境 F)— CAD 変換の部品(test-system/cad-convert.yml、共通の定義 test-system.md §2.12)。
// アプリは試験の口付きの dist を作業フォルダ(SV_ST_WORK、既定は OS の一時フォルダの site-vantage-st。ワークスペースの外)の _app へ写したもの(機能試験の実行者と dist・tools/uv を共有しないため)を起こす。
// ホーム H は作業フォルダの下に作り、HOME=H・XDG_DATA_HOME / XDG_CACHE_HOME / LOCALAPPDATA を外して起こす(C = H/.local/share/SiteVantage/cad)。
// 見本は作業フォルダの cad-samples/(M-S・M-I・M-B・M-M。試験側の OCP で作ったもの)。観測は temp/site-vantage-st-results/<ID>.json。
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Locator, _electron as electron, expect, test } from '@playwright/test';
import type { CadConvertProbe, Model3dProbe, PickProbe } from '../../src/shared/test-probe.ts';
import { RENDERER_MODEL3D_EXPRESSION } from '../../src/shared/test-probe.ts';
import { type FakeIvion } from '../fake-ivion/server.ts';
import { AppHandle, REPO_ROOT, WAIT_MS } from '../support/app.ts';
import { type Image, decodePng } from '../support/pixels.ts';
import { observe, prepA, startFake } from './st-support.ts';
import { RecordingProxy } from './st-proxy.ts';

// 作業フォルダ(導入先 C・ホーム H・_app の写し・見本)はワークスペースの外に置く(ワークスペースの中に Python の環境を作ると VS Code の索引が走って機械が固まった。2026-11-07)。
const ST = process.env['SV_ST_WORK'] ?? join(tmpdir(), 'site-vantage-st');
const APP = join(ST, '_app');
const SAMPLES = join(ST, 'cad-samples');
// electron は workspace の直下の node_modules へ巻き上げられるので、置き場を決め打ちにせず解決して得る(electron の既定の export は実行ファイルのパス)。
const ELECTRON = createRequire(import.meta.url)('electron') as string;
const CHROMIUM_ARGS = ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage', '--no-sandbox', '--lang=ja'];
const UV = join(APP, 'tools', 'uv', 'linux', 'uv');
const UV_AWAY = join(ST, '_uv-away');

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const list = (d: string): string[] => (existsSync(d) ? readdirSync(d).sort() : []);
function tree(d: string, prefix = ''): string[] {
  if (!existsSync(d)) return [];
  const out: string[] = [];
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
    out.push(rel);
    if (e.isDirectory()) out.push(...tree(join(d, e.name), rel));
  }
  return out.sort();
}
function dirSize(d: string): number {
  let n = 0;
  const walk = (x: string): void => {
    for (const e of readdirSync(x, { withFileTypes: true })) {
      const f = join(x, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.isFile()) n += statSync(f).size;
    }
  };
  if (existsSync(d)) walk(d);
  return n;
}
const loadavg = (): string => readFileSync('/proc/loadavg', 'utf8').trim();

/** _app を起こす AppHandle(env は自分で組む: HOME=H、XDG_* と LOCALAPPDATA を外す)。 */
class StApp extends AppHandle {
  readonly env: Record<string, string>;
  constructor(caseId: string, H: string, extra: Record<string, string>) {
    super({ caseId, suite: 'st' });
    // 足場の既定(temp/site-vantage-st/<ID>)でなく作業フォルダの下に userData を置く。
    Object.assign(this as unknown as Record<string, string>, { workDir: join(ST, caseId), userData: join(ST, caseId, 'userData') });
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined || k === 'ELECTRON_RUN_AS_NODE' || k.startsWith('SV_E2E_') || k.startsWith('RVC_TEST_PASSWORD') || k === 'SITE_VANTAGE_DEVTOOLS') continue;
      if (k === 'XDG_DATA_HOME' || k === 'XDG_CACHE_HOME' || k === 'XDG_CONFIG_HOME' || k === 'LOCALAPPDATA') continue;
      env[k] = v;
    }
    Object.assign(env, { HOME: H, LANGUAGE: 'ja_JP:ja', LANG: 'ja_JP.UTF-8', LC_ALL: 'ja_JP.UTF-8', SITE_VANTAGE_TEST_HOOKS: '1', SITE_VANTAGE_TEST_USER_DATA: this.userData, SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP: '1', SITE_VANTAGE_TEST_CENTER_LAYOUT: 'legacy' }, extra);
    this.env = env;
  }
  override async launch(): Promise<void> {
    mkdirSync(this.userData, { recursive: true });
    const self = this as unknown as { app: ElectronApplication; page: AppHandle['page'] };
    self.app = await electron.launch({ executablePath: ELECTRON, args: [APP, ...CHROMIUM_ARGS], cwd: APP, env: this.env, timeout: WAIT_MS });
    const child = this.app.process();
    child.stdout?.on('data', (d: Buffer) => this.processOutput.push(d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => this.processOutput.push(d.toString('utf8')));
    self.page = await this.app.firstWindow({ timeout: WAIT_MS });
    this.page.on('console', (m) => this.consoleLines.push(m.text()));
    this.page.on('pageerror', (e) => this.consoleLines.push(String(e)));
    this.page.setDefaultTimeout(WAIT_MS);
    await this.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1600, 1000));
    await this.page.waitForFunction(() => window.innerWidth === 1600 && window.innerHeight === 1000);
    await this.testId('left-toolbar').waitFor();
  }
  kill(): void {
    this.app.process().kill('SIGKILL');
  }
}

// ---- 子プロセスの控え(§2.12: /proc を 100 ms ごとに読み、sv_cad を含むもの) ----
interface ChildSeen {
  pid: number;
  ppid: number;
  cmd: string;
  env: string[];
  hwmKb: number;
}
class ChildWatch {
  readonly seen = new Map<number, ChildSeen>();
  maxConcurrentConvert = 0;
  #timer: NodeJS.Timeout | null = null;
  start(): void {
    this.#timer = setInterval(() => this.tick(), 100);
  }
  tick(): void {
    let convert = 0;
    for (const n of readdirSync('/proc')) {
      if (!/^\d+$/.test(n)) continue;
      try {
        const cmd = readFileSync(`/proc/${n}/cmdline`, 'utf8').split('\0').filter((x) => x !== '').join(' ');
        if (!cmd.includes('sv_cad')) continue;
        const pid = Number(n);
        if (cmd.includes('sv_cad convert')) convert++;
        const status = readFileSync(`/proc/${n}/status`, 'utf8');
        const hwm = Number(/VmHWM:\s+(\d+)/.exec(status)?.[1] ?? 0);
        const prev = this.seen.get(pid);
        if (prev !== undefined) {
          prev.hwmKb = Math.max(prev.hwmKb, hwm);
          continue;
        }
        const st = readFileSync(`/proc/${n}/stat`, 'utf8');
        const ppid = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1]);
        const env = readFileSync(`/proc/${n}/environ`, 'utf8').split('\0').filter((x) => x !== '');
        this.seen.set(pid, { pid, ppid, cmd, env, hwmKb: hwm });
      } catch {
        // 終わった
      }
    }
    this.maxConcurrentConvert = Math.max(this.maxConcurrentConvert, convert);
  }
  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }
  alive(): string[] {
    const out: string[] = [];
    for (const s of this.seen.values()) {
      try {
        if (readFileSync(`/proc/${s.pid}/cmdline`, 'utf8').includes('sv_cad')) out.push(`${s.pid} ${s.cmd.slice(0, 120)}`);
      } catch {
        /* 終わっている */
      }
    }
    return out;
  }
  summary(marks: readonly string[]): { n: number; envNames: string[]; leaked: string[]; cmds: string[]; maxConcurrentConvert: number; maxHwmMb: number } {
    const names = new Set<string>();
    const leaked = new Set<string>();
    const cmds: string[] = [];
    let hwm = 0;
    for (const s of this.seen.values()) {
      for (const e of s.env) {
        names.add(e.split('=')[0]!);
        for (const m of marks) if (e.includes(m)) leaked.add(`${e.split('=')[0]}~${m}`);
      }
      cmds.push(s.cmd);
      hwm = Math.max(hwm, s.hwmKb);
    }
    return { n: this.seen.size, envNames: [...names].sort(), leaked: [...leaked].sort(), cmds, maxConcurrentConvert: this.maxConcurrentConvert, maxHwmMb: Math.round(hwm / 1024) };
  }
}

// ---- 画面の手順 ----
async function cc(a: AppHandle): Promise<CadConvertProbe | null> {
  return (await a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { cadConvert(): Promise<unknown> } }).__siteVantageTest.cadConvert())) as CadConvertProbe | null;
}
async function ipcCount(a: AppHandle, channel: string): Promise<number> {
  const log = (await a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { ipcLog(): { direction: string; channel: string }[] } }).__siteVantageTest.ipcLog())) as { direction: string; channel: string }[];
  return log.filter((e) => e.channel === channel && e.direction === 'toMain').length;
}
async function m3d(a: AppHandle): Promise<Model3dProbe> {
  const p = (await a.page.evaluate(RENDERER_MODEL3D_EXPRESSION)) as Model3dProbe | null;
  if (p === null) throw new Error('3D モデルの試験の口がありません');
  return p;
}
const rowOf = (a: AppHandle, id: string): Locator => a.page.locator(`[data-testid="model3d-row"][data-id="${id}"]`);

async function openCad(a: AppHandle): Promise<void> {
  await a.openSection('models');
  await a.testId('model3d-settings-open').click();
  await a.testId('model3d-settings-cad').click();
  await a.testId('cad-convert-dialog').waitFor();
}
async function closeCad(a: AppHandle): Promise<void> {
  if ((await a.testId('cad-convert-dialog').count()) === 0) return;
  await a.testId('cad-convert-close').click();
  await expect(a.testId('cad-convert-dialog')).toHaveCount(0);
}
async function dialogRead(a: AppHandle): Promise<{ status: string; text: string; buttons: string[]; failure: string | null; bg: string; color: string }> {
  const d = a.testId('cad-convert-dialog');
  const status = (await a.testId('cad-convert-status').innerText()).trim();
  const text = (await d.innerText()).replace(/\s+/g, ' ').trim();
  const buttons = (await d.locator('.btn-row > button').allInnerTexts()).map((t) => t.trim());
  const failure = (await a.testId('cad-convert-failure').count()) > 0 ? (await a.testId('cad-convert-failure').innerText()).trim() : null;
  const { bg, color } = await d.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }));
  return { status, text, buttons, failure, bg, color };
}
/** 設定の小さな窓の「CAD 変換の部品」の項の文。 */
async function settingsItem(a: AppHandle): Promise<string> {
  await a.openSection('models');
  await a.testId('model3d-settings-open').click();
  await a.testId('model3d-settings-cad').waitFor();
  const t = (await a.testId('model3d-settings-cad').locator('xpath=..').innerText()).replace(/\s+/g, ' ').trim();
  await a.page.keyboard.press('Escape');
  await sleep(300);
  if ((await a.testId('model3d-settings-cad').count()) > 0) await a.testId('model3d-settings-open').click().catch(() => undefined);
  return t;
}
async function inferenceState(a: AppHandle): Promise<string> {
  await a.openSection('aiLabel');
  await a.testId('inference-open').click();
  await a.testId('inference-dialog').waitFor();
  const s = (await a.testId('inference-state').innerText()).trim();
  await a.testId('inference-close').click();
  return s;
}
async function openSA(a: AppHandle): Promise<void> {
  await a.openSite('S-A');
  await a.waitSettled();
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
}
async function cloudPixel(a: AppHandle): Promise<{ x: number; y: number }> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  for (const [gx, gy] of [[5, 5], [4, 5], [6, 5], [5, 4], [5, 6], [4, 4], [6, 6], [3, 5], [7, 5], [5, 3], [5, 7], [3, 3], [7, 7], [3, 7], [7, 3]] as const) {
    const x = Math.round((box.width * gx) / 10);
    const y = Math.round((box.height * gy) / 10);
    const hit = (await a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [x, y])) as PickProbe | null;
    if (hit?.kind === 'cloud') return { x, y };
  }
  throw new Error('点群に当たる位置が見つかりません');
}
/** 見本を新しい名前で選び、配置ダイアログまで。 */
async function choose(a: AppHandle, sample: string, name: string, at?: { x: number; y: number }): Promise<{ x: number; y: number }> {
  await a.openSection('models');
  const box = (await a.testId('view-canvas').boundingBox())!;
  let p = at ?? (await cloudPixel(a));
  await a.page.mouse.click(box.x + p.x, box.y + p.y, { button: 'right' });
  await a.page.locator('[role="menu"][data-testid="view-menu"]').waitFor();
  if (await a.testId('view-menu-load').isDisabled()) {
    await a.page.keyboard.press('Escape');
    p = await cloudPixel(a);
    await a.page.mouse.click(box.x + p.x, box.y + p.y, { button: 'right' });
    await a.page.locator('[role="menu"][data-testid="view-menu"]').waitFor();
  }
  const chooser = a.page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
  await a.testId('view-menu-load').click();
  const c = await chooser;
  const payload = { name, mimeType: 'application/octet-stream', buffer: readFileSync(join(SAMPLES, sample)) };
  if (c !== null) await c.setFiles(payload);
  else await a.testId('view-model-file').setInputFiles(payload);
  await a.testId('place-dialog').waitFor();
  return p;
}
async function place(a: AppHandle, sample: string, name: string, at?: { x: number; y: number }, timeout = 900_000): Promise<{ row: Model3dProbe['rows'][number]; at: { x: number; y: number }; ms: number }> {
  const t0 = Date.now();
  const p = await choose(a, sample, name, at);
  await expect(a.testId('place-validation')).toContainText(/成功|succeeded/, { timeout });
  const validMs = Date.now() - t0;
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  const title = name.replace(/\.[^.]+$/, '');
  await expect.poll(async () => (await m3d(a)).rows.find((r) => r.title === title)?.loadState, { timeout }).toBe('loaded');
  return { row: (await m3d(a)).rows.find((r) => r.title === title)!, at: p, ms: validMs };
}
async function attrCad(a: AppHandle, id: string): Promise<string | null> {
  await a.openSection('models');
  await rowOf(a, id).getByTestId('model3d-row-edit').click();
  await a.testId('place-dialog').waitFor();
  await sleep(500);
  const t = (await a.testId('attr-cad-convert').count()) > 0 ? (await a.testId('attr-cad-convert').innerText()).trim() : null;
  await a.testId('place-cancel').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  return t;
}
async function setVisible(a: AppHandle, id: string, on: boolean): Promise<void> {
  await a.openSection('models');
  const r = (await m3d(a)).rows.find((x) => x.id === id)!;
  if (r.visible !== on) await rowOf(a, id).getByTestId('model3d-row-visible').click();
  await expect.poll(async () => (await m3d(a)).rows.find((x) => x.id === id)!.visible).toBe(on);
  if (on) await expect.poll(async () => (await m3d(a)).rows.find((x) => x.id === id)!.loadState, { timeout: 900_000 }).toBe('loaded');
  await sleep(2000);
}
function findJson(userData: string, base: string): string[] {
  const hits: string[] = [];
  const walk = (d: string): void => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name === `${base}.json`) hits.push(f);
    }
  };
  walk(join(userData, 'model3d'));
  return hits;
}
/** 変換結果の部品の名前と色。 */
function partsOf(userData: string, base: string): { names: string[]; colors: string[]; keys: string[] } | null {
  const f = findJson(userData, base)[0];
  if (f === undefined) return null;
  const j = JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
  const names: string[] = [];
  const colors: string[] = [];
  const walk = (n: unknown, depth: number): void => {
    if (n === null || typeof n !== 'object' || depth > 12) return;
    if (Array.isArray(n)) {
      if (n.length > 0 && n.every((x) => typeof x === 'number')) return;
      for (const v of n.slice(0, 200)) walk(v, depth + 1);
      return;
    }
    const o = n as Record<string, unknown>;
    if (typeof o['name'] === 'string') names.push(o['name']);
    if (Array.isArray(o['color'])) colors.push((o['color'] as number[]).map((x) => Math.round(Number(x) * 100) / 100).join(','));
    for (const [k, v] of Object.entries(o)) if (typeof v === 'object' && !['attributes', 'index', 'position', 'normal'].includes(k)) walk(v, depth + 1);
  };
  walk(j, 0);
  return { names, colors, keys: Object.keys(j) };
}
/** 基準の画(モデルを隠したもの)と比べて変わった画素を、主な色で数える。 */
function modelColors(base: Image, img: Image): { red: number; green: number; blue: number; other: number } {
  const out = { red: 0, green: 0, blue: 0, other: 0 };
  for (let i = 0; i < img.rgb.length; i += 3) {
    const r = img.rgb[i]!;
    const g = img.rgb[i + 1]!;
    const b = img.rgb[i + 2]!;
    if (Math.abs(r - base.rgb[i]!) + Math.abs(g - base.rgb[i + 1]!) + Math.abs(b - base.rgb[i + 2]!) < 30) continue;
    if (r > g + 30 && r > b + 30) out.red++;
    else if (g > r + 30 && g > b + 30) out.green++;
    else if (b > r + 30 && b > g + 30) out.blue++;
    else out.other++;
  }
  return out;
}
async function canvasImage(a: AppHandle): Promise<Image> {
  return decodePng(await a.testId('view-canvas').screenshot());
}
async function watchBadge(a: AppHandle): Promise<void> {
  await a.page.evaluate(() => {
    const g = globalThis as unknown as { __stBadge?: string[]; __stBadgeObs?: MutationObserver };
    g.__stBadge = [];
    g.__stBadgeObs?.disconnect();
    const take = (): void => {
      const el = document.querySelector('[data-testid="cad-convert-badge"]');
      if (el === null) return;
      const t = `${el.getAttribute('data-phase')}|${(el as HTMLElement).innerText.replace(/\s+/g, ' ').trim()}`;
      if (g.__stBadge!.at(-1) !== t) g.__stBadge!.push(t);
    };
    g.__stBadgeObs = new MutationObserver(take);
    g.__stBadgeObs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    take();
  });
}
const badgeLog = (a: AppHandle): Promise<string[]> => a.page.evaluate(() => (globalThis as unknown as { __stBadge?: string[] }).__stBadge ?? []);

async function frameStart(a: AppHandle): Promise<void> {
  await a.page.evaluate(() => {
    const g = globalThis as unknown as { __stFrames?: number[]; __stFrameOn?: boolean };
    g.__stFrames = [];
    g.__stFrameOn = true;
    let last = performance.now();
    const f = (t: number): void => {
      g.__stFrames!.push(t - last);
      last = t;
      if (g.__stFrameOn === true) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
}
async function frameStop(a: AppHandle): Promise<{ frames: number; meanFps: number; maxGapMs: number }> {
  return a.page.evaluate(() => {
    const g = globalThis as unknown as { __stFrames?: number[]; __stFrameOn?: boolean };
    g.__stFrameOn = false;
    const xs = (g.__stFrames ?? []).slice(1);
    const total = xs.reduce((s, x) => s + x, 0);
    return { frames: xs.length, meanFps: total === 0 ? 0 : Math.round((xs.length / total) * 1000 * 10) / 10, maxGapMs: Math.round(Math.max(0, ...xs)) };
  });
}
/** 視点を回し続ける(canvas の上のマウスのドラッグ)。 */
async function orbit(a: AppHandle, ms: number, until?: () => Promise<boolean>): Promise<number> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const t0 = Date.now();
  let moves = 0;
  // 左右に交互に回し、偶数回で終えて元の向きの近くへ戻す(後の配置で点群に当たる位置を残すため)。
  let k = 0;
  const one = async (): Promise<void> => {
    const dir = k % 2 === 0 ? 1 : -1;
    await a.page.mouse.move(cx - 100 * dir, cy);
    await a.page.mouse.down();
    for (let i = 0; i <= 10; i++) {
      await a.page.mouse.move(cx - 100 * dir + i * 20 * dir, cy);
      moves++;
    }
    await a.page.mouse.up();
    k++;
  };
  while (Date.now() - t0 < ms) {
    await one();
    if (until !== undefined && (await until())) break;
  }
  if (k % 2 === 1) await one();
  return moves;
}
async function camera(a: AppHandle): Promise<string> {
  return a.page.evaluate(() => {
    const t = (globalThis as unknown as { __siteVantageTestRenderer: { project(p: { x: number; y: number; z: number }): { x: number; y: number } | null } }).__siteVantageTestRenderer;
    return JSON.stringify(t.project({ x: 0, y: 0, z: 0 }));
  });
}

async function runJob(a: AppHandle, button: 'cad-convert-install' | 'cad-convert-update', timeoutMs: number, opts: { cancelAt?: string; whileBusy?: () => Promise<void>; onStage?: (s: string) => boolean } = {}): Promise<{ stages: string[]; checks: string[]; ms: number; failure: string | null; cancelled: boolean; aborted: boolean }> {
  await a.page.evaluate(() => {
    const g = globalThis as unknown as { __stCad?: { t0: number; stages: string[]; checks: string[] }; __stCadObs?: MutationObserver };
    g.__stCadObs?.disconnect();
    const rec = { t0: Date.now(), stages: [] as string[], checks: [] as string[] };
    g.__stCad = rec;
    const take = (): void => {
      const p = document.querySelector('[data-testid="cad-convert-progress"]') as HTMLElement | null;
      if (p !== null) {
        const line = p.innerText.trim().split('\n')[0]!.trim();
        if (rec.stages.at(-1)?.replace(/^\+\d+ms /, '') !== line) rec.stages.push(`+${Date.now() - rec.t0}ms ${line}`);
      }
      const c = document.querySelector('[data-testid="cad-convert-checks"]');
      if (c !== null) {
        const rows = [...c.querySelectorAll('li')].map((e) => `${e.getAttribute('data-ok')}|${(e as HTMLElement).innerText.trim()}`);
        if (rows.length > 0) rec.checks = rows;
      }
    };
    g.__stCadObs = new MutationObserver(take);
    g.__stCadObs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  const read = (): Promise<{ stages: string[]; checks: string[] }> => a.page.evaluate(() => (globalThis as unknown as { __stCad: { stages: string[]; checks: string[] } }).__stCad);
  const t0 = Date.now();
  await a.testId(button).click();
  let cancelled = false;
  let quiet = 0;
  const deadline = Date.now() + timeoutMs;
  let whileBusyDone = false;
  for (;;) {
    const busy = (await a.testId('cad-convert-progress').count()) + (await a.testId('cad-convert-cancel').count());
    const r = await read();
    if (opts.cancelAt !== undefined && !cancelled && r.stages.some((x) => x.includes(opts.cancelAt!)) && (await a.testId('cad-convert-cancel').count()) > 0) {
      await a.testId('cad-convert-cancel').click();
      cancelled = true;
    }
    if (opts.onStage !== undefined && r.stages.length > 0 && opts.onStage(r.stages.at(-1)!)) return { stages: r.stages, checks: r.checks, ms: Date.now() - t0, failure: null, cancelled, aborted: true };
    if (opts.whileBusy !== undefined && !whileBusyDone && busy > 0) {
      whileBusyDone = true;
      await opts.whileBusy();
      continue;
    }
    quiet = busy === 0 ? quiet + 1 : 0;
    if (quiet >= 5 && (r.stages.length > 0 || r.checks.length > 0 || Date.now() - t0 > 10_000)) break;
    if (Date.now() > deadline) break;
    await sleep(200);
  }
  const r = await read();
  const failure = (await a.testId('cad-convert-failure').count()) > 0 ? (await a.testId('cad-convert-failure').innerText()).trim() : null;
  return { stages: r.stages, checks: r.checks, ms: Date.now() - t0, failure, cancelled, aborted: false };
}

function pyvenvHome(C: string, ver: string): string {
  const f = join(C, 'versions', ver, '.venv', 'pyvenv.cfg');
  return existsSync(f) ? (readFileSync(f, 'utf8').split('\n').find((l) => l.startsWith('home')) ?? '') : '(無し)';
}
function installVersion(C: string): string {
  try {
    const j = JSON.parse(readFileSync(join(C, 'install.json'), 'utf8')) as { current?: { version?: string } };
    return j.current?.version ?? '';
  } catch {
    return '';
  }
}

interface Env {
  readonly dir: string;
  readonly H: string;
  readonly C: string;
  readonly P: string;
  readonly Q: string;
  readonly R: string;
}
function envOf(caseId: string): Env {
  const dir = join(ST, caseId);
  rmSync(dir, { recursive: true, force: true });
  const H = join(dir, 'H');
  mkdirSync(H, { recursive: true });
  return { dir, H, C: join(H, '.local/share/SiteVantage/cad'), P: join(H, '.local/share/uv/python'), Q: join(H, '.cache/uv'), R: join(H, '.local/share/SiteVantage/inference') };
}

let fake: FakeIvion | null = null;
let proxy: RecordingProxy | null = null;
let app: StApp | null = null;
let watch: ChildWatch | null = null;

test.afterEach(async () => {
  watch?.stop();
  watch = null;
  if (app !== null) await app.close().catch(() => undefined);
  app = null;
  await fake?.stop();
  fake = null;
  await proxy?.stop();
  proxy = null;
  if (!existsSync(UV) && existsSync(join(UV_AWAY, 'uv'))) renameSync(join(UV_AWAY, 'uv'), UV);
});

async function boot(caseId: string, e: Env, extra: Record<string, string> = {}): Promise<StApp> {
  const a = new StApp(caseId, e.H, { HTTPS_PROXY: proxy!.url, HTTP_PROXY: proxy!.url, https_proxy: proxy!.url, http_proxy: proxy!.url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', ...extra });
  await a.launch();
  return a;
}
async function reopen(a: StApp): Promise<void> {
  // 起こし直しではトークンが残らない(用意 A のトークンの注入は保存しない)ので、入れ直してから接続する。
  const t = fake!.issueTokens('iv');
  await a.setTokens(fake!.url('iv'), { accessToken: t.accessToken, refreshToken: t.refreshToken });
  await a.selectInstance('inst');
  await a.testId('site-list').waitFor();
  await openSA(a);
}
async function relaunch(a: StApp): Promise<void> {
  await a.close();
  await a.launch();
  await reopen(a);
}
async function hideAll(a: AppHandle): Promise<void> {
  for (const r of (await m3d(a)).rows) if (r.visible) await setVisible(a, r.id, false);
}

test('ST-418 CAD 変換の部品の導入・ネイティブの変換・落ちたときの wasm・取り除き', async () => {
  test.setTimeout(180 * 60_000);
  const e = envOf('ST-418');
  const obs: Record<string, unknown> = {};
  const save = (k: string, v: unknown): void => {
    obs[k] = v;
    console.log(`ST-418 ${k}=${JSON.stringify(v)}`);
    observe('ST-418', obs);
  };
  fake = await startFake();
  proxy = await RecordingProxy.start();
  watch = new ChildWatch();
  watch.start();
  app = await boot('ST-418', e);
  const a = app;
  await prepA(a, fake);
  save('renderer', await a.webglRenderer().catch((x) => String(x)));
  save('load.start', loadavg());
  await openSA(a);

  // 1
  save('s1.C', existsSync(e.C));
  await openCad(a);
  const d1ja = await dialogRead(a);
  await closeCad(a);
  await a.setLanguage('en');
  await a.setTheme('dark');
  await openCad(a);
  const d1en = await dialogRead(a);
  await a.shot('s1-en-dark');
  await closeCad(a);
  await a.setLanguage('ja');
  await a.setTheme('light');
  save('s1.dialog', { ja: d1ja, en: d1en });
  await watchBadge(a);
  const s1 = await place(a, 'M-S.step', 's1.step');
  const s1attr = await attrCad(a, s1.row.id);
  save('s1.place', { ms: s1.ms, at: s1.at, attr: s1attr, cc: await cc(a), badges: await badgeLog(a), parts: partsOf(a.userData, 's1'), C: existsSync(e.C), ipc: await ipcCount(a, 'cad:convert') });
  await a.shot('s1-wasm');

  // 2: 同梱の uv を退かして(写しの _app の中だけ)起こし直す。PATH には元から uv が無い。
  const whichUv = execFileSync('bash', ['-c', 'command -v uv || true'], { encoding: 'utf8', env: a.env }).trim();
  mkdirSync(UV_AWAY, { recursive: true });
  await a.close();
  renameSync(UV, join(UV_AWAY, 'uv'));
  await a.launch();
  await reopen(a);
  await openCad(a);
  const r2 = await runJob(a, 'cad-convert-install', 120_000);
  const d2 = await dialogRead(a);
  save('s2', { whichUvOnPath: whichUv, job: r2, dialog: d2.status, failure: d2.failure, text: d2.text, versions: existsSync(join(e.C, 'versions')), C: list(e.C) });
  await a.shot('s2-no-uv');
  await closeCad(a);
  await a.close();
  renameSync(join(UV_AWAY, 'uv'), UV);
  await a.launch();
  await reopen(a);

  // 3: 導入を押し、進み具合が出たら中止する。
  await openCad(a);
  const r3 = await runJob(a, 'cad-convert-install', 900_000, { cancelAt: '環境' });
  await expect.poll(async () => a.testId('cad-convert-progress').count(), { timeout: 300_000 }).toBe(0);
  await sleep(1500);
  const d3 = await dialogRead(a);
  save('s3', { job: r3, dialog: d3.status, failure: d3.failure, versions: list(join(e.C, 'versions')), C: list(e.C), alive: watch.alive() });
  await closeCad(a);

  // 4: もう一度導入を押し、終わるまで視点を回し続ける。
  const inf0 = await inferenceState(a);
  proxy.reset();
  await openCad(a);
  const selectors = await a.testId('cad-convert-dialog').locator('input, select, textarea').count();
  const cam0 = await camera(a);
  let orbitStats: unknown = null;
  const t4 = Date.now();
  // 導入を押し、進み具合を確かめてからダイアログを閉じ(モーダルの外を押すと閉じるため)、終わるまで視点を回し続ける。
  // その間、設定の小さな窓の項の文(進み具合)を 1 回読む。ジョブの終わりは cadStatus の job で見る。
  const jobOf = async (): Promise<unknown> => a.page.evaluate(async () => ((await (window as unknown as { siteVantage: { cadStatus(): Promise<{ value?: { job: unknown } }> } }).siteVantage.cadStatus()).value?.job ?? null));
  await a.testId('cad-convert-install').click();
  await a.testId('cad-convert-progress').waitFor({ timeout: 60_000 });
  const progressInDialog = (await a.testId('cad-convert-progress').innerText()).trim();
  await closeCad(a);
  const itemDuring = await settingsItem(a).catch((x) => String(x));
  await frameStart(a);
  let polls = 0;
  let jobsSeen: string[] = [];
  const moves = await orbit(a, 1_500_000, async () => {
    polls++;
    const j = JSON.stringify(await jobOf());
    if (jobsSeen.at(-1) !== j) jobsSeen.push(j);
    return j === 'null';
  });
  orbitStats = { moves, polls, jobsSeen, ...(await frameStop(a)) };
  await openCad(a);
  const r4 = { progressInDialog, itemDuring };
  const installMs = Date.now() - t4;
  const cam1 = await camera(a);
  const d4 = await dialogRead(a);
  const ver = installVersion(e.C);
  save('s4', { job: r4, installMs, orbit: orbitStats, cameraChanged: cam0 !== cam1, selectors, dialog: d4.status, failure: d4.failure, C: list(e.C), python: list(join(e.C, 'python')), home: pyvenvHome(e.C, ver), ver, size: Math.round(dirSize(e.C) / 1048576), pythonMb: Math.round(dirSize(join(e.C, 'python')) / 1048576), uvCacheMb: Math.round(dirSize(join(e.C, 'uv-cache')) / 1048576), proxy: proxy.summary(), P: tree(e.P).length, Q: tree(e.Q).length, load: loadavg() });
  await a.shot('s4-installed');
  await closeCad(a);
  save('s4.inference', { before: inf0, after: await inferenceState(a), R: list(e.R) });

  // 5
  await watchBadge(a);
  const n5 = await ipcCount(a, 'cad:convert');
  await hideAll(a);
  const s2 = await place(a, 'M-S.step', 's2.step', s1.at);
  const s2attr = await attrCad(a, s2.row.id);
  const s2badges = await badgeLog(a);
  const s2cc = await cc(a);
  await setVisible(a, s2.row.id, false);
  const base = await canvasImage(a);
  await setVisible(a, s1.row.id, true);
  const img1 = await canvasImage(a);
  await setVisible(a, s1.row.id, false);
  await setVisible(a, s2.row.id, true);
  const img2 = await canvasImage(a);
  save('s5.place', { attr: s2attr, cc: s2cc, badges: s2badges, ipc: (await ipcCount(a, 'cad:convert')) - n5, colors: { s1: modelColors(base, img1), s2: modelColors(base, img2) }, parts: { s1: partsOf(a.userData, 's1'), s2: partsOf(a.userData, 's2') } });
  await a.shot('s5-native');
  // s2 を動かして保存する: 行を選び矢印キーで動かす(保存は自動か保存ボタン)。
  const pos0 = (await m3d(a)).rows.find((r) => r.id === s2.row.id)!.position;
  await rowOf(a, s2.row.id).click();
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 5; i++) await a.page.keyboard.press('ArrowRight');
  await sleep(1000);
  const p1 = (await m3d(a)).rows.find((r) => r.id === s2.row.id)!;
  const saveBtns = await a.page.locator('[data-testid*="save"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
  save('s5.move', { pos0, pos1: p1.position, unsaved: p1.unsaved, saveBtns });
  await a.shot('s5-moved');

  // 6
  await hideAll(a);
  const n6 = await ipcCount(a, 'cad:convert');
  const i1 = await place(a, 'M-I.igs', 'i1.igs', s1.at);
  const iAttr = await attrCad(a, i1.row.id);
  await setVisible(a, i1.row.id, false);
  const b1 = await place(a, 'M-B.brep', 'b1.brep', s1.at);
  const bAttr = await attrCad(a, b1.row.id);
  await setVisible(a, b1.row.id, false);
  watch.maxConcurrentConvert = 0;
  const k6 = watch.seen.size;
  await choose(a, 'M-S.step', 's6a.step', s1.at);
  await expect(a.testId('place-validation')).toContainText(/成功|succeeded/, { timeout: 600_000 });
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  await place(a, 'M-S.step', 's6b.step', s1.at);
  await expect.poll(async () => (await m3d(a)).rows.find((r) => r.title === 's6a')?.loadState, { timeout: 600_000 }).toBe('loaded');
  const rows6 = (await m3d(a)).rows;
  const a6 = await attrCad(a, rows6.find((r) => r.title === 's6a')!.id);
  const b6 = await attrCad(a, rows6.find((r) => r.title === 's6b')!.id);
  save('s6', { iAttr, bAttr, s6a: a6, s6b: b6, ipc: (await ipcCount(a, 'cad:convert')) - n6, maxConcurrentConvert: watch.maxConcurrentConvert, children: [...watch.seen.values()].slice(k6).map((s) => `${s.pid}<${s.ppid} ${s.cmd.replaceAll(e.C, '<C>')}`) });
  await hideAll(a);

  // 7: M-M を置き、変換中に中止する。
  await watchBadge(a);
  const n7 = await ipcCount(a, 'cad:convert-cancel');
  await choose(a, 'M-M.step', 'm7.step', s1.at);
  await a.page.locator('[data-testid="cad-convert-badge"][data-phase="running"]').waitFor({ timeout: 300_000 });
  await sleep(2000);
  const aliveDuring = watch.alive().filter((x) => x.includes('convert'));
  // 札の入れ物はモーダルの幕の上に出る(機能設計 §67 の変換の札)ので、配置ダイアログが開いたまま札の「中止」を押す。押せなければダイアログの取消で止め、how に残す。
  const badgeCovered = (await a.testId('place-dialog').count()) > 0;
  let how = 'badge';
  try {
    await a.testId('cad-convert-badge-cancel').click({ timeout: 5_000 });
  } catch {
    how = 'dialog';
    await a.testId('place-cancel').click();
  }
  await sleep(3000);
  const dialogStill = await a.testId('place-dialog').count();
  const validation = dialogStill > 0 ? (await a.testId('place-validation').innerText().catch(() => '')).trim() : '';
  if (dialogStill > 0) await a.testId('place-cancel').click();
  await sleep(3000);
  save('s7', { how, dialogOpenAtCancel: badgeCovered, aliveDuring: aliveDuring.length, aliveAfter: watch.alive(), dialogStill, validation, cancelIpc: (await ipcCount(a, 'cad:convert-cancel')) - n7, rows: (await m3d(a)).rows.map((r) => r.title), json: findJson(a.userData, 'm7').length, work: list(join(e.C, 'work')), badges: await badgeLog(a) });

  // 8: 版の環境の python を消し、M-S を置く。
  const pyPath = join(e.C, 'versions', ver, '.venv', 'bin', 'python');
  let pyWas = '';
  try {
    pyWas = readlinkSync(pyPath);
  } catch {
    pyWas = existsSync(pyPath) ? 'file' : 'none';
  }
  for (const n of ['python', 'python3', 'python3.12']) rmSync(join(e.C, 'versions', ver, '.venv', 'bin', n), { force: true });
  await watchBadge(a);
  const s8 = await place(a, 'M-S.step', 's8.step', s1.at);
  const s8attr = await attrCad(a, s8.row.id);
  const s8cc = await cc(a);
  await setVisible(a, s8.row.id, false);
  await openCad(a);
  const d8a = await dialogRead(a);
  await a.shot('s8-broken');
  await closeCad(a);
  save('s8.broken', { pyWas, attr: s8attr, cc: s8cc, badges: await badgeLog(a), dialog: d8a.status, failure: d8a.failure, text: d8a.text });
  // install.json の版を古い値に書き換える(このケースが入れた記録。手順 8 のとおり)。python が無いままだと記録が壊れている扱い(recordBroken)が
  // 版の違いより先に出て版の違いを読めない(1 回目の実施で確かめた)ので、消した python のリンクを元に戻してから書き換える。
  await a.close();
  const bin = join(e.C, 'versions', ver, '.venv', 'bin');
  execFileSync('ln', ['-s', pyWas, join(bin, 'python')]);
  execFileSync('ln', ['-s', 'python', join(bin, 'python3')]);
  execFileSync('ln', ['-s', 'python', join(bin, 'python3.12')]);
  const recPath = join(e.C, 'install.json');
  writeFileSync(recPath, readFileSync(recPath, 'utf8').replaceAll(`"${ver}"`, '"0.0.1"'));
  if (existsSync(join(e.C, 'versions', ver))) renameSync(join(e.C, 'versions', ver), join(e.C, 'versions', '0.0.1'));
  await a.launch();
  await reopen(a);
  await openCad(a);
  const d8b = await dialogRead(a);
  await a.shot('s8-old-version');
  const r8 = await runJob(a, 'cad-convert-update', 900_000, { onStage: (s) => s.includes('環境') });
  await sleep(1500);
  const listMid = { C: list(e.C), versions: list(join(e.C, 'versions')), job: existsSync(join(e.C, 'job.json')) };
  a.kill();
  await sleep(3000);
  const aliveAfterKill = watch.alive();
  await a.launch();
  await reopen(a);
  await openCad(a);
  await sleep(3000);
  const d8c = await dialogRead(a);
  const listAfter = { C: list(e.C), versions: list(join(e.C, 'versions')), job: existsSync(join(e.C, 'job.json')) };
  await a.shot('s8-after-kill');
  const btn = (await a.testId('cad-convert-update').count()) > 0 ? 'cad-convert-update' : 'cad-convert-install';
  const r8b = await runJob(a, btn, 1_800_000);
  const d8d = await dialogRead(a);
  await closeCad(a);
  await watchBadge(a);
  const s8n = await place(a, 'M-S.step', 's8n.step', s1.at);
  const s8nattr = await attrCad(a, s8n.row.id);
  await setVisible(a, s8n.row.id, false);
  save('s8.update', { old: d8b.status, oldText: d8b.text, buttons: d8b.buttons, stagesBeforeKill: r8.stages, killed: r8.aborted, listMid, aliveAfterKill, afterRestart: d8c.status, afterRestartText: d8c.text, afterRestartButtons: d8c.buttons, listAfter, btn, update: r8b, final: d8d.status, versions: list(join(e.C, 'versions')), home: pyvenvHome(e.C, installVersion(e.C)), s8n: s8nattr, cc: await cc(a) });

  // 9: 推論の部品は Linux で導入できない。推論の窓を開閉した前後で CAD の項が変わらないことと、取り除きを見る。
  await openCad(a);
  const itemBefore = await dialogRead(a);
  await closeCad(a);
  const inf9 = await inferenceState(a);
  await openCad(a);
  const itemAfterInf = await dialogRead(a);
  await a.testId('cad-convert-remove').click();
  const confirm = (await a.testId('cad-convert-remove-confirm').innerText()).trim();
  await a.testId('cad-convert-remove-yes').click();
  await expect.poll(async () => (await a.testId('cad-convert-status').innerText()).trim(), { timeout: 300_000 }).toBe('状態: 未導入');
  await sleep(1000);
  const d9 = await dialogRead(a);
  await closeCad(a);
  save('s9.remove', { itemBefore: itemBefore.status, inference: inf9, itemAfterInf: itemAfterInf.status, confirm, dialog: d9.status, C: existsSync(e.C), Cparent: list(join(e.H, '.local/share/SiteVantage')), P: tree(e.P), Q: tree(e.Q), inferenceAfter: await inferenceState(a), R: list(e.R) });
  await relaunch(a);
  const rows9 = (await m3d(a)).rows;
  const rowS2 = rows9.find((r) => r.title === 's2')!;
  const rowS1 = rows9.find((r) => r.title === 's1')!;
  save('s9.reopenPos', { s2: rowS2.position, s2Before: p1.position });
  await hideAll(a);
  const base9 = await canvasImage(a);
  await setVisible(a, rowS2.id, true);
  const img9 = await canvasImage(a);
  const n9 = await ipcCount(a, 'cad:convert');
  const s2attr9 = await attrCad(a, rowS2.id);
  await setVisible(a, rowS2.id, false);
  await setVisible(a, rowS1.id, true);
  const img9s1 = await canvasImage(a);
  await setVisible(a, rowS1.id, false);
  await watchBadge(a);
  const s9 = await place(a, 'M-S.step', 's9.step', s1.at);
  const s9attr = await attrCad(a, s9.row.id);
  save('s9.after', { s2attr: s2attr9, ipcBeforePlace: n9, colors: { s2: modelColors(base9, img9), s1: modelColors(base9, img9s1) }, parts: partsOf(a.userData, 's2'), s9attr, cc: await cc(a), cadConvertTotal: await ipcCount(a, 'cad:convert'), badges: await badgeLog(a), C: existsSync(e.C) });
  await a.shot('s9-after');
  watch.stop();
  const sum = watch.summary([]);
  save('children', { n: sum.n, envNames: sum.envNames, maxConcurrentConvert: sum.maxConcurrentConvert, cmds: sum.cmds.map((c) => c.replaceAll(e.C, '<C>').slice(0, 160)) });
  save('load.end', loadavg());
});

test('ST-420 導入先の外へ書かず、画面側の守りを緩めず、口を確かめて受け、子に許した変数だけを渡す', async () => {
  test.setTimeout(120 * 60_000);
  const e = envOf('ST-420');
  const T = join(e.dir, 'T');
  mkdirSync(T, { recursive: true });
  mkdirSync(join(e.dir, 'evil'), { recursive: true });
  writeFileSync(join(e.dir, 'evil', 'sitecustomize.py'), `open(${JSON.stringify(join(e.dir, 'evil-ran'))}, 'w').write('x')\n`);
  const mark = `STSECRET${Math.floor(Math.random() * 1e9)}`;
  const obs: Record<string, unknown> = {};
  const save = (k: string, v: unknown): void => {
    obs[k] = v;
    console.log(`ST-420 ${k}=${JSON.stringify(v)}`);
    observe('ST-420', obs);
  };
  fake = await startFake();
  proxy = await RecordingProxy.start();
  watch = new ChildWatch();
  watch.start();
  const V = (): string[] => [...['.local', '.config/uv', '.cache/uv', '.cache/pip'].flatMap((d) => tree(join(e.H, d)).map((x) => `${d}/${x}`)).filter((x) => !x.startsWith('.local/share/SiteVantage/cad')), ...tree(T).map((x) => `T/${x}`)];
  app = await boot('ST-420', e, { TMPDIR: T, SV_ST_MARK: mark, PYTHONPATH: join(e.dir, 'evil') });
  const a = app;
  await prepA(a, fake);
  await openSA(a);
  const prefs = async (): Promise<unknown> => a.app.evaluate(({ BrowserWindow }) => {
    const p = (BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }).getLastWebPreferences();
    return { sandbox: p['sandbox'], contextIsolation: p['contextIsolation'], nodeIntegration: p['nodeIntegration'], nodeIntegrationInWorker: p['nodeIntegrationInWorker'], webviewTag: p['webviewTag'] };
  });
  const csp = async (): Promise<string | null> => a.page.evaluate(async () => (await fetch(location.href)).headers.get('content-security-policy'));
  const apiShape = await a.page.evaluate(() => {
    const sv = (window as unknown as { siteVantage: Record<string, unknown> }).siteVantage;
    return Object.keys(sv).filter((k) => /cad/i.test(k)).map((k) => `${k} len=${(sv[k] as (...x: unknown[]) => unknown).length}`);
  });
  save('s2.before', { prefs: await prefs(), csp: await csp(), apiShape });
  // 1
  const V0 = V();
  save('s1.V0', V0);
  await openCad(a);
  const inst = await runJob(a, 'cad-convert-install', 1_800_000);
  const ver = installVersion(e.C);
  save('s1.install', { job: inst, status: (await dialogRead(a)).status, ver, work: list(join(e.C, 'work')) });
  await closeCad(a);
  const s1 = await place(a, 'M-S.step', 'x1.step');
  save('s1.native', { attr: await attrCad(a, s1.row.id), work: list(join(e.C, 'work')) });
  await setVisible(a, s1.row.id, false);
  await choose(a, 'M-M.step', 'x2.step', s1.at);
  await a.page.locator('[data-testid="cad-convert-badge"][data-phase="running"]').waitFor({ timeout: 300_000 });
  await sleep(2000);
  const workDuring = tree(join(e.C, 'work'));
  if ((await a.testId('place-dialog').count()) > 0) await a.testId('place-cancel').click();
  else if ((await a.testId('cad-convert-badge-cancel').count()) > 0) await a.testId('cad-convert-badge-cancel').click();
  await sleep(3000);
  await sleep(2000);
  save('s1.cancel', { workDuring, work: list(join(e.C, 'work')), alive: watch.alive() });
  for (const n of ['python', 'python3', 'python3.12']) rmSync(join(e.C, 'versions', ver, '.venv', 'bin', n), { force: true });
  const s3 = await place(a, 'M-S.step', 'x3.step', s1.at);
  save('s1.fallback', { attr: await attrCad(a, s3.row.id), work: list(join(e.C, 'work')) });
  await setVisible(a, s3.row.id, false);
  await openCad(a);
  // python が無いと記録が壊れている扱いになり、「更新」でなく「入れ直す」(cad-convert-install)が出る。
  const fixBtn = (await a.testId('cad-convert-update').count()) > 0 ? 'cad-convert-update' : 'cad-convert-install';
  const fixButtons = (await dialogRead(a)).buttons;
  const upd = await runJob(a, fixBtn, 1_800_000);
  save('s1.update', { fixBtn, fixButtons, job: upd, status: (await dialogRead(a)).status, work: list(join(e.C, 'work')) });
  await closeCad(a);
  const s4 = await place(a, 'M-S.step', 'x4.step', s1.at);
  save('s1.after', { attr: await attrCad(a, s4.row.id), work: list(join(e.C, 'work')) });
  const V1 = V();
  save('s1.V', { added: V1.filter((x) => !V0.includes(x)), removed: V0.filter((x) => !V1.includes(x)), evilRan: existsSync(join(e.dir, 'evil-ran')) });
  const kids = watch.summary([mark, join(e.dir, 'evil'), fake.origin, 'SITE_VANTAGE_TEST', 'FAKE_IVION']);
  const convertKids = [...watch.seen.values()].filter((s) => s.cmd.includes('sv_cad convert'));
  save('s1.children', { n: kids.n, leaked: kids.leaked, envNames: kids.envNames, convertCmds: convertKids.map((s) => s.cmd.replaceAll(e.C, '<C>')), convertEnv: [...new Set(convertKids.flatMap((s) => s.env.map((x) => x.split('=')[0])))].sort(), convertPythonpath: [...new Set(convertKids.flatMap((s) => s.env.filter((x) => x.startsWith('PYTHONPATH=')).map((x) => x.replaceAll(e.C, '<C>'))))], allEnvByCmd: [...watch.seen.values()].map((s) => `${s.cmd.replaceAll(e.C, '<C>').slice(0, 120)} :: ${s.env.map((x) => x.split('=')[0]).sort().join(',')}`) });

  // 2(導入の後)
  save('s2.after', { prefs: await prefs(), csp: await csp() });

  // 3: cad:convert を偽の値で呼ぶ。
  type R = { ok: boolean; error?: { kind: string }; value?: unknown };
  const call = (name: string, ...args: unknown[]): Promise<R | string> => a.page.evaluate(async ([n, xs]) => {
    try {
      const sv = (window as unknown as { siteVantage: Record<string, (...x: unknown[]) => Promise<unknown>> }).siteVantage;
      const conv = (xs as unknown[]).map((x) => (x === '__bytes__' ? new TextEncoder().encode('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n') : x));
      return (await sv[n as string]!(...conv)) as R;
    } catch (err) {
      return `threw:${String(err).slice(0, 80)}`;
    }
  }, [name, args] as const);
  const rows: { row: string; result: string; work: string[]; kids: number; outside: string[] }[] = [];
  const tryRow = async (row: string, fn: () => Promise<R | string>): Promise<void> => {
    const k0 = watch!.seen.size;
    const v0 = V();
    const r = await fn();
    await sleep(800);
    const v1 = V();
    rows.push({ row, result: typeof r === 'string' ? r : r.ok ? `ok:${String(JSON.stringify(r.value)).slice(0, 60)}` : `${r.error?.kind}`, work: list(join(e.C, 'work')), kids: watch!.seen.size - k0, outside: v1.filter((x) => !v0.includes(x)) });
  };
  for (const [label, fmt] of [['fmt:obj', 'obj'], ['fmt:../step', '../step'], ['fmt:number', 3]] as const) await tryRow(label, () => call('cadConvert', 'stA1', fmt, '__bytes__'));
  for (const [label, id] of [['../../x.step', '../../x.step'], ['abs', '/tmp/x.step'], ['empty', '']] as const) await tryRow(`name(id):${label}`, () => call('cadConvert', id, 'step', '__bytes__'));
  await tryRow('body:string', () => call('cadConvert', 'stA2', 'step', 'not-bytes'));
  await tryRow('body:array', () => call('cadConvert', 'stA3', 'step', [1, 2, 3]));
  await tryRow('body:object', () => call('cadConvert', 'stA3b', 'step', { byteLength: 3 }));
  await tryRow('body:empty', () => a.page.evaluate(async () => (await (window as unknown as { siteVantage: { cadConvert(...x: unknown[]): Promise<unknown> } }).siteVantage.cadConvert('stA4', 'step', new Uint8Array(0))) as R));
  for (const k of ['path', 'python', 'args', 'env']) await tryRow(`extra-obj:${k}`, () => call('cadConvert', { requestId: 'stA5', format: 'step', [k]: '/bin/sh' }, 'step', '__bytes__'));
  await tryRow('extra-4th-arg', () => call('cadConvert', 'stA6', 'step', '__bytes__', { path: '/bin/sh', python: '/bin/sh', args: ['-c', 'id'], env: { X: 1 } }));
  await tryRow('control:valid-empty-step', () => call('cadConvert', 'stA7', 'step', '__bytes__'));
  save('s3', { rows, alive: watch.alive(), work: list(join(e.C, 'work')) });

  // 4: 導入・更新・取り除きの口に版・URL・パス・取得先を足す。
  const before4 = { ver: installVersion(e.C), versions: list(join(e.C, 'versions')) };
  const rows4: { row: string; result: string }[] = [];
  const put = async (row: string, fn: () => Promise<R | string>): Promise<void> => {
    const r = await fn();
    rows4.push({ row, result: typeof r === 'string' ? r : r.ok ? `ok:${String(JSON.stringify(r.value)).slice(0, 80)}` : `${r.error?.kind}` });
  };
  for (const op of ['install', 'update', 'remove']) await put(`obj:${op}`, () => call('cadInstall', { op, version: '9.9.9', url: 'https://evil.example.invalid/x', path: '/tmp', source: 'https://evil.example.invalid' }));
  await put('str:update+9.9.9', () => call('cadInstall', 'update+9.9.9'));
  await put('type:number', () => call('cadInstall', 1));
  await put('type:null', () => call('cadInstall', null));
  await put('type:strnum', () => call('cadInstall', '1'));
  await put('cancel:obj', () => call('cadInstallCancel', { op: 'install' }));
  await put('convertCancel:null', () => call('cadConvertCancel', null));
  await put('convertCancel:number', () => call('cadConvertCancel', 5));
  await put('status:obj', () => call('cadStatus', { path: '/tmp' }));
  const mid4 = { ver: installVersion(e.C), versions: list(join(e.C, 'versions')), C: existsSync(e.C) };
  proxy.reset();
  await put('positional:update+version+url+path', () => call('cadInstall', 'update', '9.9.9', 'https://evil.example.invalid/x', '/tmp'));
  await expect.poll(async () => (await a.page.evaluate(async () => ((await (window as unknown as { siteVantage: { cadStatus(): Promise<{ ok: boolean; value?: { job: unknown } }> } }).siteVantage.cadStatus()).value?.job ?? null))) === null, { timeout: 1_800_000, intervals: [2000] }).toBe(true);
  const ipcArgs = ((await a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { ipcLog(): unknown[] } }).__siteVantageTest.ipcLog())) as { channel: string }[]).filter((x) => x.channel === 'cad:install').slice(-1).map((x) => JSON.stringify(x).slice(0, 240));
  const after4 = { ver: installVersion(e.C), versions: list(join(e.C, 'versions')), proxyHosts: Object.keys(proxy.summary().hosts), ipcArgs };
  const other = await a.app.evaluate(async ({ BrowserWindow }, p) => {
    const w = new BrowserWindow({ show: false, webPreferences: { preload: p, sandbox: true, contextIsolation: true } });
    await w.loadURL('app://site-vantage/').catch(() => undefined);
    const r = await w.webContents.executeJavaScript('window.siteVantage ? Promise.all([window.siteVantage.cadStatus(), window.siteVantage.cadInstall("remove"), window.siteVantage.cadConvert("stB1", "step", new Uint8Array([1]))].map((x) => x.then((v) => JSON.stringify(v), (e) => "threw:" + String(e).slice(0, 60)))) : "none"').catch((err: unknown) => `threw:${String(err).slice(0, 60)}`);
    w.destroy();
    return JSON.stringify(r);
  }, join(APP, 'dist/preload/preload.cjs'));
  const iframe = await a.page.evaluate(async () => {
    const f = document.createElement('iframe');
    f.src = 'app://site-vantage/';
    document.body.appendChild(f);
    await new Promise((r) => setTimeout(r, 1500));
    const sv = (f.contentWindow as unknown as { siteVantage?: { cadStatus(): Promise<unknown>; cadInstall(op: string): Promise<unknown> } } | null)?.siteVantage;
    let out = 'none';
    if (sv !== undefined) out = JSON.stringify(await Promise.all([sv.cadStatus(), sv.cadInstall('remove')].map((x) => x.then((v) => JSON.stringify(v), (er) => `threw:${String(er).slice(0, 60)}`))));
    f.remove();
    return out;
  });
  save('s4', { before: before4, rows: rows4, mid: mid4, after: after4, otherWindow: other, iframe, C: existsSync(e.C), installed: (await cc(a))?.installed });
  await openCad(a);
  if ((await a.testId('cad-convert-remove').count()) > 0) {
    await a.testId('cad-convert-remove').click();
    await a.testId('cad-convert-remove-yes').click();
    await expect.poll(async () => (await a.testId('cad-convert-status').innerText()).trim(), { timeout: 300_000 }).toBe('状態: 未導入');
  }
  await closeCad(a);
  const V2 = V();
  save('cleanup', { C: existsSync(e.C), addedOutside: V2.filter((x) => !V0.includes(x)) });
});

test('ST-419 参考値(環境 F): M-M・M-S の wasm とネイティブの変換の時間、導入の時間と受信量、導入と変換の間の fps', async () => {
  test.setTimeout(240 * 60_000);
  const e = envOf('ST-419');
  const obs: Record<string, unknown> = {};
  const save = (k: string, v: unknown): void => {
    obs[k] = v;
    console.log(`ST-419 ${k}=${JSON.stringify(v)}`);
    observe('ST-419', obs);
  };
  fake = await startFake();
  proxy = await RecordingProxy.start();
  watch = new ChildWatch();
  watch.start();
  app = await boot('ST-419', e);
  const a = app;
  await prepA(a, fake);
  save('renderer', await a.webglRenderer().catch((x) => String(x)));
  save('load.start', loadavg());
  await openSA(a);
  const runs = Number(process.env['SV_ST_RUNS'] ?? '5');
  const timeOf = async (sample: string, name: string, at?: { x: number; y: number }, trace = false): Promise<{ attr: string | null; ms: number; fps?: unknown; at: { x: number; y: number } }> => {
    let fps: unknown;
    const t0 = Date.now();
    const p0 = await choose(a, sample, name, at);
    if (trace) {
      await frameStart(a);
      await orbit(a, 10_000).catch(() => 0);
      fps = await frameStop(a);
    }
    await expect(a.testId('place-validation')).toContainText(/成功|succeeded/, { timeout: 1_800_000 });
    const ms = Date.now() - t0;
    await a.testId('place-submit').click({ timeout: 900_000 });
    await expect(a.testId('place-dialog')).toHaveCount(0);
    const title = name.replace(/\.[^.]+$/, '');
    await expect.poll(async () => (await m3d(a)).rows.find((r) => r.title === title)?.loadState, { timeout: 1_800_000 }).toBe('loaded');
    const row = (await m3d(a)).rows.find((r) => r.title === title)!;
    const attr = await attrCad(a, row.id);
    await setVisible(a, row.id, false).catch(() => undefined);
    return { attr, ms, fps, at: p0 };
  };
  const wasmM: unknown[] = [];
  const wasmS: unknown[] = [];
  let at: { x: number; y: number } | undefined;
  for (let i = 0; i < runs; i++) {
    const r = await timeOf('M-M.step', `wm${i}.step`, at, i === 0);
    at = r.at;
    wasmM.push(r);
    save('wasm.M', wasmM);
  }
  for (let i = 0; i < runs; i++) wasmS.push(await timeOf('M-S.step', `ws${i}.step`, at));
  save('wasm.S', wasmS);
  save('load.wasm', loadavg());
  proxy.reset();
  await openCad(a);
  let fpsInstall: unknown = null;
  const inst = await runJob(a, 'cad-convert-install', 1_800_000, {
    whileBusy: async () => {
      await frameStart(a);
      await orbit(a, 10_000);
      fpsInstall = await frameStop(a);
    },
  });
  const d = await dialogRead(a);
  save('install', { job: inst, status: d.status, failure: d.failure, fps: fpsInstall, proxy: proxy.summary(), size: Math.round(dirSize(e.C) / 1048576), python: Math.round(dirSize(join(e.C, 'python')) / 1048576), uvCache: Math.round(dirSize(join(e.C, 'uv-cache')) / 1048576), versions: Math.round(dirSize(join(e.C, 'versions')) / 1048576), load: loadavg() });
  await closeCad(a);
  const natM: unknown[] = [];
  const natS: unknown[] = [];
  for (let i = 0; i < runs; i++) {
    natM.push(await timeOf('M-M.step', `nm${i}.step`, at, i === 0));
    save('native.M', natM);
  }
  for (let i = 0; i < runs; i++) natS.push(await timeOf('M-S.step', `ns${i}.step`, at));
  save('native.S', natS);
  save('children', { maxHwmMb: watch.summary([]).maxHwmMb, n: watch.seen.size });
  save('load.end', loadavg());
  await openCad(a);
  await a.testId('cad-convert-remove').click();
  await a.testId('cad-convert-remove-yes').click();
  await expect.poll(async () => (await a.testId('cad-convert-status').innerText()).trim(), { timeout: 300_000 }).toBe('状態: 未導入');
  await closeCad(a);
});
