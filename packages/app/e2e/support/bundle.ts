// bundle を開く E2E の補助(詳細設計 §72.6.6・§72.9)。見本の bundle を作業フォルダへ書き、ファイルを選ぶダイアログの代わりに
// SITE_VANTAGE_TEST_BUNDLE_PICK でそのパスを返すようにしてアプリを起こす。パスは起動ごとに 1 つなので、中身を替えるときは同じパスへ書き直す。
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { SAMPLE_SERIAL, makeSampleBundle } from '../fake-ivion/sample-bundle.ts';
import { AppHandle, type LaunchOptions, WAIT_MS } from './app.ts';

/** src/main/test-hooks.ts の TEST_BUNDLE_PICK_ENV と同じ名前(E2E は製品のコードを読み込まない)。 */
export const TEST_BUNDLE_PICK_ENV = 'SITE_VANTAGE_TEST_BUNDLE_PICK';

export interface BundleApp {
  readonly app: AppHandle;
  /** ダイアログの代わりに返すパス(作業フォルダの下。後片付けで消える)。 */
  readonly path: string;
}

/** 記録の鍵(詳細設計 §72.6.1 の bundleRecordKey と同じ式。製品の関数を通さずに求める)。 */
export function sampleRecordKey(serial: string = SAMPLE_SERIAL): string {
  return `bundle-${createHash('sha256').update(serial, 'utf8').digest('hex').slice(0, 32)}`;
}

/**
 * 作業フォルダを消して作り直し、bundle のファイル(既定は見本の bundle)を書いてから起こす。
 * content を渡せばその中身を書く(zip でないファイルなど)。beforeLaunch は bundle を書いた後・起こす前に呼ぶ(隣にファイルを置くなど)。
 */
export async function launchWithBundle(options: LaunchOptions & { readonly content?: Buffer; readonly fileName?: string; readonly beforeLaunch?: (path: string) => void }): Promise<BundleApp> {
  const probe = new AppHandle(options);
  rmSync(probe.workDir, { recursive: true, force: true });
  const dir = join(probe.workDir, 'bundles');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, options.fileName ?? 'sample-office.bundle');
  writeFileSync(path, options.content ?? (await makeSampleBundle()).bytes);
  options.beforeLaunch?.(path);
  const app = new AppHandle({ ...options, extraEnv: { ...options.extraEnv, [TEST_BUNDLE_PICK_ENV]: path } });
  await app.launch();
  return { app, path };
}

/** bundle の行(左パネルの入口の一覧)。 */
export const bundleRow = (a: AppHandle) => a.page.locator('[data-testid=instance-row][data-kind=bundle]');

/** 開き終えて落ち着くまで待つ: bundle の行が開いた状態で、データセットの行が出て、点群が描かれる。 */
export async function waitBundleOpened(a: AppHandle): Promise<void> {
  await expect(bundleRow(a)).toHaveAttribute('data-state', 'open', { timeout: WAIT_MS });
  await expect(a.page.locator('[data-testid=dataset-list] [data-testid=dataset-row]')).toHaveCount(1, { timeout: WAIT_MS });
  await a.waitSettled();
}

/** 左パネルの「bundle を開く」を押し、bundle の行が出るまで待つ(開き終えるのは待たない)。 */
export async function pressBundleOpen(a: AppHandle): Promise<void> {
  await a.openLeftSection('site');
  await a.testId('bundle-open').click();
  await expect(bundleRow(a)).toHaveCount(1, { timeout: WAIT_MS });
}

/** 口の measure() の計測の行。 */
export interface MeasureItem {
  readonly id: string;
  readonly kind: string;
  readonly points: readonly (readonly number[])[];
  readonly value: Record<string, unknown>;
}

type MeasureTool = { readonly kind: string | null; readonly placing: readonly unknown[] | null };

async function measureState(a: AppHandle): Promise<{ items: MeasureItem[]; tool: MeasureTool } | null> {
  return (await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { measure(): unknown } }).__siteVantageTestRenderer.measure())) as { items: MeasureItem[]; tool: MeasureTool } | null;
}

export async function measureItems(a: AppHandle): Promise<MeasureItem[]> {
  return (await measureState(a))?.items ?? [];
}

/**
 * 計測の区画を出し、点群に当たる 2 点(口 measurePick で画面を格子に走査して決める)の距離を 1 本置く。置いた計測を返す。
 * 2 点は canvas の真ん中の帯(横 30〜70%・縦 30〜70%)から左右に離れた当たりの点を選び、道具が選ばれたこと・1 点目が置かれたことを口で待ってから次へ進む。
 */
export async function placeDistance(a: AppHandle): Promise<MeasureItem> {
  await a.openSection('measure');
  await expect(a.testId('measure-panel')).toBeVisible();
  await a.waitSettled();
  const box = (await a.testId('view-canvas').boundingBox())!;
  const hits = await a.page.evaluate(
    ({ width, height }) => {
      const probe = (globalThis as unknown as { __siteVantageTestRenderer: { measurePick(x: number, y: number): unknown } }).__siteVantageTestRenderer;
      const out: { x: number; y: number }[] = [];
      for (let gy = 6; gy <= 14; gy++) for (let gx = 6; gx <= 14; gx++) {
        const x = Math.round((width * gx) / 20);
        const y = Math.round((height * gy) / 20);
        if (probe.measurePick(x, y) !== null) out.push({ x, y });
      }
      return out;
    },
    { width: Math.floor(box.width), height: Math.floor(box.height) },
  );
  expect(hits.length, '点群に当たる点が画面に無い').toBeGreaterThanOrEqual(2);
  const sorted = [...hits].sort((p, q) => p.x - q.x);
  const [p0, p1] = [sorted[0]!, sorted[sorted.length - 1]!];
  const before = (await measureItems(a)).length;
  await a.testId('measure-kind-polyline').click();
  await expect.poll(async () => (await measureState(a))?.tool.kind ?? null, { message: '距離の道具が選ばれない' }).toBe('polyline');
  await a.page.mouse.click(box.x + p0.x, box.y + p0.y);
  await expect.poll(async () => (await measureState(a))?.tool.placing?.length ?? 0, { message: '1 点目が置かれない' }).toBe(1);
  await a.page.mouse.click(box.x + p1.x, box.y + p1.y);
  await expect.poll(async () => (await measureState(a))?.tool.placing?.length ?? 0, { message: '2 点目が置かれない' }).toBe(2);
  await a.page.keyboard.press('Enter');
  await expect.poll(async () => (await measureItems(a)).length, { message: '計測が置かれない' }).toBe(before + 1);
  await a.page.keyboard.press('Escape');
  return (await measureItems(a)).at(-1)!;
}

/** watchTraffic の見張り(詳細設計 §72.10)。 */
export interface TrafficWatch {
  /** 見張りを始めてからの、許さない通信を 1 件ずつの文字列で返す(無ければ空)。 */
  offenders(): Promise<string[]>;
}

/** main の Node の通信の 1 件(宛先が分からなければ host・port は null)。 */
interface MainTraffic {
  readonly channel: string;
  host: string | null;
  port: number | null;
  readonly detail: string;
}

/** 手元で許す宛先の名前(手元の推論の部品は 127.0.0.1 で待つ)。 */
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

let nextWatch = 0;

/**
 * bundle を開いている間の通信の見張り(詳細設計 §72.10。FT-5043 の記録の口と同じ diagnostics_channel・遮断の数・レンダラの要求)。
 * main の Node の通信(http.client.request.start・net.client.socket・undici:request:create)は宛先の名前とポートまで控え、
 * 宛先が 127.0.0.1・localhost でないもの、宛先の分からないもの、ポートが forbiddenPorts(偽 IVION など)に入るものを許さない。
 * あわせて、遮断の数の増えと、レンダラの app:・blob:・data:・devtools: 以外の要求を許さない。
 */
export async function watchTraffic(a: AppHandle, forbiddenPorts: readonly number[]): Promise<TrafficWatch> {
  const id = `w${++nextWatch}`;
  const renderer: string[] = [];
  a.page.on('request', (r) => {
    const u = r.url();
    if (!/^(app|blob|data|devtools):/.test(u)) renderer.push(u);
  });
  await a.app.evaluate((_e, key) => {
    const dc = process.getBuiltinModule('node:diagnostics_channel') as typeof import('node:diagnostics_channel');
    type Entry = { channel: string; host: string | null; port: number | null; detail: string };
    const seen: Entry[] = [];
    const store = ((globalThis as unknown as { __trafficWatch?: Record<string, Entry[]> }).__trafficWatch ??= {});
    store[key] = seen;
    const portOf = (text: string | undefined): number | null => (text === undefined || text === '' ? null : Number(text));
    dc.subscribe('http.client.request.start', (message) => {
      const request = (message as { request: { host?: string; protocol?: string; method?: string; path?: string; getHeader(name: string): unknown } }).request;
      const header = String(request.getHeader('host') ?? '');
      const port = /:(\d+)$/.exec(header)?.[1];
      seen.push({ channel: 'http.client.request.start', host: request.host ?? null, port: port === undefined ? (request.protocol === 'https:' ? 443 : 80) : Number(port), detail: `${request.method ?? ''} ${request.path ?? ''}` });
    });
    dc.subscribe('net.client.socket', (message) => {
      // 知らせの時点ではまだつないでいないので、宛先はつなぐ試み・名前の引き・つないだ後の値から埋める。
      const socket = (message as { socket: import('node:net').Socket }).socket;
      const entry: Entry = { channel: 'net.client.socket', host: null, port: null, detail: '' };
      seen.push(entry);
      socket.once('connectionAttempt', (ip: string, port: number) => {
        entry.host ??= ip;
        entry.port ??= port;
      });
      socket.once('lookup', (_error: unknown, _address: unknown, _family: unknown, host: string) => void (entry.host = host));
      socket.once('connect', () => {
        entry.host ??= socket.remoteAddress ?? null;
        entry.port ??= socket.remotePort ?? null;
      });
    });
    dc.subscribe('undici:request:create', (message) => {
      const request = (message as { request: { origin?: string; method?: string; path?: string } }).request;
      let host: string | null = null;
      let port: number | null = null;
      try {
        const url = new URL(String(request.origin));
        host = url.hostname;
        port = portOf(url.port) ?? (url.protocol === 'https:' ? 443 : 80);
      } catch {
        // 宛先の分からない要求として控える。
      }
      seen.push({ channel: 'undici:request:create', host, port, detail: `${request.method ?? ''} ${request.path ?? ''}` });
    });
  }, id);
  const blockedBefore = await a.blocked();
  return {
    async offenders(): Promise<string[]> {
      const main = await a.app.evaluate((_e, key) => (globalThis as unknown as { __trafficWatch: Record<string, MainTraffic[]> }).__trafficWatch[key]!.map((x) => ({ ...x })), id);
      const out = main
        .filter((x) => x.host === null || x.port === null || !LOCAL_HOSTS.has(x.host) || forbiddenPorts.includes(x.port))
        .map((x) => `main ${x.channel} ${x.host ?? '?'}:${x.port ?? '?'}${x.detail === '' ? '' : ` ${x.detail}`}`);
      const blocked = (await a.blocked()) - blockedBefore;
      if (blocked !== 0) out.push(`遮断 +${blocked}`);
      for (const u of renderer) out.push(`renderer ${u}`);
      return out;
    },
  };
}
