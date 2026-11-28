// bridge.service.ts(詳細設計 §3.2)。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { BridgeService, getBridge } from '../../../src/renderer/services/bridge.service.ts';

describe('bridge.service', () => {
  it('口が無ければ止める', () => {
    expect(() => getBridge({})).toThrow();
  });

  it('取り消しを cloud:cancel へつなぎ、結果は aborted', async () => {
    let resolve!: (r: Result<Uint8Array>) => void;
    const cloudReadNode = vi.fn<SiteVantageBridge['cloudReadNode']>(() => new Promise((r) => (resolve = r)));
    const cloudCancel = vi.fn<SiteVantageBridge['cloudCancel']>(async () => ok(undefined));
    const b = new BridgeService({ cloudReadNode, cloudCancel } as unknown as SiteVantageBridge);
    const c = new AbortController();
    const p = b.readNode({ handle: 1, datasetId: 2, layer: 'cloud', offset: 0, size: 1, expectedBytes: 24 }, c.signal);
    expect(cloudReadNode.mock.calls[0]![0]).toMatchObject({ handle: 1, expectedBytes: 24, requestId: 1 });
    c.abort();
    expect(cloudCancel).toHaveBeenCalledWith([1]);
    resolve(ok(new Uint8Array(1)));
    expect(await p).toEqual(err('aborted'));
  });

  it('取り消し済みは要求を出さない。要求 ID は重ならない', async () => {
    const cloudReadHierarchy = vi.fn<SiteVantageBridge['cloudReadHierarchy']>(async () => ok(new Uint8Array(1)));
    const b = new BridgeService({ cloudReadHierarchy } as unknown as SiteVantageBridge);
    const t = { handle: 1, datasetId: 2, layer: 'cloud', offset: 0, size: 1 } as const;
    expect(await b.readHierarchy(t, AbortSignal.abort())).toEqual(err('aborted'));
    expect(cloudReadHierarchy).not.toHaveBeenCalled();
    await b.readHierarchy(t, new AbortController().signal);
    await b.readHierarchy(t, new AbortController().signal);
    expect(cloudReadHierarchy.mock.calls.map((c) => c[0].requestId)).toEqual([1, 2]);
  });
});

const TARGET = { handle: 1, datasetId: 2, layer: 'cloud', offset: 0, size: 1, expectedBytes: 24 } as const;

describe('UT-280 bridge は結果型のまま返す', () => {
  it('ok: true も ok: false もそのままの値で resolve する', async () => {
    const good = ok(new Uint8Array(1));
    const bad = err('server', { status: 500 });
    const cloudReadNode = vi.fn<SiteVantageBridge['cloudReadNode']>().mockResolvedValueOnce(good).mockResolvedValueOnce(bad);
    const b = new BridgeService({ cloudReadNode } as Pick<SiteVantageBridge, 'cloudReadNode'> as SiteVantageBridge);
    const signal = new AbortController().signal;
    expect(await b.readNode(TARGET, signal)).toBe(good);
    await expect(b.readNode(TARGET, signal)).resolves.toBe(bad);
  });
});

describe('UT-281 AbortSignal を cloud:cancel へつなぐ', () => {
  function make() {
    let resolve!: (r: Result<Uint8Array>) => void;
    const cloudReadNode = vi.fn<SiteVantageBridge['cloudReadNode']>(() => new Promise((r) => (resolve = r)));
    const cloudCancel = vi.fn<SiteVantageBridge['cloudCancel']>(async () => ok(undefined));
    const b = new BridgeService({ cloudReadNode, cloudCancel } as Pick<SiteVantageBridge, 'cloudReadNode' | 'cloudCancel'> as SiteVantageBridge);
    return { b, cloudReadNode, cloudCancel, finish: (r: Result<Uint8Array>) => resolve(r) };
  }

  it('a 走っている間の abort は同じ requestId の列で cloud:cancel を呼ぶ', async () => {
    const h = make();
    const c = new AbortController();
    const p = h.b.readNode(TARGET, c.signal);
    const { requestId } = h.cloudReadNode.mock.calls[0]![0];
    c.abort();
    expect(h.cloudCancel).toHaveBeenCalledExactlyOnceWith([requestId]);
    h.finish(ok(new Uint8Array(1)));
    expect(await p).toEqual(err('aborted'));
  });

  it('b 呼ぶ前に abort 済みなら cloud:read-node を呼ばず aborted', async () => {
    const h = make();
    expect(await h.b.readNode(TARGET, AbortSignal.abort())).toEqual(err('aborted'));
    expect(h.cloudReadNode).not.toHaveBeenCalled();
    expect(h.cloudCancel).not.toHaveBeenCalled();
  });

  it('c 完了の後の abort は cloud:cancel を呼ばない', async () => {
    const h = make();
    const c = new AbortController();
    const p = h.b.readNode(TARGET, c.signal);
    const value = ok(new Uint8Array(1));
    h.finish(value);
    expect(await p).toBe(value);
    c.abort();
    expect(h.cloudCancel).not.toHaveBeenCalled();
  });
});

describe('UT-306 レンダラのコードに IVION への通信とトークンの語が無い', () => {
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
    });

  it('全 .ts に語が現れない', () => {
    const files = sources(join(process.cwd(), 'src/renderer'));
    expect(files.length).toBeGreaterThan(10);
    const hits = files.flatMap((f) => {
      const text = readFileSync(f, 'utf8');
      return ['X-Authorization', 'refresh_token', 'access_token', 'signed/url', '/api/'].filter((w) => text.includes(w)).map((w) => `${f}: ${w}`);
    });
    expect(hits).toEqual([]);
  });
});

describe('UT-562 bridge の onCacheChanged は購読と解除ができる', () => {
  it('2 つ購読して送ると両方、片方を解除すると残りだけが受け、event の sender を渡さない', async () => {
    const { fakeIpcRenderer } = await import('../../main/fake-electron.ts');
    const fake = fakeIpcRenderer();
    const exposed: unknown[] = [];
    vi.resetModules();
    vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (_n: string, v: unknown) => void exposed.push(v) }, ipcRenderer: fake.ipcRenderer }));
    try {
      await import('../../../src/preload/preload.ts');
    } finally {
      vi.doUnmock('electron');
    }
    const bridge = new BridgeService(exposed[0] as SiteVantageBridge);
    const view = { cloud: {}, pano: {}, pins: [] };
    const a: unknown[][] = [];
    const b: unknown[][] = [];
    const offA = bridge.api.onCacheChanged((...args: unknown[]) => void a.push(args));
    bridge.api.onCacheChanged((...args: unknown[]) => void b.push(args));
    fake.emitter.emit('cache:changed', { sender: { secret: true } }, view);
    offA();
    fake.emitter.emit('cache:changed', { sender: { secret: true } }, view);
    // 形の違う値は落とす。
    fake.emitter.emit('cache:changed', {}, { pins: 'x' });
    expect(a).toEqual([[view]]);
    expect(b).toEqual([[view], [view]]);
  });
});
