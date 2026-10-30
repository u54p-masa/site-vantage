// renderer/services/export-session.service.ts(詳細設計 §5.25・§5.26・§4.26。test-unit/app-edit.yml の UT-620・UT-W167)。
import { MessageChannel } from 'node:worker_threads';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { BundleSession, type SessionBridge } from '../../../src/renderer/services/bundle-session.service.ts';
import type { MaskCheckOutputValue, MaskRequests } from '../../../src/renderer/services/edit-ports.ts';
import { ExportSession, type ExportSessionDeps } from '../../../src/renderer/services/export-session.service.ts';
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
const FORM = { method: 'gaussian', strengthDeg: 1, color: 'average' } as const;
const summaryOf = (name: string): BundleSummary => ({
  bundle: { path: `/d/${name}.bundle`, fileName: `${name}.bundle`, size: 10, serial: '1', siteName: '' },
  datasets: [],
  panoramas: [],
  floors: [],
  warnings: [],
});
const tick = () => new Promise((r) => setTimeout(r, 0));

function world(options: { save?: boolean; dirty?: boolean; checked?: MaskCheckOutputValue; start?: 'started' | 'busy' | 'unavailable'; overwrite?: boolean } = {}) {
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
  project.applyProbe({ kind: 'opened', defaultPath: P, path: P, value }, '/d/s.bundle', SOURCE);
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
      log.push('check');
      return options.checked ?? { output: args.output, report: '/d/s_masked.report.json', existing: [] };
    },
  };
  const edit = { readOnly: signal(false) };
  const hits: string[] = [];
  const opened: string[] = [];
  const session = {
    summary: signal<BundleSummary | null>(summaryOf('s')),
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
  return { exportSession, ex, log, edit, hits, opened, project };
}

describe('UT-620 書き出しの状態: 設定を書いて未保存なら保存し、exportStart の結果で分け、started で readOnly を立て、中止の後の done は終わった扱い', () => {
  it('UT-620 1. 未保存なら save → exportStart、保存済みなら save を呼ばず、保存の失敗は exportStart を呼ばない', async () => {
    const a = world({ dirty: true });
    await a.exportSession.submit(FORM, OUT);
    expect(a.log).toEqual(['save', 'check', `start /d/s.bundle ${P} ${OUT} false`]);
    const b = world();
    await b.exportSession.submit(FORM, OUT);
    expect(b.log).toEqual(['check', `start /d/s.bundle ${P} ${OUT} false`]);
    const c = world({ dirty: true, save: false });
    await c.exportSession.submit(FORM, OUT);
    expect(c.log).toEqual(['save']);
    expect(c.exportSession.dialogError()).toEqual({ kind: 'saveFailed' });
  });

  it('UT-620 2. busy・unavailable は理由を出し、上書きを断ればダイアログに戻る。どれも readOnly を立てない', async () => {
    for (const start of ['busy', 'unavailable'] as const) {
      const d = world({ start });
      d.exportSession.openDialog();
      await d.exportSession.submit(FORM, OUT);
      expect(d.exportSession.dialogError()).toEqual({ kind: start });
      expect(d.edit.readOnly()).toBe(false);
      expect(d.exportSession.row()).toBeNull();
    }
    const cancelled = world({ checked: { output: OUT, report: '/d/r.json', existing: ['bundle'] }, overwrite: false });
    await cancelled.exportSession.submit(FORM, OUT);
    expect(cancelled.log).toEqual(['check']);
    expect(cancelled.edit.readOnly()).toBe(false);
  });

  it('UT-620 3〜5. started で書き出し中、done で終わった、中止の後の done は終わった、aborted・failed、書き出した bundle を開く', async () => {
    const a = world({ dirty: true });
    await a.exportSession.submit(FORM, OUT);
    expect([a.exportSession.row()?.state, a.edit.readOnly(), a.hits]).toEqual(['running', true, ['started']]);
    a.ex.emit({ kind: 'progress', phase: 'transform', done: 1, total: 3, entry: 'd0/pano/00000.nvr' });
    expect(a.exportSession.row()).toMatchObject({ state: 'running', progress: { done: 1, total: 3 } });
    a.ex.emit({ kind: 'done', output: OUT, report: '/d/s_masked.report.json', elapsedMs: 1200 });
    expect(a.exportSession.row()).toEqual({ state: 'done', output: OUT, report: '/d/s_masked.report.json', elapsedMs: 1200 });
    expect([a.edit.readOnly(), a.hits]).toEqual([false, ['started', 'finished']]);

    const f = world();
    await f.exportSession.submit(FORM, OUT);
    f.exportSession.abort();
    expect(f.exportSession.row()?.state).toBe('aborting');
    expect(f.ex.calls.map((c) => c.name)).toContain('exportAbort');
    f.ex.emit({ kind: 'done', output: OUT, report: '/d/r.json', elapsedMs: 1 });
    expect(f.exportSession.row()?.state).toBe('done');

    for (const [event, state] of [
      [{ kind: 'aborted' }, 'aborted'],
      [{ kind: 'failed', code: 'TILE_FORMAT', params: {} }, 'failed'],
    ] as const) {
      const g = world();
      await g.exportSession.submit(FORM, OUT);
      g.ex.emit(event);
      expect(g.exportSession.row()?.state).toBe(state);
    }

    await a.exportSession.openExported();
    expect(a.opened).toEqual(['confirm openBundle', `open ${OUT}`]);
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
      const value = m.op === 'open' ? summaryOf('s') : { kind: 'opened', defaultPath: P, path: P, value: v0() };
      channel.port2.postMessage({ t: 'res', id: m.id, ok: true, value });
    });
    const project = new ProjectStore(fakeProjectDeps().deps);
    const session = new BundleSession({ bridge, waitForPort: async () => channel.port1 as unknown as ClientPort, project });
    await session.openPath('/d/s.bundle');
    await tick();
    const ex = fakeExporter();
    const exportSession = new ExportSession({
      exporter: ex.exporter,
      requests: { checkOutput: async (args) => ({ output: args.output, report: '/d/r.json', existing: [] }) },
      project,
      edit: { readOnly: signal(false) },
      hitCount: { exportStarted: () => undefined, exportFinished: () => undefined },
      session,
    });
    await exportSession.submit(FORM, OUT);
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
    await next.exportSession.submit(FORM, OUT);
    next.ex.emit({ kind: 'done', output: OUT, report: '/d/r.json', elapsedMs: 5 });
    await next.exportSession.submit(FORM, OUT);
    expect(next.exportSession.row()).toEqual({ state: 'running', progress: null });
  });
});
