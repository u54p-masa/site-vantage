// reader/top-view-host.ts(詳細設計 §3.21.3・§4.75.7。test-unit/nvd.yml の UT-2019〜UT-2021・UT-W352)。
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TopViewHost, type TopViewFromWorker, type TopViewToWorker, type TopViewWorkerData, type TopViewWorkerLike } from '../../src/reader/top-view-host.ts';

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
const DONE: TopViewFromWorker = { t: 'done', png: new Uint8Array([9]), colorPng: null, resolution: 0.1, origin: [1, 2, 0] };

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

describe('UT-2019 TopViewHost.build は材料を workerData で渡して worker を 1 つ起こし、done の素材を返す', () => {
  it('UT-2019 起こす材料と結果', async () => {
    const { host, worker, spawned } = make();
    const result = host.build(DATA);
    expect(spawned).toEqual([DATA]);
    worker.receive(DONE);
    expect(await result).toEqual(DONE);
  });
});

describe('UT-2020 TopViewHost.build の empty・failed・先に来た exit・error は作れないものとして返し、例外にしない', () => {
  it('UT-2020 a〜d', async () => {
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

describe('UT-2021 TopViewHost.shutdown は走っている worker に stop を送って待ち、返らなければ打ち切る', () => {
  it('UT-2021 a 走っていない', async () => {
    const { host, worker, spawned } = make();
    await host.shutdown();
    expect(worker.posted).toEqual([]);
    expect(host.stopped).toBe(true);
    expect(await host.build(DATA)).toEqual({ t: 'failed' });
    expect(spawned).toEqual([]);
  });
  it('UT-2021 b stop の後に exit', async () => {
    const { host, worker } = make();
    void host.build(DATA);
    await host.shutdown();
    expect(worker.posted).toEqual([{ t: 'stop' }]);
    expect(worker.terminated).toBe(0);
  });
  it('UT-2021 c exit しない', async () => {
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

describe('UT-W352 TopViewHost の枝: 結果の後の exit を無視する・shutdown を 2 回呼んでも 1 回だけ止める・終わった後の shutdown は stop を送らない', () => {
  it('UT-W352 a〜c', async () => {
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
