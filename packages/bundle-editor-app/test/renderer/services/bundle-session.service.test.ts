// renderer/services/bundle-session.service.ts(詳細設計 §5.11・§5.17。test-unit/app-renderer.yml の UT-505〜UT-507)。
// 読み取りプロセスは Node の MessageChannel の片側の偽物で、op ごとの応答を試験が決める。
import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { BundleSession, type SessionBridge } from '../../../src/renderer/services/bundle-session.service.ts';
import { ProjectStore } from '../../../src/renderer/services/project-store.service.ts';
import { ReaderClient, type ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { ConfirmResult } from '../../../src/shared/bridge-api.ts';
import type { Op, OpTypes, ProjectState, ToReader } from '../../../src/shared/protocol.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { fakeProjectDeps, type Call } from './fakes.ts';

type Handler = (m: ToReader & { t: 'req' }) => { ok: true; value: unknown } | { ok: false; error: { code: string; params: object } } | 'hold';

function summaryOf(name: string): BundleSummary {
  return { bundle: { path: `/d/${name}.bundle`, fileName: `${name}.bundle`, size: 1, serial: '1', siteName: '', kind: 'bundle' }, datasets: [], panoramas: [], floors: [], warnings: [] };
}

interface World {
  readonly session: BundleSession;
  readonly project: ProjectStore;
  readonly calls: Call[];
  /** commitReader を呼んだ時点のプロジェクトの状態。 */
  readonly kindsAtCommit: string[];
  readonly projectCalls: Call[];
  readonly received: Map<number, ToReader[]>;
  readonly handlers: Map<number, Handler>;
  exit(generation: number): void;
}

function world(options: { confirm?: ConfirmResult; openDialog?: string | null; saveDialog?: string | null } = {}): World {
  const calls: Call[] = [];
  const kindsAtCommit: string[] = [];
  const received = new Map<number, ToReader[]>();
  const handlers = new Map<number, Handler>();
  const ports = new Map<number, ClientPort>();
  let generation = 0;
  let exitListener: ((g: number) => void) | null = null;
  const record = <T>(name: string, value: T) => (...args: unknown[]) => {
    calls.push({ name, args });
    return value;
  };
  const bridge: SessionBridge = {
    openBundleDialog: async () => record('openBundleDialog', options.openDialog === undefined ? '/d/B.bundle' : options.openDialog)(),
    confirmUnsaved: async (kind) => record('confirmUnsaved', options.confirm ?? 'cancel')(kind),
    startReader: async () => {
      generation++;
      calls.push({ name: 'startReader', args: [] });
      const channel = new MessageChannel();
      const g = generation;
      received.set(g, []);
      channel.port2.on('message', (m: ToReader) => {
        received.get(g)!.push(m);
        if (m.t !== 'req') return;
        const handler = handlers.get(g) ?? (() => ({ ok: true, value: null }));
        const r = handler(m);
        if (r !== 'hold') channel.port2.postMessage({ t: 'res', id: m.id, ...r });
      });
      ports.set(g, channel.port1 as unknown as ClientPort);
      return g;
    },
    commitReader: async (g) => {
      kindsAtCommit.push(project.kind());
      return record('commitReader', undefined)(g);
    },
    discardReader: async (g) => record('discardReader', undefined)(g),
    onReaderExited: (l) => {
      exitListener = l;
      return () => undefined;
    },
  };
  const f = fakeProjectDeps({ saveProjectDialog: async () => options.saveDialog ?? null });
  const project = new ProjectStore({ ...f.deps, projectSave: (args) => session.activeClient!.request('projectSave', args, 'current') });
  const session: BundleSession = new BundleSession({ bridge, waitForPort: async (g) => ports.get(g)!, project });
  return { session, project, calls, kindsAtCommit, projectCalls: f.calls, received, handlers, exit: (g) => exitListener?.(g) };
}

const reqs = (w: World, g: number) => (w.received.get(g) ?? []).filter((m) => m.t === 'req') as (ToReader & { t: 'req' })[];
const tick = () => new Promise((r) => setTimeout(r, 10));

/** 世代 1 で A を開き、未保存の印を立てる。 */
async function openA(w: World, dirty: boolean): Promise<void> {
  w.handlers.set(1, (m) => (m.op === 'open' ? { ok: true, value: summaryOf('A') } : m.op === 'projectProbe' ? { ok: true, value: { kind: 'none', defaultPath: '/d/A.mask.json' } } : { ok: true, value: 'saved' }));
  await w.session.openPath('/d/A.bundle');
  await tick();
  if (dirty) w.project.setValue({ ...(w.project.value() as object), export: { strengthDeg: 3 } });
}

describe('UT-505 未保存の確認から入った保存が失敗(別名で保存の取り消しを含む)したら元の操作をやめる', () => {
  it('UT-505 a〜d', async () => {
    const proceeded: string[] = [];
    for (const [label, confirm, saveOk] of [['a', 'save', true], ['b', 'save', false], ['c', 'discard', true], ['d', 'cancel', true]] as const) {
      const w = world({ confirm, openDialog: null, saveDialog: null });
      await openA(w, true);
      if (!saveOk) w.handlers.set(1, (m) => (m.op === 'projectSave' ? { ok: true, value: 'exists' } : { ok: true, value: null }));
      await w.session.openBundle();
      if (w.calls.some((c) => c.name === 'openBundleDialog')) proceeded.push(label);
    }
    expect(proceeded).toEqual(['a', 'c']);
  });
});

describe('UT-506 別の bundle を開くとき、失敗なら新しい世代を捨てて今の bundle を残し、成功なら今の要求を取り消して新しい世代を確定する', () => {
  it('UT-506 a 失敗', async () => {
    const w = world();
    await openA(w, false);
    w.handlers.set(1, () => 'hold');
    const pending = [w.session.client()!.request('markers', { pano: 'x' }, 'markers'), w.session.client()!.request('markers', { pano: 'y' }, 'markers')];
    pending.forEach((p) => p.catch(() => undefined));
    w.handlers.set(2, () => ({ ok: false, error: { code: 'STRUCTURE_MISSING', params: { path: '/d/B.bundle', missing: 'x' } } }));
    const before = w.calls.length;
    expect(await w.session.openPath('/d/B.bundle')).toBe(false);
    const after = w.calls.slice(before);
    expect(after.filter((c) => c.name === 'discardReader').map((c) => c.args[0])).toEqual([2]);
    expect(after.some((c) => c.name === 'commitReader')).toBe(false);
    expect(w.session.summary()!.bundle.fileName).toBe('A.bundle');
    await tick();
    expect((w.received.get(1) ?? []).some((m) => m.t === 'cancel')).toBe(false);
    expect(w.session.notice()).toMatchObject({ kind: 'openFailed', error: { code: 'STRUCTURE_MISSING' } });
  });

  it('UT-506 b 成功', async () => {
    const w = world();
    await openA(w, false);
    w.handlers.set(1, () => 'hold');
    const pending = [w.session.client()!.request('markers', { pano: 'x' }, 'markers'), w.session.client()!.request('markers', { pano: 'y' }, 'markers')];
    pending.forEach((p) => p.catch(() => undefined));
    await tick();
    const pendingIds = reqs(w, 1).slice(-2).map((m) => m.id);
    w.handlers.set(2, (m) => (m.op === 'open' ? { ok: true, value: summaryOf('B') } : { ok: true, value: { kind: 'none', defaultPath: '/d/B.mask.json' } }));
    const before = w.calls.length;
    expect(await w.session.openPath('/d/B.bundle')).toBe(true);
    expect(w.kindsAtCommit.at(-1)).toBe('none');
    await tick();
    const cancels = (w.received.get(1) ?? []).filter((m) => m.t === 'cancel').map((m) => m.id);
    expect(new Set(cancels)).toEqual(new Set(pendingIds));
    const after = w.calls.slice(before);
    expect(after.filter((c) => c.name === 'commitReader').map((c) => c.args[0])).toEqual([2]);
    expect(after.some((c) => c.name === 'discardReader')).toBe(false);
    expect(w.session.summary()!.bundle.fileName).toBe('B.bundle');
    expect(reqs(w, 2).map((m) => m.op)).toEqual(['open', 'projectProbe']);
  });
});

describe('UT-507 読み取りプロセスの異常終了では bundle を閉じ、未保存なら確認して「保存する」のとき新しい世代で projectSave だけ行って捨てる', () => {
  it('UT-507 a〜c', async () => {
    for (const [label, dirty, confirm] of [['a', false, 'save'], ['b', true, 'save'], ['c', true, 'discard']] as const) {
      const w = world({ confirm });
      await openA(w, dirty);
      w.handlers.set(2, () => ({ ok: true, value: 'saved' }));
      const before = w.calls.length;
      w.exit(1);
      await tick();
      await tick();
      expect(w.session.summary()).toBeNull();
      expect(w.session.notice()).toEqual({ kind: 'readerExited' });
      const after = w.calls.slice(before).map((c) => c.name);
      if (label === 'a') expect(after).toEqual([]);
      if (label === 'c') expect(after).toEqual(['confirmUnsaved']);
      if (label === 'b') {
        expect(after).toEqual(['confirmUnsaved', 'startReader', 'discardReader']);
        const r = reqs(w, 2);
        expect(r.map((m) => m.op)).toEqual(['projectSave']);
        expect(r[0]!.args).toMatchObject({ path: '/d/A.mask.json', bundlePath: '/d/A.bundle' });
        expect(w.calls.at(-1)).toEqual({ name: 'discardReader', args: [2] });
      }
    }
  });
});

describe('UT-W133 BundleSession は印が偽なら確かめずに開き、確定の後に届いた古い client の projectProbe と古い世代の異常終了の知らせは捨てる', () => {
  it('UT-W133 a 印が偽ならダイアログで選んだパスを開く', async () => {
    const w = world({ openDialog: '/d/B.bundle' });
    await openA(w, false);
    w.handlers.set(2, (m) => (m.op === 'open' ? { ok: true, value: summaryOf('B') } : { ok: true, value: { kind: 'none', defaultPath: '/d/B.mask.json' } }));
    const before = w.calls.length;
    expect(await w.session.openBundle()).toBe(true);
    expect(w.calls.slice(before).map((c) => c.name)).toEqual(['openBundleDialog', 'startReader', 'commitReader']);
    expect(reqs(w, 2)[0]).toMatchObject({ op: 'open', args: { path: '/d/B.bundle' } });
    expect(w.session.summary()!.bundle.fileName).toBe('B.bundle');
  });

  it('UT-W133 b 古い世代の異常終了の知らせ', async () => {
    const w = world();
    await openA(w, true);
    const before = w.calls.length;
    w.exit(7);
    await tick();
    expect(w.calls.slice(before)).toEqual([]);
    expect([w.session.summary()!.bundle.fileName, w.session.generation(), w.session.notice(), w.project.kind()]).toEqual(['A.bundle', 1, null, 'new']);
  });

  it('UT-W133 c 確定の後に届いた古い client の projectProbe', async () => {
    // 取り消しより先に応答が出ていた場合を作るため、projectProbe の応答を試験が出す client にする(cancelAll・close では拒否しない)。
    const probes: ((state: ProjectState) => void)[] = [];
    class InFlightClient extends ReaderClient {
      override request<O extends Op>(op: O, args: OpTypes[O]['args']): Promise<OpTypes[O]['value']> {
        if (op === 'open') return Promise.resolve(summaryOf((args as { path: string }).path === '/d/A.bundle' ? 'A' : 'B') as OpTypes[O]['value']);
        return new Promise((resolve) => probes.push(resolve as (state: ProjectState) => void));
      }
      override cancelAll(): void {}
      override close(): void {}
    }
    const port: ClientPort = { postMessage: () => undefined, addEventListener: (() => undefined) as ClientPort['addEventListener'], close: () => undefined };
    let g = 0;
    const bridge: SessionBridge = {
      openBundleDialog: async () => null,
      confirmUnsaved: async () => 'cancel',
      startReader: async () => ++g,
      commitReader: async () => undefined,
      discardReader: async () => undefined,
      onReaderExited: () => () => undefined,
    };
    const project = new ProjectStore(fakeProjectDeps().deps);
    const session = new BundleSession({ bridge, waitForPort: async () => port, createClient: (p) => new InFlightClient(p), project });
    await session.openPath('/d/A.bundle');
    await session.openPath('/d/B.bundle');
    expect(probes.length).toBe(2);
    probes[0]!({ kind: 'opened', defaultPath: '/d/A.mask.json', path: '/d/A.mask.json', value: {}, migration: null });
    await tick();
    expect([project.kind(), project.defaultPath]).toEqual(['none', '']);
    probes[1]!({ kind: 'none', defaultPath: '/d/B.mask.json' });
    await tick();
    expect([project.kind(), project.defaultPath]).toEqual(['new', '/d/B.mask.json']);
  });
});
