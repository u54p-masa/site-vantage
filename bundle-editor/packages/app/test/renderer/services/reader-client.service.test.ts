// renderer/services/reader-client.service.ts(詳細設計 §4.22・§3.13。test-unit/app-renderer.yml の UT-504、test-unit/app-edit-ports.yml の UT-627・UT-W168)。Node の MessageChannel の片側を偽の読み取りプロセスにする。
import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it, vi } from 'vitest';
import { ReaderClient, ReaderRequestError, asProtocolError, isAborted, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { OpTypes, ToReader } from '../../../src/shared/protocol.ts';

function setup() {
  const channel = new MessageChannel();
  const fromClient: ToReader[] = [];
  channel.port2.on('message', (m: ToReader) => fromClient.push(m));
  const client = new ReaderClient(channel.port1 as unknown as ClientPort);
  const tick = () => new Promise((r) => setTimeout(r, 10));
  // MessageChannel の行き来は負荷の下(カバレッジの計測など)で 10ms に収まらないことがあるので、届くのを待つ側は tick でなくこれを使う。
  const sent = (n: number) => vi.waitFor(() => expect(fromClient).toHaveLength(n));
  return { client, reader: channel.port2, fromClient, tick, sent, channel };
}

describe('UT-504 ReaderClient は単調に増える id で要求し、中断で cancel を送って ABORTED で拒否し、port が閉じたら残りを INTERNAL で拒否する', () => {
  it('UT-504 a・b 応答の対と進捗', async () => {
    const { client, reader, fromClient, tick, sent, channel } = setup();
    const ps = [0, 1, 2].map(() => client.request('markers', { pano: 'x' }, 'markers'));
    await sent(3);
    const ids = fromClient.map((m) => m.id);
    expect(ids[0]! < ids[1]! && ids[1]! < ids[2]!).toBe(true);
    for (const id of [...ids].reverse()) reader.postMessage({ t: 'res', id, ok: true, value: [`v${id}`] });
    expect(await Promise.all(ps)).toEqual(ids.map((id) => [`v${id}`]));
    const progress: string[] = [];
    const p = client.request('open', { path: '/x' }, 'current', { onProgress: (e) => progress.push(e.phase) });
    await sent(4);
    const id = fromClient.at(-1)!.id;
    reader.postMessage({ t: 'progress', id, phase: 'zip', done: 0, total: 1 });
    reader.postMessage({ t: 'progress', id, phase: 'structure', done: 1, total: 1 });
    reader.postMessage({ t: 'res', id, ok: true, value: null });
    await p;
    expect(progress).toEqual(['zip', 'structure']);
    channel.port1.close();
  });

  it('UT-504 c 中断', async () => {
    const { client, reader, fromClient, tick, sent, channel } = setup();
    const ac = new AbortController();
    const p = client.request('markers', { pano: 'x' }, 'markers', { signal: ac.signal });
    await sent(1);
    const id = fromClient[0]!.id;
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: 'ABORTED', params: {} });
    await sent(2);
    expect(fromClient.filter((m) => m.t === 'cancel')).toEqual([{ t: 'cancel', id }]);
    reader.postMessage({ t: 'res', id, ok: true, value: [] });
    await tick();
    channel.port1.close();
  });

  it('UT-504 d port が閉じる', async () => {
    const { client, channel } = setup();
    const a = client.request('markers', { pano: 'x' }, 'markers');
    const b = client.request('markers', { pano: 'y' }, 'markers');
    channel.port2.close();
    await expect(a).rejects.toMatchObject({ code: 'INTERNAL' });
    await expect(b).rejects.toMatchObject({ code: 'INTERNAL' });
  });
});

/** ClientPort の偽物(口は実物の ClientPort の型そのもの。start は持たない)。 */
function fakePort() {
  const sent: ToReader[] = [];
  let onMessage: ((event: { data: unknown }) => void) | null = null;
  let closes = 0;
  const port: ClientPort = {
    postMessage: (m) => sent.push(m),
    addEventListener: ((type: 'message' | 'close', listener: (event: { data: unknown }) => void) => {
      if (type === 'message') onMessage = listener;
    }) as ClientPort['addEventListener'],
    close: () => {
      closes++;
    },
  };
  return { port, sent, deliver: (data: unknown) => onMessage!({ data }), closes: () => closes };
}

describe('UT-W132 ReaderClient は閉じた後と中断済みの signal の要求を送らずに拒否し、警告を聞き手へ配り、誤りを口の形にする', () => {
  it('UT-W132 a 閉じた後の要求と 2 度目の close', async () => {
    const f = fakePort();
    const client = new ReaderClient(f.port);
    client.close();
    client.close();
    await expect(client.request('markers', { pano: 'x' }, 'markers')).rejects.toMatchObject({ code: 'INTERNAL' });
    expect([f.sent, f.closes()]).toEqual([[], 1]);
  });

  it('UT-W132 b 中断済みの signal', async () => {
    const f = fakePort();
    const client = new ReaderClient(f.port);
    const ac = new AbortController();
    ac.abort();
    await expect(client.request('markers', { pano: 'x' }, 'markers', { signal: ac.signal })).rejects.toMatchObject({ code: 'ABORTED', params: {} });
    expect([f.sent, client.pendingCount]).toEqual([[], 0]);
  });

  it('UT-W132 c 警告の配り先と知らない id の取り消し', () => {
    const f = fakePort();
    const client = new ReaderClient(f.port);
    const a: unknown[] = [];
    const b: unknown[] = [];
    const offA = client.onWarning((w) => a.push(w));
    client.onWarning((w) => b.push(w));
    f.deliver({ t: 'warning', code: 'CLOUD_UNREADABLE', params: { dataset: 'd' } });
    offA();
    f.deliver({ t: 'warning', code: 'MAP_UNREADABLE', params: {} });
    expect(a).toEqual([{ code: 'CLOUD_UNREADABLE', params: { dataset: 'd' } }]);
    expect(b).toEqual([
      { code: 'CLOUD_UNREADABLE', params: { dataset: 'd' } },
      { code: 'MAP_UNREADABLE', params: {} },
    ]);
    client.cancel(99);
    expect(f.sent).toEqual([]);
  });

  it('UT-W132 d isAborted と asProtocolError', () => {
    const aborted = new ReaderRequestError({ code: 'ABORTED', params: {} });
    const internal = new ReaderRequestError({ code: 'INTERNAL', params: { message: 'm' } });
    expect([aborted, internal, new Error('ABORTED'), 'ABORTED'].map(isAborted)).toEqual([true, false, false, false]);
    expect([internal, new Error('e'), 'x', 3].map(asProtocolError)).toEqual([
      { code: 'INTERNAL', params: { message: 'm' } },
      { code: 'INTERNAL', params: { message: 'e' } },
      { code: 'INTERNAL', params: { message: 'x' } },
      { code: 'INTERNAL', params: { message: '3' } },
    ]);
  });
});

/** 数え上げの進み具合の volumes の値(volumeShapeKey の鍵 1 つを持つ)。 */
const V1 = [{ key: 'k1', done: 1, total: 4, found: ['0/00000'] }] as const;
const V2 = [{ key: 'k1', done: 4, total: 4, found: ['0/00000', '0/00001'] }] as const;
const COUNT_ARGS: OpTypes['maskCount']['args'] = { volumes: [], occlusion: undefined };

/** Promise が決着したかを記録する。 */
function track(p: Promise<unknown>): { settled: () => boolean; result: Promise<unknown> } {
  let settled = false;
  const result = p.then(
    (v) => {
      settled = true;
      return v;
    },
    (e: unknown) => {
      settled = true;
      throw e;
    },
  );
  result.catch(() => undefined);
  return { settled: () => settled, result };
}

describe('UT-627 ReaderClient はヘルパーの状態の知らせを onMaskService の聞き手へ配って最後の値を持ち、countProgress をその id の要求の onCountProgress へ届ける', () => {
  it('UT-627 a〜c ヘルパーの状態の聞き手', () => {
    const f = fakePort();
    const client = new ReaderClient(f.port);
    expect(client.maskServiceState).toBeNull();
    const l1: string[] = [];
    const l2: string[] = [];
    const off1 = client.onMaskService((s) => l1.push(s));
    f.deliver({ t: 'maskService', state: 'starting' });
    f.deliver({ t: 'maskService', state: 'ready' });
    expect(l1).toEqual(['starting', 'ready']);
    client.onMaskService((s) => l2.push(s));
    expect(l2).toEqual(['ready']);
    off1();
    f.deliver({ t: 'maskService', state: 'stopped' });
    expect(l1).toEqual(['starting', 'ready']);
    expect(l2).toEqual(['ready', 'stopped']);
    expect(client.maskServiceState).toBe('stopped');
  });

  it('UT-627 d・e 数え上げの進み具合', async () => {
    const f = fakePort();
    const client = new ReaderClient(f.port);
    const got: unknown[] = [];
    const p = track(client.request('maskCount', COUNT_ARGS, 'current', { onCountProgress: (c) => got.push(c) }));
    expect(f.sent.map((m) => m.id)).toEqual([1]);
    f.deliver({ t: 'countProgress', id: 1, volumes: V1 });
    f.deliver({ t: 'countProgress', id: 1, volumes: V2 });
    expect(got).toEqual([{ volumes: V1 }, { volumes: V2 }]);
    expect(client.pendingCount).toBe(1);
    expect(() => f.deliver({ t: 'countProgress', id: 99, volumes: V1 })).not.toThrow();
    expect(got).toHaveLength(2);
    await Promise.resolve();
    expect(p.settled()).toBe(false);
  });
});

describe('UT-W168 ReaderClient の受け取りは warning・maskService・countProgress を応答待ちの表を引く前に振り分け、応答待ちの要求を終わらせず、progress は onProgress だけへ届ける', () => {
  it('UT-W168 a〜g', async () => {
    const f = fakePort();
    const client = new ReaderClient(f.port);
    const progress: unknown[] = [];
    const counts: unknown[] = [];
    const first = track(client.request('maskCount', COUNT_ARGS, 'current', { onProgress: (e) => progress.push(e), onCountProgress: (c) => counts.push(c) }));
    // a. progress は onProgress だけ。
    f.deliver({ t: 'progress', id: 1, phase: 'count', done: 0, total: 1 });
    expect([progress.length, counts.length]).toEqual([1, 0]);
    // b. countProgress は onCountProgress だけ。
    f.deliver({ t: 'countProgress', id: 1, volumes: V1 });
    expect([progress.length, counts.length]).toEqual([1, 1]);
    // c・d. 状態の知らせと警告は応答待ちを終わらせない。
    f.deliver({ t: 'maskService', state: 'ready' });
    f.deliver({ t: 'warning', code: 'CLOUD_UNREADABLE', params: { dataset: 'd' } });
    expect(client.pendingCount).toBe(1);
    // e. onCountProgress の無い要求への countProgress。
    const second = track(client.request('maskCount', COUNT_ARGS, 'current'));
    expect(() => f.deliver({ t: 'countProgress', id: 2, volumes: V1 })).not.toThrow();
    expect(client.pendingCount).toBe(2);
    await Promise.resolve();
    expect([first.settled(), second.settled()]).toEqual([false, false]);
    // f. 失敗の応答で id 1 だけ決着する。
    const E = { code: 'BUNDLE_UNREADABLE', params: { reason: 'x' } };
    f.deliver({ t: 'res', id: 1, ok: false, error: E });
    const error = await first.result.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReaderRequestError);
    expect(error).toMatchObject(E);
    expect(client.pendingCount).toBe(1);
    // g. 決着した id への countProgress は届かない。
    f.deliver({ t: 'countProgress', id: 1, volumes: V2 });
    expect(counts).toEqual([{ volumes: V1 }]);
    expect(progress).toEqual([{ phase: 'count', done: 0, total: 1 }]);
  });
});
