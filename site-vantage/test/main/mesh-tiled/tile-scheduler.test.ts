// tile-scheduler.ts(詳細設計 §19.4.3〜§19.4.5)。出来事の列を渡して行いの列を比べる(時計・IO・推論の口を使わない)。
// 空きのメモリの既定は 64 GiB、タイルの見積もりの既定は 2 GiB。
import { describe, expect, it } from 'vitest';
import { type SchedulerAction, type SchedulerEvent, type SchedulerTile, TileScheduler } from '../../../src/main/mesh-tiled/tile-scheduler.ts';

const GiB = 1024 ** 3;
const tiles = (names: readonly string[], over: Partial<Record<string, Partial<SchedulerTile>>> = {}): SchedulerTile[] =>
  names.map((name) => ({ name, state: 'wait', memory: 2 * GiB, ...over[name] }));
const make = (names: readonly string[], n = 1, over: Partial<Record<string, Partial<SchedulerTile>>> = {}, freeMemory = 64 * GiB): TileScheduler =>
  new TileScheduler({ tiles: tiles(names, over), n, freeMemory });
const ev = (s: TileScheduler, e: SchedulerEvent): SchedulerAction[] => s.handle(e);
const next = (s: TileScheduler): SchedulerAction[] => s.handle({ type: 'next' });
const prepared = (s: TileScheduler, tile: string): SchedulerAction[] => s.handle({ type: 'prepared', tile });
const result = (s: TileScheduler, tile: string, free?: number): SchedulerAction[] => s.handle({ type: 'result', tile, ...(free === undefined ? {} : { free }) });
const finished = (s: TileScheduler, tile: string): SchedulerAction[] => s.handle({ type: 'finished', tile });
/** 渡して準備済みにする。 */
const giveAndPrepare = (s: TileScheduler, tile: string): SchedulerAction[] => {
  expect(next(s)).toEqual([{ type: 'give', tile }]);
  return prepared(s, tile);
};
const SERP6 = ['A1', 'B1', 'C1', 'C2', 'B2', 'A2'];

describe('UT-2440 準備は 1 つずつ、面張りの待ちは 1 つまでで、面張りの空きが出ると待ちを投入して止めていた next に次を渡す', () => {
  it('N 1 で A1・B1・C1', () => {
    const s = make(['A1', 'B1', 'C1']);
    expect(next(s)).toEqual([{ type: 'give', tile: 'A1' }]);
    expect(prepared(s, 'A1')).toEqual([{ type: 'submit', tile: 'A1' }]);
    expect(next(s)).toEqual([{ type: 'give', tile: 'B1' }]);
    expect(prepared(s, 'B1')).toEqual([]);
    expect(s.queued()).toBe('B1');
    expect(next(s)).toEqual([{ type: 'hold' }]);
    expect(result(s, 'A1')).toEqual([
      { type: 'submit', tile: 'B1' },
      { type: 'give', tile: 'C1' },
    ]);
    expect(finished(s, 'A1')).toEqual([{ type: 'settle', tile: 'A1', state: 'done' }]);
    expect(s.tileState('A1')).toBe('done');
  });
});

describe('UT-2441 N 2 では 2 つを並べて面張りし、全タイルが終わったときだけ終わりを返す', () => {
  it('結果を B1 → A1 → C1 の順に返す', () => {
    const s = make(['A1', 'B1', 'C1'], 2);
    const all: SchedulerAction[] = [];
    const run = (a: SchedulerAction[]): void => {
      all.push(...a);
      expect(s.counts().build).toBeLessThanOrEqual(2);
    };
    run(giveAndPrepare(s, 'A1'));
    run(giveAndPrepare(s, 'B1'));
    run(giveAndPrepare(s, 'C1'));
    expect(s.queued()).toBe('C1');
    expect(all.filter((a) => a.type === 'submit').map((a) => (a as { tile: string }).tile)).toEqual(['A1', 'B1']);
    run(next(s)); // 渡すタイルが無く面張りがあるので待たせる
    expect(all.at(-1)).toEqual({ type: 'hold' });
    const r = result(s, 'B1');
    run(r);
    expect(r).toContainEqual({ type: 'submit', tile: 'C1' });
    run(finished(s, 'B1'));
    run(result(s, 'A1'));
    run(finished(s, 'A1'));
    expect(all.filter((a) => a.type === 'end')).toEqual([]);
    run(result(s, 'C1'));
    const last = finished(s, 'C1');
    run(last);
    expect(last).toEqual([{ type: 'settle', tile: 'C1', state: 'done' }, { type: 'noMore' }, { type: 'end' }]);
    expect(all.filter((a) => a.type === 'end')).toHaveLength(1);
  });
});

describe('UT-2442 待ちに戻したタイルは蛇行の順の元の位置に戻り、次の next で先に渡す', () => {
  it('B1 に resource の memory', () => {
    const s = make(SERP6, 2);
    giveAndPrepare(s, 'A1');
    giveAndPrepare(s, 'B1');
    expect(ev(s, { type: 'resource', tile: 'B1', resource: 'memory' })).toEqual([
      { type: 'reduce', n: 1 },
      { type: 'requeue', tile: 'B1' },
    ]);
    expect(s.n).toBe(1);
    expect(next(s)).toEqual([{ type: 'give', tile: 'B1' }]);
    expect(prepared(s, 'B1')).toEqual([]);
    expect(next(s)).toEqual([{ type: 'hold' }]);
    expect(result(s, 'A1')).toEqual([
      { type: 'submit', tile: 'B1' },
      { type: 'give', tile: 'C1' },
    ]);
  });
});

describe('UT-2443 投入はそのタイルの見積もりが空き − 4 GiB に収まるときだけで、面張り中が 0 で収まらなければ memory で止める', () => {
  const setup = (free: number): TileScheduler => {
    const s = make(['A1', 'B1'], 2, { B1: { memory: 8 * GiB } }, 64 * GiB);
    giveAndPrepare(s, 'A1');
    expect(next(s)).toEqual([{ type: 'give', tile: 'B1' }]);
    s.handle({ type: 'memory', free });
    return s;
  };
  it('a 空き 12 GiB で投入', () => expect(prepared(setup(12 * GiB), 'B1')).toEqual([{ type: 'submit', tile: 'B1' }]));
  it('b 空き 12 GiB − 1 バイトでは投入しない', () => {
    const s = setup(12 * GiB - 1);
    expect(prepared(s, 'B1')).toEqual([]);
    expect(s.queued()).toBe('B1');
  });
  it('c b の後に A1 の結果と空き 12 GiB で投入', () => {
    const s = setup(12 * GiB - 1);
    prepared(s, 'B1');
    expect(result(s, 'A1', 12 * GiB)).toEqual([{ type: 'submit', tile: 'B1' }]);
  });
  it('d A1 が無く B1 だけで空き 6 GiB は memory で止め、B1 を待ちに戻す', () => {
    const s = make(['B1'], 2, { B1: { memory: 8 * GiB } }, 6 * GiB);
    expect(next(s)).toEqual([{ type: 'give', tile: 'B1' }]);
    expect(prepared(s, 'B1')).toEqual([
      { type: 'requeue', tile: 'B1' },
      { type: 'stop', reason: 'memory' },
    ]);
    expect(s.tileState('B1')).toBe('wait');
  });
});

describe('UT-2444 同じ通信の種別の失敗が 3 タイル続くと、その 3 つを待ちに戻して networkRepeated で止める(REQ-285)', () => {
  const failNet = (s: TileScheduler, tile: string, cause: 'network' | 'offline'): SchedulerAction[] => {
    expect(next(s)).toEqual([{ type: 'give', tile }]);
    return ev(s, { type: 'fail', tile, reason: 'cloudUnreadable', cause });
  };
  it('a network が 3 つ続くと止める', () => {
    const s = make(['A1', 'B1', 'C1', 'D1']);
    failNet(s, 'A1', 'network');
    failNet(s, 'B1', 'network');
    const a = failNet(s, 'C1', 'network');
    expect(a.slice(1)).toEqual([
      { type: 'requeue', tile: 'A1' },
      { type: 'requeue', tile: 'B1' },
      { type: 'requeue', tile: 'C1' },
      { type: 'stop', reason: 'networkRepeated' },
    ]);
    expect(['A1', 'B1', 'C1'].map((t) => s.tileState(t))).toEqual(['wait', 'wait', 'wait']);
  });
  it('b offline で 1 から数え直す', () => {
    const s = make(['A1', 'B1', 'C1', 'D1', 'E1']);
    failNet(s, 'A1', 'network');
    failNet(s, 'B1', 'network');
    failNet(s, 'C1', 'offline');
    const a = failNet(s, 'D1', 'offline');
    expect(a.some((x) => x.type === 'stop')).toBe(false);
    expect(['A1', 'B1', 'C1', 'D1'].map((t) => s.tileState(t))).toEqual(['failed', 'failed', 'failed', 'failed']);
  });
  it('c 次のタイルが done なら 0 に戻る', () => {
    const s = make(['A1', 'B1', 'C1', 'D1']);
    failNet(s, 'A1', 'network');
    failNet(s, 'B1', 'network');
    giveAndPrepare(s, 'C1');
    result(s, 'C1');
    finished(s, 'C1');
    expect(failNet(s, 'D1', 'network').some((x) => x.type === 'stop')).toBe(false);
    expect(s.tileState('D1')).toBe('failed');
  });
  it('d 次のタイルが timeout なら 0 に戻る', () => {
    const s = make(['A1', 'B1', 'C1', 'D1']);
    failNet(s, 'A1', 'network');
    failNet(s, 'B1', 'network');
    giveAndPrepare(s, 'C1');
    ev(s, { type: 'fail', tile: 'C1', reason: 'timeout' });
    expect(failNet(s, 'D1', 'network').some((x) => x.type === 'stop')).toBe(false);
    expect(['A1', 'B1', 'C1', 'D1'].map((t) => s.tileState(t))).toEqual(['failed', 'failed', 'failed', 'failed']);
  });
});

describe('UT-2445 通信でない点の読めなさ・meshBuild の失敗はタイルの失敗で、他のタイルを続ける(AC-582)', () => {
  it('4 つとも failed で終わりになる', () => {
    const s = make(['A1', 'B1', 'B2', 'A2']);
    const all: SchedulerAction[] = [];
    expect(next(s)).toEqual([{ type: 'give', tile: 'A1' }]);
    all.push(...ev(s, { type: 'fail', tile: 'A1', reason: 'cloudUnreadable', cause: 'invalid' }));
    all.push(...giveAndPrepare(s, 'B1'));
    all.push(...ev(s, { type: 'fail', tile: 'B1', reason: 'timeout' }));
    all.push(...giveAndPrepare(s, 'B2'));
    all.push(...ev(s, { type: 'fail', tile: 'B2', reason: 'emptyMesh' }));
    all.push(...giveAndPrepare(s, 'A2'));
    all.push(...result(s, 'A2'));
    all.push(...ev(s, { type: 'fail', tile: 'A2', reason: 'tooLarge' }));
    const settles = all.filter((a) => a.type === 'settle');
    expect(settles).toEqual([
      { type: 'settle', tile: 'A1', state: 'failed', reason: 'cloudUnreadable', cause: 'invalid' },
      { type: 'settle', tile: 'B1', state: 'failed', reason: 'timeout' },
      { type: 'settle', tile: 'B2', state: 'failed', reason: 'emptyMesh' },
      { type: 'settle', tile: 'A2', state: 'failed', reason: 'tooLarge' },
    ]);
    expect(all.some((a) => a.type === 'stop')).toBe(false);
    expect(all.at(-1)).toEqual({ type: 'end' });
    expect(s.phase).toBe('ended');
  });
});

describe('UT-2446 meshBuild の memory・disk は N ≥ 2 なら N を 1 減らして待ちに戻し、N 1 なら止め、減らした N を戻さない(AC-584・AC-585)', () => {
  /** N 3 で 3 つを面張り中にする。 */
  const three = (): TileScheduler => {
    const s = make(['A1', 'B1', 'C1', 'D1', 'E1', 'F1', 'G1', 'H1'], 3);
    for (const t of ['A1', 'B1', 'C1']) giveAndPrepare(s, t);
    return s;
  };
  it('a N 3 で memory は N 2 で wait', () => {
    const s = three();
    expect(ev(s, { type: 'resource', tile: 'A1', resource: 'memory' })).toEqual([{ type: 'reduce', n: 2 }, { type: 'requeue', tile: 'A1' }]);
    expect(s.tileState('A1')).toBe('wait');
    expect(s.reduced).toBe(true);
  });
  it('b a の後に disk で N 1、c その後の memory で止める', () => {
    const s = three();
    ev(s, { type: 'resource', tile: 'A1', resource: 'memory' });
    expect(ev(s, { type: 'resource', tile: 'B1', resource: 'disk' })).toEqual([{ type: 'reduce', n: 1 }, { type: 'requeue', tile: 'B1' }]);
    expect(s.n).toBe(1);
    const c = ev(s, { type: 'resource', tile: 'C1', resource: 'memory' });
    expect(c).toEqual([{ type: 'requeue', tile: 'C1' }, { type: 'stop', reason: 'memory' }]);
  });
  it('N 1 の disk は disk で止める', () => {
    const s = make(['A1']);
    giveAndPrepare(s, 'A1');
    expect(ev(s, { type: 'resource', tile: 'A1', resource: 'disk' }).at(-1)).toEqual({ type: 'stop', reason: 'disk' });
  });
  it('d a の後に 5 タイルが done でも N は 2 のまま', () => {
    const s = three();
    ev(s, { type: 'resource', tile: 'A1', resource: 'memory' });
    for (const t of ['B1', 'C1']) {
      result(s, t);
      finished(s, t);
    }
    for (const t of ['A1', 'D1', 'E1']) {
      giveAndPrepare(s, t);
      result(s, t);
      finished(s, t);
    }
    expect(s.counts().done).toBe(5);
    expect(s.n).toBe(2);
  });
});

describe('UT-2447 推論の部品の停止・応答の不正は inferenceDown で止め、面張り中のタイルを待ちに戻す', () => {
  // unavailable・badResponse・HMAC の不一致はどれも受け口(TiledService)が stop(inferenceDown)の出来事にする。
  for (const kind of ['unavailable', 'badResponse', 'hmac']) {
    it(kind, () => {
      const s = make(['Z1', 'A1', 'B1', 'C1'], 2);
      giveAndPrepare(s, 'Z1');
      result(s, 'Z1');
      finished(s, 'Z1');
      giveAndPrepare(s, 'A1');
      giveAndPrepare(s, 'B1');
      expect(next(s)).toEqual([{ type: 'give', tile: 'C1' }]);
      expect(ev(s, { type: 'stop', reason: 'inferenceDown' })).toEqual([
        { type: 'requeue', tile: 'A1' },
        { type: 'requeue', tile: 'B1' },
        { type: 'requeue', tile: 'C1' },
        { type: 'stop', reason: 'inferenceDown' },
      ]);
      expect(['Z1', 'A1', 'B1', 'C1'].map((t) => s.tileState(t))).toEqual(['done', 'wait', 'wait', 'wait']);
    });
  }
});

describe('UT-2448 取り消しは準備・待ち・面張りを待ちに戻し、仕上げ中は仕上げ済みを待って done にする(AC-579)', () => {
  // 面張りの待ちと準備中は同時に起きない(§19.4.3 の不変条件)ので、待ちのある形と準備中のある形を分けて作る。
  it('A1 が仕上げ中、B1 が面張り中、C1 が待ち(空きのメモリで投入できない)', () => {
    const s = make(['A1', 'B1', 'C1', 'C2'], 2, { C1: { memory: 8 * GiB } });
    giveAndPrepare(s, 'A1');
    giveAndPrepare(s, 'B1');
    giveAndPrepare(s, 'C1');
    expect(result(s, 'A1', 10 * GiB)).toEqual([]);
    expect(s.queued()).toBe('C1');
    expect(s.running().find((r) => r.name === 'C1')).toEqual({ name: 'C1', step: 'wait' });
    expect(s.handle({ type: 'cancel' })).toEqual([
      { type: 'requeue', tile: 'B1' },
      { type: 'requeue', tile: 'C1' },
    ]);
    expect(s.phase).toBe('stopping');
    expect(prepared(s, 'C1')).toEqual([]);
    expect(finished(s, 'A1')).toEqual([{ type: 'settle', tile: 'A1', state: 'done' }, { type: 'stop', reason: null }]);
    expect(next(s)).toEqual([]);
    expect(['A1', 'B1', 'C1', 'C2'].map((t) => s.tileState(t))).toEqual(['done', 'wait', 'wait', 'wait']);
  });
  it('A1 が仕上げ中、B1 が面張り中、C2 が準備中', () => {
    const s = make(['A1', 'B1', 'C2'], 2);
    giveAndPrepare(s, 'A1');
    giveAndPrepare(s, 'B1');
    result(s, 'A1');
    expect(next(s)).toEqual([{ type: 'give', tile: 'C2' }]);
    expect(s.handle({ type: 'cancel' })).toEqual([
      { type: 'requeue', tile: 'B1' },
      { type: 'requeue', tile: 'C2' },
    ]);
    expect(finished(s, 'A1')).toEqual([{ type: 'settle', tile: 'A1', state: 'done' }, { type: 'stop', reason: null }]);
    expect(next(s)).toEqual([]);
  });
});

describe('UT-2449 やり直しのタイルが失敗したとき、前の世代があれば done と redoFailed にする', () => {
  it('a levels を持つ wait の B1 に timeout', () => {
    const s = make(['B1'], 1, { B1: { hasLevels: true } });
    giveAndPrepare(s, 'B1');
    expect(ev(s, { type: 'fail', tile: 'B1', reason: 'timeout' })[0]).toEqual({ type: 'settle', tile: 'B1', state: 'done', reason: 'redoFailed', redoReason: 'timeout' });
    expect(s.tileState('B1')).toBe('done');
  });
  it('b levels を持たない wait の C1 に timeout', () => {
    const s = make(['C1']);
    giveAndPrepare(s, 'C1');
    expect(ev(s, { type: 'fail', tile: 'C1', reason: 'timeout' })[0]).toEqual({ type: 'settle', tile: 'C1', state: 'failed', reason: 'timeout' });
  });
});

/** 種を固めた乱数(mulberry32)。 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('UT-W1310 TileScheduler はどの出来事の列でも不変条件を保つ', () => {
  it('1,000 本の乱数の列', () => {
    const r = rng(20261104);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    for (let k = 0; k < 1000; k++) {
      const n = 1 + Math.floor(r() * 4);
      const count = 1 + Math.floor(r() * 12);
      const names = Array.from({ length: count }, (_, i) => `A${i + 1}`);
      const s = make(names, n, Object.fromEntries(names.map((nm) => [nm, { memory: Math.floor(r() * 8) * GiB, hasLevels: r() < 0.2 }])), 16 * GiB);
      let ends = 0;
      for (let step = 0; step < 80; step++) {
        const name = pick(names);
        const roll = r();
        const e: SchedulerEvent =
          roll < 0.3
            ? { type: 'next' }
            : roll < 0.45
              ? { type: 'prepared', tile: name }
              : roll < 0.6
                ? { type: 'result', tile: name }
                : roll < 0.72
                  ? { type: 'finished', tile: name }
                  : roll < 0.78
                    ? { type: 'fail', tile: name, reason: pick(['timeout', 'cloudUnreadable', 'emptyMesh'] as const), cause: pick(['network', 'offline', 'invalid'] as const) }
                    : roll < 0.82
                      ? { type: 'skip', tile: name, reason: 'tooFewPoints' }
                      : roll < 0.86
                        ? { type: 'resource', tile: name, resource: pick(['memory', 'disk'] as const) }
                        : roll < 0.88
                          ? { type: 'cancel' }
                          : roll < 0.89
                            ? { type: 'stop', reason: 'inferenceDown' }
                            : { type: 'memory', free: Math.floor(r() * 24) * GiB };
        const before = { prepare: s.preparing(), queued: s.queued() };
        const out = s.handle(e);
        const c = s.counts();
        expect(c.prepare).toBeLessThanOrEqual(1);
        expect(c.queued).toBeLessThanOrEqual(1);
        expect(c.build).toBeLessThanOrEqual(s.n);
        // 準備中か待ちがあるときの next に渡すを返さない。
        if (e.type === 'next' && (before.prepare !== null || before.queued !== null)) expect(out.some((a) => a.type === 'give')).toBe(false);
        ends += out.filter((a) => a.type === 'end').length;
      }
      expect(ends).toBeLessThanOrEqual(1);
    }
    // 80,000 の出来事を回すので、全体の試験と並べて流しても時間の上限に掛からないようにする。
  }, 60_000);
});

describe('UT-W1311 TileScheduler の状態ごとの出来事の分岐', () => {
  it('表に無い組は状態を変えず行いを返さない', () => {
    const s = make(['A1', 'B1']);
    expect(result(s, 'A1')).toEqual([]); // wait のタイルの結果
    expect(finished(s, 'A1')).toEqual([]);
    expect(ev(s, { type: 'skip', tile: 'A1', reason: 'tooFewPoints' })).toEqual([]);
    expect(ev(s, { type: 'fail', tile: 'A1', reason: 'timeout' })).toEqual([]);
    expect(ev(s, { type: 'resource', tile: 'A1', resource: 'memory' })).toEqual([]);
    expect(ev(s, { type: 'prepared', tile: 'ZZ9' })).toEqual([]);
    expect(s.tileState('A1')).toBe('wait');
    next(s);
    expect(next(s)).toEqual([]); // 準備中の next
    ev(s, { type: 'cancel' });
    expect(prepared(s, 'A1')).toEqual([]); // 止めた後の準備済み
    expect(ev(s, { type: 'memory', free: 1 })).toEqual([]);
  });
  it('準備の飛ばし(§19.4.4 の準備 → skipped)', () => {
    const s = make(['A1']);
    next(s);
    expect(ev(s, { type: 'skip', tile: 'A1', reason: 'noPanoramas' })).toEqual([{ type: 'settle', tile: 'A1', state: 'skipped', reason: 'noPanoramas' }, { type: 'end' }]);
  });
  it('流すタイルが無ければ next に noMore と終わり、終わった後は何も返さない', () => {
    const s = new TileScheduler({ tiles: [{ name: 'A1', state: 'done', memory: 0 }], n: 0, freeMemory: 0 });
    expect(s.n).toBe(1);
    expect(next(s)).toEqual([{ type: 'noMore' }, { type: 'end' }]);
    expect(next(s)).toEqual([]);
  });
  it('待たせた next は待ちに戻ったタイルで答える', () => {
    const s = make(['A1', 'B1'], 2);
    giveAndPrepare(s, 'A1');
    giveAndPrepare(s, 'B1');
    expect(next(s)).toEqual([{ type: 'hold' }]);
    expect(s.holding).toBe(true);
    expect(s.running()).toEqual([{ name: 'A1', step: 'build' }, { name: 'B1', step: 'build' }]);
    expect(next(s)).toEqual([]); // 二重の next
    expect(ev(s, { type: 'resource', tile: 'B1', resource: 'memory' })).toEqual([{ type: 'reduce', n: 1 }, { type: 'requeue', tile: 'B1' }, { type: 'give', tile: 'B1' }]);
  });
  it('仕上げ中の失敗は止める途中でも受ける。running は段取りを返す', () => {
    const s = make(['A1', 'B1'], 2);
    giveAndPrepare(s, 'A1');
    result(s, 'A1');
    next(s);
    expect(s.running()).toEqual([{ name: 'A1', step: 'finish' }, { name: 'B1', step: 'prepare' }]);
    prepared(s, 'B1');
    expect(s.running()[1]).toEqual({ name: 'B1', step: 'build' });
    ev(s, { type: 'stop', reason: 'workWrite' });
    expect(s.stopReason).toBe('workWrite');
    expect(ev(s, { type: 'fail', tile: 'B1', reason: 'tooLarge' })).toEqual([]); // 戻したタイル
    expect(ev(s, { type: 'fail', tile: 'A1', reason: 'tooLarge', cause: 'diskFull' })).toEqual([
      { type: 'settle', tile: 'A1', state: 'failed', reason: 'tooLarge', cause: 'diskFull' },
      { type: 'stop', reason: 'workWrite' },
    ]);
    expect(s.phase).toBe('stopped');
    expect(next(s)).toEqual([]);
  });
  it('止める途中の他の出来事は受けない。やり直しの失敗に cause を添える', () => {
    const s = make(['A1', 'B1'], 1, { A1: { hasLevels: true } });
    giveAndPrepare(s, 'A1');
    result(s, 'A1');
    s.handle({ type: 'cancel' });
    expect(next(s)).toEqual([]);
    expect(finished(s, 'B1')).toEqual([]);
    expect(ev(s, { type: 'fail', tile: 'A1', reason: 'cloudUnreadable', cause: 'network' })[0]).toEqual({
      type: 'settle', tile: 'A1', state: 'done', reason: 'redoFailed', redoReason: 'cloudUnreadable', cause: 'network',
    });
  });
  it('通信の失敗の連続は同じ種別だけで数え、準備の後の失敗も数える', () => {
    const s = make(['A1', 'B1', 'C1', 'D1']);
    for (const t of ['A1', 'B1']) {
      next(s);
      ev(s, { type: 'fail', tile: t, reason: 'cloudUnreadable', cause: 'forbidden' });
    }
    next(s);
    expect(ev(s, { type: 'fail', tile: 'C1', reason: 'cloudUnreadable', cause: 'authRequired' }).some((a) => a.type === 'stop')).toBe(false);
  });
});
