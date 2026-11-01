// renderer/services/cloud-overlap.service.ts・project-store.service.ts・bundle-session.service.ts・reader-client.service.ts の重なりの整理(詳細設計 §4.73・§5.56。test-unit/app-cloud-overlap-winner.yml の UT-1883〜UT-1886・UT-1890)。
import '@angular/compiler';
import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { BundleSession, type SessionBridge } from '../../../src/renderer/services/bundle-session.service.ts';
import { CloudOverlapService, OVERLAP_ENABLED_DEFAULT, OVERLAP_STORAGE_KEY, parseStoredOverlap } from '../../../src/renderer/services/cloud-overlap.service.ts';
import { ProjectStore } from '../../../src/renderer/services/project-store.service.ts';
import { ReaderClient, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { OverlapMessage, ToReader } from '../../../src/shared/protocol.ts';
import { fakeProjectDeps } from './fakes.ts';

describe('UT-1883 既定 ON で localStorage に覚え、読めない・書けないときは今の値で続ける', () => {
  function storage(initial: string | null = null) {
    const writes: [string, string][] = [];
    return { writes, getItem: () => initial, setItem: (k: string, v: string) => void writes.push([k, v]) };
  }
  it('UT-1883 覚える', () => {
    expect(OVERLAP_ENABLED_DEFAULT).toBe(true);
    expect(OVERLAP_STORAGE_KEY).toBe('bundle-editor:cloud-overlap');
    const s = storage();
    const v = new CloudOverlapService({ storage: s });
    expect(v.enabled()).toBe(true);
    v.setEnabled(true);
    expect(s.writes).toEqual([]);
    v.setEnabled(false);
    expect(v.enabled()).toBe(false);
    expect(s.writes).toEqual([[OVERLAP_STORAGE_KEY, '{"version":1,"enabled":false}']]);
    expect(new CloudOverlapService({ storage: storage('{"version":1,"enabled":false}') }).enabled()).toBe(false);
  });
  it('UT-1883 壊れた値は既定', () => {
    for (const text of [null, '', 'x', 'null', '{}', '{"version":2,"enabled":false}', '{"version":1,"enabled":"no"}']) expect(parseStoredOverlap(text)).toBe(true);
    expect(parseStoredOverlap('{"version":1,"enabled":false}')).toBe(false);
    expect(parseStoredOverlap('{"version":1,"enabled":true}')).toBe(true);
  });
  it('UT-1883 置き場が例外でも続ける', () => {
    const v = new CloudOverlapService({ storage: { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); } } });
    expect(v.enabled()).toBe(true);
    v.setEnabled(false);
    expect(v.enabled()).toBe(false);
  });
});

const source = { fileName: 's.bundle', size: 1, serial: 'S' };

describe('UT-1885 ProjectStore は保存できたあとに受け手を呼び、失敗しても保存は成功のまま知らせを出す', () => {
  function opened() {
    const store = new ProjectStore(fakeProjectDeps({ saveProjectDialog: async () => '/d/other.mask.json' }).deps);
    store.applyProbe({ kind: 'opened', defaultPath: '/d/s.mask.json', path: '/d/s.mask.json', value: { source }, migration: null }, '/d/s.bundle', source);
    return store;
  }
  it('UT-1885 保存・別名で保存・新規の保存で呼ぶ。未保存の印に関わらない', async () => {
    const store = opened();
    const paths: string[] = [];
    const off = store.onSaved(async (p) => void paths.push(p));
    expect(await store.save()).toBe(true);
    expect(await store.saveAs()).toBe(true);
    expect(paths).toEqual(['/d/s.mask.json', '/d/other.mask.json']);
    expect(store.dirty()).toBe(false);
    expect(store.notice()).toEqual({ kind: 'saved', path: '/d/other.mask.json' });
    off();
    await store.save();
    expect(paths).toHaveLength(2);
    const fresh = new ProjectStore(fakeProjectDeps().deps);
    fresh.applyProbe({ kind: 'none', defaultPath: '/d/s.mask.json' }, '/d/s.bundle', source);
    const created: string[] = [];
    fresh.onSaved(async (p) => void created.push(p));
    expect(await fresh.save()).toBe(true);
    expect(created).toEqual(['/d/s.mask.json']);
  });
  it('UT-1885 失敗しても保存は成功で、知らせの行に出す', async () => {
    const store = opened();
    store.onSaved(async () => {
      throw new Error('書けない');
    });
    expect(await store.save()).toBe(true);
    expect(store.dirty()).toBe(false);
    expect(store.notice()).toEqual({ kind: 'overlapSaveFailed', error: { code: 'INTERNAL', params: { message: '書けない' } } });
  });
  it('UT-1885 保存に失敗したら呼ばない', async () => {
    const store = new ProjectStore(fakeProjectDeps({ projectSave: async () => { throw new Error('x'); } }).deps);
    store.applyProbe({ kind: 'opened', defaultPath: '/d/s.mask.json', path: '/d/s.mask.json', value: { source }, migration: null }, '/d/s.bundle', source);
    const paths: string[] = [];
    store.onSaved(async (p) => void paths.push(p));
    expect(await store.save()).toBe(false);
    expect(paths).toEqual([]);
  });
});

describe('UT-1886 BundleSession は保存のあとに今の読み取りプロセスへ overlapSave を送り、失敗は知らせになる', () => {
  it('UT-1886 送る・失敗', async () => {
    const channel = new MessageChannel();
    const received: ToReader[] = [];
    let saveOk = true;
    channel.port2.on('message', (m: ToReader) => {
      received.push(m);
      if (m.t !== 'req') return;
      if (m.op === 'overlapSave' && !saveOk) channel.port2.postMessage({ t: 'res', id: m.id, ok: false, error: { code: 'INTERNAL', params: { message: '書けない' } } });
      else channel.port2.postMessage({ t: 'res', id: m.id, ok: true, value: undefined });
    });
    const project = new ProjectStore(fakeProjectDeps().deps);
    project.applyProbe({ kind: 'opened', defaultPath: '/d/s.mask.json', path: '/d/s.mask.json', value: { source }, migration: null }, '/d/s.bundle', source);
    const bridge = { onReaderExited: () => () => undefined } as unknown as SessionBridge;
    const session = new BundleSession({ bridge, waitForPort: async () => channel.port1 as unknown as ClientPort, project });
    // 読み取りプロセスが無いときは送らない(保存は成功)。
    expect(await project.save()).toBe(true);
    expect(received).toEqual([]);
    session.client.set(new ReaderClient(channel.port1 as unknown as ClientPort));
    expect(await project.save()).toBe(true);
    expect(received.map((m) => (m.t === 'req' ? [m.op, m.args] : null))).toEqual([['overlapSave', { projectPath: '/d/s.mask.json' }]]);
    saveOk = false;
    expect(await project.save()).toBe(true);
    expect(project.notice()?.kind).toBe('overlapSaveFailed');
    channel.port1.close();
  });
});

describe('UT-1890 ReaderClient は overlap の通知を受け手へ渡し、解除できる', () => {
  it('UT-1890 受け手', async () => {
    const channel = new MessageChannel();
    const client = new ReaderClient(channel.port1 as unknown as ClientPort);
    const got: OverlapMessage[] = [];
    const off = client.onOverlap((m) => got.push(m));
    const m: OverlapMessage = { t: 'overlap', grid: { origin: [0, 0, 0], interval: 1, dims: [1, 1, 1] }, winners: null, levelsDone: 0, levelsTotal: 1, counting: true };
    channel.port2.postMessage(m);
    await new Promise((r) => setTimeout(r, 10));
    expect(got).toEqual([m]);
    off();
    channel.port2.postMessage(m);
    await new Promise((r) => setTimeout(r, 10));
    expect(got).toHaveLength(1);
    channel.port1.close();
  });
});
