// 上面図の worker を起こす・止める(詳細設計 §76.1.3)。bundle-editor の test/reader/top-view-host.test.ts(UT-2019〜UT-2021・UT-W352)を移し、
// 束ねた実物の worker を見本の NVD の点群で流す試験を足した。test-unit/top-view.yml の UT-9829〜UT-9833。
import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_NVD_FOLDER, makeSampleNvd } from '../../../e2e/fake-ivion/sample-bundle.ts';
import { ESM_REQUIRE_BANNER } from '../../../scripts/esm-require.ts';
import { TopViewHost, type TopViewFromWorker, type TopViewToWorker, type TopViewWorkerData, type TopViewWorkerLike } from '../../../src/main/bundle/reader/top-view-host.ts';
import { TOP_VIEW_MIN_RESOLUTION, topViewFloorZ } from '../../../src/main/bundle/reader/top-view.ts';
import { useTmp } from '../helpers.ts';
import { decodeRgbaPng } from './rgba-png.ts';

const tmp = useTmp();

class FakeWorker extends EventEmitter {
  readonly posted: TopViewToWorker[] = [];
  terminated = 0;
  readonly exitOnStop: boolean;
  constructor(exitOnStop: boolean) {
    super();
    this.exitOnStop = exitOnStop;
  }
  postMessage(message: TopViewToWorker): void {
    this.posted.push(message);
    if (this.exitOnStop) queueMicrotask(() => this.emit('exit', 0));
  }
  terminate(): Promise<number> {
    this.terminated++;
    return Promise.resolve(1);
  }
  receive(message: TopViewFromWorker): void {
    this.emit('message', message);
  }
}

const DATA: TopViewWorkerData = { metadataText: '{}', hierarchyBytes: new Uint8Array([1]), octreePath: '/w/o', floorZ: 1.5 };
const DONE: TopViewFromWorker = { t: 'done', png: new Uint8Array([9]), resolution: 0.1, origin: [1, 2, 0] };

function make(exitOnStop = true) {
  const worker = new FakeWorker(exitOnStop);
  const spawned: TopViewWorkerData[] = [];
  const host = new TopViewHost((data) => {
    spawned.push(data);
    return worker as unknown as TopViewWorkerLike;
  });
  return { worker, spawned, host };
}

afterEach(() => vi.useRealTimers());

describe('UT-9829 TopViewHost.build は材料を workerData で渡して worker を 1 つ起こし、done の素材を返す', () => {
  it('UT-9829 起こす材料と結果', async () => {
    const { host, worker, spawned } = make();
    const result = host.build(DATA);
    expect(spawned).toEqual([DATA]);
    worker.receive(DONE);
    expect(await result).toEqual(DONE);
  });
});

describe('UT-9830 TopViewHost.build の empty・failed・先に来た exit・error は作れないものとして返し、例外にしない', () => {
  it('UT-9830 a〜e', async () => {
    const run = async (act: (w: FakeWorker) => void): Promise<TopViewFromWorker> => {
      const { host, worker } = make();
      const result = host.build(DATA);
      act(worker);
      return result;
    };
    expect(await run((w) => w.receive({ t: 'empty' }))).toEqual({ t: 'empty' });
    expect(await run((w) => w.receive({ t: 'failed' }))).toEqual({ t: 'failed' });
    expect(await run((w) => w.emit('exit', 1))).toEqual({ t: 'failed' });
    expect(await run((w) => w.emit('error', new Error('x')))).toEqual({ t: 'failed' });
    const thrown = new TopViewHost(() => {
      throw new Error('起こせない');
    });
    expect(await thrown.build(DATA)).toEqual({ t: 'failed' });
  });
});

describe('UT-9831 TopViewHost.shutdown は走っている worker に stop を送って待ち、返らなければ 2,000 ms で打ち切る', () => {
  it('UT-9831 a 走っていない', async () => {
    const { host, worker, spawned } = make();
    await host.shutdown();
    expect(worker.posted).toEqual([]);
    expect(host.stopped).toBe(true);
    expect(await host.build(DATA)).toEqual({ t: 'failed' });
    expect(spawned).toEqual([]);
  });
  it('UT-9831 b stop の後に exit', async () => {
    const { host, worker } = make();
    void host.build(DATA);
    await host.shutdown();
    expect(worker.posted).toEqual([{ t: 'stop' }]);
    expect(worker.terminated).toBe(0);
  });
  it('UT-9831 c exit しない', async () => {
    vi.useFakeTimers();
    const { host, worker } = make(false);
    void host.build(DATA);
    const done = host.shutdown();
    await vi.advanceTimersByTimeAsync(1999);
    expect(worker.terminated).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(worker.terminated).toBe(1);
    await done;
  });
});

describe('UT-9832 TopViewHost の枝: 結果の後の exit を無視する・shutdown を 2 回呼んでも 1 回だけ止める・終わった後の shutdown は stop を送らない', () => {
  it('UT-9832 a〜c', async () => {
    const a = make();
    const ra = a.host.build(DATA);
    a.worker.receive(DONE);
    a.worker.emit('exit', 1);
    expect(await ra).toEqual(DONE);
    const b = make();
    void b.host.build(DATA);
    await Promise.all([b.host.shutdown(), b.host.shutdown()]);
    expect(b.worker.posted).toHaveLength(1);
    const c = make();
    const rc = c.host.build(DATA);
    c.worker.receive(DONE);
    c.worker.emit('exit', 0);
    await rc;
    await c.host.shutdown();
    expect(c.worker.posted).toEqual([]);
  });
});

describe('UT-9833 束ねた実物の worker は、見本の NVD の点群で黒の画素の上面図(done)を作って終わる(詳細設計 §76.1.3)', () => {
  it('scripts/build.ts と同じ設定で束ねた top-view-worker.mjs を TopViewHost で起こす', { timeout: 120_000 }, async () => {
    const dir = tmp();
    const outfile = join(dir, 'top-view-worker.mjs');
    await build({ entryPoints: [join(process.cwd(), 'src/main/bundle/reader/top-view-worker.ts')], bundle: true, outfile, external: ['electron'], platform: 'node', target: 'node24', format: 'esm', banner: { js: ESM_REQUIRE_BANNER }, logLevel: 'silent' });
    const nvd = await makeSampleNvd();
    const file = (name: string): Buffer => nvd.files.get(`${SAMPLE_NVD_FOLDER}/${name}`)!;
    // 読み取りプロセスの作業フォルダと同じく、octree.bin は解凍したファイルのパスで渡す。
    const octreePath = join(dir, 'octree.bin');
    writeFileSync(octreePath, file('cloud/octree.bin'));
    // 床の高さは全パノラマの足元(データセット座標)から。
    const infos = [...nvd.files.entries()].filter(([name]) => name.endsWith('-info.json')).map(([, bytes]) => JSON.parse(bytes.toString('utf8')) as { cam_head: { position: number[] }; footprint?: { position: number[] } });
    expect(infos.length).toBeGreaterThan(0);
    const floorZ = topViewFloorZ(infos.map((i) => ({ position: i.cam_head.position, footprint: i.footprint?.position ?? null })))!;
    const data: TopViewWorkerData = { metadataText: file('cloud/metadata.json').toString('utf8'), hierarchyBytes: new Uint8Array(file('cloud/hierarchy.bin')), octreePath, floorZ };
    const host = new TopViewHost((d) => new Worker(outfile, { workerData: d }));
    const result = await host.build(data);
    if (result.t !== 'done') throw new Error(`done でない: ${JSON.stringify(result)}`);
    expect(result.resolution).toBeGreaterThanOrEqual(TOP_VIEW_MIN_RESOLUTION);
    expect(result.origin[2]).toBe(0);
    const png = decodeRgbaPng(result.png);
    expect([png.depth, png.colorType]).toEqual([8, 6]);
    let filled = 0;
    let colored = 0;
    for (let k = 0; k < png.data.length; k += 4) {
      if (png.data[k] !== 0 || png.data[k + 1] !== 0 || png.data[k + 2] !== 0) colored++;
      if (png.data[k + 3]! > 0) filled++;
    }
    expect(colored).toBe(0);
    expect(filled).toBeGreaterThan(0);
    await host.shutdown();
  });
});
