// main の側の、読み取りプロセスとの話し口(詳細設計 §72.5.1・§73.2)。偽の ReaderChild に手で応答する。プロジェクトの口は本物の BundleReader をつなぐ。
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_SERIAL, makeSampleBundle } from '../../../e2e/fake-ivion/sample-bundle.ts';
import { BundleReaderClient, type ExtractEvent, READER_CLOSE_TIMEOUT_MS, READER_START_TIMEOUT_MS, readerFailure } from '../../../src/main/bundle/reader-client.ts';
import type { BundleSummary, ReaderErrorKind } from '../../../src/main/bundle/reader-protocol.ts';
import { BUNDLE_WORK_LIMIT_BYTES } from '../../../src/main/bundle/reader/work-store.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import { useTmp } from '../helpers.ts';
import { ManualChild, ReaderBackedChild, placeSample } from './reader-harness.ts';

const tmp = useTmp();

const SUMMARY: BundleSummary = { kind: 'bundle', serial: 's', datasets: [], floors: [], tiledMaps: [], warnings: [] };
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

describe('UT-9801 readerFailure は 6 つの種類を写し、internal は今までどおり invalid。open は要約の kind(nvd)をそのまま返す(詳細設計 §75.1)', () => {
  it('写しと kind', async () => {
    const kinds: readonly (readonly [ReaderErrorKind, string])[] = [
      ['notFound', 'notFound'],
      ['invalid', 'invalid'],
      ['noSpace', 'noSpace'],
      ['aborted', 'aborted'],
      ['denied', 'forbidden'],
      ['internal', 'invalid'],
    ];
    for (const [reader, ivion] of kinds) expect(readerFailure({ kind: reader }).kind, reader).toBe(ivion);
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const opening = client.open('/site.nvd', '/work', 1);
    const nvd: BundleSummary = { ...SUMMARY, kind: 'nvd' };
    child.emit({ t: 'opened', id: lastId(child), summary: nvd });
    expect((await opening).kind).toBe('nvd');
  });
});

describe('UT-9396 プロジェクトの 4 つの口: open の前は failed、open の後は bundle の隣のファイルを読み書きし、close の後は failed(詳細設計 §73.2)', () => {
  it('none → 保存 → ready → 置き換え・出力先の確かめ、検査を通らない保存は invalid、denied は forbidden', { timeout: 120_000 }, async () => {
    const sample = await makeSampleBundle();
    const where = placeSample(tmp(), sample);
    const child = new ReaderBackedChild();
    const client = new BundleReaderClient(child, () => undefined);
    // open の前(開いている bundle が無い)は failed(invalid)。
    expect(await kindOf(client.projectLoad())).toBe('invalid');
    expect(await kindOf(client.projectSave([]))).toBe('invalid');
    expect(await kindOf(client.projectReset())).toBe('invalid');
    expect(await kindOf(client.checkOutput(join(where.path, '..', 'out.bundle')))).toBe('invalid');

    await client.open(where.path, where.workRoot, BUNDLE_WORK_LIMIT_BYTES);
    const path = join(where.path, '..', 'sample.mask.json');
    expect(await client.projectLoad()).toEqual({ path, state: { kind: 'none', extras: { masks2d: [], export: {} } } });
    const volume = { id: 'v1', name: '区画 1', shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 1, pointCloud: { method: 'cut' }, panorama: { method: 'none' } };
    await client.projectSave([volume]);
    const source = { fileName: 'sample.bundle', size: statSync(where.path).size, serial: SAMPLE_SERIAL };
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 3, source, volumes: [volume], masks2d: [], export: {} });
    expect(await client.projectLoad()).toEqual({ path, state: { kind: 'ready', data: { version: 3, source, volumes: [volume], masks2d: [], export: {} }, migrated: false, extras: { masks2d: [], export: {} } } });
    expect(await kindOf(client.projectSave([{ ...volume, zTop: -1 }]))).toBe('invalid');
    await client.projectReset();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 3, source, volumes: [], masks2d: [], export: {} });
    const output = join(where.path, '..', 'out.bundle');
    expect(await client.checkOutput(output)).toEqual({ output: resolve(output), report: resolve(join(where.path, '..', 'out.report.json')), existing: [] });
    // 入力と同じ出力先は投げずに core の符号を返す(§73.2.4)。
    expect(await client.checkOutput(where.path)).toEqual({ rejected: 'OUTPUT_SAME_AS_INPUT' });
    expect(readerFailure({ kind: 'denied' }).kind).toBe('forbidden');

    client.close();
    await child.closed;
    // close の後に届いた口は failed(invalid)。話し口は close の後は送らずに aborted で終える。
    await child.reader.handle({ t: 'projectLoad', id: 999 });
    expect(child.received.at(-1)).toEqual({ t: 'failed', id: 999, error: { kind: 'invalid' } });
    expect(await kindOf(client.projectLoad())).toBe('aborted');
    expect(existsSync(path)).toBe(true);
  });
});

describe('UT-9462 checkOutput は failed の invalid で符号を持つものを { rejected: 符号 } で返し、符号の無い invalid・ほかの failed は IvionError で投げる(詳細設計 §73.2.4)', () => {
  it('rejected・invalid・forbidden・aborted。ほかの口の failed は今までどおり投げる', async () => {
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const reply = async (error: { kind: ReaderErrorKind; code?: string }): Promise<unknown> => {
      const checking = client.checkOutput('/o/out.bundle');
      expect(child.sent.at(-1)).toEqual({ t: 'checkOutput', id: expect.any(Number), output: '/o/out.bundle' });
      child.emit({ t: 'failed', id: lastId(child), error });
      return checking.then(
        (value) => value,
        (e: unknown) => (e instanceof IvionError ? `throw:${e.kind}` : e),
      );
    };
    for (const code of ['OUTPUT_SAME_AS_INPUT', 'OUTPUT_SAME_AS_PROJECT', 'OUTPUT_DIR_NOT_FOUND']) expect(await reply({ kind: 'invalid', code })).toEqual({ rejected: code });
    expect(await reply({ kind: 'invalid' })).toBe('throw:invalid');
    expect(await reply({ kind: 'invalid', code: '' })).toBe('throw:invalid');
    expect(await reply({ kind: 'denied', code: 'X' })).toBe('throw:forbidden');
    expect(await reply({ kind: 'notFound', code: 'INPUT_NOT_FOUND' })).toBe('throw:notFound');
    // 成功の応答はそのまま。
    const ok = client.checkOutput('/o/out.bundle');
    child.emit({ t: 'outputChecked', id: lastId(child), check: { output: '/o/out.bundle', report: '/o/out.report.json', existing: ['bundle'] } });
    expect(await ok).toEqual({ output: '/o/out.bundle', report: '/o/out.report.json', existing: ['bundle'] });
    // ほかの口の failed(符号つきの invalid)は今までどおり投げる。
    const loading = client.projectLoad();
    child.emit({ t: 'failed', id: lastId(child), error: { kind: 'invalid', code: 'PROJECT_INVALID' } });
    expect(await kindOf(loading)).toBe('invalid');
    // 閉じた後は aborted で投げる。
    client.close();
    expect(await kindOf(client.checkOutput('/o/out.bundle'))).toBe('aborted');
  });
});

describe('UT-9765 overlapStart・overlapHidden は番号なしで送り、overlap の知らせは onOverlap へ渡す。閉じている間は送らず渡さない(詳細設計 §74.3.1)', () => {
  const OVERLAP = { t: 'overlap', generation: 0, state: 'preparing', percent: 0, levelsDone: 0, levelsTotal: 0, table: null } as const;

  it('a 送るものは id を持たず、overlapHidden は位置の列をそのまま渡す。知らせは onOverlap へ、onExtract へは渡さない', async () => {
    const child = new ManualChild();
    const extracts: unknown[] = [];
    const overlaps: unknown[] = [];
    const client = new BundleReaderClient(child, (e) => extracts.push(e), () => undefined, (m) => overlaps.push(m));
    client.overlapStart();
    client.overlapHidden([0, 2]);
    expect(child.sent).toEqual([{ t: 'overlapStart' }, { t: 'overlapHidden', datasets: [0, 2] }]);
    child.emit(OVERLAP);
    await vi.waitFor(() => expect(overlaps).toEqual([OVERLAP]));
    expect(extracts).toEqual([]);
  });

  it('b 4 つ目を省いても知らせで落ちない。close の後は送らず、届いた知らせを渡さない。子が終わった後に呼んでも投げない', async () => {
    const bare = new ManualChild();
    new BundleReaderClient(bare, () => undefined);
    bare.emit(OVERLAP);
    await Promise.resolve();
    await Promise.resolve();

    const child = new ManualChild();
    const overlaps: unknown[] = [];
    const client = new BundleReaderClient(child, () => undefined, () => undefined, (m) => overlaps.push(m));
    client.close();
    const before = child.sent.length;
    client.overlapStart();
    client.overlapHidden([1]);
    expect(child.sent).toHaveLength(before);
    child.emit(OVERLAP);
    await Promise.resolve();
    await Promise.resolve();
    expect(overlaps).toEqual([]);

    const gone = new ManualChild();
    const c2 = new BundleReaderClient(gone, () => undefined);
    gone.exit();
    await vi.waitFor(() => expect(gone.exited).toBe(true));
    expect(() => {
      c2.overlapStart();
      c2.overlapHidden([0]);
    }).not.toThrow();
  });
});

describe('UT-9846 topView は番号とデータセットの位置を送り、答えの files を返す。signal で切ると cancel を送り aborted で終わる(詳細設計 §76.2.4)', () => {
  it('UT-9846 a files と null', async () => {
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const asking = client.topView(2, new AbortController().signal);
    expect(child.sent.at(-1)).toEqual({ t: 'topView', id: expect.any(Number), dataset: 2 });
    const files = { png: new Uint8Array([0x89, 0x50]), yaml: new TextEncoder().encode('resolution: 0.05\n') };
    child.emit({ t: 'topView', id: lastId(child), files });
    expect(await asking).toEqual(files);
    const none = client.topView(0, new AbortController().signal);
    child.emit({ t: 'topView', id: lastId(child), files: null });
    expect(await none).toBeNull();
    const refused = client.topView(1, new AbortController().signal);
    child.emit({ t: 'failed', id: lastId(child), error: { kind: 'invalid' } });
    expect(await kindOf(refused)).toBe('invalid');
  });

  it('UT-9846 b 切る', async () => {
    const child = new ManualChild();
    const client = new BundleReaderClient(child, () => undefined);
    const controller = new AbortController();
    const asking = client.topView(0, controller.signal);
    const id = lastId(child);
    controller.abort();
    expect(child.sent.at(-1)).toEqual({ t: 'cancel', id });
    expect(await kindOf(asking)).toBe('aborted');
    child.emit({ t: 'topView', id, files: null });
  });
});

describe('UT-9847 topViewFailed は記録(safeLog の topViewFailed。データセットの ID と理由のコード)に出し、close の後は出さない(詳細設計 §76.2.4)', () => {
  it('UT-9847 3 つの理由と close の後', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const child = new ManualChild();
      const client = new BundleReaderClient(child, () => undefined);
      child.emit({ t: 'topViewFailed', dataset: 0, reason: 'empty' });
      child.emit({ t: 'topViewFailed', dataset: 1, reason: 'failed' });
      child.emit({ t: 'topViewFailed', dataset: 2, reason: 'cloud' });
      await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(3));
      expect(errors.mock.calls.map(([line]) => String(line))).toEqual([
        '[site-vantage] topViewFailed dataset=1 codes=EMPTY',
        '[site-vantage] topViewFailed dataset=2 codes=FAILED',
        '[site-vantage] topViewFailed dataset=3 codes=CLOUD',
      ]);
      client.close();
      child.emit({ t: 'topViewFailed', dataset: 0, reason: 'failed' });
      await Promise.resolve();
      await Promise.resolve();
      expect(errors).toHaveBeenCalledTimes(3);
    } finally {
      errors.mockRestore();
    }
  });
});
