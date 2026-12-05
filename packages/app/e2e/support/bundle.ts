// bundle を開く E2E の補助(詳細設計 §72.6.6・§72.9)。見本の bundle を作業フォルダへ書き、ファイルを選ぶダイアログの代わりに
// SITE_VANTAGE_TEST_BUNDLE_PICK でそのパスを返すようにしてアプリを起こす。パスは起動ごとに 1 つなので、中身を替えるときは同じパスへ書き直す。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Request } from '@playwright/test';
import { expect } from '@playwright/test';
import type { FakeInstall } from '../fake-inference/install.ts';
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

/** launchWithBundle の指定。 */
export interface BundleLaunchOptions extends LaunchOptions {
  /** 書く bundle の中身(既定は見本の bundle。zip でないファイルも渡せる)。 */
  readonly content?: Buffer;
  readonly fileName?: string;
  /** 推論の部品の導入(writeFakeInstall など)。作業フォルダを消した後にその下へ書き、返した env を起こすときに足す。 */
  readonly install?: (workDir: string) => FakeInstall;
  /** 簡易物理・メッシュ化のクロップの箱。起こす前に settings.json の crops に記録の鍵・サイト 1 の行として書く(serial は cropSerial、既定は見本の serial)。 */
  readonly crop?: unknown;
  readonly cropSerial?: string;
  /** bundle を書いた後・起こす前に呼ぶ(隣にファイルを置くなど)。 */
  readonly beforeLaunch?: (path: string) => void;
}

/**
 * 作業フォルダを消して作り直し、bundle のファイル(既定は見本の bundle)を書き、推論の部品の導入とクロップの箱を置いてから起こす。
 * 導入は作業フォルダの下に置くので、起こし直し(close → launch)でも残る。
 */
export async function launchWithBundle(options: BundleLaunchOptions): Promise<BundleApp> {
  const probe = new AppHandle(options);
  rmSync(probe.workDir, { recursive: true, force: true });
  const dir = join(probe.workDir, 'bundles');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, options.fileName ?? 'sample-office.bundle');
  writeFileSync(path, options.content ?? (await makeSampleBundle()).bytes);
  const installEnv = options.install?.(probe.workDir).env ?? {};
  if (options.crop !== undefined) writeBundleCrop(probe.userData, options.crop, options.cropSerial);
  options.beforeLaunch?.(path);
  const app = new AppHandle({ ...options, extraEnv: { ...options.extraEnv, ...installEnv, [TEST_BUNDLE_PICK_ENV]: path } });
  await app.launch();
  return { app, path };
}

/** bundle の唯一のサイトの番号(src/main/bundle/bundle-rows.ts の BUNDLE_SITE_ID と同じ)。 */
export const BUNDLE_SITE_ID = 1;

/** settings.json の crops の 1 行(ここで見る項目だけ)。 */
interface CropRow {
  readonly instanceId: string;
  readonly siteId: number;
  readonly box: unknown;
}

/**
 * user-data の settings.json の crops に、bundle の記録の鍵・サイト 1 の箱を置く(同じ組の行は置き換え、ほかの設定は残す)。アプリを閉じている間に呼ぶ。
 * IVION の手順 CB と同じく、簡易物理・メッシュ化はクロップが要る。
 */
export function writeBundleCrop(userData: string, box: unknown, serial: string = SAMPLE_SERIAL): void {
  const path = join(userData, 'settings.json');
  const settings = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as { version?: number; crops?: CropRow[] }) : { version: 1 };
  const instanceId = sampleRecordKey(serial);
  const crops: CropRow[] = [...(settings.crops ?? []).filter((r) => !(r.instanceId === instanceId && r.siteId === BUNDLE_SITE_ID)), { instanceId, siteId: BUNDLE_SITE_ID, box }];
  mkdirSync(userData, { recursive: true });
  writeFileSync(path, JSON.stringify({ ...settings, crops }, null, 2));
}

/** 同じ bundle の行を開き直して落ち着くのを待つ(起こし直した後。行は 1 つ)。 */
export async function reopenBundle(a: AppHandle): Promise<void> {
  await a.openLeftSection('site');
  await expect(bundleRow(a)).toHaveCount(1);
  await bundleRow(a).getByTestId('instance-open').click();
  await waitBundleOpened(a);
}

/** bundle の行(左パネルの入口の一覧)。 */
export const bundleRow = (a: AppHandle) => a.page.locator('[data-testid=instance-row][data-kind=bundle]');

/** 開き終えて落ち着くまで待つ: bundle の行が開いた状態で、データセットの行が出て、点群が描かれる。 */
export async function waitBundleOpened(a: AppHandle): Promise<void> {
  await expect(bundleRow(a)).toHaveAttribute('data-state', 'open', { timeout: WAIT_MS });
  await expect(a.page.locator('[data-testid=dataset-list] [data-testid=dataset-row]')).toHaveCount(1, { timeout: WAIT_MS });
  await a.waitSettled();
}

/** 入口の行を消して bundle を閉じる(bundle-open.spec.ts の FT-5041 と同じ手順。確かめのダイアログの文は見ない)。 */
export async function removeBundle(a: AppHandle): Promise<void> {
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-menu').click();
  await a.testId('instance-remove').click();
  await a.testId('dialog-remove').click();
  await expect(bundleRow(a)).toHaveCount(0);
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
  /**
   * 見張りを始めてからの、許さない通信を 1 件ずつの文字列で返す(無ければ空)。
   * つなぐ途中のソケット(宛先がまだ分からない)は、宛先が埋まるまで少し(TRAFFIC_SETTLE_MS まで)待ち直してから判定する。
   */
  offenders(): Promise<string[]>;
  /** 見張りを外す(main の購読とレンダラの要求の聞き手)。アプリを閉じた後に呼んでもよい。 */
  stop(): Promise<void>;
}

/** offenders() が宛先の埋まるのを待つ上限(ms)。 */
const TRAFFIC_SETTLE_MS = 3_000;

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
  const onRequest = (r: Request): void => {
    const u = r.url();
    if (!/^(app|blob|data|devtools):/.test(u)) renderer.push(u);
  };
  a.page.on('request', onRequest);
  await a.app.evaluate((_e, key) => {
    const dc = process.getBuiltinModule('node:diagnostics_channel') as typeof import('node:diagnostics_channel');
    type Entry = { channel: string; host: string | null; port: number | null; detail: string };
    type Watch = { seen: Entry[]; stop(): void };
    const seen: Entry[] = [];
    const listeners: [string, (message: unknown) => void][] = [];
    const subscribe = (name: string, fn: (message: unknown) => void): void => {
      dc.subscribe(name, fn);
      listeners.push([name, fn]);
    };
    // 追ったソケットに付けた once の聞き手(stop で外す。まだ発火していないものが残らないように)。
    const socketCleanups: (() => void)[] = [];
    const store = ((globalThis as unknown as { __trafficWatch?: Record<string, Watch> }).__trafficWatch ??= {});
    store[key] = {
      seen,
      stop: () => {
        listeners.forEach(([name, fn]) => dc.unsubscribe(name, fn));
        socketCleanups.splice(0).forEach((cleanup) => cleanup());
      },
    };
    const portOf = (text: string | undefined): number | null => (text === undefined || text === '' ? null : Number(text));
    subscribe('http.client.request.start', (message) => {
      const request = (message as { request: { host?: string; protocol?: string; method?: string; path?: string; getHeader(name: string): unknown } }).request;
      const header = String(request.getHeader('host') ?? '');
      const port = /:(\d+)$/.exec(header)?.[1];
      seen.push({ channel: 'http.client.request.start', host: request.host ?? null, port: port === undefined ? (request.protocol === 'https:' ? 443 : 80) : Number(port), detail: `${request.method ?? ''} ${request.path ?? ''}` });
    });
    subscribe('net.client.socket', (message) => {
      // 知らせの時点ではまだつないでいないので、宛先はつなぐ試み・名前の引き・つないだ後の値から埋める。
      const socket = (message as { socket: import('node:net').Socket }).socket;
      const entry: Entry = { channel: 'net.client.socket', host: null, port: null, detail: '' };
      seen.push(entry);
      const onAttempt = (ip: string, port: number): void => {
        entry.host ??= ip;
        entry.port ??= port;
      };
      const onLookup = (_error: unknown, _address: unknown, _family: unknown, host: string): void => void (entry.host = host);
      const onConnect = (): void => {
        entry.host ??= socket.remoteAddress ?? null;
        entry.port ??= socket.remotePort ?? null;
      };
      socket.once('connectionAttempt', onAttempt);
      socket.once('lookup', onLookup);
      socket.once('connect', onConnect);
      socketCleanups.push(() => {
        socket.off('connectionAttempt', onAttempt);
        socket.off('lookup', onLookup);
        socket.off('connect', onConnect);
      });
    });
    subscribe('undici:request:create', (message) => {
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
  const readMain = (): Promise<MainTraffic[]> =>
    a.app.evaluate((_e, key) => (globalThis as unknown as { __trafficWatch: Record<string, { seen: MainTraffic[] }> }).__trafficWatch[key]!.seen.map((x) => ({ ...x })), id);
  const pending = (x: MainTraffic): boolean => x.host === null || x.port === null;
  return {
    async offenders(): Promise<string[]> {
      let main = await readMain();
      const deadline = Date.now() + TRAFFIC_SETTLE_MS;
      while (main.some(pending) && Date.now() < deadline) {
        await a.page.waitForTimeout(100);
        main = await readMain();
      }
      const out = main
        .filter((x) => x.host === null || x.port === null || !LOCAL_HOSTS.has(x.host) || forbiddenPorts.includes(x.port))
        .map((x) => `main ${x.channel} ${x.host ?? '?'}:${x.port ?? '?'}${x.detail === '' ? '' : ` ${x.detail}`}`);
      const blocked = (await a.blocked()) - blockedBefore;
      if (blocked !== 0) out.push(`遮断 +${blocked}`);
      for (const u of renderer) out.push(`renderer ${u}`);
      return out;
    },
    async stop(): Promise<void> {
      a.page.off('request', onRequest);
      await a.app
        .evaluate((_e, key) => {
          const store = (globalThis as unknown as { __trafficWatch?: Record<string, { stop(): void }> }).__trafficWatch;
          store?.[key]?.stop();
          delete store?.[key];
        }, id)
        .catch(() => undefined);
    },
  };
}
