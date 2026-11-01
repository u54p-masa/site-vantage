// reader/overlap-host.ts と op の中継(詳細設計 §4.73・§5.56。test-unit/app-cloud-overlap-winner.yml の UT-1878・UT-1879)。
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OverlapHost, type OverlapFromWorker, type OverlapHostOptions, type OverlapToWorker, type OverlapWorkerData, type OverlapWorkerLike } from '../../src/reader/overlap-host.ts';
import type { OverlapMessage } from '../../src/shared/protocol.ts';
import { TREE_T } from '../../../core/test/synth/potree.ts';
import { connectReader } from '../synth/viewer.ts';
import { errorOf, openViewer, valueOf, type Opened } from './helpers.ts';

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

class FakeWorker extends EventEmitter {
  readonly posted: OverlapToWorker[] = [];
  terminated = false;
  postMessage(message: OverlapToWorker): void {
    this.posted.push(message);
    if (message.t === 'stop') this.emit('exit', 0);
  }
  terminate(): Promise<number> {
    this.terminated = true;
    return Promise.resolve(1);
  }
  receive(message: OverlapFromWorker): void {
    this.emit('message', message);
  }
}

function host(over: Partial<OverlapHostOptions> = {}) {
  const worker = new FakeWorker();
  const spawned: OverlapWorkerData[] = [];
  const sent: OverlapMessage[] = [];
  const warnings: [string, Record<string, unknown>][] = [];
  const h = new OverlapHost({
    bundlePath: '/d/s.bundle',
    source: { fileName: 's.bundle', size: 1, serial: 'S' },
    datasetCount: 2,
    clouds: [{ position: 0, rotation: IDENTITY, translation: [0, 0, 0] }, { position: 1, rotation: IDENTITY, translation: [10, 0, 0] }],
    prepare: async () => ({ box: { min: [0, 0, 0], max: [1, 1, 1] }, metadataText: '{}', hierarchyBytes: new Uint8Array(1), octreePath: '/w/o' }),
    send: (m) => sent.push(m),
    warn: (code, params) => warnings.push([code, params]),
    spawn: (data) => {
      spawned.push(data);
      return worker as unknown as OverlapWorkerLike;
    },
    ...over,
  });
  return { h, worker, spawned, sent, warnings };
}

describe('UT-1878 OverlapHost は準備を待って worker を起こし、要求を中継する', () => {
  it('UT-1878 全データセットの外接箱の格子とキャッシュのパスで起こす。2 度目は起こさない', async () => {
    const { h, spawned } = host();
    await h.start();
    await h.start();
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.grid).toEqual({ origin: [0, 0, 0], interval: 0.2, dims: [56, 6, 6] });
    expect(spawned[0]!.cachePath).toMatch(/[\\/]d[\\/]s\.overlap\.bin$/);
    expect(spawned[0]!.datasets.map((d) => d.position)).toEqual([0, 1]);
  });
  it('UT-1878 254 個までは起こし、255 個で警告だけ出して起こさない', async () => {
    const at = await (async () => {
      const made = host({ datasetCount: 254 });
      await made.h.start();
      return made;
    })();
    expect([at.spawned.length, at.warnings.length]).toEqual([1, 0]);
    const over = host({ datasetCount: 255 });
    await over.h.start();
    expect(over.spawned).toEqual([]);
    expect(over.warnings).toEqual([['OVERLAP_TOO_MANY_DATASETS', { datasets: 255, limit: 254 }]]);
    // 無効のときの中継は何もしない。
    await over.h.setHidden([0]);
    await over.h.save('/d/p.mask.json');
    await over.h.shutdown();
    expect(over.worker.posted).toEqual([]);
  });
  it('UT-1878 準備に失敗したデータセットは外す。全部失敗なら起こさない', async () => {
    const one = host({ prepare: async (p) => { if (p === 0) throw new Error('x'); return { box: { min: [0, 0, 0], max: [1, 1, 1] }, metadataText: '{}', hierarchyBytes: new Uint8Array(1), octreePath: '/w/o' }; } });
    await one.h.start();
    expect(one.spawned[0]!.datasets.map((d) => d.position)).toEqual([1]);
    const none = host({ prepare: async () => { throw new Error('x'); } });
    await none.h.start();
    expect(none.spawned).toEqual([]);
  });
  it('UT-1878 結果を格子を添えて送り、hidden と save を中継する', async () => {
    const { h, worker, sent, spawned } = host();
    await h.setHidden([1]);
    expect(worker.posted).toEqual([{ t: 'hidden', datasets: [1] }]);
    const winners = new Uint8Array(1);
    worker.receive({ t: 'update', update: { winners, levelsDone: 1, levelsTotal: 3, counting: true } });
    expect(sent).toEqual([{ t: 'overlap', grid: spawned[0]!.grid, winners, levelsDone: 1, levelsTotal: 3, counting: true }]);
    const ok = h.save('/d/p.mask.json');
    await new Promise((r) => setImmediate(r));
    expect(worker.posted.at(-1)).toEqual({ t: 'save', id: 1, path: '/d/p.mask.json' });
    worker.receive({ t: 'saved', id: 9, error: null });
    worker.receive({ t: 'saved', id: 1, error: null });
    await ok;
    const bad = h.save('/d/p.mask.json');
    await new Promise((r) => setImmediate(r));
    worker.receive({ t: 'saved', id: 2, error: '書けない' });
    await expect(bad).rejects.toThrow('書けない');
  });
  it('UT-1878 worker が落ちたら数えの終わりを知らせ、待っている保存を失敗にし、以後は何もしない', async () => {
    const { h, worker, sent } = host();
    await h.start();
    const pending = h.save('/d/p.mask.json');
    await new Promise((r) => setImmediate(r));
    worker.emit('error', new Error('boom'));
    await expect(pending).rejects.toThrow();
    expect(sent.map((m) => [m.winners, m.counting])).toEqual([[null, false]]);
    worker.emit('exit', 1);
    expect(sent).toHaveLength(1);
    await h.save('/d/p.mask.json');
    expect(worker.posted.filter((m) => m.t === 'save')).toHaveLength(1);
  });
  it('UT-1878 shutdown は stop を送って止まるのを待ち、数えの終わりを知らせない。起動中なら起こさない', async () => {
    const { h, worker, sent } = host();
    await h.start();
    await h.shutdown();
    expect(worker.posted).toEqual([{ t: 'stop' }]);
    expect(sent).toEqual([]);
    expect(worker.terminated).toBe(false);
    const made = host();
    const started = made.h.start();
    await made.h.shutdown();
    await started;
    expect(made.spawned).toEqual([]);
  });
  it('UT-1878 worker を起こせなければ何もしない', async () => {
    const { h, sent } = host({ spawn: () => { throw new Error('x'); } });
    await h.start();
    await h.setHidden([0]);
    await h.save('/d/p.mask.json');
    await h.shutdown();
    expect(sent).toEqual([]);
  });
  it('UT-1878 止まらない worker は打ち切る', async () => {
    const { h, worker } = host();
    await h.start();
    worker.postMessage = function (this: FakeWorker, message: OverlapToWorker) {
      this.posted.push(message);
    } as FakeWorker['postMessage'];
    worker.terminate = function (this: FakeWorker) {
      this.terminated = true;
      this.emit('exit', 1);
      return Promise.resolve(1);
    } as FakeWorker['terminate'];
    await h.shutdown();
    expect(worker.terminated).toBe(true);
  }, 5000);
});

let opened: Opened | null = null;
afterEach(async () => {
  await opened?.dispose();
  opened = null;
});

describe('UT-1879 op overlapStart・overlapHidden・overlapSave は開いた bundle で中継し、開く前は NOT_OPEN', () => {
  it('UT-1879 開く前は NOT_OPEN', async () => {
    const reader = connectReader();
    try {
      for (const res of [reader.request('overlapStart', {}, 'cloudNode'), reader.request('overlapHidden', { datasets: [] }, 'cloudNode'), reader.request('overlapSave', { projectPath: '/x' }, 'current')]) {
        expect((await errorOf(res.response)).code).toBe('NOT_OPEN');
      }
    } finally {
      await reader.service.shutdown();
      reader.close();
    }
  });
  it('UT-1879 点群の無い bundle は起こさず、何もせずに応える', async () => {
    const spawned: OverlapWorkerData[] = [];
    opened = await openViewer({ siteModel: null, datasets: [{ folder: 'ds', panoramas: [{ name: '00000' }] }] }, { overlapSpawn: (d) => { spawned.push(d); return new FakeWorker() as unknown as OverlapWorkerLike; } });
    const r = opened.reader;
    expect(await valueOf(r.request('overlapStart', {}, 'cloudNode').response)).toBeUndefined();
    expect(await valueOf(r.request('overlapHidden', { datasets: [] }, 'cloudNode').response)).toBeUndefined();
    expect(await valueOf(r.request('overlapSave', { projectPath: '/nonexistent/x.mask.json' }, 'current').response)).toBeUndefined();
    expect(spawned).toEqual([]);
  });
  it('UT-1879 点群のある bundle は材料と識別を worker へ渡し、shutdown で止める', async () => {
    const worker = new FakeWorker();
    const spawned: OverlapWorkerData[] = [];
    const cloud = { tree: TREE_T, boundingBox: { min: [0, 0, 0], max: [8, 8, 8] } } as const;
    opened = await openViewer({ siteModel: null, datasets: [{ folder: 'a', panoramas: [{ name: '00000' }], cloud }, { folder: 'b', panoramas: [{ name: '00000' }] }] }, { overlapSpawn: (d) => { spawned.push(d); return worker as unknown as OverlapWorkerLike; } }, 'my.bundle');
    await valueOf(opened.reader.request('overlapStart', {}, 'cloudNode').response);
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    const data = spawned[0]!;
    expect(data.source.fileName).toBe('my.bundle');
    expect(data.cachePath.endsWith('my.overlap.bin')).toBe(true);
    expect(data.datasets.map((d) => d.position)).toEqual([0]);
    expect(data.datasets[0]!.octreePath.endsWith(join('cloud-0', 'octree.bin'))).toBe(true);
    expect(JSON.parse(data.datasets[0]!.metadataText)).toHaveProperty('boundingBox');
    await opened.dispose();
    opened = null;
    expect(worker.posted).toContainEqual({ t: 'stop' });
  });
});
