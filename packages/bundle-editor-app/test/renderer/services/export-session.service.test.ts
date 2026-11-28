// renderer/services/export-session.service.ts(詳細設計 §5.25・§5.26・§4.26・§3.19。test-unit/app-edit.yml の UT-620・UT-W167、app-edit-branches.yml の UT-W179、app-package.yml の UT-702、mask2d-process.yml の UT-1664)。
import { MessageChannel } from 'node:worker_threads';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { BundleSession, type SessionBridge } from '../../../src/renderer/services/bundle-session.service.ts';
import type { MaskCheckOutputValue, MaskRequests } from '../../../src/renderer/services/edit-ports.ts';
import { ExportSession, nodeNoticeText, nodeShortText, type ExportSessionDeps } from '../../../src/renderer/services/export-session.service.ts';
import type { NodeStatus } from '../../../src/shared/bridge-api.ts';
import { ProjectStore } from '../../../src/renderer/services/project-store.service.ts';
import type { ClientPort } from '../../../src/renderer/services/reader-client.service.ts';
import type { ToReader } from '../../../src/shared/protocol.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { v0 } from '../edit/fixtures.ts';
import { fakeExporter } from './edit-fakes.ts';
import { fakeProjectDeps } from './fakes.ts';

const P = '/d/s.mask.json';
const SOURCE = { fileName: 's.bundle', size: 10, serial: '1' };
const OUT = '/d/s_masked.bundle';
const summaryOf = (name: string): BundleSummary => ({
  bundle: { path: `/d/${name}.bundle`, fileName: `${name}.bundle`, size: 10, serial: '1', siteName: '', kind: 'bundle' },
  datasets: [],
  panoramas: [],
  floors: [],
  warnings: [],
});
const tick = () => new Promise((r) => setTimeout(r, 0));

function world(
  options: {
    save?: boolean;
    dirty?: boolean;
    checked?: MaskCheckOutputValue;
    checkError?: { code: string; params: object };
    start?: 'started' | 'busy' | 'unavailable';
    overwrite?: boolean;
  } = {},
) {
  const log: string[] = [];
  const value: ProjectValue = v0();
  const f = fakeProjectDeps({
    projectSave: async () => {
      log.push('save');
      if (options.save === false) throw { code: 'PROJECT_WRITE', params: {} };
      return 'saved';
    },
  });
  const project = new ProjectStore(f.deps);
  project.applyProbe({ kind: 'opened', defaultPath: P, path: P, value, migration: null }, '/d/s.bundle', SOURCE);
  if (options.dirty === true) project.setValue({ ...value, volumes: [] });
  const ex = fakeExporter({
    exportStart: async (args) => {
      log.push(`start ${args.input} ${args.project} ${args.output} ${args.force}`);
      return options.start ?? 'started';
    },
    exportConfirmOverwrite: async () => options.overwrite ?? true,
  });
  const requests: Pick<MaskRequests, 'checkOutput'> = {
    checkOutput: async (args) => {
      log.push(`check ${args.bundle} ${args.project} ${args.output}`);
      if (options.checkError !== undefined) throw options.checkError;
      return options.checked ?? { output: args.output, report: '/d/s_masked.report.json', existing: [] };
    },
  };
  const edit = { readOnly: signal(false) };
  const hits: string[] = [];
  const opened: string[] = [];
  const summary = signal<BundleSummary | null>(summaryOf('s'));
  const session = {
    summary,
    confirmLeave: async (kind: string) => {
      opened.push(`confirm ${kind}`);
      return true;
    },
    openPath: async (path: string) => {
      opened.push(`open ${path}`);
      return true;
    },
  } as unknown as ExportSessionDeps['session'];
  const exportSession = new ExportSession({
    exporter: ex.exporter,
    requests,
    project,
    edit,
    hitCount: { exportStarted: () => hits.push('started'), exportFinished: () => hits.push('finished') },
    session,
  });
  // Node が使えてヘルパーが動いている状態から始める(押せる条件は UT-625)。
  exportSession.node.set({ ok: true });
  exportSession.serviceState.set('ready');
  return { exportSession, ex, log, edit, hits, opened, project, summary };
}

describe('UT-620 書き出しの開始: 未保存なら保存し、maskCheckOutput の結果で分け、既にあるときだけ上書きを訊き、started で書き出し中にする', () => {
  const EXISTING: MaskCheckOutputValue = { output: OUT, report: '/d/s_masked.report.json', existing: ['bundle', 'report'] };

  it('UT-620 1. 未保存なら save → maskCheckOutput → exportStart、保存済みなら save を呼ばず、保存の失敗は検査を呼ばない', async () => {
    const a = world({ dirty: true });
    await a.exportSession.submit(OUT);
    expect(a.log).toEqual(['save', `check /d/s.bundle ${P} ${OUT}`, `start /d/s.bundle ${P} ${OUT} false`]);
    const b = world();
    await b.exportSession.submit(OUT);
    expect(b.log).toEqual([`check /d/s.bundle ${P} ${OUT}`, `start /d/s.bundle ${P} ${OUT} false`]);
    const c = world({ dirty: true, save: false });
    c.exportSession.openDialog();
    await c.exportSession.submit(OUT);
    expect(c.log).toEqual(['save']);
    expect(c.exportSession.dialogError()).toEqual({ kind: 'saveFailed' });
  });

  it('UT-620 2〜4. 上書きの確認は既にあるときだけ、検査の失敗と断ったときと busy・unavailable は書き出し中にしない', async () => {
    const overwriteCalls = (w: ReturnType<typeof world>) => w.ex.calls.filter((c) => c.name === 'exportConfirmOverwrite');
    const e = world({ checked: EXISTING, overwrite: false });
    e.exportSession.openDialog();
    await e.exportSession.submit(OUT);
    expect(overwriteCalls(e).map((c) => c.args[0])).toEqual([{ bundle: OUT, report: '/d/s_masked.report.json' }]);
    expect(e.log.some((l) => l.startsWith('start'))).toBe(false);
    expect(e.exportSession.dialogOpen()).toBe(true);
    const f = world({ checked: EXISTING, overwrite: true });
    await f.exportSession.submit(OUT);
    expect(f.log[f.log.length - 1]).toBe(`start /d/s.bundle ${P} ${OUT} true`);
    const a = world({ dirty: true });
    await a.exportSession.submit(OUT);
    expect(overwriteCalls(a)).toEqual([]);

    const d = world({ checkError: { code: 'OUTPUT_SAME_AS_INPUT', params: { path: '/d/s.bundle' } } });
    d.exportSession.openDialog();
    await d.exportSession.submit(OUT);
    expect(d.exportSession.dialogError()).toEqual({ kind: 'error', error: { code: 'OUTPUT_SAME_AS_INPUT', params: { path: '/d/s.bundle' } } });
    expect(d.exportSession.dialogOpen()).toBe(true);
    expect(d.log.some((l) => l.startsWith('start'))).toBe(false);

    for (const start of ['busy', 'unavailable'] as const) {
      const g = world({ start });
      g.exportSession.openDialog();
      await g.exportSession.submit(OUT);
      expect(g.exportSession.dialogError()).toEqual({ kind: start });
      expect(g.exportSession.row()).toBeNull();
    }
    for (const w of [d, e]) expect(w.edit.readOnly()).toBe(false);

    for (const w of [a, f]) {
      expect([w.exportSession.row()?.state, w.exportSession.dialogOpen(), w.edit.readOnly(), w.hits]).toEqual(['running', false, true, ['started']]);
    }
  });
});

describe('UT-623 検査中にヘルパーが止まる(MASK_SERVICE_EXITED・MASK_SERVICE_UNAVAILABLE)とダイアログを閉じて失敗した(出力なし)にし、書き出しを始めない', () => {
  it('UT-623 1・2', async () => {
    for (const code of ['MASK_SERVICE_EXITED', 'MASK_SERVICE_UNAVAILABLE']) {
      const w = world({ checkError: { code, params: {} } });
      w.exportSession.openDialog();
      await w.exportSession.submit(OUT);
      expect(w.exportSession.dialogOpen()).toBe(false);
      expect(w.exportSession.row()).toEqual({ state: 'failed', error: { code, params: {} } });
      expect(w.ex.calls.map((c) => c.name).filter((n) => n === 'exportStart' || n === 'exportConfirmOverwrite')).toEqual([]);
      expect(w.edit.readOnly()).toBe(false);
    }
    const c = world({ checkError: { code: 'OUTPUT_DIR_NOT_FOUND', params: {} } });
    c.exportSession.openDialog();
    await c.exportSession.submit(OUT);
    expect(c.exportSession.dialogOpen()).toBe(true);
    expect(c.exportSession.dialogError()?.kind).toBe('error');
    expect(c.exportSession.row()).toBeNull();
  });
});

describe('UT-624 書き出しの事象: done で終わった、中止の後の done も終わった、aborted で中止した、failed で失敗した、終わった表示から書き出した bundle を開ける', () => {
  async function running() {
    const w = world();
    await w.exportSession.submit(OUT);
    return w;
  }

  it('UT-624 1〜3', async () => {
    const a = await running();
    a.ex.emit({ kind: 'progress', phase: 'transform', done: 1, total: 3, entry: 'd0/pano/00000.nvr' });
    expect(a.exportSession.row()).toMatchObject({ state: 'running', progress: { done: 1, total: 3 } });
    a.ex.emit({ kind: 'done', output: OUT, report: '/d/s_masked.report.json', elapsedMs: 1200 });
    expect(a.exportSession.row()).toEqual({ state: 'done', output: OUT, report: '/d/s_masked.report.json', elapsedMs: 1200 });
    expect([a.edit.readOnly(), a.hits]).toEqual([false, ['started', 'finished']]);

    const sequences: [string, boolean, Parameters<ReturnType<typeof world>['ex']['emit']>[0], string][] = [
      ['b', true, { kind: 'done', output: OUT, report: '/d/r.json', elapsedMs: 1 }, 'done'],
      ['c', true, { kind: 'aborted' }, 'aborted'],
      ['d', false, { kind: 'failed', code: 'NVR_FORMAT', params: { entry: 'd0/pano/00000.nvr' } }, 'failed'],
      ['e', true, { kind: 'failed', code: 'NVR_FORMAT', params: {} }, 'failed'],
    ];
    for (const [label, abort, event, state] of sequences) {
      const w = await running();
      const states: string[] = [];
      if (abort) {
        w.exportSession.abort();
        states.push(w.exportSession.row()!.state);
        expect(w.ex.calls.filter((c) => c.name === 'exportAbort'), label).toHaveLength(1);
      }
      w.ex.emit(event);
      states.push(w.exportSession.row()!.state);
      expect(states, label).toEqual(abort ? ['aborting', state] : [state]);
      expect(w.edit.readOnly(), label).toBe(false);
      if (label === 'd') expect(w.exportSession.row()).toEqual({ state: 'failed', error: { code: 'NVR_FORMAT', params: { entry: 'd0/pano/00000.nvr' } } });
    }

    await a.exportSession.openExported();
    expect(a.opened).toEqual(['confirm openBundle', `open ${OUT}`]);
  });
});

describe('UT-625 書き出しのボタンは bundle を開いていて、書き出し中でなく、nodeStatus が ok で、ヘルパーが ready のときだけ押せる', () => {
  it('UT-625 1・2', async () => {
    const ready = async () => {
      const w = world();
      await w.exportSession.loadNodeStatus();
      w.exportSession.serviceState.set('ready');
      return w;
    };
    expect((await ready()).exportSession.canExport()).toBe(true);
    const off: [string, (w: ReturnType<typeof world>) => Promise<void> | void][] = [
      ['bundle を閉じた', (w) => w.summary.set(null)],
      ['書き出し中', async (w) => w.exportSession.submit(OUT)],
      ['notFound', (w) => w.exportSession.node.set({ ok: false, reason: 'notFound' })],
      ['tooOld', (w) => w.exportSession.node.set({ ok: false, reason: 'tooOld', version: '20.0.0' })],
      ['unlaunchable', (w) => w.exportSession.node.set({ ok: false, reason: 'unlaunchable', path: '/x/node' })],
      ['starting', (w) => w.exportSession.serviceState.set('starting')],
      ['stopped', (w) => w.exportSession.serviceState.set('stopped')],
      ['unavailable', (w) => w.exportSession.serviceState.set('unavailable')],
    ];
    for (const [label, apply] of off) {
      const w = await ready();
      await apply(w);
      expect(w.exportSession.canExport(), label).toBe(false);
      if (label === 'starting' || label === 'stopped' || label === 'unavailable') {
        w.exportSession.serviceState.set('ready');
        expect(w.exportSession.canExport(), `${label} → ready`).toBe(true);
      }
    }
  });
});

describe('UT-W167 書き出しの行は読み取りプロセスの異常終了と bundle の片付けで消えず、次の書き出しで置き換わる', () => {
  it('UT-W167 1・2', async () => {
    // 読み取りプロセスの偽物(open と projectProbe に答える)と、異常終了を知らせる口。
    let exit: ((g: number) => void) | null = null;
    const bridge: SessionBridge = {
      openBundleDialog: async () => '/d/s.bundle',
      confirmUnsaved: async () => 'discard',
      startReader: async () => 1,
      commitReader: async () => undefined,
      discardReader: async () => undefined,
      onReaderExited: (l) => {
        exit = l;
        return () => undefined;
      },
    };
    const channel = new MessageChannel();
    channel.port2.on('message', (m: ToReader) => {
      if (m.t !== 'req') return;
      const value = m.op === 'open' ? summaryOf('s') : { kind: 'opened', defaultPath: P, path: P, value: v0(), migration: null };
      channel.port2.postMessage({ t: 'res', id: m.id, ok: true, value });
    });
    const project = new ProjectStore(fakeProjectDeps().deps);
    const session = new BundleSession({ bridge, waitForPort: async () => channel.port1 as unknown as ClientPort, project });
    await session.openPath('/d/s.bundle');
    // 開き終えて隣のプロジェクトを当てる(projectProbe の応答)まで待つ。MessageChannel の往復は 1 tick に収まるとは限らない。
    for (let i = 0; i < 1000 && project.path() === null; i++) await tick();
    expect(project.path()).toBe(P);
    const ex = fakeExporter();
    const exportSession = new ExportSession({
      exporter: ex.exporter,
      requests: { checkOutput: async (args) => ({ output: args.output, report: '/d/r.json', existing: [] }) },
      project,
      edit: { readOnly: signal(false) },
      hitCount: { exportStarted: () => undefined, exportFinished: () => undefined },
      session,
    });
    await exportSession.submit(OUT);
    expect(exportSession.row()?.state).toBe('running');
    (exit as unknown as (g: number) => void)(1);
    await tick();
    expect(session.summary()).toBeNull();
    expect(exportSession.row()?.state).toBe('running');
    expect(ex.calls.map((c) => c.name)).not.toContain('exportAbort');
    ex.emit({ kind: 'done', output: OUT, report: '/d/r.json', elapsedMs: 5 });
    expect(exportSession.row()).toMatchObject({ state: 'done', output: OUT });
    channel.port1.close();

    // 終わった表示から次の書き出しを始めると、行は新しい書き出し中に置き換わる。
    const next = world();
    await next.exportSession.submit(OUT);
    next.ex.emit({ kind: 'done', output: OUT, report: '/d/r.json', elapsedMs: 5 });
    await next.exportSession.submit(OUT);
    expect(next.exportSession.row()).toEqual({ state: 'running', progress: null });
  });
});

describe('UT-W179 書き出しの状態の残りの枝: 押せないときの開く、検査中の閉じる、始められない submit、片方だけの上書き、走っていない中止と開く、進捗と警告の事象', () => {
  it('UT-W179 1. 押せないときは開かず、検査中は閉じず、検査の後は閉じて理由を消す', async () => {
    const w = world();
    w.exportSession.serviceState.set('starting');
    w.exportSession.openDialog();
    expect(w.exportSession.dialogOpen()).toBe(false);
    w.exportSession.serviceState.set('ready');
    w.exportSession.openDialog();
    w.exportSession.checking.set(true);
    w.exportSession.closeDialog();
    expect(w.exportSession.dialogOpen()).toBe(true);
    w.exportSession.checking.set(false);
    w.exportSession.dialogError.set({ kind: 'busy' });
    w.exportSession.closeDialog();
    expect([w.exportSession.dialogOpen(), w.exportSession.dialogError()]).toEqual([false, null]);
  });

  it('UT-W179 2. bundle が無い・値が無い・書き出し中の submit は何も呼ばない', async () => {
    const a = world();
    a.summary.set(null);
    await a.exportSession.submit(OUT);
    const b = world();
    b.project.clear();
    await b.exportSession.submit(OUT);
    const c = world();
    await c.exportSession.submit(OUT);
    const n = c.log.length;
    await c.exportSession.submit(OUT);
    expect([a.log, b.log, c.log.length - n]).toEqual([[], [], 0]);
  });

  it('UT-W179 4. 既にあるのが片方だけなら上書きの確認にその片方だけを渡す', async () => {
    for (const [existing, paths] of [
      [['bundle'], { bundle: OUT }],
      [['report'], { report: '/d/r.json' }],
    ] as const) {
      const w = world({ checked: { output: OUT, report: '/d/r.json', existing: [...existing] } });
      await w.exportSession.submit(OUT);
      expect(w.ex.calls.filter((c) => c.name === 'exportConfirmOverwrite').map((c) => c.args[0])).toEqual([paths]);
    }
  });

  it('UT-W179 5. 走っていない中止と終わっていない開くは何もせず、開く前の確かめを断ると開かない', async () => {
    const w = world();
    w.exportSession.abort();
    expect(await w.exportSession.openExported()).toBe(false);
    await w.exportSession.submit(OUT);
    expect(await w.exportSession.openExported()).toBe(false);
    w.ex.emit({ kind: 'done', output: OUT, report: '/d/r.json', elapsedMs: 1 });
    w.exportSession.abort();
    expect(w.ex.calls.filter((c) => c.name === 'exportAbort')).toHaveLength(0);
    expect(w.opened).toEqual([]);
    const opened: string[] = [];
    const deny = new ExportSession({
      exporter: fakeExporter().exporter,
      requests: { checkOutput: async () => ({ output: OUT, report: '/d/r.json', existing: [] }) },
      project: w.project,
      edit: { readOnly: signal(false) },
      hitCount: { exportStarted: () => undefined, exportFinished: () => undefined },
      session: {
        summary: w.summary,
        confirmLeave: async () => false,
        openPath: async (path: string) => (opened.push(path), true),
      } as unknown as ExportSessionDeps['session'],
    });
    deny.row.set({ state: 'done', output: OUT, report: '/d/r.json', elapsedMs: 1 });
    expect([await deny.openExported(), opened]).toEqual([false, []]);
  });

  it('UT-W179 6. 進捗は書き出し中と中止中だけ行に入れ、警告は行を変えない', async () => {
    const progress = { kind: 'progress', phase: 'write', done: 2, total: 3, entry: 'e' } as const;
    const w = world();
    w.ex.emit(progress);
    expect(w.exportSession.row()).toBeNull();
    await w.exportSession.submit(OUT);
    w.exportSession.abort();
    w.ex.emit(progress);
    expect(w.exportSession.row()).toEqual({ state: 'aborting', progress });
    w.ex.emit({ kind: 'warning', code: 'VOLUME_NOT_VISIBLE', params: {} });
    expect([w.exportSession.row()?.state, w.edit.readOnly(), w.hits]).toEqual(['aborting', true, ['started']]);
    w.ex.emit({ kind: 'aborted' });
    w.ex.emit(progress);
    expect(w.exportSession.row()).toEqual({ state: 'aborted' });
  });
});

describe('UT-702 Node の知らせの文言は packaged の有無で選び、状態の欄は nodeBundledUnusable か nodeNotFound、上のバーと道具の列は nodeBundledShort か nodeShort で、tooOld・path の添えはどちらにも続ける', () => {
  it('UT-702 a〜f', () => {
    const record = () => {
      const calls: { key: string; params: Readonly<Record<string, unknown>> | undefined }[] = [];
      return { calls, t: (key: string, params?: Readonly<Record<string, unknown>>) => (calls.push({ key, params }), key) };
    };
    const a: NodeStatus = { ok: false, reason: 'notFound' };
    const c: NodeStatus = { ok: false, reason: 'tooOld', version: 'v20.1.0' };
    const cases: NodeStatus[] = [
      a,
      { ...a, packaged: true },
      c,
      { ...c, packaged: true },
      { ok: false, reason: 'unlaunchable', path: 'C:\\r\\node\\node.exe', packaged: true },
      { ok: true },
    ];
    const notice = cases.map((s) => {
      const r = record();
      const text = nodeNoticeText(s, r.t);
      return { text, keys: r.calls };
    });
    const short = cases.map((s) => {
      const r = record();
      const text = nodeShortText(s, r.t);
      return { text, keys: r.calls };
    });
    // 1. 先頭のキーと短い文言のキー。
    expect(notice.slice(0, 5).map((n) => n.keys[0]?.key)).toEqual(['edit.nodeNotFound', 'edit.nodeBundledUnusable', 'edit.nodeNotFound', 'edit.nodeBundledUnusable', 'edit.nodeBundledUnusable']);
    expect(short.slice(0, 5).map((n) => n.keys.map((k) => k.key))).toEqual([['edit.nodeShort'], ['edit.nodeBundledShort'], ['edit.nodeShort'], ['edit.nodeBundledShort'], ['edit.nodeBundledShort']]);
    // 2. 添え: c・d は nodeTooOld、e は nodePath、a・b は無し。f は何も出さない。
    expect(notice.slice(0, 5).map((n) => n.keys.slice(1))).toEqual([
      [],
      [],
      [{ key: 'edit.nodeTooOld', params: { version: 'v20.1.0' } }],
      [{ key: 'edit.nodeTooOld', params: { version: 'v20.1.0' } }],
      [{ key: 'edit.nodePath', params: { path: 'C:\\r\\node\\node.exe' } }],
    ]);
    expect(notice[3]?.text).toBe('edit.nodeBundledUnusable edit.nodeTooOld');
    expect(notice[0]?.text).toBe('edit.nodeNotFound');
    expect(notice[5]).toEqual({ text: null, keys: [] });
    expect(short[5]).toEqual({ text: null, keys: [] });
  });
});

// ---- 処理の値を訊かない(詳細設計 §5.25。単体試験仕様 test-unit/mask2d-process.yml の UT-1664) ----

describe('UT-1664 submit は出力先だけを受け、export を書かず、保存済みなら未保存にしない', () => {
  it('UT-1664 1. 保存済みの値は同じ参照のままで save を呼ばない', async () => {
    const w = world();
    const before = w.project.value();
    await w.exportSession.submit(OUT);
    expect(w.project.value()).toBe(before);
    expect(w.log.includes('save')).toBe(false);
  });
});

describe('UT-2008 ExportSession.exportKind は submit が書き出しを始めたときの種類で、後に別の入力を開いても変わらない', () => {
  it('UT-2008 差し替えと次の submit', async () => {
    const w = world();
    const of = (kind: 'bundle' | 'nvd'): BundleSummary => ({ ...summaryOf('s'), bundle: { ...summaryOf('s').bundle, kind } });
    w.summary.set(of('nvd'));
    await w.exportSession.submit(OUT);
    expect(w.exportSession.exportKind()).toBe('nvd');
    w.ex.emit({ kind: 'done', output: OUT, report: '/r', elapsedMs: 1 });
    w.summary.set(of('bundle'));
    expect(w.exportSession.exportKind()).toBe('nvd');
    expect(new Set(Object.keys(w.exportSession.row()!))).toEqual(new Set(['state', 'output', 'report', 'elapsedMs']));
    await w.exportSession.submit(OUT);
    expect(w.exportSession.exportKind()).toBe('bundle');
  });
});
