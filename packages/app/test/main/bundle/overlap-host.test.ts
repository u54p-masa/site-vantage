// 読み取りプロセスの重なりの整理の worker の口(詳細設計 §74.2)。worker は同じスレッドの作り物にする。
// bundle-editor の overlap-host.test.ts(UT-1878)を元にし、知らせ(ReaderOverlapMessage)・キャッシュの書き時・閉じ方を足した。
import { EventEmitter } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OverlapHost, type OverlapFromWorker, type OverlapHostOptions, type OverlapToWorker, type OverlapWorkerData, type OverlapWorkerLike } from '../../../src/main/bundle/reader/overlap-host.ts';
import { overlapCachePath, overlapTempPath } from '../../../src/main/bundle/reader/overlap-cache.ts';
import type { ReaderOverlapMessage } from '../../../src/shared/overlap-api.ts';
import { WinnerTable } from '../../../src/shared/overlap-table.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const GRID = { origin: [0, 0, 0] as const, interval: 1, dims: [4, 4, 4] as const };
const BOX = { min: [0, 0, 0] as const, max: [1, 1, 1] as const };
const material = async () => ({ box: BOX, metadataText: '{}', hierarchyBytes: new Uint8Array(1), octreePath: '/w/o' });
const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

class FakeWorker extends EventEmitter {
  readonly posted: OverlapToWorker[] = [];
  terminated = false;
  /** stop を受けると止まる(偽にすると止まらない worker)。 */
  exitOnStop = true;
  postMessage(message: OverlapToWorker): void {
    this.posted.push(message);
    if (message.t === 'stop' && this.exitOnStop) this.emit('exit', 0);
  }
  terminate(): Promise<number> {
    this.terminated = true;
    return Promise.resolve(1);
  }
  receive(message: OverlapFromWorker): void {
    this.emit('message', message);
  }
  update(over: Partial<{ winners: WinnerTable | null; levelsDone: number; levelsTotal: number; percent: number; counting: boolean }> = {}): void {
    const { winners = null, levelsDone = 1, levelsTotal = 3, percent = 40, counting = true } = over;
    this.receive({ t: 'update', update: { grid: GRID, winners: winners?.wire ?? null, levelsDone, levelsTotal, percent, counting } });
  }
}

function host(over: Partial<OverlapHostOptions> = {}) {
  const worker = new FakeWorker();
  const spawned: OverlapWorkerData[] = [];
  const sent: ReaderOverlapMessage[] = [];
  const h = new OverlapHost({
    bundlePath: '/d/s.bundle',
    floors: [],
    source: { fileName: 's.bundle', size: 1, serial: 'S' },
    datasetCount: 2,
    clouds: [{ position: 0, rotation: IDENTITY, translation: [0, 0, 0] }, { position: 1, rotation: IDENTITY, translation: [10, 0, 0] }],
    prepare: material,
    send: (m) => sent.push(m),
    spawn: (data) => {
      spawned.push(data);
      return worker as unknown as OverlapWorkerLike;
    },
    ...over,
  });
  return { h, worker, spawned, sent };
}

const states = (sent: readonly ReaderOverlapMessage[]): string[] => sent.map((m) => m.state);

describe('UT-9743 OverlapHost は準備を待って worker を起こす。2 度目は起こさない', () => {
  it('UT-9743 全データセットの外接箱の格子とキャッシュのパスで起こし、待つ間は preparing を送る', async () => {
    const { h, spawned, sent } = host();
    await h.start();
    await h.start();
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.grid).toEqual({ origin: [0, 0, 0], interval: 0.05, dims: [221, 21, 1], floors: [{ zMin: -Infinity, zMax: Infinity, polygon: [] }] });
    expect(spawned[0]!.cachePath).toMatch(/[\\/]d[\\/]s\.overlap\.bin$/);
    expect(spawned[0]!.source).toEqual({ fileName: 's.bundle', size: 1, serial: 'S' });
    expect(spawned[0]!.datasets.map((d) => [d.position, d.translation[0], d.octreePath])).toEqual([
      [0, 0, '/w/o'],
      [1, 10, '/w/o'],
    ]);
    expect(sent).toEqual([{ t: 'overlap', generation: 0, state: 'preparing', percent: 0, levelsDone: 0, levelsTotal: 0, table: null }]);
  });
  it('UT-9743 階は要約の階のまま格子に入る', async () => {
    const floors = [{ zMin: -1, zMax: 3, polygon: [[0, 0], [20, 0], [20, 5]] as [number, number][] }];
    const { h, spawned } = host({ floors });
    await h.start();
    expect(spawned[0]!.grid.floors).toEqual(floors);
  });
});

describe('UT-9744 準備の後の候補が 2 つ未満なら worker を起こさず、すぐ done(100 %)を 1 度送る', () => {
  const done = { t: 'overlap', generation: 0, state: 'done', percent: 100, levelsDone: 0, levelsTotal: 0, table: null };
  it('UT-9744 点群が 1 つ・無い', async () => {
    for (const clouds of [[{ position: 3, rotation: IDENTITY, translation: [0, 0, 0] }], []]) {
      let prepared = 0;
      const { h, spawned, sent } = host({ clouds, datasetCount: 4, prepare: async () => (prepared++, material()) });
      await h.start();
      expect(spawned).toEqual([]);
      expect(sent).toEqual([done]);
      // 1 つでは準備(解凍を待つ)もしない。
      expect(prepared).toBe(0);
    }
  });
  it('UT-9744 準備に失敗したデータセットは外し、残りが 1 つなら起こさない', async () => {
    const { h, spawned, sent } = host({ prepare: async (p) => (p === 0 ? Promise.reject(new Error('x')) : material()) });
    await h.start();
    expect(spawned).toEqual([]);
    expect(sent).toEqual([{ ...done, state: 'preparing', percent: 0 }, done]);
  });
  it('UT-9744 3 つのうち 1 つの準備に失敗すると、残りの 2 つで起こす', async () => {
    const clouds = [0, 1, 2].map((position) => ({ position, rotation: IDENTITY, translation: [position * 2, 0, 0] }));
    const { h, spawned } = host({ clouds, datasetCount: 3, prepare: async (p) => (p === 1 ? Promise.reject(new Error('x')) : material()) });
    await h.start();
    expect(spawned[0]!.datasets.map((d) => d.position)).toEqual([0, 2]);
  });
});

describe('UT-9745 データセットが 254 を超えると起こさず tooMany を送る', () => {
  it('UT-9745 254 個は起こし、255 個は起こさない。隠す・閉じるも何もしない', async () => {
    const at = host({ datasetCount: 254 });
    await at.h.start();
    expect(at.spawned).toHaveLength(1);
    const over = host({ datasetCount: 255 });
    await over.h.start();
    expect(over.spawned).toEqual([]);
    expect(over.sent).toEqual([{ t: 'overlap', generation: 0, state: 'tooMany', percent: 0, levelsDone: 0, levelsTotal: 0, table: null }]);
    over.h.setHidden([0]);
    await over.h.shutdown();
    expect(over.worker.posted).toEqual([]);
  });
});

describe('UT-9746 隠すだけでは起こさず、始めた後なら worker へ渡す', () => {
  it('UT-9746 始める前の隠し方は起こした直後に渡し、後の隠し方はそのまま渡す', async () => {
    const { h, worker, spawned } = host();
    h.setHidden([1]);
    await tick();
    expect(spawned).toEqual([]);
    await h.start();
    expect(worker.posted).toEqual([{ t: 'hidden', datasets: [1] }]);
    h.setHidden([]);
    expect(worker.posted.at(-1)).toEqual({ t: 'hidden', datasets: [] });
  });
  it('UT-9746 何も隠していなければ起こしたときに渡さない', async () => {
    const { h, worker } = host();
    await h.start();
    expect(worker.posted).toEqual([]);
  });
});

describe('UT-9747 worker の結果を知らせにする。表が変わったときだけ世代を進め、表は普通の ArrayBuffer で添える', () => {
  it('UT-9747 世代・状態・進み具合・表', async () => {
    const { h, worker, sent } = host();
    await h.start();
    sent.length = 0;
    worker.update({ winners: null, levelsDone: 0, percent: 10 });
    expect(sent.at(-1)).toEqual({ t: 'overlap', generation: 0, state: 'counting', percent: 10, levelsDone: 0, levelsTotal: 3, table: null });
    const table = WinnerTable.build([[1, 1], [2, 2]], [[0, [1]]]);
    worker.update({ winners: table, levelsDone: 1, percent: 40 });
    const m = sent.at(-1)!;
    expect([m.generation, m.state, m.table?.generation, m.table?.grid]).toEqual([1, 'counting', 1, GRID]);
    const wire = m.table!.table;
    for (const a of [wire.keys, wire.values, wire.heights, ...wire.survivors.map((s) => s.keys)]) expect(a.buffer instanceof SharedArrayBuffer).toBe(false);
    expect(new WinnerTable(wire).equals(table)).toBe(true);
    // 表の無い結果は世代を進めず、表を添えない。
    worker.update({ winners: null, levelsDone: 2, percent: 70 });
    expect([sent.at(-1)!.generation, sent.at(-1)!.table]).toEqual([1, null]);
    worker.update({ winners: WinnerTable.build([]), levelsDone: 3, percent: 100, counting: false });
    expect([sent.at(-1)!.generation, sent.at(-1)!.state, sent.at(-1)!.table?.generation]).toEqual([2, 'done', 2]);
  });
});

describe('UT-9748 数え終えたとき、読んだ段・前に書いた段より多く数え終えていればキャッシュを 1 度書く', () => {
  const saves = (w: FakeWorker) => w.posted.filter((m) => m.t === 'save');
  it('UT-9748 読んだ段より多ければ 1 度書き、隠し方を替えた後の done では書かない', async () => {
    const { h, worker } = host();
    await h.start();
    worker.update({ levelsDone: 1 });
    worker.update({ levelsDone: 3, counting: false });
    expect(saves(worker)).toEqual([{ t: 'save', id: 1, path: join('/d', 's.mask.json') }]);
    worker.receive({ t: 'saved', id: 1, error: null });
    h.setHidden([1]);
    worker.update({ levelsDone: 3, counting: false });
    expect(saves(worker)).toHaveLength(1);
    // 閉じるときも、書いた段より多く数えていないので書かない。
    await h.shutdown();
    expect(worker.posted.slice(-1)).toEqual([{ t: 'stop' }]);
    expect(saves(worker)).toHaveLength(1);
  });
  it('UT-9748 全部の段をキャッシュから読んだら書かない', async () => {
    const { h, worker } = host();
    await h.start();
    worker.update({ levelsDone: 3, levelsTotal: 3 });
    worker.update({ levelsDone: 3, levelsTotal: 3, counting: false });
    await h.shutdown();
    expect(worker.posted).toEqual([{ t: 'stop' }]);
  });
});

describe('UT-9749 shutdown は要れば保存してから stop を送り、終わりを待つ。待っている起動を待たない', () => {
  it('UT-9749 数えている途中なら save の返事を待ってから stop。閉じた後は知らせない', async () => {
    const { h, worker, sent } = host();
    await h.start();
    worker.update({ levelsDone: 0 });
    worker.update({ levelsDone: 2 });
    const count = sent.length;
    const closing = h.shutdown();
    await tick();
    expect(worker.posted).toEqual([{ t: 'save', id: 1, path: join('/d', 's.mask.json') }]);
    worker.receive({ t: 'saved', id: 1, error: null });
    await closing;
    expect(worker.posted.at(-1)).toEqual({ t: 'stop' });
    expect(worker.terminated).toBe(false);
    worker.update({ levelsDone: 3 });
    expect(sent).toHaveLength(count);
  });
  it('UT-9749 数え始める前(段が進んでいない)なら書かない', async () => {
    const { h, worker } = host();
    await h.start();
    worker.update({ levelsDone: 0 });
    await h.shutdown();
    expect(worker.posted).toEqual([{ t: 'stop' }]);
  });
  it('UT-9749 準備(解凍)を待っている間に閉じると、待たずに返り、後で起こさない', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { h, spawned, sent } = host({ prepare: async () => (await gate, material()) });
    const started = h.start();
    await tick();
    const at = Date.now();
    await h.shutdown();
    expect(Date.now() - at).toBeLessThan(500);
    release();
    await started;
    expect(spawned).toEqual([]);
    expect(states(sent)).toEqual(['preparing']);
  });
});

describe('UT-9750 止まらない worker は closeMs で打ち切り、書きかけの .overlap.bin.tmp を消す', () => {
  it('UT-9750 save の返事も exit も来なくても closeMs で返り、terminate して .tmp を消す', async () => {
    const dir = tmp();
    const bundlePath = join(dir, 'site.bundle');
    const tmpFile = join(dir, 'site.overlap.bin.tmp');
    const { h, worker } = host({ bundlePath, closeMs: 100 });
    await h.start();
    worker.exitOnStop = false;
    worker.update({ levelsDone: 0 });
    worker.update({ levelsDone: 1 });
    // worker が書きかけたまま止まった。
    writeFileSync(tmpFile, 'partial');
    const at = Date.now();
    await h.shutdown();
    expect(Date.now() - at).toBeLessThan(1000);
    expect(worker.terminated).toBe(true);
    expect(existsSync(tmpFile)).toBe(false);
    expect(worker.posted[0]).toEqual({ t: 'save', id: 1, path: join(dir, 'site.mask.json') });
  });
  it('UT-9750 2 度目の shutdown は同じ終わりを待つ', async () => {
    const { h, worker } = host({ closeMs: 50 });
    await h.start();
    worker.exitOnStop = false;
    await Promise.all([h.shutdown(), h.shutdown()]);
    expect(worker.posted).toEqual([{ t: 'stop' }]);
  });
});

describe('UT-9751 保存の失敗(書けないフォルダ)は投げずに数えを続ける', () => {
  it('UT-9751 失敗の返事の後も知らせを送り、閉じるときに書き直さない', async () => {
    const { h, worker, sent } = host();
    await h.start();
    worker.update({ levelsDone: 0 });
    worker.update({ levelsDone: 3, counting: false });
    worker.receive({ t: 'saved', id: 1, error: "EACCES: permission denied, open '/ro/s.overlap.bin.tmp'" });
    worker.receive({ t: 'saved', id: 9, error: null });
    h.setHidden([0]);
    worker.update({ levelsDone: 3, counting: false });
    expect(states(sent).at(-1)).toBe('done');
    await h.shutdown();
    expect(worker.posted.filter((m) => m.t === 'save')).toHaveLength(1);
  });
});

describe('UT-9752 worker が起こせない・落ちたら stopped を送り、以後は何もしない', () => {
  it('UT-9752 落ちたら最後の世代と進み具合で stopped を 1 度送る', async () => {
    const { h, worker, sent } = host();
    await h.start();
    worker.update({ winners: WinnerTable.build([[1, 1]]), levelsDone: 1, percent: 40 });
    worker.emit('error', new Error('boom'));
    worker.emit('exit', 1);
    expect(sent.at(-1)).toEqual({ t: 'overlap', generation: 1, state: 'stopped', percent: 40, levelsDone: 1, levelsTotal: 3, table: null });
    expect(states(sent).filter((s) => s === 'stopped')).toHaveLength(1);
    h.setHidden([0]);
    await h.shutdown();
    expect(worker.posted).toEqual([]);
  });
  it('UT-9752 起こせなければ stopped', async () => {
    const { h, sent } = host({ spawn: () => { throw new Error('x'); } });
    await h.start();
    expect(states(sent)).toEqual(['preparing', 'stopped']);
    await h.shutdown();
  });
  it('UT-9752 落ちる前に待っていた保存は待ちを解き、閉じるのを止めない', async () => {
    const { h, worker } = host();
    await h.start();
    worker.update({ levelsDone: 0 });
    worker.update({ levelsDone: 3, counting: false });
    worker.emit('exit', 1);
    await h.shutdown();
    expect(worker.posted.filter((m) => m.t === 'stop')).toEqual([]);
  });
});

describe('UT-9984 打ち切った後は、残った続きが止めた worker へ stop を送らない。一時ファイルの名前は overlapTempPath の 1 か所で作る(§74.2.3・§74.2.5)', () => {
  it('a. save の返事を待ったまま closeMs で打ち切ると、待ちを解いた後も stop を送らない', async () => {
    const { h, worker } = host({ closeMs: 50 });
    await h.start();
    worker.exitOnStop = false;
    worker.update({ levelsDone: 0 });
    worker.update({ levelsDone: 1 });
    await h.shutdown();
    for (let i = 0; i < 5; i++) await tick();
    expect(worker.terminated).toBe(true);
    expect(worker.posted.map((m) => m.t)).toEqual(['save']);
  });
  it('b. overlapTempPath は .overlap.bin の隣の .overlap.bin.tmp', () => {
    expect(overlapTempPath(overlapCachePath(join('/d', 's.mask.json')))).toBe(join('/d', 's.overlap.bin.tmp'));
  });
});
