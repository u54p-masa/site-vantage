// ReaderService の op topViewMap(詳細設計 §3.21.2・§4.75.7・§5.58.3。test-unit/nvd-top-view.yml の UT-2022〜UT-2027)。worker は偽物で、点群と地点は合成の bundle。
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudStore } from '../../src/reader/cloud-store.ts';
import { OverlapHost } from '../../src/reader/overlap-host.ts';
import type { TopViewFromWorker, TopViewToWorker, TopViewWorkerData, TopViewWorkerLike } from '../../src/reader/top-view-host.ts';
import { WorkDir } from '../../src/reader/work-dir.ts';
import type { TopViewAssets } from '../../src/shared/protocol.ts';
import { makeSiteModel, type ViewerDataset } from '../synth/viewer.ts';
import { connectReader } from '../synth/viewer.ts';
import { errorOf, openViewer, valueOf, type Opened } from './helpers.ts';

const floorMock = vi.hoisted(() => ({ none: false }));
vi.mock('../../src/shared/floors.ts', async (original) => {
  const m = await original<typeof import('../../src/shared/floors.ts')>();
  return { ...m, floorIndexOf: (...a: Parameters<typeof m.floorIndexOf>) => (floorMock.none ? null : m.floorIndexOf(...a)) };
});

class FakeWorker extends EventEmitter {
  readonly posted: TopViewToWorker[] = [];
  readonly data: TopViewWorkerData;
  constructor(data: TopViewWorkerData) {
    super();
    this.data = data;
  }
  postMessage(message: TopViewToWorker): void {
    this.posted.push(message);
    queueMicrotask(() => this.emit('exit', 0));
  }
  terminate(): Promise<number> {
    return Promise.resolve(1);
  }
  receive(message: TopViewFromWorker): void {
    this.emit('message', message);
    this.emit('exit', 0);
  }
}

const DONE: TopViewFromWorker = { t: 'done', png: new Uint8Array([1, 2]), colorPng: new Uint8Array([3]), resolution: 0.5, origin: [1, 2, 0] };
const atZ = (name: string, z: number) => ({ name, camHead: [0, 0, z + 1.5] as const, footprint: [0, 0, z] as const });
const DS = (over: Partial<ViewerDataset> = {}): ViewerDataset => ({ folder: 'ds', cloud: {}, panoramas: [atZ('00000', 0), atZ('00001', 10), atZ('00002', 10)], ...over });
const topViewWarnings = (o: Opened) => o.reader.received.filter((m) => m.t === 'warning' && m.code === 'TOP_VIEW_UNAVAILABLE');

let opened: Opened | null = null;
afterEach(async () => {
  await opened?.dispose();
  opened = null;
  vi.restoreAllMocks();
});

async function open(datasets: readonly ViewerDataset[], siteModel: string | null = null) {
  const workers: FakeWorker[] = [];
  const waiters: (() => void)[] = [];
  opened = await openViewer(
    { datasets, siteModel },
    {
      topViewSpawn: (data) => {
        const w = new FakeWorker(data);
        workers.push(w);
        for (const r of waiters.splice(0)) r();
        return w as unknown as TopViewWorkerLike;
      },
    },
  );
  const worker = async (index: number): Promise<FakeWorker> => {
    while (workers.length <= index) await new Promise<void>((r) => waiters.push(r));
    return workers[index]!;
  };
  return { o: opened, workers, worker };
}

describe('UT-2022 op topViewMap は CloudStore.source と床の高さから図を作り、TopViewAssets で返す', () => {
  it('UT-2022 材料と応答', async () => {
    const source = vi.spyOn(CloudStore.prototype, 'source');
    const { o, worker } = await open([DS()]);
    const before = o.summary;
    const res = o.reader.request('topViewMap', { dataset: 0 }, 'map').response;
    const w = await worker(0);
    const src = await source.mock.results[0]!.value;
    expect(w.data.metadataText).toBe(src.metadataText);
    expect(Buffer.from(w.data.hierarchyBytes).equals(Buffer.from(src.hierarchyBytes))).toBe(true);
    expect(w.data.octreePath).toBe(src.octreePath);
    expect(w.data.floorZ).toBe(10);
    w.receive(DONE);
    const assets = await valueOf<TopViewAssets>(res);
    expect({ ...assets, png: [...assets.png], colorPng: [...assets.colorPng!] }).toEqual({ png: [1, 2], colorPng: [3], resolution: 0.5, origin: [1, 2, 0] });
    expect(topViewWarnings(o)).toEqual([]);
    expect(await valueOf(o.reader.request('mapAssets', { dataset: 0 }, 'map').response)).toBeNull();
    expect(o.summary).toBe(before);
    expect(before.datasets[0]!.hasMap).toBe(false);
  });
});

describe('UT-2023 床の高さの対象は mapFloor の階の地点で、mapFloor が null か同じ階の地点が無ければ全地点', () => {
  const PANOS = [atZ('00000', 0), atZ('00001', 0), atZ('00002', 1), atZ('00003', 10), atZ('00004', 10)];
  const floorZ = async (siteModel: string | null): Promise<number> => {
    const { o, worker } = await open([DS({ panoramas: PANOS })], siteModel);
    const res = o.reader.request('topViewMap', { dataset: 0 }, 'map').response;
    const w = await worker(0);
    w.receive(DONE);
    await res;
    await o.dispose();
    opened = null;
    return w.data.floorZ;
  };
  const TWO = makeSiteModel([{ name: 'B', floors: [{ name: '1F', zMin: -1, zMax: 2 }, { name: '2F', zMin: 9, zMax: 11 }] }]);
  afterEach(() => {
    floorMock.none = false;
  });
  it('UT-2023 a〜c', async () => {
    // a: 地点の多い 1F の中央値 0(全地点の中央値は 1)。
    expect(await floorZ(TWO)).toBe(0);
    expect(await floorZ(null)).toBe(1);
    // c: floorIndexOf は最も近い階へ寄せるので、階に入る地点が無い要約は floorIndexOf を null にして作る。
    floorMock.none = true;
    expect(await floorZ(TWO)).toBe(1);
  });
});

describe('UT-2024 作れないときは null で、source の失敗と床の高さなしは警告なし、範囲に点が無い・failed・異常終了は TOP_VIEW_UNAVAILABLE', () => {
  it('UT-2024 a source の失敗', async () => {
    const { o, workers } = await open([DS()]);
    vi.spyOn(CloudStore.prototype, 'source').mockRejectedValue(new Error('x'));
    expect(await valueOf(o.reader.request('topViewMap', { dataset: 0 }, 'map').response)).toBeNull();
    expect(topViewWarnings(o)).toEqual([]);
    expect(workers).toEqual([]);
  });
  it('UT-2024 b 地点なし', async () => {
    const { o, workers } = await open([DS({ panoramas: [] })]);
    expect(await valueOf(o.reader.request('topViewMap', { dataset: 0 }, 'map').response)).toBeNull();
    expect(topViewWarnings(o)).toEqual([]);
    expect(workers).toEqual([]);
  });
  it.each<[string, (w: FakeWorker) => void]>([
    ['c empty', (w) => w.receive({ t: 'empty' })],
    ['d failed', (w) => w.receive({ t: 'failed' })],
    ['e 結果の前の exit', (w) => w.emit('exit', 1)],
  ])('UT-2024 %s', async (_, act) => {
    const { o, worker } = await open([DS()]);
    const res = o.reader.request('topViewMap', { dataset: 0 }, 'map').response;
    act(await worker(0));
    expect(await valueOf(res)).toBeNull();
    await new Promise((r) => setTimeout(r, 10));
    expect(topViewWarnings(o)).toEqual([{ t: 'warning', code: 'TOP_VIEW_UNAVAILABLE', params: { dataset: 'ds' } }]);
  });
});

describe('UT-2025 op topViewMap の呼び手の誤り: 開いていなければ NOT_OPEN、範囲外の位置と点群の無いデータセットは INTERNAL', () => {
  it('UT-2025 a 開く前', async () => {
    const reader = connectReader();
    expect((await errorOf(reader.request('topViewMap', { dataset: 0 }, 'map').response)).code).toBe('NOT_OPEN');
    await reader.service.shutdown();
    reader.close();
  });
  it('UT-2025 b〜d', async () => {
    const { o, workers } = await open([DS(), DS({ folder: 'none', cloud: null })]);
    for (const dataset of [99, -1, 1]) expect((await errorOf(o.reader.request('topViewMap', { dataset }, 'map').response)).code).toBe('INTERNAL');
    expect(workers).toEqual([]);
  });
});

describe('UT-2026 topViewMap は専用の列で 1 つずつ走り、Scheduler の map の枠を持たず他の要求を止めない', () => {
  it('UT-2026 順番と他の要求', async () => {
    const { o, workers, worker } = await open([DS({ panoramas: [atZ('00000', 1)] }), DS({ folder: 'ds2', panoramas: [atZ('00000', 2)] })]);
    const r0 = o.reader.request('topViewMap', { dataset: 0 }, 'map').response;
    const r1 = o.reader.request('topViewMap', { dataset: 1 }, 'map').response;
    const w0 = await worker(0);
    expect(await valueOf(o.reader.request('mapAssets', { dataset: 0 }, 'map').response)).toBeNull();
    const prepared = await valueOf<{ nodes: { name: string }[] }>(o.reader.request('cloudPrepare', { dataset: 0 }, 'cloudNode').response);
    expect((await o.reader.request('cloudNode', { dataset: 0, node: prepared.nodes[0]!.name }, 'cloudNode').response).ok).toBe(true);
    expect(workers).toHaveLength(1);
    w0.receive({ t: 'failed' });
    expect(await valueOf(r0)).toBeNull();
    const w1 = await worker(1);
    expect(w1.data.floorZ).toBe(2);
    w1.receive(DONE);
    expect(await valueOf(r1)).not.toBeNull();
  });
});

describe('UT-2027 ReaderService.shutdown は重なりの後、clouds.close と作業領域の削除の前に TopViewHost.shutdown を呼ぶ', () => {
  it('UT-2027 順', async () => {
    const { o, worker } = await open([DS()]);
    const log: string[] = [];
    const wrap = <T extends object>(proto: T, name: keyof T & string, label: string): void => {
      const original = proto[name] as (...a: unknown[]) => Promise<unknown>;
      vi.spyOn(proto, name as never).mockImplementation(async function (this: unknown, ...a: unknown[]) {
        log.push(label);
        return original.apply(this, a);
      } as never);
    };
    await valueOf(o.reader.request('overlapStart', {}, 'cloudNode').response);
    wrap(OverlapHost.prototype, 'shutdown', 'overlap');
    wrap(CloudStore.prototype, 'close', 'clouds');
    wrap(WorkDir.prototype, 'dispose', 'workDir');
    const res = o.reader.request('topViewMap', { dataset: 0 }, 'map').response;
    const w = await worker(0);
    w.on('exit', () => log.push('topView'));
    await o.reader.service.shutdown();
    expect(w.posted).toEqual([{ t: 'stop' }]);
    expect(log).toEqual(['overlap', 'topView', 'clouds', 'workDir']);
    expect(await valueOf(res)).toBeNull();
    expect(topViewWarnings(o)).toEqual([]);
  });
});
