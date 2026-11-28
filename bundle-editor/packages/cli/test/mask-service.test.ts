// 隠しサブコマンド mask-service(詳細設計 §3.5.2・§4.11.1。test-unit/cli-edit.yml の UT-647〜UT-653・UT-W180)。
// main に引数の列と、差し替えた標準入力・標準出力の口を渡して起こす。worker_threads の Worker は、MaskServiceWorker を主スレッドで
// つなぐ偽物にする(作った数・URL・任意指定・terminate の回数を記録する)。sharp は本物を読み、読み込んだ時点を記録する。
// 期待は同じ入力を core の PanoramaMaskSession・checkExportOutput に直に通した結果と照らす。
import { EventEmitter } from 'node:events';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bundle, checkExportOutput, PanoramaMaskSession, ZipReader } from '@bundle-editor/core';
import { normalizeMask2d, normalizeVolume, resolveExportSettings, type Mask2d, type Volume } from '@bundle-editor/core/geometry';
import { WORKER_YOUNG_GENERATION_MB } from '../../core/src/workers/pool.ts';
import { makeMaskBundle, makeMaskProject, maskProjectText, prismVolume, rectMask2d, BOWTIE_POINTS, polygonVolume, makeTempDir, type TempDir } from '../../core/test/synth/index.ts';
import { main } from '../src/main.ts';
import { MASK_SERVICE_YOUNG_GENERATION_MB } from '../src/mask-service/service.ts';
import { MaskServiceWorker } from '../src/mask-service/worker.ts';
import type { InputSource, OutputSink } from '../src/output/json.ts';
import { timeout } from '../../core/test/timeout.ts';

/** 偽の Worker の記録(vi.mock の工場から見える所に置く)。 */
const hoisted = vi.hoisted(() => ({
  events: [] as string[],
  workers: [] as {
    readonly url: string;
    readonly options: { readonly workerData: unknown; readonly resourceLimits?: { readonly maxYoungGenerationSizeMb?: number } };
    terminated: number;
    emit(event: string, ...args: unknown[]): boolean;
  }[],
  Inner: null as unknown,
}));

vi.mock('node:worker_threads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:worker_threads')>();
  const { EventEmitter: Emitter } = await import('node:events');
  class FakeWorker extends Emitter {
    readonly url: string;
    readonly options: { readonly workerData: unknown };
    terminated = 0;
    #listener: ((m: unknown) => void) | null = null;
    constructor(url: URL, options: { readonly workerData: unknown }) {
      super();
      hoisted.events.push('worker');
      this.url = String(url);
      this.options = options;
      hoisted.workers.push(this);
      const Inner = hoisted.Inner as new (port: unknown, init: unknown) => unknown;
      new Inner(
        {
          postMessage: (m: unknown) => setImmediate(() => this.emit('message', structuredClone(m))),
          onMessage: (l: (m: unknown) => void) => {
            this.#listener = l;
          },
        },
        options.workerData,
      );
    }
    postMessage(m: unknown): void {
      setImmediate(() => this.#listener?.(structuredClone(m)));
    }
    terminate(): Promise<number> {
      this.terminated++;
      setImmediate(() => this.emit('exit', 1));
      return Promise.resolve(1);
    }
  }
  return { ...actual, Worker: FakeWorker };
});

// 全体を並べて流す負荷の下では、合成 nvr の sharp の処理と worker の往復が既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: timeout(60_000), hookTimeout: timeout(60_000) });

hoisted.Inner = MaskServiceWorker;

class FakeStdin extends EventEmitter implements InputSource {}

class Lines implements OutputSink {
  text = '';
  write(text: string): boolean {
    this.text += text;
    return true;
  }
  get lines(): Record<string, unknown>[] {
    return this.text
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  }
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
/** 条件が立つまで待つ(回数ではなく時間で打ち切る。全体を並べて流す負荷の下では sharp・worker の仕事が遅れるため)。 */
async function until(predicate: () => boolean, label: string, limitMs = 60_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error(`待ち切れない: ${label}`);
}

// ---- 合成 bundle(K。d0/00000 = P、d0/00001 = Q、d1/00000 = R) ----

const P = { dataset: 'd0', index: 0 } as const;
const Q = { dataset: 'd0', index: 1 } as const;
const R = { dataset: 'd1', index: 0 } as const;
/** P(サイト (10, 0, 1.5))の手前の柱。壁はパノラマの横 50 m。 */
const V1 = prismVolume('V1', [9, 11], [4, 6], [0, 3]) as unknown as Volume;
/** 壁の向こうの柱(P からは当たらない)。 */
const V2 = prismVolume('V2', [9, 11], [80, 82], [0, 3]) as unknown as Volume;
const BOWTIE = polygonVolume('B', BOWTIE_POINTS, [0, 1]) as unknown as Volume;

let tmp: TempDir;
let bundlePath: string;
let projectPath: string;
beforeAll(async () => {
  tmp = await makeTempDir('be-mask-service-');
  const made = await makeMaskBundle();
  bundlePath = await tmp.write('site.bundle', made.bytes);
  projectPath = await tmp.write(
    'site.mask.json',
    maskProjectText(makeMaskProject({ source: { fileName: 'site.bundle', size: made.bytes.length, serial: made.serial } })),
  );
});
afterAll(async () => {
  await tmp.dispose();
});

/** nvr の読み取りを待たせる・先頭 16 バイトを 0 にする(エントリ名で指す)。 */
const gates = new Map<string, Promise<void>>();
const zeroHead = new Set<string>();
const entryOf = (pano: { dataset: string; index: number }): string => `${pano.dataset}/pano/${String(pano.index).padStart(5, '0')}.nvr`;
function gate(pano: { dataset: string; index: number }): () => void {
  let release!: () => void;
  gates.set(entryOf(pano), new Promise<void>((resolve) => (release = resolve)));
  return () => {
    gates.delete(entryOf(pano));
    release();
  };
}

let savedSigint: NodeJS.SignalsListener[];
beforeEach(() => {
  hoisted.workers.length = 0;
  hoisted.events.length = 0;
  savedSigint = process.listeners('SIGINT') as NodeJS.SignalsListener[];
  process.removeAllListeners('SIGINT');
  const original = ZipReader.prototype.readBuffer;
  vi.spyOn(ZipReader.prototype, 'readBuffer').mockImplementation(async function (this: ZipReader, entry: Parameters<ZipReader['readBuffer']>[0]) {
    const name = typeof entry === 'number' ? '' : entry.name;
    const waiting = gates.get(name);
    if (waiting !== undefined) await waiting;
    const bytes = await original.call(this, entry);
    if (!zeroHead.has(name)) return bytes;
    const copy = Buffer.from(bytes);
    copy.fill(0, 0, 16);
    return copy;
  });
});
afterEach(() => {
  gates.clear();
  zeroHead.clear();
  vi.restoreAllMocks();
  process.removeAllListeners('SIGINT');
  for (const listener of savedSigint) process.on('SIGINT', listener);
});

interface Started {
  readonly stdin: FakeStdin;
  readonly out: Lines;
  readonly exited: Promise<number>;
  send(value: unknown): void;
  /** id の res(届くまで待つ)。 */
  res(id: number): Promise<Record<string, unknown>>;
  resOf(id: number): Record<string, unknown>[];
}

async function start(path = bundlePath, waitReady = true): Promise<Started> {
  const stdin = new FakeStdin();
  const out = new Lines();
  const exited = main(['mask-service', path], { stdout: out, stderr: new Lines(), stdin });
  const resOf = (id: number): Record<string, unknown>[] => out.lines.filter((l) => l['t'] === 'res' && l['id'] === id);
  const started: Started = {
    stdin,
    out,
    exited,
    send: (value) => stdin.emit('data', `${JSON.stringify(value)}\n`),
    res: async (id) => {
      await until(() => resOf(id).length > 0, `res ${id}`);
      return resOf(id)[0]!;
    },
    resOf,
  };
  if (waitReady) await until(() => out.lines.some((l) => l['t'] === 'ready'), 'ready');
  return started;
}

async function finish(s: Started): Promise<number> {
  s.stdin.emit('end');
  return s.exited;
}

/** 合成 bundle の地点のセッションを直に開く(期待の側)。 */
async function sessionOf(pano: { dataset: string; index: number }): Promise<PanoramaMaskSession> {
  const bundle = await Bundle.open(bundlePath);
  try {
    const ds = bundle.datasets.find((d) => d.folder === pano.dataset)!;
    const p = ds.panoramas.find((x) => x.index === pano.index)!;
    const bytes = await bundle.reader.readBuffer(p.nvrEntry!);
    return await PanoramaMaskSession.open(bytes, ds.panoramaFormat as 'equirect' | 'cubemap', p.nvrEntry!.name, {
      sitePosition: p.sitePosition,
      siteQuaternion: p.siteQuaternion,
    });
  } finally {
    await bundle.close();
  }
}

const fromBase64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));
const occlusionDefaults = resolveExportSettings({}).occlusion;

describe('UT-W180 mask-service は sharp を worker より先に読み込み、worker を 2 本だけ若い世代の上限 16 MB で、自分の拡張子に合う worker-entry から作る', () => {
  it('UT-W180 1・2. sharp の読み込みと Worker の生成の順・数・任意指定', async () => {
    // sharp を読み込んだ時点を記録する工場を付け、モジュールの表を空にしてから起こす(読み込みは 1 度目だけ工場を通るため)。
    vi.resetModules();
    vi.doMock('sharp', async (importOriginal) => {
      hoisted.events.push('sharp');
      return importOriginal();
    });
    const fresh = await import('../src/main.ts');
    hoisted.Inner = (await import('../src/mask-service/worker.ts')).MaskServiceWorker;
    hoisted.events.length = 0;
    const stdin = new FakeStdin();
    const out = new Lines();
    const exited = fresh.main(['mask-service', bundlePath], { stdout: out, stderr: new Lines(), stdin });
    await until(() => out.lines.some((l) => l['t'] === 'ready'), 'ready');
    expect(hoisted.events.indexOf('sharp')).toBeGreaterThanOrEqual(0);
    expect(hoisted.events.indexOf('sharp')).toBeLessThan(hoisted.events.indexOf('worker'));
    expect(hoisted.workers).toHaveLength(2);
    for (const w of hoisted.workers) {
      expect(w.options.resourceLimits?.maxYoungGenerationSizeMb).toBe(MASK_SERVICE_YOUNG_GENERATION_MB);
      expect(w.url.endsWith('mask-service/worker-entry.ts')).toBe(true);
    }
    stdin.emit('end');
    expect(await exited).toBe(0);
    vi.doUnmock('sharp');
    hoisted.Inner = MaskServiceWorker;
  });

  it('UT-W180 3. CLI の定数 MASK_SERVICE_YOUNG_GENERATION_MB は core の WORKER_YOUNG_GENERATION_MB と等しく、値は 16', () => {
    expect(MASK_SERVICE_YOUNG_GENERATION_MB).toBe(WORKER_YOUNG_GENERATION_MB);
    expect(MASK_SERVICE_YOUNG_GENERATION_MB).toBe(16);
  });
});

describe('UT-647 mask-service は両方の worker が開き終えてから ready を 1 度出し、overlay は正規化と既定値の解決をして PanoramaMaskSession の overlay と同じ区分を base64 で返す', () => {
  it('UT-647 a. 後回しの worker の open を遅らせると、急ぐ worker だけの時点では行が無い', async () => {
    let release!: () => void;
    const late = new Promise<void>((resolve) => (release = resolve));
    const original = Bundle.open.bind(Bundle);
    let calls = 0;
    vi.spyOn(Bundle, 'open').mockImplementation(async (path, options) => {
      const n = ++calls;
      const opened = await original(path, options);
      if (n === 2) await late;
      return opened;
    });
    const s = await start(bundlePath, false);
    await until(() => calls === 2, '2 本の open');
    for (let i = 0; i < 50; i++) await tick();
    expect(s.out.text).toBe('');
    release();
    await until(() => s.out.lines.length > 0, 'ready');
    for (let i = 0; i < 20; i++) await tick();
    expect(s.out.lines).toEqual([{ t: 'ready' }]);
    expect(await finish(s)).toBe(0);
  });

  it('UT-647 b・c. overlay の区分と invalid、隠れの設定の既定値の埋め方', async () => {
    const s = await start();
    const args = {
      pano: P,
      volumes: [
        { id: 'a', key: 'k-α', volume: V1 },
        { id: 'b', key: 'k-β', volume: BOWTIE },
      ],
      occlusion: {},
      level: 2,
      coarse: false,
    };
    s.send({ t: 'req', id: 1, op: 'overlay', args });
    const b = await s.res(1);
    s.send({ t: 'req', id: 2, op: 'overlay', args: { ...args, occlusion: { ...occlusionDefaults } } });
    const c = await s.res(2);
    expect(b['ok']).toBe(true);
    const value = b['value'] as { format: string; width: number; height: number; invalid: string[]; volumes: { id: string; rects: { face: number; x: number; y: number; width: number; height: number; classes: string }[] }[] };
    const session = await sessionOf(P);
    const expected = await session.overlay([{ ...normalizeVolume(V1), id: 'a' }], occlusionDefaults, { level: 2, coarse: false });
    expect(value.format).toBe(expected.format);
    expect([value.width, value.height]).toEqual([expected.width, expected.height]);
    expect(value.invalid).toEqual(['b']);
    expect(value.volumes.map((v) => v.id)).toEqual(['a']);
    const rects = value.volumes[0]!.rects.map((r) => ({ ...r, classes: fromBase64(r.classes) }));
    expect(rects).toEqual(expected.volumes[0]!.rects.map((r) => ({ ...r, classes: new Uint8Array(r.classes) })));
    expect(rects.length).toBeGreaterThan(0);
    expect(rects.some((r) => r.classes.includes(1))).toBe(true);
    expect(c['value']).toEqual(b['value']);
    expect(await finish(s)).toBe(0);
  });
});

describe('UT-648 mask-service の preview と checkOutput は core の口と同じ結果を返し、checkOutput の誤りは ok: false の error で返す', () => {
  it('UT-648 a. preview は session.preview と完全一致する', async () => {
    const s = await start();
    const mask = { ...rectMask2d('M1', P, [-10, 10], [80, 100]), panorama: { method: 'gaussian' } } as unknown as Mask2d;
    const exportSettings = { panorama: { method: 'gaussian' as const } };
    s.send({ t: 'req', id: 1, op: 'preview', args: { pano: P, volumes: [{ id: 'V1', key: 'k1', volume: V1 }], masks2d: [mask], export: exportSettings } });
    const res = await s.res(1);
    expect(res['ok']).toBe(true);
    const tiles = (res['value'] as { tiles: { index: number; mime: string; data: string }[] }).tiles;
    const session = await sessionOf(P);
    const expected = await session.preview([normalizeVolume(V1)], [normalizeMask2d(mask)], resolveExportSettings(exportSettings));
    expect(expected.length).toBeGreaterThan(0);
    expect(tiles.map((x) => ({ index: x.index, mime: x.mime, data: Buffer.from(x.data, 'base64') }))).toEqual(
      expected.map((x) => ({ index: x.index, mime: x.mime, data: Buffer.from(x.data) })),
    );
    expect(await finish(s)).toBe(0);
  });

  it('UT-648 b・c. checkOutput は checkExportOutput と同じ値、入力と同じ出力は OUTPUT_SAME_AS_INPUT で続ける', async () => {
    const existing = await tmp.write('out.bundle', 'x');
    const s = await start();
    const args = { input: bundlePath, project: projectPath, output: existing };
    s.send({ t: 'req', id: 1, op: 'checkOutput', args });
    const b = await s.res(1);
    expect(b).toEqual({ t: 'res', id: 1, ok: true, value: JSON.parse(JSON.stringify(await checkExportOutput(args))) });
    expect((b['value'] as { existing: string[] }).existing).toContain('bundle');
    s.send({ t: 'req', id: 2, op: 'checkOutput', args: { ...args, output: bundlePath } });
    const c = await s.res(2);
    expect(c['ok']).toBe(false);
    expect((c['error'] as { code: string }).code).toBe('OUTPUT_SAME_AS_INPUT');
    expect(c['error']).toHaveProperty('params');
    // 続く要求に応える。
    s.send({ t: 'req', id: 3, op: 'checkOutput', args });
    expect((await s.res(3))['ok']).toBe(true);
    expect(await finish(s)).toBe(0);
  });
});

describe('UT-649 急ぐ worker は 1 つずつ走らせ、着手前は op ごとに最後の 1 つだけを持って checkOutput → overlay → preview の順に着手し、差し替え・取り消しは ABORTED、応答は要求ごとにちょうど 1 度', () => {
  const overlay = (id: number) => ({ t: 'req', id, op: 'overlay', args: { pano: P, volumes: [{ id: 'V1', key: 'k1', volume: V1 }], occlusion: {}, level: 0, coarse: true } });
  const preview = (id: number) => ({ t: 'req', id, op: 'preview', args: { pano: P, volumes: [{ id: 'V1', key: 'k1', volume: V1 }], masks2d: [], export: {} } });
  const check = (id: number) => ({ t: 'req', id, op: 'checkOutput', args: { input: bundlePath, project: projectPath, output: join(tmp.path, 'x.bundle') } });

  it('UT-649 a. O1 の間に R1・O2・O3・C1: O2 は ABORTED、着手は C1 → O3 → R1', async () => {
    const s = await start();
    const release = gate(P);
    s.send(overlay(1));
    for (let i = 0; i < 20; i++) await tick();
    for (const m of [preview(10), overlay(2), overlay(3), check(20)]) s.send(m);
    expect(await s.res(2)).toMatchObject({ ok: false, error: { code: 'ABORTED' } });
    release();
    await Promise.all([1, 3, 10, 20].map((id) => s.res(id)));
    const order = s.out.lines.filter((l) => l['t'] === 'res').map((l) => l['id']);
    expect(order).toEqual([2, 1, 20, 3, 10]);
    for (const id of [1, 3, 10, 20]) expect(s.resOf(id)[0]!['ok']).toBe(true);
    for (const id of [1, 2, 3, 10, 20]) expect(s.resOf(id)).toHaveLength(1);
    expect(await finish(s)).toBe(0);
  });

  it('UT-649 b. 着手前の O2 と走っている R1 の取り消しは ABORTED、応答済み・知らない id の取り消しは何も出さない', async () => {
    const s = await start();
    s.send(check(5));
    await s.res(5);
    const release = gate(P);
    const previewSpy = vi.spyOn(PanoramaMaskSession.prototype, 'preview');
    s.send(preview(1));
    for (let i = 0; i < 20; i++) await tick();
    s.send(overlay(2));
    s.send({ t: 'cancel', id: 2 });
    expect(await s.res(2)).toMatchObject({ ok: false, error: { code: 'ABORTED' } });
    s.send({ t: 'cancel', id: 1 });
    s.send({ t: 'cancel', id: 5 });
    s.send({ t: 'cancel', id: 999 });
    for (let i = 0; i < 20; i++) await tick();
    release();
    expect(await s.res(1)).toMatchObject({ ok: false, error: { code: 'ABORTED' } });
    // 中断は signal で見るので、タイルを 1 枚も作らずに止まる。
    const ran = previewSpy.mock.results[0];
    if (ran !== undefined) await expect(ran.value as Promise<unknown>).rejects.toMatchObject({ code: 'ABORTED' });
    for (let i = 0; i < 20; i++) await tick();
    for (const id of [1, 2, 5]) expect(s.resOf(id)).toHaveLength(1);
    expect(s.out.lines.filter((l) => l['t'] === 'res')).toHaveLength(3);
    expect(await finish(s)).toBe(0);
  });
});

describe('UT-650 count は item ごとに当たった鍵と examinedTiles の counted を出してから応答し、読めない地点は error の counted で続け、新しい count は前のものを地点の区切りで ABORTED にする', () => {
  const countArgs = (items: unknown[]) => ({
    volumes: [
      { key: 'k1', volume: V1 },
      { key: 'k2', volume: V2 },
    ],
    occlusion: {},
    items,
  });

  it('UT-650 a. P・Q(読めない)・R の順に counted を出してから res', async () => {
    zeroHead.add(entryOf(Q));
    const s = await start();
    s.send({ t: 'req', id: 1, op: 'count', args: countArgs([{ pano: P, keys: ['k1', 'k2'] }, { pano: Q, keys: ['k1'] }, { pano: R, keys: ['k2'] }]) });
    expect(await s.res(1)).toEqual({ t: 'res', id: 1, ok: true, value: null });
    const counted = s.out.lines.filter((l) => l['t'] === 'counted');
    expect(counted.map((c) => c['pano'])).toEqual([P, Q, R]);
    const expected = await (await sessionOf(P)).hits([{ ...normalizeVolume(V1), id: 'k1' }, { ...normalizeVolume(V2), id: 'k2' }], occlusionDefaults);
    expect(expected.volumes).toEqual(['k1']);
    expect(counted[0]!['hits']).toEqual(['k1']);
    expect(typeof counted[0]!['examinedTiles']).toBe('number');
    expect(counted[1]!['error']).toMatchObject({ code: 'NVR_FORMAT' });
    expect(counted[1]!['error']).toHaveProperty('params');
    expect(counted[2]).toHaveProperty('hits');
    const lines = s.out.lines;
    expect(lines.findIndex((l) => l['t'] === 'res')).toBeGreaterThan(lines.findLastIndex((l) => l['t'] === 'counted'));
    expect(await finish(s)).toBe(0);
  });

  it('UT-650 b. 1 つ目の counted の直後の新しい count は前のものを ABORTED にする', async () => {
    const s = await start();
    const release = gate(Q);
    s.send({ t: 'req', id: 1, op: 'count', args: countArgs([{ pano: P, keys: ['k1', 'k2'] }, { pano: Q, keys: ['k1'] }, { pano: R, keys: ['k2'] }]) });
    await until(() => s.out.lines.some((l) => l['t'] === 'counted'), '1 つ目の counted');
    s.send({ t: 'req', id: 2, op: 'count', args: countArgs([{ pano: R, keys: ['k2'] }]) });
    for (let i = 0; i < 20; i++) await tick();
    release();
    expect(await s.res(1)).toMatchObject({ ok: false, error: { code: 'ABORTED' } });
    expect(await s.res(2)).toEqual({ t: 'res', id: 2, ok: true, value: null });
    const old = s.out.lines.filter((l) => l['t'] === 'counted' && l['id'] === 1);
    expect(old[0]!['pano']).toEqual(P);
    expect(old.length).toBeLessThanOrEqual(2);
    expect(old.some((l) => (l['pano'] as { dataset: string }).dataset === R.dataset)).toBe(false);
    expect(s.out.lines.filter((l) => l['t'] === 'counted' && l['id'] === 2).map((l) => l['pano'])).toEqual([R]);
    expect(await finish(s)).toBe(0);
  });
});

describe('UT-651 mask-service は bundle を開けないとき・worker が止まったとき fatal を出して 2 で終え、worker を起こし直さない', () => {
  it('UT-651 a. 無いパスは ready を出さずに fatal INPUT_NOT_FOUND を 1 行、2', async () => {
    const s = await start(join(tmp.path, 'none.bundle'), false);
    expect(await s.exited).toBe(2);
    const lines = s.out.lines;
    expect(lines.filter((l) => l['t'] === 'ready')).toEqual([]);
    expect(lines.filter((l) => l['t'] === 'fatal')).toHaveLength(1);
    expect(lines[0]).toMatchObject({ t: 'fatal', code: 'INPUT_NOT_FOUND' });
    expect(lines[0]).toHaveProperty('params');
  });

  it('UT-651 b. 後回しの worker の error c. 急ぐ worker の異常終了は fatal を 1 行出して 2、worker は 2 本のまま', async () => {
    for (const [index, event, arg] of [
      [1, 'error', new Error('boom')],
      [0, 'exit', 1],
    ] as const) {
      hoisted.workers.length = 0;
      const s = await start();
      hoisted.workers[index]!.emit(event, arg);
      expect(await s.exited).toBe(2);
      expect(s.out.lines.filter((l) => l['t'] === 'fatal')).toHaveLength(1);
      expect(hoisted.workers).toHaveLength(2);
    }
  });
});

describe('UT-652 mask-service は標準入力の終わりと SIGINT で worker を止めて bundle を閉じ 0 で終わり、作業領域もファイルも作らない', () => {
  const ownWorkDirs = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith(`bundle-editor-${process.pid}-`));
  for (const how of ['a. 標準入力の end', 'b. SIGINT'] as const) {
    it(`UT-652 ${how}`, async () => {
      const beforeTmp = ownWorkDirs();
      const beforeDir = readdirSync(dirname(bundlePath)).sort();
      const closeSpy = vi.spyOn(Bundle.prototype, 'close');
      const s = await start();
      s.send({ t: 'req', id: 1, op: 'overlay', args: { pano: P, volumes: [{ id: 'V1', key: 'k1', volume: V1 }], occlusion: {}, level: 0, coarse: true } });
      expect((await s.res(1))['ok']).toBe(true);
      if (how.startsWith('a')) s.stdin.emit('end');
      else process.emit('SIGINT', 'SIGINT');
      expect(await s.exited).toBe(0);
      expect(hoisted.workers.map((w) => w.terminated)).toEqual([1, 1]);
      expect(closeSpy).toHaveBeenCalledTimes(2);
      expect(ownWorkDirs()).toEqual(beforeTmp);
      expect(readdirSync(dirname(bundlePath)).sort()).toEqual(beforeDir);
    });
  }
});

describe('UT-653 mask-service は読めない行(JSON でない・t を知らない・id が整数でない)を捨てて続ける', () => {
  it('UT-653 読めない行の後の割れた行に応える', async () => {
    const s = await start();
    const args = { input: bundlePath, project: projectPath, output: join(tmp.path, 'y.bundle') };
    s.stdin.emit('data', 'not json\n');
    s.send({ t: 'nope', id: 1 });
    s.send({ t: 'req', id: 1.5, op: 'checkOutput', args });
    s.send({ t: 'req', id: '2', op: 'checkOutput', args });
    const text = `${JSON.stringify({ t: 'req', id: 3, op: 'checkOutput', args })}\n`;
    s.stdin.emit('data', Buffer.from(text.slice(0, 10)));
    s.stdin.emit('data', Buffer.from(text.slice(10)));
    await s.res(3);
    for (let i = 0; i < 20; i++) await tick();
    expect(s.out.lines.filter((l) => l['t'] === 'res').map((l) => l['id'])).toEqual([3]);
    expect(s.out.lines.some((l) => l['t'] === 'fatal')).toBe(false);
    expect(await finish(s)).toBe(0);
  });
});
