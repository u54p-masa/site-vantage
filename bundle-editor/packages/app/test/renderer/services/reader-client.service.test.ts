// renderer/services/reader-client.service.ts(詳細設計 §4.22。test-unit/app-renderer.yml の UT-504)。Node の MessageChannel の片側を偽の読み取りプロセスにする。
import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { ReaderClient, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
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
