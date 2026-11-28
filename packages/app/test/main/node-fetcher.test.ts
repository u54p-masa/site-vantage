// node-fetcher.ts(詳細設計 §4.1・§5.5)。
import { type BrotliOptions, type CompressCallback, type InputType, brotliCompressSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IvionError } from '../../src/main/ivion-client.ts';
import { RETRY_DELAYS_MS, ReadGate, abortableSleep, contentRangeMatches, decompressNode, readExact, readRangeResponse, withRetry } from '../../src/main/node-fetcher.ts';
import { MAX_CONCURRENT_READS, MAX_INFLIGHT_BYTES, MAX_QUEUED_READS, contentRangeTotal, responseEtag } from '../../src/main/node-fetcher.ts';
import { callsTo, deferred as deferredOf, hang, holdRoute, openedFixture, partial, rangeOf, readRequest, siteFixture, status, tick, VISIBILITY_META } from './site-fixture.ts';
import { json, type Route } from './ivion-fake.ts';

// 解凍の完了を遅らせる口(UT-93・UT-101・UT-108)。実物の解凍へ委ねる。
const zlibControl = vi.hoisted(() => ({ calls: 0, hold: null as Promise<void> | null, lastMax: undefined as number | undefined }));
vi.mock('node:zlib', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:zlib')>();
  return {
    ...actual,
    brotliDecompress: (input: InputType, options: BrotliOptions, callback: CompressCallback) => {
      zlibControl.calls++;
      zlibControl.lastMax = options.maxOutputLength;
      const go = (): void => actual.brotliDecompress(input, options, callback);
      if (zlibControl.hold === null) go();
      else void zlibControl.hold.then(go);
    },
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  zlibControl.calls = 0;
  zlibControl.hold = null;
});

const never = new AbortController().signal;
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('ReadGate', () => {
  it('実行の数を守り、先着順で進む', async () => {
    const gate = new ReadGate(2, 1000, 10);
    const order: number[] = [];
    const held = [deferred(), deferred(), deferred()];
    const runs = held.map((d, i) => gate.run(1, never, async () => {
      order.push(i);
      await d.promise;
    }));
    await settle();
    expect(order).toEqual([0, 1]);
    expect(gate.queued).toBe(1);
    held[1]!.resolve();
    await settle();
    expect(order).toEqual([0, 1, 2]);
    held[0]!.resolve();
    held[2]!.resolve();
    await Promise.all(runs);
    expect([gate.active, gate.inflightBytes]).toEqual([0, 0]);
  });

  it('合計バイト数を守り、後から来た小さい要求に追い越させない', async () => {
    const gate = new ReadGate(10, 100, 10);
    const a = deferred();
    const order: string[] = [];
    const first = gate.run(80, never, async () => {
      order.push('a');
      await a.promise;
    });
    const second = gate.run(50, never, async () => void order.push('b'));
    const third = gate.run(1, never, async () => void order.push('c'));
    await settle();
    expect(order).toEqual(['a']);
    expect(gate.inflightBytes).toBe(80);
    a.resolve();
    await Promise.all([first, second, third]);
    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('待ち行列の上限を超えると busy', async () => {
    const gate = new ReadGate(1, 100, 1);
    const a = deferred();
    const first = gate.run(1, never, () => a.promise);
    const queued = gate.run(1, never, async () => undefined);
    await expect(gate.run(1, never, async () => undefined)).rejects.toMatchObject({ kind: 'busy' });
    a.resolve();
    await Promise.all([first, queued]);
  });

  it('待っている間に取り消されたら走らせず、失敗でも枠を返す', async () => {
    const gate = new ReadGate(1, 100, 5);
    const a = deferred();
    const first = gate.run(1, never, () => a.promise);
    const c = new AbortController();
    const fn = vi.fn(async () => undefined);
    const queued = gate.run(1, c.signal, fn);
    c.abort();
    await expect(queued).rejects.toMatchObject({ kind: 'aborted' });
    expect(fn).not.toHaveBeenCalled();
    expect(gate.queued).toBe(0);
    a.resolve();
    await first;
    await expect(gate.run(1, c.signal, fn)).rejects.toMatchObject({ kind: 'aborted' });
    await expect(gate.run(5, never, () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(gate.inflightBytes).toBe(0);
  });
});

describe('Range の検証', () => {
  it('contentRangeMatches は始まりと終わりを見る', () => {
    expect(contentRangeMatches('bytes 10-19/100', 10, 10)).toBe(true);
    expect(contentRangeMatches('bytes 10-19/*', 10, 10)).toBe(true);
    for (const h of [null, 'bytes 0-9/100', 'bytes 10-18/100', 'bytes */100', 'x']) expect(contentRangeMatches(h, 10, 10)).toBe(false);
  });

  const partialBody = (body: BodyInit, range = 'bytes 0-3/10') => new Response(body, { status: 206, headers: { 'Content-Range': range } });

  it('206 で範囲と長さが合えば受ける', async () => {
    expect([...(await readRangeResponse(partialBody(new Uint8Array([1, 2, 3, 4])), 0, 4))]).toEqual([1, 2, 3, 4]);
  });
  it('200 は本文を読まずに切って invalid', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    await expect(readRangeResponse(new Response(body, { status: 200 }), 0, 4)).rejects.toMatchObject({ kind: 'invalid', reason: 'range' });
    expect(cancel).toHaveBeenCalled();
  });
  it('Content-Range の違いと長さの違いは invalid', async () => {
    await expect(readRangeResponse(partialBody('abcd', 'bytes 1-4/10'), 0, 4)).rejects.toMatchObject({ kind: 'invalid', reason: 'range' });
    await expect(readRangeResponse(partialBody('abc'), 0, 4)).rejects.toMatchObject({ kind: 'invalid', reason: 'length' });
    await expect(readRangeResponse(partialBody('abcde'), 0, 4)).rejects.toMatchObject({ kind: 'invalid', reason: 'length' });
  });
  it('エラーの状態は種別へ', async () => {
    await expect(readRangeResponse(new Response('', { status: 404 }), 0, 4)).rejects.toMatchObject({ kind: 'notFound' });
    await expect(readRangeResponse(new Response('', { status: 503 }), 0, 4)).rejects.toMatchObject({ kind: 'server' });
  });
  it('size を超えた時点で受信を切る', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      pull(c) {
        c.enqueue(new Uint8Array(3));
      },
      cancel,
    });
    await expect(readExact(new Response(body), 4)).rejects.toMatchObject({ kind: 'invalid' });
    expect(cancel).toHaveBeenCalled();
  });
  it('本文の途中の切断は network', async () => {
    const body = new ReadableStream({
      pull(c) {
        c.error(new Error('net::ERR_CONNECTION_RESET'));
      },
    });
    await expect(readExact(new Response(body), 4)).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('withRetry', () => {
  const sleepRec = () => {
    const delays: number[] = [];
    return { delays, sleep: async (ms: number) => void delays.push(ms) };
  };
  it('network・server は 1・3・9 秒の後の計 3 回やり直す', async () => {
    expect(RETRY_DELAYS_MS).toEqual([1000, 3000, 9000]);
    const s = sleepRec();
    const fn = vi.fn(() => Promise.reject(new IvionError('server', { status: 503 })));
    await expect(withRetry(fn, never, s.sleep)).rejects.toMatchObject({ kind: 'server' });
    expect(fn).toHaveBeenCalledTimes(4);
    expect(s.delays).toEqual([1000, 3000, 9000]);
  });
  it('途中で成功すれば返す', async () => {
    const s = sleepRec();
    let n = 0;
    expect(await withRetry(async () => { if (n++ === 0) throw new Error('net::ERR_FAILED'); return 7; }, never, s.sleep)).toBe(7);
    expect(s.delays).toEqual([1000]);
  });
  it.each(['tls', 'invalid', 'forbidden', 'notFound', 'aborted'] as const)('%s はやり直さない', async (kind) => {
    const fn = vi.fn(() => Promise.reject(new IvionError(kind)));
    await expect(withRetry(fn, never, sleepRec().sleep)).rejects.toMatchObject({ kind });
    expect(fn).toHaveBeenCalledOnce();
  });
  it('待ちは取り消せる', async () => {
    const c = new AbortController();
    const waiting = abortableSleep(100_000, c.signal);
    c.abort();
    await expect(waiting).rejects.toMatchObject({ kind: 'aborted' });
    await expect(abortableSleep(1, c.signal)).rejects.toMatchObject({ kind: 'aborted' });
    await expect(abortableSleep(0, never)).resolves.toBeUndefined();
  });
});

describe('decompressNode', () => {
  const raw = Buffer.from('hello hello hello');
  it('長さが一致すれば返す', async () => {
    expect(Buffer.from(await decompressNode(brotliCompressSync(raw), raw.length)).equals(raw)).toBe(true);
  });
  it('長さの違い・超過・壊れたものは invalid', async () => {
    await expect(decompressNode(brotliCompressSync(raw), raw.length + 1)).rejects.toMatchObject({ kind: 'invalid', reason: 'length' });
    await expect(decompressNode(brotliCompressSync(raw), raw.length - 1)).rejects.toMatchObject({ kind: 'invalid', reason: 'decompress' });
    await expect(decompressNode(new Uint8Array([1, 2, 3]), 10)).rejects.toMatchObject({ kind: 'invalid' });
  });
});

const neverAborted = new AbortController().signal;
const fakeTimers = (): void => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
const advance = async (ms: number): Promise<void> => {
  vi.advanceTimersByTime(ms);
  await tick();
};

it('UT-17 読み込みは実行 32 本・待ち行列 256 本で、超えたら busy、待ちの間の取り消しは走らない', async () => {
  expect([MAX_CONCURRENT_READS, MAX_QUEUED_READS]).toEqual([32, 256]);
  const { route, held } = holdRoute();
  const m = await openedFixture({ 'cloud/hierarchy.bin': route });
  const reads = Array.from({ length: 289 }, (_, i) => m.session.readHierarchy(readRequest({ requestId: i + 1, offset: i })).then(() => 'ok', (e: IvionError) => e.kind));
  expect(await reads[288]).toBe('busy');
  await tick();
  expect(held).toHaveLength(32);
  expect(m.gate.queued).toBe(256);
  // 待ちの 1 本(requestId 100)を取り消す。
  m.session.cancel([100]);
  expect(await reads[99]).toBe('aborted');
  expect(held.some((h) => rangeOf(h.call) === 'bytes=99-120')).toBe(false);
  expect(m.gate.queued).toBe(255);
  held[0]!.resolve(partial(new Uint8Array(22), 0));
  await tick();
  expect(await reads[0]).toBe('ok');
  expect(held).toHaveLength(33);
  expect(rangeOf(held[32]!.call)).toBe('bytes=32-53');
  m.session.close();
  await Promise.all(reads);
  expect(held.some((h) => rangeOf(h.call) === 'bytes=99-120')).toBe(false);
});

it('UT-90 cloud:read-node は Range で取り、解凍したバイト列を返す', async () => {
  const raw = new Uint8Array(72).map((_, i) => i);
  const compressed = brotliCompressSync(raw);
  const m = await openedFixture({ 'cloud/octree.bin': () => partial(compressed, 100) });
  const out = await m.session.readNode({ ...readRequest({ offset: 100, size: compressed.length }), expectedBytes: 72 });
  const call = callsTo(m.f, 'octree.bin')[0]!;
  expect(rangeOf(call)).toBe(`bytes=100-${100 + compressed.length - 1}`);
  expect(new URL(call.url).pathname).toBe('/base/7/pre/fix/cloud/octree.bin');
  expect([...out]).toEqual([...raw]);
});

describe('UT-91 受けるのは範囲と長さが要求どおりの 206 だけで、200 は本文を読まずに中断する', () => {
  const data = brotliCompressSync(new Uint8Array(72));
  const size = data.length;
  const OFFSET = 100;
  const good = `bytes ${OFFSET}-${OFFSET + size - 1}/1000`;
  const with206 = (body: Uint8Array, range: string | null): Response => new Response(body as BodyInit, { status: 206, headers: range === null ? {} : { 'Content-Range': range } });
  const cases: [string, () => Response][] = [
    ['b. 200', () => new Response(data as BodyInit, { status: 200 })],
    ['c. Content-Range が無い', () => with206(data, null)],
    ['d. 始まりがずれる', () => with206(data, `bytes ${OFFSET + 1}-${OFFSET + size - 1}/1000`)],
    ['e. 終わりがずれる', () => with206(data, `bytes ${OFFSET}-${OFFSET + size}/1000`)],
    ['f. 本文が size + 1', () => with206(new Uint8Array(size + 1), good)],
    ['g. 本文が size − 1', () => with206(data.subarray(0, size - 1), good)],
    ['h. 204', () => new Response(null, { status: 204 })],
  ];
  const reader = (m: Awaited<ReturnType<typeof openedFixture>>, which: 'hierarchy' | 'node') => {
    const request = readRequest({ offset: OFFSET, size });
    return which === 'hierarchy' ? m.session.readHierarchy(request) : m.session.readNode({ ...request, expectedBytes: 72 });
  };
  describe.each(['hierarchy', 'node'] as const)('cloud:read-%s', (which) => {
    const file = which === 'hierarchy' ? 'hierarchy.bin' : 'octree.bin';
    it('a. 206 で範囲と長さが一致すれば成功する', async () => {
      const m = await openedFixture({ [`cloud/${file}`]: () => with206(data, good) });
      await expect(reader(m, which)).resolves.toBeInstanceOf(Uint8Array);
    });
    it.each(cases)('%s は invalid で再試行しない', async (_n, respond) => {
      const m = await openedFixture({ [`cloud/${file}`]: respond });
      await expect(reader(m, which)).rejects.toMatchObject({ kind: 'invalid' });
      expect(callsTo(m.f, file)).toHaveLength(1);
      expect(m.delays).toEqual([]);
    });
  });
  it('b. 200 は本文を読まない', async () => {
    const pull = vi.fn();
    const cancel = vi.fn();
    const m = await openedFixture({ 'cloud/hierarchy.bin': () => new Response(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }), { status: 200 }) });
    await expect(reader(m, 'hierarchy')).rejects.toMatchObject({ kind: 'invalid', reason: 'range' });
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalled();
  });
  it('b. 200 は要求の signal を切る', async () => {
    const m = await openedFixture({ 'cloud/hierarchy.bin': () => new Response(data as BodyInit, { status: 200 }) });
    await expect(reader(m, 'hierarchy')).rejects.toMatchObject({ kind: 'invalid' });
    expect(callsTo(m.f, 'hierarchy.bin')[0]!.init.signal?.aborted).toBe(true);
  });
  it('f. size を超えた時点で読むのをやめる', async () => {
    let chunks = 0;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        chunks++;
        c.enqueue(new Uint8Array(size));
      },
      cancel,
    }, { highWaterMark: 0 });
    const m = await openedFixture({ 'cloud/hierarchy.bin': () => new Response(stream, { status: 206, headers: { 'Content-Range': good } }) });
    await expect(reader(m, 'hierarchy')).rejects.toMatchObject({ kind: 'invalid', reason: 'length' });
    expect(chunks).toBe(2);
    expect(cancel).toHaveBeenCalled();
  });
});

describe('UT-93 解凍は maxOutputLength: expectedBytes で、長さが合わなければ invalid', () => {
  const read = async (body: Uint8Array) => {
    const m = await openedFixture({ 'cloud/octree.bin': () => partial(body, 0) });
    const result = m.session.readNode({ ...readRequest({ size: body.length }), expectedBytes: 72 });
    return { m, result };
  };
  it('a. 72 バイトは成功', async () => {
    const { result } = await read(brotliCompressSync(new Uint8Array(72)));
    await expect(result).resolves.toHaveLength(72);
    expect(zlibControl.lastMax).toBe(72);
  });
  it('b. 71 バイトは invalid でやり直さない', async () => {
    const { m, result } = await read(brotliCompressSync(new Uint8Array(71)));
    await expect(result).rejects.toMatchObject({ kind: 'invalid', reason: 'length' });
    expect(callsTo(m.f, 'octree.bin')).toHaveLength(1);
  });
  it('c. 73 バイトは解凍の上限で止まる', async () => {
    const { m, result } = await read(brotliCompressSync(new Uint8Array(73)));
    await expect(result).rejects.toMatchObject({ kind: 'invalid', reason: 'decompress' });
    expect(zlibControl.lastMax).toBe(72);
    expect(callsTo(m.f, 'octree.bin')).toHaveLength(1);
  });
  it('d. 壊れた Brotli は invalid でやり直さない', async () => {
    const { m, result } = await read(new Uint8Array([1, 2, 3, 4, 5]));
    await expect(result).rejects.toMatchObject({ kind: 'invalid' });
    expect(callsTo(m.f, 'octree.bin')).toHaveLength(1);
  });
});

describe('UT-99 データの一時的な失敗は 1・3・9 秒の後の計 3 回やり直す', () => {
  const drive = async (m: Awaited<ReturnType<typeof openedFixture>>): Promise<void> => {
    const count = (): number => callsTo(m.f, 'hierarchy.bin').length;
    await tick();
    expect(count()).toBe(1);
    let expected = 1;
    for (const wait of [1_000, 3_000, 9_000]) {
      await advance(wait - 1);
      expect(count()).toBe(expected);
      await advance(1);
      expected++;
      expect(count()).toBe(expected);
    }
  };
  it('a. 500・fetch の拒否・429 の後に 206 は 4 回目で成功する', async () => {
    fakeTimers();
    let n = 0;
    const route: Route = () => {
      n++;
      if (n === 1) return status(500);
      if (n === 2) return Promise.reject(new Error('fetch failed'));
      if (n === 3) return status(429);
      return partial(new Uint8Array(22), 0);
    };
    const m = await openedFixture({ 'cloud/hierarchy.bin': route }, { realSleep: true });
    const read = m.session.readHierarchy(readRequest());
    await drive(m);
    await expect(read).resolves.toHaveLength(22);
    expect(n).toBe(4);
  });
  it.each<[string, Route, string]>([
    ['b. 常に 503 は 4 回で server', () => status(503), 'server'],
    ['c. 常に fetch の拒否は 4 回で network', () => Promise.reject(new Error('fetch failed')), 'network'],
  ])('%s', async (_n, route, kind) => {
    fakeTimers();
    const m = await openedFixture({ 'cloud/hierarchy.bin': route }, { realSleep: true });
    const read = m.session.readHierarchy(readRequest()).then(() => null, (e: IvionError) => e.kind);
    await drive(m);
    expect(await read).toBe(kind);
    expect(callsTo(m.f, 'hierarchy.bin')).toHaveLength(4);
  });
});

describe('UT-100 tls・invalid・forbidden・notFound はやり直さない', () => {
  it.each<[string, Route, number]>([
    ['tls', () => Promise.reject(new Error('net::ERR_CERT_AUTHORITY_INVALID')), 1],
    ['invalid', () => new Response(new Uint8Array(22), { status: 200 }), 1],
    ['forbidden', () => status(403), 2],
    ['notFound', () => status(404), 1],
  ])('%s', async (kind, route, fetches) => {
    const m = await openedFixture({ 'cloud/hierarchy.bin': route });
    await expect(m.session.readHierarchy(readRequest())).rejects.toMatchObject({ kind });
    expect(m.delays).toEqual([]);
    expect(callsTo(m.f, 'hierarchy.bin')).toHaveLength(fetches);
  });
});

describe('UT-101 やり直しの待ちと取得と解凍の途中で取り消せる', () => {
  it('a. やり直しの待ちの途中は残りのタイマーが消えて次の取得を出さない', async () => {
    fakeTimers();
    const m = await openedFixture({ 'cloud/hierarchy.bin': () => status(500) }, { realSleep: true });
    const read = m.session.readHierarchy(readRequest());
    await tick();
    expect(vi.getTimerCount()).toBe(1);
    m.session.cancel([1]);
    await expect(read).rejects.toMatchObject({ kind: 'aborted' });
    expect(vi.getTimerCount()).toBe(0);
    await advance(20_000);
    expect(callsTo(m.f, 'hierarchy.bin')).toHaveLength(1);
  });
  it('b. fetch の途中は signal が fetch に届く', async () => {
    const { route, held } = holdRoute();
    const m = await openedFixture({ 'cloud/hierarchy.bin': route });
    const read = m.session.readHierarchy(readRequest());
    await tick();
    expect(held[0]!.call.init.signal?.aborted).toBe(false);
    m.session.cancel([1]);
    await expect(read).rejects.toMatchObject({ kind: 'aborted' });
    expect(held[0]!.call.init.signal?.aborted).toBe(true);
  });
  it('c. 解凍の途中は解凍の結果を返さない', async () => {
    const compressed = brotliCompressSync(new Uint8Array(72));
    const m = await openedFixture({ 'cloud/octree.bin': () => partial(compressed, 0) });
    const release = deferredOf();
    zlibControl.hold = release.promise;
    const read = m.session.readNode({ ...readRequest({ size: compressed.length }), expectedBytes: 72 });
    await tick();
    expect(zlibControl.calls).toBe(1);
    m.session.cancel([1]);
    release.resolve();
    await expect(read).rejects.toMatchObject({ kind: 'aborted' });
  });
});

it('UT-102 403 の再発行は一時的な失敗のやり直しの回数に数えない', async () => {
  const replies = [403, 500, 500, 500];
  const m = await openedFixture({ 'cloud/hierarchy.bin': () => { const code = replies.shift(); return code === undefined ? partial(new Uint8Array(22), 0) : status(code); } });
  await expect(m.session.readHierarchy(readRequest())).resolves.toHaveLength(22);
  expect(callsTo(m.f, 'signed/url')).toHaveLength(2);
  expect(m.delays).toEqual([1_000, 3_000, 9_000]);
});

it('UT-104 キャッシュが無効なら読んだデータをメインに持たない', async () => {
  const compressed = brotliCompressSync(new Uint8Array(72));
  // 点群の DiskCache が null の SiteSession(詳細設計 §8.6.1)。
  const m = await openedFixture({ 'cloud/octree.bin': () => partial(compressed, 0) }, { cache: null });
  const request = { ...readRequest({ size: compressed.length }), expectedBytes: 72 };
  await m.session.readNode(request);
  await m.session.readNode({ ...request, requestId: 2 });
  expect(callsTo(m.f, 'octree.bin')).toHaveLength(2);
});

it('UT-105 読むファイルは layer と口の種類でメインが決める', async () => {
  const raw = new Uint8Array(72);
  const compressed = brotliCompressSync(raw);
  const body = (): Response => partial(compressed, 0);
  const m = await openedFixture({ 'visibility/metadata.json': () => json(VISIBILITY_META), 'hierarchy.bin': body, 'octree.bin': body });
  const size = compressed.length;
  const hierarchy = await m.session.readHierarchy(readRequest({ layer: 'cloud', size, requestId: 1 }));
  const visHierarchy = await m.session.readHierarchy(readRequest({ layer: 'visibility', size, requestId: 2 }));
  const node = await m.session.readNode({ ...readRequest({ layer: 'cloud', size, requestId: 3 }), expectedBytes: 72 });
  const visNode = await m.session.readNode({ ...readRequest({ layer: 'visibility', size, requestId: 4 }), expectedBytes: 72 });
  const paths = m.f.calls.slice(-4).map((c) => new URL(c.url).pathname.replace('/base/7/pre/fix/', ''));
  expect(paths).toEqual(['cloud/hierarchy.bin', 'cloud_attributes/visibility/hierarchy.bin', 'cloud/octree.bin', 'cloud_attributes/visibility/octree.bin']);
  expect(Buffer.from(hierarchy).equals(compressed)).toBe(true);
  expect(Buffer.from(visHierarchy).equals(compressed)).toBe(true);
  expect(node).toHaveLength(72);
  expect(visNode).toHaveLength(72);
});

it('UT-106 データの時間切れは 60 秒で network', async () => {
  fakeTimers();
  const m = await openedFixture({ 'cloud/hierarchy.bin': hang }, { realSleep: true });
  // AbortSignal.timeout は偽のタイマーで進まないので、同じ振る舞いを偽のタイマーの上に作る。
  const asked: number[] = [];
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    asked.push(ms);
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms);
    return c.signal;
  });
  const read = m.session.readHierarchy(readRequest()).then(() => null, (e: IvionError) => e.kind);
  await tick();
  const fetches = (): number => callsTo(m.f, 'hierarchy.bin').length;
  const first = callsTo(m.f, 'hierarchy.bin')[0]!;
  expect(asked).toEqual([60_000]);
  await advance(59_000);
  expect(first.init.signal?.aborted).toBe(false);
  await advance(1_000);
  expect(first.init.signal?.aborted).toBe(true);
  expect(fetches()).toBe(1);
  await advance(1_000);
  expect(fetches()).toBe(2);
  await advance(60_000);
  await advance(3_000);
  expect(fetches()).toBe(3);
  await advance(60_000);
  await advance(9_000);
  expect(fetches()).toBe(4);
  await advance(60_000);
  expect(await read).toBe('network');
  expect(fetches()).toBe(4);
});

describe('UT-107 メインの読み込み途中は size + expectedBytes で 1 GiB を超えたら待ち行列に留める', () => {
  const MIB = 1024 * 1024;
  it('300 MiB は 3 本が走り、4・5 本目は待ちで busy にならず、1 本の完了で 4 本目が走る', async () => {
    expect(MAX_INFLIGHT_BYTES).toBe(1024 * MIB);
    const gate = new ReadGate();
    const holds = Array.from({ length: 5 }, () => deferred());
    const started: number[] = [];
    const runs = holds.map((d, i) => gate.run(300 * MIB, neverAborted, async () => {
      started.push(i);
      await d.promise;
    }));
    await tick();
    expect(started).toEqual([0, 1, 2]);
    expect(gate.queued).toBe(2);
    holds[0]!.resolve();
    await tick();
    expect(started).toEqual([0, 1, 2, 3]);
    holds.forEach((d) => d.resolve());
    await Promise.all(runs);
  });
  it('合計がちょうど 1 GiB の 2 本は両方走る', async () => {
    const gate = new ReadGate();
    const hold = deferred();
    const started: number[] = [];
    const runs = [0, 1].map((i) => gate.run(512 * MIB, neverAborted, async () => {
      started.push(i);
      await hold.promise;
    }));
    await tick();
    expect(started).toEqual([0, 1]);
    expect(gate.inflightBytes).toBe(1024 * MIB);
    hold.resolve();
    await Promise.all(runs);
  });
  it('成功・失敗・取り消しのどれでも枠を返す', async () => {
    const gate = new ReadGate();
    const c = new AbortController();
    await gate.run(MIB, neverAborted, async () => undefined);
    await expect(gate.run(MIB, neverAborted, () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(gate.run(MIB, c.signal, () => new Promise((_r, reject) => {
      c.signal.addEventListener('abort', () => reject(new IvionError('aborted')));
      c.abort();
    }))).rejects.toMatchObject({ kind: 'aborted' });
    expect([gate.active, gate.inflightBytes, gate.queued]).toEqual([0, 0, 0]);
  });
  it('枠の見積もりは cloud:read-node の size + expectedBytes', async () => {
    const m = await openedFixture({ 'cloud/octree.bin': hang });
    const read = m.session.readNode({ ...readRequest({ size: 22 }), expectedBytes: 300 * MIB }).catch(() => undefined);
    await tick();
    expect(m.gate.inflightBytes).toBe(22 + 300 * MIB);
    m.session.close();
    await read;
  });
});

describe('UT-108 メインは取得の前・後と解凍の後に handle を照合し、古い結果を返さない', () => {
  it('a. 待ち行列の間に閉じると fetch を呼ばない', async () => {
    const m = await openedFixture({ 'cloud/hierarchy.bin': hang, 'cloud/octree.bin': hang });
    const running = Array.from({ length: 32 }, (_, i) => m.session.readHierarchy(readRequest({ requestId: i + 1 })).catch((e: IvionError) => e.kind));
    const queued = m.session.readNode({ ...readRequest({ requestId: 99 }), expectedBytes: 72 });
    await tick();
    expect(m.gate.queued).toBe(1);
    m.session.close();
    await expect(queued).rejects.toMatchObject({ kind: 'aborted' });
    expect(await Promise.all(running)).toEqual(new Array(32).fill('aborted'));
    expect(callsTo(m.f, 'octree.bin')).toHaveLength(0);
    expect([m.gate.active, m.gate.queued, m.gate.inflightBytes]).toEqual([0, 0, 0]);
  });
  it('b. fetch の応答の直後に閉じると解凍を始めない', async () => {
    const compressed = brotliCompressSync(new Uint8Array(72));
    const m = siteFixture({
      'cloud/octree.bin': () => {
        m.session.close();
        return partial(compressed, 0);
      },
    });
    await m.session.listDatasets();
    await m.session.openDataset(1);
    await expect(m.session.readNode({ ...readRequest({ size: compressed.length }), expectedBytes: 72 })).rejects.toMatchObject({ kind: 'aborted' });
    expect(zlibControl.calls).toBe(0);
    expect([m.gate.active, m.gate.inflightBytes]).toEqual([0, 0]);
  });
  it('c. 解凍の完了の直前に閉じるとバイト列を返さない', async () => {
    const compressed = brotliCompressSync(new Uint8Array(72));
    const m = await openedFixture({ 'cloud/octree.bin': () => partial(compressed, 0) });
    const release = deferredOf();
    zlibControl.hold = release.promise;
    const read = m.session.readNode({ ...readRequest({ size: compressed.length }), expectedBytes: 72 });
    await tick();
    expect(zlibControl.calls).toBe(1);
    m.session.close();
    release.resolve();
    await expect(read).rejects.toMatchObject({ kind: 'aborted' });
    expect([m.gate.active, m.gate.inflightBytes]).toEqual([0, 0]);
  });
});

it('UT-W4 ReadGate は成功・失敗・取り消しのどれでも枠を返す', async () => {
  const { route, held } = holdRoute();
  const m = await openedFixture({ 'cloud/hierarchy.bin': route });
  let peak = 0;
  const note = (): void => void (peak = Math.max(peak, m.gate.active));
  const reads = Array.from({ length: 36 }, (_, i) => m.session.readHierarchy(readRequest({ requestId: i + 1 })).catch((e: IvionError) => e.kind));
  await tick();
  note();
  expect(held).toHaveLength(32);
  held[0]!.resolve(partial(new Uint8Array(22), 0));
  await tick();
  note();
  held[1]!.resolve(status(404));
  await tick();
  note();
  held[2]!.reject(new Error('net::ERR_CERT_INVALID'));
  await tick();
  note();
  m.session.cancel([4]);
  await tick();
  note();
  expect(held).toHaveLength(36);
  expect(peak).toBe(32);
  expect(m.gate.queued).toBe(0);
  m.session.close();
  const results = await Promise.all(reads);
  expect(results.slice(1, 4)).toEqual(['notFound', 'tls', 'aborted']);
  expect([m.gate.active, m.gate.inflightBytes]).toEqual([0, 0]);
});

it('UT-W27 Content-Range の読みの分岐', () => {
  expect(contentRangeMatches('bytes 10-14/100', 10, 5)).toBe(true);
  expect(contentRangeMatches('bytes 10-14/*', 10, 5)).toBe(true);
  for (const h of ['bytes 10-15/100', 'bytes 9-13/100', 'items 10-14/100', null, '']) expect(contentRangeMatches(h, 10, 5)).toBe(false);
});

describe('UT-510 応答の ETag と Content-Range の全長を読む', () => {
  it('ETag は値のまま、全長は bytes a-b/total の total だけ', () => {
    const tagged = (etag: string | null) => new Response(null, { status: 200, headers: etag === null ? {} : { ETag: etag } });
    expect(['"a"', 'W/"a"', null].map((e) => responseEtag(tagged(e)))).toEqual(['"a"', 'W/"a"', null]);
    expect(['bytes 0-0/1234', 'bytes 0-0/*', 'bytes 0-0/abc', 'items 0-0/1234', null].map((h) => contentRangeTotal(h))).toEqual([1234, null, null, null, null]);
  });
});
