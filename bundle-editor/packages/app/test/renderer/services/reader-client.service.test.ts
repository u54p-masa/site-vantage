// renderer/services/reader-client.service.ts(詳細設計 §4.22。test-unit/app-renderer.yml の UT-504)。Node の MessageChannel の片側を偽の読み取りプロセスにする。
import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { ReaderClient, ReaderRequestError, asProtocolError, isAborted, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { ToReader } from '../../../src/shared/protocol.ts';

function setup() {
  const channel = new MessageChannel();
  const fromClient: ToReader[] = [];
  channel.port2.on('message', (m: ToReader) => fromClient.push(m));
  const client = new ReaderClient(channel.port1 as unknown as ClientPort);
  const tick = () => new Promise((r) => setTimeout(r, 10));
  return { client, reader: channel.port2, fromClient, tick, channel };
}

describe('UT-504 ReaderClient は単調に増える id で要求し、中断で cancel を送って ABORTED で拒否し、port が閉じたら残りを INTERNAL で拒否する', () => {
  it('UT-504 a・b 応答の対と進捗', async () => {
    const { client, reader, fromClient, tick, channel } = setup();
    const ps = [0, 1, 2].map(() => client.request('markers', { pano: 'x' }, 'markers'));
    await tick();
    const ids = fromClient.map((m) => m.id);
    expect(ids[0]! < ids[1]! && ids[1]! < ids[2]!).toBe(true);
    for (const id of [...ids].reverse()) reader.postMessage({ t: 'res', id, ok: true, value: [`v${id}`] });
    expect(await Promise.all(ps)).toEqual(ids.map((id) => [`v${id}`]));
    const progress: string[] = [];
    const p = client.request('open', { path: '/x' }, 'current', { onProgress: (e) => progress.push(e.phase) });
    await tick();
    const id = fromClient.at(-1)!.id;
    reader.postMessage({ t: 'progress', id, phase: 'zip', done: 0, total: 1 });
    reader.postMessage({ t: 'progress', id, phase: 'structure', done: 1, total: 1 });
    reader.postMessage({ t: 'res', id, ok: true, value: null });
    await p;
    expect(progress).toEqual(['zip', 'structure']);
    channel.port1.close();
  });

  it('UT-504 c 中断', async () => {
    const { client, reader, fromClient, tick, channel } = setup();
    const ac = new AbortController();
    const p = client.request('markers', { pano: 'x' }, 'markers', { signal: ac.signal });
    await tick();
    const id = fromClient[0]!.id;
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: 'ABORTED', params: {} });
    await tick();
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
