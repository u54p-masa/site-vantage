// main/bundle/reader/overlap-engine.ts(詳細設計 §74.1.4。test-unit/overlap.yml の UT-9722〜UT-9735)。bundle-editor の test/reader/overlap-engine.test.ts から移した。
import { describe, expect, it } from 'vitest';
import { encodeOverlapCache, decodeOverlapCache } from '../../../src/main/bundle/reader/overlap-cache.ts';
import { SparseCounts } from '../../../src/main/bundle/reader/overlap-counts.ts';
import { OVERLAP_WINNER_COST_RATIO, OVERLAP_WINNER_INTERVAL_MS, OverlapEngine, siteBoxOf, type OverlapDataset, type OverlapEngineOptions, type OverlapUpdate } from '../../../src/main/bundle/reader/overlap-engine.ts';
import type { OverlapGrid } from '../../../src/shared/overlap-grid.ts';

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const grid: OverlapGrid = { origin: [0, 0, 0], interval: 1, dims: [8, 8, 8] };
const source = { fileName: 'b.bundle', size: 1, serial: 'S' };
const box = { min: [0, 0, 0] as const, max: [8, 8, 8] as const };
const cell = (x: number, y: number, z: number) => x + y * 8 + z * 64;

/** ノード名 → 点(n 個を同じ位置に)。 */
type NodeSpec = Readonly<Record<string, readonly [number, number, number, number]>>;
function dataset(position: number, nodes: NodeSpec, log: string[] = [], failOn: string | null = null, transform: { rotation?: number[]; translation?: number[] } = {}): OverlapDataset {
  return {
    position,
    rotation: transform.rotation ?? IDENTITY,
    translation: transform.translation ?? [0, 0, 0],
    box,
    nodes: Object.entries(nodes).map(([name, s]) => ({ name, points: s[3] })),
    readPositions: async (name) => {
      log.push(`${position}/${name}`);
      if (name === failOn) throw new Error('読めない');
      const s = nodes[name]!;
      return Array.from({ length: s[3] * 3 }, (_, i) => s[i % 3]!);
    },
  };
}

function engine(datasets: readonly OverlapDataset[], over: Partial<OverlapEngineOptions> = {}) {
  const updates: OverlapUpdate[] = [];
  const writes = new Map<string, Uint8Array>();
  const e = new OverlapEngine({
    grid,
    source,
    datasets,
    cachePath: null,
    send: (u) => updates.push(u),
    readFile: async () => {
      throw new Error('無い');
    },
    writeFile: async (path, data) => void writes.set(path, data),
    ...over,
  });
  return { e, updates, writes };
}

/** その通知で送った表の勝者(表は変わったときだけ届く)。 */
const winnerAt = (u: OverlapUpdate, c: number) => u.winners!.get(c);
/** 最後に送った表の勝者。 */
const lastWinner = (updates: readonly OverlapUpdate[], c: number) => updates.filter((u) => u.winners !== null).at(-1)!.winners!.get(c);

describe('UT-9722 全データセットについて段 d を終えてから段 d+1 へ進み、段の終わりごとに送る', () => {
  it('UT-9722 読む順と送る内容', async () => {
    const log: string[] = [];
    const a = dataset(0, { r: [1, 1, 1, 5], r0: [7, 7, 7, 6], r00: [1, 1, 1, 5] }, log);
    const b = dataset(1, { r: [1, 1, 1, 4], r7: [7, 7, 7, 5] }, log);
    const { e, updates } = engine([a, b]);
    await e.run();
    expect(log.slice(0, 2).sort()).toEqual(['0/r', '1/r']);
    expect(log.slice(2, 4).sort()).toEqual(['0/r0', '1/r7']);
    expect(log.slice(4)).toEqual(['0/r00']);
    expect(updates.map((u) => [u.levelsDone, u.levelsTotal, u.counting, u.winners !== null])).toEqual([
      [0, 3, true, false],
      [1, 3, true, true],
      [2, 3, true, true],
      [3, 3, true, false],
      [3, 3, false, false],
    ]);
    // 段 0 の後: (1,1,1) は 5 対 4 で位置 0。(7,7,7) は段 1 で 6 対 5 になって初めて載る。
    expect(winnerAt(updates[1]!, cell(1, 1, 1))).toBe(1);
    expect(winnerAt(updates[1]!, cell(7, 7, 7))).toBe(0);
    expect(winnerAt(updates[2]!, cell(7, 7, 7))).toBe(1);
  });
  it('UT-9722 サイトの変換を通して数え、範囲の外の点は数えない。点 0 のノードは読まない', async () => {
    const log: string[] = [];
    // z 軸まわり +90°(x → y、y → −x)と平行移動。
    const a = dataset(0, { r: [2, 3, 1, 4], r0: [100, 0, 0, 4], r1: [0, 0, 0, 0] }, log, null, { rotation: [0, -1, 0, 1, 0, 0, 0, 0, 1], translation: [5, 0, 0] });
    const b = dataset(1, { r: [2, 2, 1, 2] }, []);
    const { e, updates } = engine([a, b]);
    await e.run();
    expect(log).toEqual(['0/r', '0/r0']);
    const entries: [number, number][] = [];
    updates.filter((u) => u.winners !== null).at(-1)!.winners!.forEach((c, w) => entries.push([c, w]));
    expect(entries).toEqual([[cell(2, 2, 1), 1]]);
  });
});

describe('UT-9723 長い段では間隔おきに送り、終わった区画の格子だけ今の段まで数えた値で比べる', () => {
  it('UT-9723 同じ段まで数えた値で比べる', async () => {
    let now = 0;
    // 段 1 に区画の違うノードを 3 つ。読むたびに 3 秒進む(5 秒おきに送る)。
    const nodes = (near: number, far: number): NodeSpec => ({ r: [1, 1, 1, 5], r0: [1, 1, 1, near], r7: [7, 7, 7, far] });
    const clock = (d: OverlapDataset): OverlapDataset => ({ ...d, readPositions: async (n) => { now += 3000; return d.readPositions(n); } });
    const big: OverlapGrid = { origin: [0, 0, 0], interval: 1 / 4, dims: [32, 32, 32] };
    const c = (x: number, y: number, z: number) => Math.floor(x * 4) + Math.floor(y * 4) * 32 + Math.floor(z * 4) * 1024;
    // 根は同点。段 1 の箱 r0 と r7 は別の区画(1 区画 = 16 格子 = 4 m)。
    const a = clock(dataset(0, nodes(9, 9)));
    const b = clock(dataset(1, { r: [1, 1, 1, 5], r0: [1, 1, 1, 3], r7: [7, 7, 7, 3] }));
    const { e, updates } = engine([a, b], { grid: big, now: () => now, winnerIntervalMs: 5000 });
    await e.run();
    const level1 = updates.filter((u) => u.levelsDone === 1 && u.counting);
    // 段の頭の 1 通 + 途中の通知(5 秒以上経つごと)。
    expect(level1.length).toBeGreaterThanOrEqual(2);
    // 途中の通知: 区画 r0 の 2 データセットは数え終え、r7 はまだ。r0 は 14 対 8 で位置 0、(1,1,1) は根で同点だったもの。
    const middle = level1[1]!;
    expect(winnerAt(middle, c(1, 1, 1))).toBe(1);
    expect(winnerAt(middle, c(7, 7, 7))).toBe(0);
    expect(lastWinner(updates, c(7, 7, 7))).toBe(1);
  });
  it('UT-9723 同じ区画の片方だけ数えた時点ではその段の点数を比べない', async () => {
    let now = 0;
    const big: OverlapGrid = { origin: [0, 0, 0], interval: 1 / 4, dims: [32, 32, 32] };
    const c = Math.floor(1 * 4) + Math.floor(1 * 4) * 32 + Math.floor(1 * 4) * 1024;
    const slowFirst = (d: OverlapDataset): OverlapDataset => ({ ...d, readPositions: async (n) => { now += 6000; return d.readPositions(n); } });
    // 根で位置 1 が 6 対 5 で勝つ。段 1 は位置 0 に 9、位置 1 に 0(ノードなし)… の代わりに両方 r0 を持つ。
    const a = slowFirst(dataset(0, { r: [1, 1, 1, 5], r0: [1, 1, 1, 9] }));
    const b = slowFirst(dataset(1, { r: [1, 1, 1, 6], r0: [1, 1, 1, 9] }));
    const { e, updates } = engine([a, b], { grid: big, now: () => now, winnerIntervalMs: 5000 });
    await e.run();
    const mid = updates.filter((u) => u.levelsDone === 1 && u.counting).slice(1);
    // 位置 0 の r0 だけ数え終えた通知(14 対 6 にしない)と、両方数え終えた通知(14 対 15)のどちらも位置 1。
    expect(mid.length).toBeGreaterThanOrEqual(1);
    // どちらも勝者が変わらないので表を送らない。比べ方を誤ると 14 対 6 で位置 0 の表が届く。
    for (const u of mid) expect(u.winners).toBeNull();
    expect(lastWinner(updates, c)).toBe(2);
  });
});

describe('UT-9724 setHidden は読み直さず残りから選び直して送る', () => {
  it('UT-9724 数え直さない', async () => {
    const log: string[] = [];
    const { e, updates } = engine([dataset(0, { r: [1, 1, 1, 9] }, log), dataset(1, { r: [1, 1, 1, 5] }, log), dataset(2, { r: [1, 1, 1, 3] }, log)]);
    await e.run();
    expect(lastWinner(updates, cell(1, 1, 1))).toBe(1);
    const reads = log.length;
    e.setHidden([0]);
    expect(winnerAt(updates.at(-1)!, cell(1, 1, 1))).toBe(2);
    e.setHidden([0, 1]);
    expect(winnerAt(updates.at(-1)!, cell(1, 1, 1))).toBe(0);
    e.setHidden([]);
    expect(winnerAt(updates.at(-1)!, cell(1, 1, 1))).toBe(1);
    expect(log.length).toBe(reads);
    expect(updates.at(-1)!.counting).toBe(false);
  });
});

describe('UT-9725 読めないノードが出たデータセットは候補から外し、残りのノードを読まず、保存にも含めない', () => {
  it('UT-9725 外す', async () => {
    const log: string[] = [];
    const a = dataset(0, { r: [1, 1, 1, 9], r0: [1, 1, 1, 9], r00: [1, 1, 1, 9] }, log, 'r0');
    const b = dataset(1, { r: [1, 1, 1, 5] }, log);
    const c = dataset(2, { r: [1, 1, 1, 3] }, log);
    const { e, updates, writes } = engine([a, b, c]);
    await e.run();
    expect(log).not.toContain('0/r00');
    expect(lastWinner(updates, cell(1, 1, 1))).toBe(2);
    expect(updates.at(-1)!.counting).toBe(false);
    await e.save('/d/p.mask.json');
    const got = decodeOverlapCache(writes.get('/d/p.overlap.bin')!, { source, grid, totalLevels: 3, positions: [1, 2] });
    expect(got?.datasets.map((d) => d.position)).toEqual([1, 2]);
  });
});

describe('UT-9726 stop の後は次のノードへ進まず、終わりの通知を出さない', () => {
  it('UT-9726 中止', async () => {
    const log: string[] = [];
    let e: OverlapEngine;
    const a = dataset(0, { r: [1, 1, 1, 5], r0: [1, 1, 1, 5], r1: [1, 1, 1, 5] }, log);
    const stopping: OverlapDataset = { ...a, readPositions: async (n) => { const p = await a.readPositions(n); if (n === 'r0') e.stop(); return p; } };
    const made = engine([stopping]);
    e = made.e;
    await e.run();
    // 同じ段の次のノード r1 へ進まず、段を確定しない。
    expect(log).toEqual(['0/r', '0/r0']);
    expect(made.updates.map((u) => [u.levelsDone, u.counting])).toEqual([[0, true], [1, true]]);
  });
});

/** 段 k まで数えた点数のキャッシュ。 */
function cacheOf(level: number, totalLevels: number, counts: readonly (readonly [number, number])[], other: readonly (readonly [number, number])[] = []): Buffer {
  const table = (rows: readonly (readonly [number, number])[]): SparseCounts => {
    const t = new SparseCounts();
    for (const [c, n] of rows) t.add(c, n);
    return t;
  };
  return encodeOverlapCache({ source, grid, level, totalLevels, datasets: [{ position: 0, counts: table(counts) }, { position: 1, counts: table(other) }] });
}

describe('UT-9727 合うキャッシュは続きの段から数え、全段終わっていれば読まない。壊れたものは無視して最初から', () => {
  const nodes: NodeSpec = { r: [1, 1, 1, 1], r0: [1, 1, 1, 1], r00: [2, 2, 2, 7] };
  const others: NodeSpec = { r: [1, 1, 1, 1], r0: [1, 1, 1, 1], r00: [2, 2, 2, 5] };
  const pair = (log: string[]) => [dataset(0, nodes, log), dataset(1, others, log)];
  it('UT-9727 続きの段から', async () => {
    const log: string[] = [];
    const { e, updates } = engine(pair(log), { cachePath: '/d/p.overlap.bin', readFile: async () => cacheOf(1, 3, [[cell(1, 1, 1), 50]], [[cell(1, 1, 1), 40]]) });
    await e.run();
    expect(log.sort()).toEqual(['0/r00', '1/r00']);
    expect(updates[0]!.levelsDone).toBe(2);
    expect(winnerAt(updates[0]!, cell(1, 1, 1))).toBe(1);
    expect(lastWinner(updates, cell(2, 2, 2))).toBe(1);
  });
  it('UT-9727 全段終わっていれば読まない', async () => {
    const log: string[] = [];
    const { e, updates } = engine(pair(log), { cachePath: '/d/p.overlap.bin', readFile: async () => cacheOf(2, 3, [[cell(1, 1, 1), 50]], [[cell(1, 1, 1), 40]]) });
    await e.run();
    expect(log).toEqual([]);
    expect(updates.map((u) => [u.levelsDone, u.counting, u.winners !== null])).toEqual([[3, true, true], [3, false, false]]);
  });
  for (const [label, read] of [['壊れたファイル', async () => Buffer.from('xx')], ['読めないファイル', async () => { throw new Error('無い'); }], ['段の数が違うファイル', async () => cacheOf(1, 9, [[0, 5]])]] as const) {
    it(`UT-9727 ${label}は最初から`, async () => {
      const log: string[] = [];
      const { e, updates } = engine(pair(log), { cachePath: '/d/p.overlap.bin', readFile: read });
      await e.run();
      expect(log.sort()).toEqual(['0/r', '0/r0', '0/r00', '1/r', '1/r0', '1/r00']);
      expect(updates[0]!.levelsDone).toBe(0);
    });
  }
});

describe('UT-9728 save は数え終えた段までを書き、今の段の点数を含めない', () => {
  it('UT-9728 途中の段は置かない', async () => {
    let e: OverlapEngine;
    const nodes: NodeSpec = { r: [1, 1, 1, 5], r0: [1, 1, 1, 7] };
    const a = dataset(0, nodes);
    let saved: Promise<void> | null = null;
    const saving: OverlapDataset = { ...a, readPositions: async (n) => { const p = await a.readPositions(n); return p; } };
    const made = engine([saving], { send: () => { saved ??= made.e.save('/d/p.mask.json'); } });
    e = made.e;
    // 始める前の通知で保存(数え終えた段なし)。
    await e.run();
    await saved;
    const first = decodeOverlapCache(made.writes.get('/d/p.overlap.bin')!, { source, grid, totalLevels: 2, positions: [0] })!;
    expect(first.level).toBe(-1);
    await e.save('/d/p.mask.json');
    const last = decodeOverlapCache(made.writes.get('/d/p.overlap.bin')!, { source, grid, totalLevels: 2, positions: [0] })!;
    expect(last.level).toBe(1);
    expect(last.datasets[0]!.counts.get(cell(1, 1, 1))).toBe(12);
  });
  it('UT-9728 段の途中の保存は前の段までの値', async () => {
    const nodes: NodeSpec = { r: [1, 1, 1, 5], r0: [1, 1, 1, 7], r1: [1, 1, 1, 7] };
    const a = dataset(0, nodes);
    let e: OverlapEngine;
    const saving: OverlapDataset = { ...a, readPositions: async (n) => { if (n === 'r1') await e.save('/d/p.mask.json'); return a.readPositions(n); } };
    const made = engine([saving]);
    e = made.e;
    await e.run();
    const got = decodeOverlapCache(made.writes.get('/d/p.overlap.bin')!, { source, grid, totalLevels: 2, positions: [0] })!;
    expect(got.level).toBe(0);
    expect(got.datasets[0]!.counts.get(cell(1, 1, 1))).toBe(5);
  });
});

describe('UT-9729 siteBoxOf はデータセットの箱の 8 隅を変換した外接箱', () => {
  it('UT-9729 回転と平行移動', () => {
    expect(siteBoxOf({ min: [0, 0, 0], max: [1, 2, 3] }, [0, -1, 0, 1, 0, 0, 0, 0, 1], [10, 0, 0])).toEqual({ min: [8, 0, 0], max: [10, 1, 3] });
  });
});

describe('UT-9730 勝者が前と同じなら表を送らない', () => {
  it('UT-9730 候補が 1 つの bundle は一度も表を送らず、選び直しで同じなら送らない', async () => {
    const single = engine([dataset(0, { r: [1, 1, 1, 9], r0: [2, 2, 2, 9] })]);
    await single.e.run();
    expect(single.updates.map((u) => u.winners)).toEqual([null, null, null, null]);
    const made = engine([dataset(0, { r: [1, 1, 1, 9] }), dataset(1, { r: [1, 1, 1, 5] })]);
    await made.e.run();
    const sent = made.updates.filter((u) => u.winners !== null).length;
    expect(sent).toBe(1);
    made.e.setHidden([]);
    expect(made.updates.at(-1)!.winners).toBeNull();
    made.e.setHidden([0]);
    expect(made.updates.at(-1)!.winners!.size).toBe(0);
  });
});

describe('UT-9731 点数の表が上限を超えると間隔を 2 倍にしてまとめ直す', () => {
  const unit: OverlapGrid = { origin: [0, 0, 0], interval: 1, dims: [16, 16, 16] };
  const wide: OverlapGrid = { origin: [0, 0, 0], interval: 2, dims: [8, 8, 8] };
  const wideCell = (x: number, y: number, z: number) => x + y * 8 + z * 64;
  // 800 の別々の格子へばらまく(既定の容量 1024 の表は 717 件で 2 倍になる)。
  const scatter = (): number[] => Array.from({ length: 800 }, (_, i) => [i % 16, (i >> 4) % 16, i >> 8]).flat();
  const a = (now: () => void): OverlapDataset => ({
    ...dataset(0, { r: [1, 1, 1, 5], r0: [0, 0, 0, 800] }),
    readPositions: async (name) => {
      now();
      return name === 'r' ? Array.from({ length: 15 }, () => 1) : scatter();
    },
  });
  const b = (now: () => void): OverlapDataset => {
    const d = dataset(1, { r: [1, 1, 1, 6], r0: [1, 1, 1, 1] });
    return { ...d, readPositions: async (name) => { now(); return d.readPositions(name); } };
  };
  /** 表 4 本(前の段と今の段 × 2)で 48 KiB。1 本が 2 倍になると 60 KiB で超える上限。 */
  const LIMIT = 54 * 1024;
  it('UT-9731 上限の内なら広げない', async () => {
    const { e, updates } = engine([a(() => undefined), b(() => undefined)], { grid: unit, maxCountBytes: 60 * 1024 });
    await e.run();
    expect(updates.at(-1)!.grid).toEqual(unit);
  });
  it('UT-9731 点数を足し合わせ、段の途中は残りのノードの区画を比べず、通知の格子が広がる', async () => {
    let t = 0;
    const tick = () => void (t += 6000);
    const { e, updates, writes } = engine([a(tick), b(tick)], { grid: unit, maxCountBytes: LIMIT, now: () => t, winnerIntervalMs: 5000 });
    await e.run();
    expect(updates.at(-1)!.grid).toEqual(wide);
    expect(updates[0]!.grid).toEqual(unit);
    // 位置 0 の r0 を数えた直後の通知(広げた後): 位置 1 の r0 が残るので区画は比べず、根の 5 対 6 のまま位置 1。
    const middle = updates.findIndex((u) => u.grid.interval === 2);
    expect(updates[middle]!.levelsDone).toBe(1);
    const shown = updates.slice(0, middle + 1).filter((u) => u.winners !== null).at(-1)!.winners!;
    expect(shown.get(wideCell(0, 0, 0))).toBe(2);
    // 全段の後: 格子 (0,0,0) は位置 0 が 5 + 8、位置 1 が 6 + 1。
    expect(lastWinner(updates, wideCell(0, 0, 0))).toBe(1);
    await e.save('/d/p.mask.json');
    const got = decodeOverlapCache(writes.get('/d/p.overlap.bin')!, { source, grid: unit, totalLevels: 2, positions: [0, 1] })!;
    expect(got.grid).toEqual(wide);
    expect([got.datasets[0]!.counts.get(wideCell(0, 0, 0)), got.datasets[1]!.counts.get(wideCell(0, 0, 0))]).toEqual([13, 7]);
    // 間隔 2 で全格子を足すと全部の点の数に一致する。
    let total = 0;
    got.datasets[0]!.counts.forEach((_c, n) => (total += n));
    expect(total).toBe(805);
    // 広げた格子のキャッシュを開くと、広げた格子のまま読まずに結果を出す。
    const log: string[] = [];
    const again = engine([dataset(0, { r: [1, 1, 1, 5], r0: [0, 0, 0, 8] }, log), dataset(1, { r: [1, 1, 1, 6], r0: [1, 1, 1, 1] }, log)], { grid: unit, cachePath: '/d/p.overlap.bin', readFile: async () => writes.get('/d/p.overlap.bin')! });
    await again.e.run();
    expect(log).toEqual([]);
    expect(again.updates[0]!.grid).toEqual(wide);
    expect(again.updates[0]!.winners!.get(wideCell(0, 0, 0))).toBe(1);
  });
  it('UT-9731 1 格子になったら上限を超えても広げるのをやめて終わる', async () => {
    const { e, updates } = engine([a(() => undefined), b(() => undefined)], { grid: unit, maxCountBytes: 1 });
    await e.run();
    expect(updates.at(-1)!.grid).toEqual({ origin: [0, 0, 0], interval: 16, dims: [1, 1, 1] });
    expect(lastWinner(updates, 0)).toBe(1);
  });
});

describe('UT-9732 percent は数え終えたノードの点数の割合で、キャッシュの段を含む', () => {
  const tree = () => dataset(0, { r: [1, 1, 1, 5], r0: [7, 7, 7, 15] }, []);

  it('UT-9732 a. 最初は 0、段の終わりはそこまでの割合、最後は 100', async () => {
    const { e, updates } = engine([tree()]);
    await e.run();
    expect(updates.map((u) => u.percent)).toEqual([0, 25, 100, 100]);
  });

  it('UT-9732 b. キャッシュから続けると、読んだ段の点を数え終えた分に入れる', async () => {
    const first = engine([tree()]);
    await first.e.run();
    await first.e.save('/p/x.mask.json');
    const [path, data] = [...first.writes][0]!;
    const { e, updates } = engine([tree()], { cachePath: path, readFile: async () => data });
    await e.run();
    expect(updates[0]!.percent).toBe(100);
  });
});

describe('UT-9733 段の途中の勝者は長い間隔でしか決め直さず、進み具合はその間も送る', () => {
  const big: OverlapGrid = { origin: [0, 0, 0], interval: 1 / 4, dims: [32, 32, 32] };
  // 段 1 の 8 つの箱に点を置く。箱の区画を数え終えるたびに勝者が増えるので、決め直せば必ず表が届く。
  const spec = (n: number): NodeSpec => {
    const nodes: Record<string, readonly [number, number, number, number]> = { r: [1, 1, 1, n] };
    for (let c = 0; c < 8; c++) nodes[`r${c}`] = [c & 4 ? 7 : 1, c & 2 ? 7 : 1, c & 1 ? 7 : 1, n];
    return nodes;
  };
  it('UT-9733 既定の間隔(30 秒)より短い間は表を送らず、進み具合だけ 5 秒おきに送る', async () => {
    let now = 0;
    const clock = (d: OverlapDataset): OverlapDataset => ({ ...d, readPositions: async (n) => { now += 3000; return d.readPositions(n); } });
    const sentAt: { at: number; u: OverlapUpdate }[] = [];
    const { e } = engine([clock(dataset(0, spec(9))), clock(dataset(1, spec(3)))], { grid: big, now: () => now, send: (u) => sentAt.push({ at: now, u }) });
    await e.run();
    const middle = sentAt.filter(({ u }) => u.levelsDone === 1 && u.counting);
    const withTable = middle.filter(({ u }) => u.winners !== null).map(({ at }) => at);
    // 根の段の終わり(6 秒)の次は、30 秒以上たってから。段 1 は 16 ノードで 48 秒。
    const start = middle[0]!.at;
    expect(withTable.filter((at) => at > start).every((at) => at - start >= OVERLAP_WINNER_INTERVAL_MS)).toBe(true);
    expect(withTable.filter((at) => at > start).length).toBe(1);
    const progress = middle.filter(({ u }) => u.winners === null).map(({ u }) => u.percent);
    expect(progress.length).toBeGreaterThanOrEqual(3);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    // 段の終わりでは必ず決めるので、最後の表は全部の箱の勝者を持つ。
    expect(lastWinner(sentAt.map(({ u }) => u), Math.floor(7 * 4) * (1 + 32 + 1024))).toBe(1);
  });
  it('UT-9733 決めるのに時間がかかる bundle では、かかった時間の 10 倍を空ける', async () => {
    // now を呼ぶたびに 1 秒進む: 決めるのは 1 秒なので、次まで 10 秒以上空く(間隔の下限は 1 ms にしておく)。
    let now = 0;
    const sentAt: { at: number; table: boolean; level: number }[] = [];
    const { e } = engine([dataset(0, spec(9)), dataset(1, spec(3))], { grid: big, now: () => (now += 1000), winnerIntervalMs: 1, sendIntervalMs: 1, send: (u) => sentAt.push({ at: now, table: u.winners !== null, level: u.levelsDone }) });
    await e.run();
    const times = sentAt.filter((s) => s.level === 1 && s.table).map((s) => s.at);
    expect(times.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(OVERLAP_WINNER_COST_RATIO * 1000);
    expect(sentAt.filter((s) => s.level === 1 && !s.table).length).toBeGreaterThan(0);
  });
});

describe('UT-9734 数え終えたキャッシュがあれば、数えずに最初の通知で勝者を送る', () => {
  it('UT-9734 読まずに最初の通知が表を持ち、次の通知で終わる', async () => {
    const log: string[] = [];
    const a = dataset(0, { r: [1, 1, 1, 1] }, log);
    const b = dataset(1, { r: [1, 1, 1, 1] }, log);
    const { e, updates } = engine([a, b], { cachePath: '/d/p.overlap.bin', now: () => 0, readFile: async () => cacheOf(0, 1, [[cell(1, 1, 1), 50]], [[cell(1, 1, 1), 40]]) });
    await e.run();
    expect(log).toEqual([]);
    expect(winnerAt(updates[0]!, cell(1, 1, 1))).toBe(1);
    expect(updates.map((u) => u.counting)).toEqual([true, false]);
  });
});

describe('UT-9735 数えるときに点のサイト座標の高さの区間を記録する', () => {
  it('UT-9735 サイトの変換を通した高さで、勝者の別の高さの点は表のビットに別に立つ', async () => {
    const unit: OverlapGrid = { origin: [0, 0, 0], interval: 8, dims: [1, 1, 1] };
    const a = dataset(0, { r: [1, 1, 1, 9] }, [], null, { translation: [0, 0, 1] });
    const b = dataset(1, { r: [1, 1, 1, 3] });
    const { e, updates } = engine([a, b], { grid: unit });
    await e.run();
    // 位置 0 の点はサイトの z = 2(区間 8)。
    expect(updates.filter((u) => u.winners !== null).at(-1)!.winners!.heightsAt(0)).toBe(1 << 8);
  });
});
