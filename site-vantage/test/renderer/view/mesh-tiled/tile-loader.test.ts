// renderer/view/mesh-tiled/tile-loader.ts の取り寄せの待ち行列・1 フレームの量の区切り・外した段の保持(詳細設計 §19.5.4)。
// 取り寄せは MeshTiledBridge.meshTiledTileGlb の形の偽物(応答を止められる)、解析は TileGlbParse の形の偽物(バイト列の長さの配列を作る)、描く側は記録するだけ。
import { describe, expect, it } from 'vitest';
import type { MeshTiledTileGlb } from '../../../../src/shared/mesh-tiled-api.ts';
import { err, ok, type Result } from '../../../../src/shared/result.ts';
import type { TileArrays } from '../../../../src/renderer/view/mesh-tiled/tile-glb-parse.ts';
import type { LodChoice, TileLevel } from '../../../../src/renderer/view/mesh-tiled/tile-lod.ts';
import { TILE_FRAME_BYTES, TileLoader, workerParser, type TileGlbFetch, type TileGlbParse, type TileGlbResponse, type TileGlbWorkerPort, type TileLoaderSink } from '../../../../src/renderer/view/mesh-tiled/tile-loader.ts';

const MB = 1024 * 1024;
const flush = async (n = 10): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

interface Call {
  readonly tile: string;
  readonly level: TileLevel;
  resolve(r: Result<MeshTiledTileGlb>): void;
}

/** 応答を止めた取り寄せ。sizes[tile:level] のバイト数の GLB(中身は偽物)を返す。 */
function fakeFetch() {
  const calls: Call[] = [];
  const fetch: TileGlbFetch = (tile, level) => new Promise((resolve) => calls.push({ tile, level, resolve }));
  return { calls, fetch, keys: () => calls.map((c) => `${c.tile}:${c.level}`) };
}

/** 解析の偽物: バイト列の長さの位置の配列と、faces の面の添字を作る。fail に入れた長さは読めない。 */
function fakeParse(faces = 0, fail = new Set<number>()) {
  let count = 0;
  const parse: TileGlbParse = async (bytes) => {
    count++;
    if (fail.has(bytes.length)) return null;
    const indices = new Uint32Array(faces * 3).map((_, i) => i);
    return { positions: new Float32Array(Math.max(0, (bytes.length - indices.byteLength) / 4)), colors: new Uint8Array(0), normals: new Float32Array(0), indices };
  };
  return { parse, count: () => count };
}

function fakeSink() {
  const log: string[] = [];
  const shown = new Map<string, { level: TileLevel; arrays: TileArrays }>();
  const bad: string[] = [];
  const sink: TileLoaderSink = {
    show: (tile, level, arrays) => {
      log.push(`show ${tile}:${level}`);
      shown.set(tile, { level, arrays });
    },
    hide: (tile) => {
      log.push(`hide ${tile}`);
      shown.delete(tile);
    },
    unreadable: (tile) => void bad.push(tile),
  };
  return { sink, log, shown, bad };
}

const choices = (entries: [string, TileLevel | null, number][]): Map<string, LodChoice> => new Map(entries.map(([t, level, r]) => [t, { level, r }]));
const glb = (bytes: number): Result<MeshTiledTileGlb> => ok({ glb: new Uint8Array(bytes) });

describe('UT-2536 取り寄せは初めに済んだタイルの段 2 を全部、続けて r の小さい順にし、同時に 2 つまで、点群の読み込みの待ちの間は始めない', () => {
  const sel = choices([
    ['A1', 0, 0.1],
    ['B2', 0, 0.2],
    ['B1', 1, 0.3],
    ['A2', 2, 0.4],
  ]);
  it('a. 応答を止めると段 2 の 4 つが先で同時に 2 つまで、続いて A1 段 0・B2 段 0・B1 段 1', () => {
    const f = fakeFetch();
    const loader = new TileLoader({ fetch: f.fetch, parse: fakeParse().parse, sink: fakeSink().sink, cloudLoading: () => false });
    loader.setTiles(['A1', 'B1', 'A2', 'B2']);
    loader.select(sel);
    expect(f.keys()).toEqual(['A1:2', 'B2:2']);
    expect(loader.stats().pending).toEqual(['B1:2', 'A2:2', 'A1:0', 'B2:0', 'B1:1']);
  });
  it('b. 点群の読み込みの待ちの間は新しく始めず、待ちが無くなったフレームで始める', () => {
    const f = fakeFetch();
    let loading = true;
    const loader = new TileLoader({ fetch: f.fetch, parse: fakeParse().parse, sink: fakeSink().sink, cloudLoading: () => loading });
    loader.setTiles(['A1', 'B1', 'A2', 'B2']);
    loader.select(sel);
    loader.frame();
    expect(f.calls).toHaveLength(0);
    loading = false;
    loader.frame();
    expect(f.calls).toHaveLength(2);
  });
  it('c. 選び直しで B2 が段 2 になると B2 段 0 の取り寄せを取り消す', () => {
    const f = fakeFetch();
    const loader = new TileLoader({ fetch: f.fetch, parse: fakeParse().parse, sink: fakeSink().sink, cloudLoading: () => false });
    loader.setTiles(['A1', 'B1', 'A2', 'B2']);
    loader.select(sel);
    loader.select(
      choices([
        ['A1', 0, 0.1],
        ['B2', 2, 0.2],
        ['B1', 1, 0.3],
        ['A2', 2, 0.4],
      ]),
    );
    expect(loader.stats().pending).toEqual(['B1:2', 'A2:2', 'A1:0', 'B1:1']);
    expect(loader.stats().inFlight).toEqual(['A1:2', 'B2:2']);
  });
});

/** 3 つのタイルを段 2(1 KB)で描いてから段 0 を選び、段 0 の応答を順に返して解析を済ませる。 */
async function swapScenario(sizes: number[]) {
  const f = fakeFetch();
  const s = fakeSink();
  const loader = new TileLoader({ fetch: f.fetch, parse: fakeParse().parse, sink: s.sink, cloudLoading: () => false, concurrency: 8 });
  const names = sizes.map((_, i) => `A${i + 1}`);
  loader.setTiles(names);
  loader.select(choices(names.map((n, i) => [n, 2, i])));
  for (const c of f.calls.splice(0)) c.resolve(glb(1024));
  await flush();
  loader.frame();
  s.log.length = 0;
  loader.select(choices(names.map((n, i) => [n, 0, i])));
  const calls = f.calls.splice(0);
  for (let i = 0; i < calls.length; i++) {
    calls[i]!.resolve(glb(sizes[i]!));
    await flush();
  }
  return { loader, s, names };
}

describe('UT-2537 1 フレームに新しく描き始める配列は 32 MB までで、前の段は同じフレームで外し、残りは次のフレームへ回す。32 MB を超える 1 つはそのフレームにそれだけを入れる', () => {
  const frames = async (sizes: number[]): Promise<string[][]> => {
    const { loader, s, names } = await swapScenario(sizes);
    const out: string[][] = [];
    for (let k = 0; k < 3; k++) {
      s.log.length = 0;
      loader.frame();
      out.push([...s.log]);
      // どのフレームでも各タイルの描く段が 1 つだけで、描く段の無いタイルが無い。
      for (const n of names) expect(s.shown.has(n)).toBe(true);
      expect(s.log.some((l) => l.startsWith('hide'))).toBe(false);
    }
    return out;
  };
  it('a. 20 MB・10 MB・5 MB は 1 フレーム目に 20 と 10、2 フレーム目に 5', async () => {
    expect(await frames([20 * MB, 10 * MB, 5 * MB])).toEqual([['show A1:0', 'show A2:0'], ['show A3:0'], []]);
  });
  it('b. 40 MB・5 MB は 1 フレーム目に 40 だけ、2 フレーム目に 5', async () => {
    expect(await frames([40 * MB, 5 * MB])).toEqual([['show A1:0'], ['show A2:0'], []]);
  });
  it('c. 20 MB・40 MB は 1 フレーム目に 20、2 フレーム目に 40 だけ', async () => {
    expect(await frames([20 * MB, 40 * MB])).toEqual([['show A1:0'], ['show A2:0'], []]);
  });
});

describe('UT-2538 外した段の配列は予算の半分まで新しく使った順に持ち、同じ段に戻ったら解析を飛ばす', () => {
  async function setup() {
    const f = fakeFetch();
    const s = fakeSink();
    const p = fakeParse();
    const loader = new TileLoader({ fetch: f.fetch, parse: p.parse, sink: s.sink, cloudLoading: () => false, budgetBytes: 100 * MB, concurrency: 8 });
    const names = ['A1', 'B1', 'A2'];
    loader.setTiles(names);
    loader.select(choices(names.map((n, i) => [n, 0, i])));
    for (const c of f.calls.splice(0)) c.resolve(glb(c.level === 0 ? 30 * MB : 1024));
    await flush();
    for (let k = 0; k < 3; k++) loader.frame();
    // A1・B1・A2 の順に段 2 へ移し、30 MB の段 0 を外す。
    const sel: [string, TileLevel, number][] = names.map((n, i) => [n, 0, i]);
    for (let i = 0; i < 3; i++) {
      sel[i] = [names[i]!, 2, i];
      loader.select(choices(sel));
      for (const c of f.calls.splice(0)) c.resolve(glb(1024));
      await flush();
      loader.frame();
    }
    return { f, s, p, loader, sel };
  }
  it('持つのは最も新しい A2 の段 0 だけ(50 MB まで)で、GPU の配列は外したときに捨てる', async () => {
    const { loader, s } = await setup();
    const st = loader.stats();
    expect(st.held.filter((k) => k.endsWith(':0'))).toEqual(['A2:0']);
    expect(st.heldBytes).toBeLessThanOrEqual(50 * MB);
    expect([...loader.drawn().values()]).toEqual([2, 2, 2]);
    expect(st.gpuBytes).toBeLessThan(MB);
    expect([...s.shown.values()].every((v) => v.level === 2)).toBe(true);
  });
  it('a. A2 の段 0 に戻すと取り寄せも解析も呼ばない', async () => {
    const { f, p, loader, sel } = await setup();
    const parsed = p.count();
    sel[2] = ['A2', 0, 2];
    loader.select(choices(sel));
    loader.frame();
    expect(f.calls).toHaveLength(0);
    expect(p.count()).toBe(parsed);
    expect(loader.drawn().get('A2')).toBe(0);
  });
  it('b. A1 の段 0 に戻すと取り寄せからやり直す', async () => {
    const { f, loader, sel } = await setup();
    sel[0] = ['A1', 0, 0];
    loader.select(choices(sel));
    expect(f.calls.map((c) => `${c.tile}:${c.level}`)).toEqual(['A1:0']);
  });
});

describe('UT-2539 段 0 は削った面を visibleFaces で添字から除き、段 1・2 は元のまま描き、取り寄せの失敗は枠だけにする', () => {
  it('a. A1 の削った面 [0, 2] で段 0 の添字の面が 2 つ減り、段 1 は変わらない', async () => {
    const f = fakeFetch();
    const s = fakeSink();
    const loader = new TileLoader({ fetch: f.fetch, parse: fakeParse(4).parse, sink: s.sink, cloudLoading: () => false, concurrency: 8 });
    loader.setTiles(['A1']);
    loader.select(choices([['A1', 0, 0]]));
    for (const c of f.calls.splice(0)) c.resolve(c.level === 0 ? ok({ glb: new Uint8Array(1024), marks: new Uint8Array(4), distances: new Float32Array(4), deleted: [0, 2] }) : glb(1024));
    await flush();
    loader.frame();
    expect(s.shown.get('A1')!.level).toBe(0);
    expect(s.shown.get('A1')!.arrays.indices.length).toBe(2 * 3);
    loader.select(choices([['A1', 1, 2]]));
    for (const c of f.calls.splice(0)) c.resolve(glb(1024));
    await flush();
    loader.frame();
    expect(s.shown.get('A1')!.level).toBe(1);
    expect(s.shown.get('A1')!.arrays.indices.length).toBe(4 * 3);
    // 段 0 に戻して元に戻すと(削った面なし)4 面に戻る。
    loader.select(choices([['A1', 0, 0]]));
    loader.frame();
    loader.setDeleted('A1', []);
    expect(s.shown.get('A1')!.arrays.indices.length).toBe(4 * 3);
    loader.setDeleted('A1', [3]);
    expect(s.shown.get('A1')!.arrays.indices.length).toBe(3 * 3);
  });
  it('b. B1 の tile-glb の失敗と c. A2 の解析の失敗は読めない印になり、選びから外れ、他のタイルの取り寄せを続ける', async () => {
    const f = fakeFetch();
    const s = fakeSink();
    const loader = new TileLoader({ fetch: f.fetch, parse: fakeParse(0, new Set([7])).parse, sink: s.sink, cloudLoading: () => false, concurrency: 8 });
    loader.setTiles(['A1', 'B1', 'A2']);
    loader.select(
      choices([
        ['A1', 2, 0],
        ['B1', 0, 1],
        ['A2', 2, 2],
      ]),
    );
    for (const c of f.calls.splice(0)) c.resolve(c.tile === 'B1' ? err('network') : glb(c.tile === 'A2' ? 7 : 1024));
    await flush();
    loader.frame();
    expect(s.bad.sort()).toEqual(['A2', 'B1']);
    expect([...loader.unreadable()].sort()).toEqual(['A2', 'B1']);
    expect(loader.stats().pending.filter((k) => k.startsWith('B1'))).toEqual([]);
    expect(s.shown.has('A1')).toBe(true);
    // 選び直しでも読めないタイルを取り寄せない。
    loader.select(
      choices([
        ['A1', 0, 0],
        ['B1', 0, 1],
        ['A2', 0, 2],
      ]),
    );
    expect(f.calls.map((c) => c.tile)).toEqual(['A1']);
  });
});

describe('UT-W1341 tile-loader.ts の分岐', () => {
  it('取り寄せの取り消しの後に届いた応答は捨てる・取り寄せが投げても読めない印にする', async () => {
    const f = fakeFetch();
    const s = fakeSink();
    const loader = new TileLoader({ fetch: f.fetch, parse: fakeParse().parse, sink: s.sink, cloudLoading: () => false });
    loader.setTiles(['A1', 'B1']);
    loader.select(
      choices([
        ['A1', 2, 0],
        ['B1', 2, 1],
      ]),
    );
    const [a, b] = f.calls.splice(0);
    loader.select(choices([['A1', null, 0], ['B1', 2, 1]]));
    a!.resolve(glb(1024));
    b!.resolve(glb(1024));
    await flush();
    loader.frame();
    expect(s.shown.has('A1')).toBe(false);
    expect(s.shown.has('B1')).toBe(true);
    // 描いているタイルを描かないにすると外す。
    loader.select(choices([['A1', null, 0], ['B1', null, 1]]));
    expect(s.shown.has('B1')).toBe(false);
    const thrower = new TileLoader({ fetch: () => Promise.reject(new Error('x')), parse: fakeParse().parse, sink: s.sink, cloudLoading: () => false });
    thrower.setTiles(['C1']);
    thrower.select(choices([['C1', 2, 0]]));
    await flush();
    expect([...thrower.unreadable()]).toEqual(['C1']);
  });
  it('1 フレームの量がちょうど 32 MB なら同じフレームに入れる', async () => {
    const { loader, s } = await swapScenario([20 * MB, TILE_FRAME_BYTES - 20 * MB]);
    s.log.length = 0;
    loader.frame();
    expect(s.log).toEqual(['show A1:0', 'show A2:0']);
  });
  it('済んだタイルの列から外れたタイルは外し、結果を閉じると GPU の配列と保持の配列が残らない', async () => {
    const { loader, s } = await swapScenario([MB, MB]);
    loader.frame();
    loader.setTiles(['A1']);
    expect(s.shown.has('A2')).toBe(false);
    loader.dispose();
    const st = loader.stats();
    expect(st.gpuBytes).toBe(0);
    expect(st.heldBytes).toBe(0);
    expect(st.held).toEqual([]);
    expect(s.shown.size).toBe(0);
    loader.frame();
    loader.select(choices([['A1', 0, 0]]));
    expect(loader.stats().pending).toEqual([]);
  });
  it('予算の半分より大きい外した段は持たない', async () => {
    const f = fakeFetch();
    const s = fakeSink();
    const loader = new TileLoader({ fetch: f.fetch, parse: fakeParse().parse, sink: s.sink, cloudLoading: () => false, budgetBytes: 2 * MB, concurrency: 8 });
    loader.setTiles(['A1']);
    loader.select(choices([['A1', 0, 0]]));
    for (const c of f.calls.splice(0)) c.resolve(glb(c.level === 0 ? 2 * MB : 1024));
    await flush();
    loader.frame();
    loader.frame();
    expect(loader.stats().held).toEqual(['A1:2']);
    loader.select(choices([['A1', 2, 0]]));
    loader.frame();
    expect(loader.stats().held).toEqual([]);
  });
  it('workerParser は要求の番号で応答を結び、worker の失敗と dispose は待ちを null で解く', async () => {
    const listeners = new Map<string, ((e: unknown) => void)[]>();
    const posted: { id: number }[] = [];
    let terminated = 0;
    const port: TileGlbWorkerPort = {
      postMessage: ((m: unknown) => void posted.push(m as { id: number })) as TileGlbWorkerPort['postMessage'],
      addEventListener: ((type: string, l: (e: unknown) => void) => listeners.set(type, [...(listeners.get(type) ?? []), l])) as TileGlbWorkerPort['addEventListener'],
      terminate: () => void terminated++,
    };
    const emit = (type: string, e: unknown): void => listeners.get(type)?.forEach((l) => l(e));
    const w = workerParser(port);
    const p1 = w.parse(new Uint8Array(4));
    const p2 = w.parse(new Uint8Array(4));
    const arrays: TileArrays = { positions: new Float32Array(3), colors: new Uint8Array(3), normals: new Float32Array(3), indices: new Uint32Array(0) };
    emit('message', { data: { id: posted[1]!.id, arrays } satisfies TileGlbResponse });
    expect(await p2).toBe(arrays);
    emit('error', {});
    expect(await p1).toBeNull();
    const p3 = w.parse(new Uint8Array(4));
    w.dispose();
    expect(await p3).toBeNull();
    expect(terminated).toBe(1);
  });
});

describe('UT-2547 解析が済んだ配列と 1 フレームに入れ切れなかった配列があると sink.pending で次のフレームを求める(カメラが止まっていても描く)', () => {
  it('a. 選びの後に取り寄せが済むと pending を呼び、そのフレームで描く b. 32 MB を超えて残すフレームでも呼び、残りが無くなれば呼ばない', async () => {
    const f = fakeFetch();
    const s = fakeSink();
    let wakes = 0;
    const loader = new TileLoader({ fetch: f.fetch, parse: fakeParse().parse, sink: { ...s.sink, pending: () => void wakes++ }, cloudLoading: () => false });
    loader.setTiles(['A1', 'A2']);
    loader.select(choices([
      ['A1', 2, 1],
      ['A2', 2, 2],
    ]));
    expect(wakes).toBe(0);
    for (const c of f.calls.splice(0)) c.resolve(glb(20 * MB));
    await flush();
    expect(wakes).toBe(2);
    wakes = 0;
    loader.frame();
    expect(s.log).toEqual(['show A1:2']);
    expect(wakes).toBe(1);
    wakes = 0;
    loader.frame();
    expect(s.log).toEqual(['show A1:2', 'show A2:2']);
    expect(wakes).toBe(0);
  });
});
