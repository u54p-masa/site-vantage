// main の側の、読み取りプロセスとの話し口(詳細設計 §72.5.1)。偽の ReaderChild に手で応答する。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BundleReaderClient, type ExtractEvent, READER_CLOSE_TIMEOUT_MS, READER_START_TIMEOUT_MS } from '../../../src/main/bundle/reader-client.ts';
import type { BundleSummary, ReaderErrorKind } from '../../../src/main/bundle/reader-protocol.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import { ManualChild } from './reader-harness.ts';

const SUMMARY: BundleSummary = { serial: 's', name: 'n', datasets: [], floors: [], tiledMaps: [], warnings: [] };
const CLOUD = { kind: 'cloud', dataset: 0, file: 'hierarchy' } as const;

/** 送ったもののうち、番号つきの最後の 1 つ。 */
const lastId = (child: ManualChild): number => {
  const m = child.sent.at(-1)!;
  if (!('id' in m)) throw new Error('番号が無い');
  return m.id;
};

const kindOf = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(e instanceof IvionError)) throw new Error(`IvionError でない: ${String(e)}`);
  return e.kind;
};

afterEach(() => {
  vi.useRealTimers();
});

describe('UT-9286 open・read は番号を付けて送り、同じ番号の応答で終わる。failed は IvionError になる', () => {
  it('open と read の番号は別で、それぞれの応答で終わる', async () => {
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const opening = client.open('/b.zip', '/work', 123);
    expect(child.sent[0]).toEqual({ t: 'open', id: expect.any(Number), path: '/b.zip', workRoot: '/work', workLimitBytes: 123 });
    const openId = lastId(child);
    const reading = client.read(CLOUD, 4, 8, new AbortController().signal);
    expect(child.sent[1]).toEqual({ t: 'read', id: expect.any(Number), file: CLOUD, offset: 4, length: 8 });
    const readId = lastId(child);
    expect(readId).not.toBe(openId);
    // 番号の違う応答では終わらない。読みの応答を先に返す。
    child.emit({ t: 'bytes', id: readId, bytes: new Uint8Array([1, 2, 3]) });
    expect(Array.from(await reading)).toEqual([1, 2, 3]);
    child.emit({ t: 'opened', id: openId, summary: SUMMARY });
    expect(await opening).toEqual(SUMMARY);
  });

  it.each<[ReaderErrorKind, string]>([
    ['notFound', 'notFound'],
    ['invalid', 'invalid'],
    ['unsupported', 'unsupported'],
    ['noSpace', 'noSpace'],
    ['aborted', 'aborted'],
    ['internal', 'invalid'],
  ])('failed(%s)は IvionError(%s)', async (reader, ivion) => {
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const reading = client.read(CLOUD, 0, 1, new AbortController().signal);
    child.emit({ t: 'failed', id: lastId(child), error: { kind: reader } });
    expect(await kindOf(reading)).toBe(ivion);
  });

  it('noSpace は needBytes と freeBytes を stats に持つ。数の無い noSpace は stats を持たない', async () => {
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const opening = client.open('/b.zip', '/work', 1);
    child.emit({ t: 'failed', id: lastId(child), error: { kind: 'noSpace', needBytes: 900, freeBytes: 100 } });
    const e = await opening.catch((error: unknown) => error);
    expect(e).toBeInstanceOf(IvionError);
    expect((e as IvionError).toResultError()).toEqual({ kind: 'noSpace', stats: { needBytes: 900, freeBytes: 100 } });
    const reading = client.read(CLOUD, 0, 1, new AbortController().signal);
    child.emit({ t: 'failed', id: lastId(child), error: { kind: 'noSpace' } });
    const bare = await reading.catch((error: unknown) => error);
    expect((bare as IvionError).toResultError()).toEqual({ kind: 'noSpace' });
  });

  it('extract は onExtract へ渡す', async () => {
    const child = new ManualChild();
    const events: ExtractEvent[] = [];
    new BundleReaderClient(child, (e) => events.push(e));
    child.emit({ t: 'extract', dataset: 0, done: 5, total: 10, state: 'running' });
    await vi.waitFor(() => expect(events).toEqual([{ t: 'extract', dataset: 0, done: 5, total: 10, state: 'running' }]));
  });
});

describe('UT-9287 signal で切ると cancel を送り、aborted で終わる', () => {
  it('待っている読みを切る', async () => {
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const controller = new AbortController();
    const reading = client.read(CLOUD, 0, 1, controller.signal);
    const id = lastId(child);
    controller.abort();
    expect(child.sent.at(-1)).toEqual({ t: 'cancel', id });
    expect(await kindOf(reading)).toBe('aborted');
    // 後から来た応答は捨てる。
    child.emit({ t: 'failed', id, error: { kind: 'aborted' } });
    child.emit({ t: 'bytes', id, bytes: new Uint8Array(1) });
  });

  it('切ってある signal では送らずに aborted', async () => {
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const reading = client.read(CLOUD, 0, 1, AbortSignal.abort());
    expect(await kindOf(reading)).toBe('aborted');
    expect(child.sent).toEqual([]);
  });
});

describe('UT-9288 子が exit すると、待っている要求が全部 invalid で終わる', () => {
  it('open と read が invalid で終わり、その後の要求も invalid', async () => {
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const opening = client.open('/b.zip', '/work', 1);
    const reading = client.read(CLOUD, 0, 1, new AbortController().signal);
    child.exit();
    expect(await kindOf(opening)).toBe('invalid');
    expect(await kindOf(reading)).toBe('invalid');
    expect(await kindOf(client.read(CLOUD, 0, 1, new AbortController().signal))).toBe('invalid');
  });

  it('exit は onExit へ 1 度だけ知らせる。close の後の exit も知らせる', async () => {
    const child = new ManualChild();
    const onExit = vi.fn();
    const client = new BundleReaderClient(child, () => undefined, onExit);
    child.exit();
    await vi.waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    const other = new ManualChild();
    const onOtherExit = vi.fn();
    const closing = new BundleReaderClient(other, () => undefined, onOtherExit);
    closing.close();
    other.exit();
    await vi.waitFor(() => expect(onOtherExit).toHaveBeenCalledTimes(1));
    void client;
  });
});

describe('UT-9289 close は close を送り、READER_CLOSE_TIMEOUT_MS の間に closed が来なければ kill を呼ぶ', () => {
  it('closed が来なければ時間切れで kill する。待っている要求は aborted。2 度呼んでも 1 度だけ送る', async () => {
    vi.useFakeTimers();
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const reading = client.read(CLOUD, 0, 1, new AbortController().signal);
    client.close();
    client.close();
    expect(child.sent.filter((m) => m.t === 'close')).toHaveLength(1);
    expect(await kindOf(reading)).toBe('aborted');
    expect(await kindOf(client.open('/b.zip', '/w', 1))).toBe('aborted');
    await vi.advanceTimersByTimeAsync(READER_CLOSE_TIMEOUT_MS - 1);
    expect(child.kills).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(child.kills).toBe(1);
  });

  it('closed が来れば kill しない', async () => {
    vi.useFakeTimers();
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    client.close();
    child.emit({ t: 'closed' });
    await vi.advanceTimersByTimeAsync(READER_CLOSE_TIMEOUT_MS * 2);
    expect(child.kills).toBe(0);
  });

  it('closed が来ずに exit が来たら、kill を呼ばずに終わる', async () => {
    vi.useFakeTimers();
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    client.close();
    child.exit();
    await vi.advanceTimersByTimeAsync(READER_CLOSE_TIMEOUT_MS * 2);
    expect(child.kills).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('exit の後の close は何も送らない', async () => {
    vi.useFakeTimers();
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    child.exit();
    await vi.advanceTimersByTimeAsync(0);
    client.close();
    expect(child.sent).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('UT-9338 起動の合図(ready)が READER_START_TIMEOUT_MS の間に来なければ kill して待っている要求を invalid で終える(詳細設計 §72.5.1)', () => {
  it('a 合図も終わりも来ない: 時間切れで kill され、open は invalid、onExit は 1 度。その後の要求も invalid', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const child = new ManualChild({ ready: false });
    const onExit = vi.fn();
    const client = new BundleReaderClient(child, () => undefined, onExit);
    const opening = kindOf(client.open('/b.zip', '/work', 1));
    // open は合図の前でも送る(本物の子は聞き手を置くまで届いたものを溜める)。
    expect(child.sent[0]?.t).toBe('open');
    vi.advanceTimersByTime(READER_START_TIMEOUT_MS - 1);
    expect(child.kills).toBe(0);
    vi.advanceTimersByTime(1);
    expect(child.kills).toBe(1);
    expect(await opening).toBe('invalid');
    await Promise.resolve();
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(await kindOf(client.read(CLOUD, 0, 1, new AbortController().signal))).toBe('invalid');
  });

  it('b 合図の前に子が終わる: 時間切れを待たずに invalid で、kill しない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const child = new ManualChild({ ready: false });
    const client = new BundleReaderClient(child, () => undefined);
    const opening = kindOf(client.open('/b.zip', '/work', 1));
    child.exit();
    expect(await opening).toBe('invalid');
    vi.advanceTimersByTime(READER_START_TIMEOUT_MS * 2);
    expect(child.kills).toBe(0);
  });

  it('c 合図が来た後は時間切れが無く、open はいくら待っても応答で終わる', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const child = new ManualChild({ ready: false });
    const client = new BundleReaderClient(child, () => undefined);
    const opening = client.open('/b.zip', '/work', 1);
    const id = lastId(child);
    child.emit({ t: 'ready' });
    await Promise.resolve();
    vi.advanceTimersByTime(READER_START_TIMEOUT_MS * 10);
    expect(child.kills).toBe(0);
    child.emit({ t: 'opened', id, summary: SUMMARY });
    expect(await opening).toEqual(SUMMARY);
  });

  it('d 合図の前に close すると close を送り、READER_CLOSE_TIMEOUT_MS で 1 度だけ kill する(起動の時間切れでは kill しない)', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const child = new ManualChild({ ready: false });
    const client = new BundleReaderClient(child, () => undefined);
    client.close();
    expect(child.sent).toEqual([{ t: 'close' }]);
    vi.advanceTimersByTime(READER_CLOSE_TIMEOUT_MS);
    expect(child.kills).toBe(1);
    vi.advanceTimersByTime(READER_START_TIMEOUT_MS * 2);
    expect(child.kills).toBe(1);
  });
});
