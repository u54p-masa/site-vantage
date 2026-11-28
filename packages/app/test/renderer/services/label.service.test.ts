// label.service.ts・ai-status.service.ts(詳細設計 §15.10.1・§15.10.3、機能設計 §14.5.4・§14.5.5・§14.10)。偽の bridge と CloudView の口で試す。
import { describe, expect, it, vi } from 'vitest';
import type { AiBridge, AiStatus, CloudVersion, LabelRow } from '../../../src/shared/ai-api.ts';
import { encodeLabelPoints, type LabelPoints } from '../../../src/shared/label-codec.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { labelColorRgb } from '../../../src/renderer/ai/label-colors.ts';
import { AiStatusService, type AiStatusBridge } from '../../../src/renderer/services/ai-status.service.ts';
import { LabelService, paintState, sortLabels, type LabelBridge, type LabelViewPort } from '../../../src/renderer/services/label.service.ts';
import type { NodePaint } from '../../../src/renderer/view/cloud-view.ts';
import { IDENTITY_ZIP, flush } from '../ai/ai-run-fakes.ts';

const v = (tag: string): CloudVersion => ({ metadataSha256: tag.repeat(64), hierarchySha256: tag.repeat(64), octreeLength: 1 });
const X = v('x');
const Y = v('y');
const Z = v('z');

const row = (id: string, over: Partial<LabelRow> = {}): LabelRow => ({
  id,
  name: id,
  color: 0,
  createdAt: '2026-11-01T00:00:00.000Z',
  pointCount: 1,
  bounds: { min: [0, 0, 0], max: [1, 1, 1] },
  datasets: { '1': X },
  readable: true,
  reason: null,
  ...over,
});

function harness(rows: LabelRow[], current: Record<string, CloudVersion | null>, points: Record<string, LabelPoints> = {}) {
  const settingsUpdate = vi.fn();
  const api = {
    labelsList: vi.fn<LabelBridge['labelsList']>(() => Promise.resolve(ok(rows))),
    labelsLoad: vi.fn<LabelBridge['labelsLoad']>(async (_h, id) => ok(await encodeLabelPoints(points[id] ?? [], IDENTITY_ZIP))),
    labelsRename: vi.fn<LabelBridge['labelsRename']>(() => Promise.resolve(ok(undefined))),
    labelsDelete: vi.fn<LabelBridge['labelsDelete']>(() => Promise.resolve(ok(undefined))),
    aiCloudVersion: vi.fn<LabelBridge['aiCloudVersion']>(() => Promise.resolve(ok(current))),
    settingsUpdate,
  };
  const service = new LabelService({ bridge: api, zip: IDENTITY_ZIP });
  let paint: NodePaint | null = null;
  const view: LabelViewPort = { setPaint: vi.fn((p: NodePaint | null) => (paint = p)), repaint: vi.fn() };
  service.attachView(view);
  return { service, api, view, paint: (d: number, name: string, colors: Uint8Array) => paint!(d, name, null, colors), settingsUpdate };
}

const node = (dataset: number, indices: number[]): LabelPoints[number] => ({ dataset, nodes: [{ name: 'r', indices: Uint32Array.from(indices) }] });

describe('UT-1789 版の合わないデータセットと確かめられないデータセットの分は塗らない', () => {
  it('datasets 1 → X・2 → Y・3 → null、今の版 1 → X・2 → Z・3 → X ならデータセット 1 だけを塗り、行に一部が変わった旨の印', async () => {
    const label = row('A', { color: 2, pointCount: 3, datasets: { '1': X, '2': Y, '3': null } });
    const h = harness([label], { '1': X, '2': Z, '3': X }, { A: [node(1, [0]), node(2, [0]), node(3, [0])] });
    await h.service.siteChanged(9);
    const colors = Uint8Array.from([7, 7, 7]);
    expect([...h.paint(1, 'r', colors)]).toEqual([...labelColorRgb(2)]);
    expect(h.paint(2, 'r', colors)).toBe(colors);
    expect(h.paint(3, 'r', colors)).toBe(colors);
    expect(h.service.items()[0]!.state).toBe('partial');
    expect(h.view.repaint).toHaveBeenCalled();
  });

  it('全部の分の版が合わなければ stale で点の指しを読まない', async () => {
    const h = harness([row('A', { datasets: { '1': X } })], { '1': Z });
    await h.service.siteChanged(9);
    expect(h.service.items()[0]!.state).toBe('stale');
    expect(h.api.labelsLoad).not.toHaveBeenCalled();
  });
});

describe('UT-1796 label.service の一覧は新しい順で、表示の入切を保存しない', () => {
  it('並びが新しい順。1 件の表示を切ってサイトを開き直すと全部が表示で、settings:update を呼ばない', async () => {
    const rows = [row('old', { createdAt: '2026-10-01T00:00:00.000Z' }), row('new', { createdAt: '2026-11-02T00:00:00.000Z' }), row('mid', { createdAt: '2026-10-15T00:00:00.000Z' })];
    const h = harness(rows, { '1': X }, { old: [node(1, [0])], new: [node(1, [0])], mid: [node(1, [0])] });
    await h.service.siteChanged(9);
    expect(h.service.items().map((i) => i.row.id)).toEqual(['new', 'mid', 'old']);
    h.service.setVisible('mid', false);
    expect(h.service.items().find((i) => i.row.id === 'mid')!.visible).toBe(false);
    await h.service.siteChanged(null);
    expect(h.service.items()).toEqual([]);
    await h.service.siteChanged(9);
    expect(h.service.items().every((i) => i.visible)).toBe(true);
    expect(h.settingsUpdate).not.toHaveBeenCalled();
  });

  it('ai-status.service の signal は ai:changed の 2 回目の値', () => {
    let fire!: (s: AiStatus) => void;
    const bridge: AiStatusBridge = {
      aiStatus: vi.fn(),
      aiInstall: vi.fn(),
      aiInstallConsent: vi.fn(),
      aiInstallCancel: vi.fn(),
      aiTokenSet: vi.fn(),
      aiTokenClear: vi.fn(),
      aiOpenGuide: vi.fn(),
      aiOpenInstallLog: vi.fn(),
      onAiChanged: (l) => {
        fire = l;
        return () => undefined;
      },
      onAiInstallProgress: () => () => undefined,
    };
    const s = new AiStatusService(bridge);
    const status = (judgement: AiStatus['judgement']): AiStatus => ({ provider: 'local', installed: true, version: '1.0.0', judgement, reasons: [], modes: ['word'], tiers: [1], autoTier: 1, tier: 1, tierFallback: [], process: { state: 'idle' }, form: 'native', precision: 'fp16', gpu: null, models: [], tokenSaved: false, job: null, notices: [], running: null, plates: { usable: false, reasons: [], ocr: { installed: false, version: null } }, mesh: { variant: 'gpu', meshing: { usable: true }, holes: { usable: true }, mask: { usable: true }, pointing: { usable: true }, reasons: [], notices: [] }, bim: { usable: true, reasons: [], objects: { available: true, reasons: [] } }, bundledVersion: null });
    expect(s.status()).toBeNull();
    fire(status('probing'));
    fire(status('usable'));
    expect(s.status()?.judgement).toBe('usable');
  });
});

describe('UT-W968 label.service・ai-status.service の分岐', () => {
  it('一覧の読み込みの失敗は listError、開いていなければ何もしない', async () => {
    const h = harness([], {});
    h.api.labelsList.mockResolvedValueOnce(err('storage'));
    await h.service.siteChanged(9);
    expect(h.service.listError()).toBe('storage');
    await h.service.siteChanged(null);
    await h.service.reload();
    expect(h.api.labelsList).toHaveBeenCalledTimes(1);
    expect(await h.service.rename('x', 'y')).toBe('aborted');
    expect(await h.service.remove('x')).toBe('aborted');
  });

  it('点の指しを読めない・復号できない行は塗らず、読めない記録は unreadable', async () => {
    const rows = [row('A'), row('B'), row('C', { readable: false, reason: 'schema', datasets: {} })];
    const h = harness(rows, { '1': X });
    h.api.labelsLoad.mockImplementation(async (_h, id) => (id === 'A' ? err('storage') : ok(new Uint8Array([1, 2, 3]))));
    await h.service.siteChanged(9);
    const states = Object.fromEntries(h.service.items().map((i) => [i.row.id, i.state]));
    expect(states).toEqual({ A: 'loading', B: 'loading', C: 'unreadable' });
    const colors = new Uint8Array(3);
    expect(h.paint(1, 'r', colors)).toBe(colors);
  });

  it('名前の変更は空・65 字・同じ名前を拒み、通れば読み直す。削除の失敗は種別を返す', async () => {
    const h = harness([row('A'), row('B')], { '1': X }, { A: [node(1, [0])], B: [node(1, [1])] });
    await h.service.siteChanged(9);
    expect(await h.service.rename('A', '  ')).toBe('empty');
    expect(await h.service.rename('A', 'x'.repeat(65))).toBe('tooLong');
    expect(await h.service.rename('A', ' B ')).toBe('duplicate');
    expect(await h.service.rename('A', ' C ')).toBeNull();
    expect(h.api.labelsRename).toHaveBeenCalledWith(9, 'A', 'C');
    h.api.labelsRename.mockResolvedValueOnce(err('duplicate'));
    expect(await h.service.rename('A', 'D')).toBe('duplicate');
    h.api.labelsDelete.mockResolvedValueOnce(err('storage'));
    expect(await h.service.remove('A')).toBe('storage');
    expect(await h.service.remove('A')).toBeNull();
    expect(h.service.idByName(' B ')).toBe('B');
    expect(h.service.idByName('none')).toBeNull();
    expect(h.service.usedColors()).toEqual([0, 0]);
  });

  it('同じノードの 2 つのラベルは一覧の上を先に塗り、外したビューには受け手を外す', async () => {
    const h = harness([row('top', { color: 1, createdAt: '2026-11-02T00:00:00.000Z' }), row('low', { color: 4, pointCount: 2 })], { '1': X }, { top: [node(1, [0])], low: [node(1, [0, 1])] });
    await h.service.siteChanged(9);
    const out = h.paint(1, 'r', new Uint8Array(6));
    expect([...out.slice(0, 3)]).toEqual([...labelColorRgb(1)]);
    expect([...out.slice(3)]).toEqual([...labelColorRgb(4)]);
    h.service.setVisible('top', false);
    h.service.setVisible('top', true);
    h.service.detachView();
    expect(h.view.setPaint).toHaveBeenLastCalledWith(null);
  });

  it('版を求められなければ全部を確かめられないとし、古いサイトの応答は捨てる', async () => {
    const h = harness([row('A')], {});
    h.api.aiCloudVersion.mockResolvedValueOnce(err('network'));
    await h.service.siteChanged(9);
    expect(h.service.items()[0]!.state).toBe('stale');
    let release!: () => void;
    h.api.labelsList.mockImplementationOnce(() => new Promise((r) => (release = () => r(ok([row('Z')])))));
    const pending = h.service.siteChanged(10);
    void h.service.siteChanged(null);
    release();
    await pending;
    await flush();
    expect(h.service.items()).toEqual([]);
  });

  it('並びと状態の純関数', () => {
    expect(sortLabels([row('b'), row('a')]).map((r) => r.id)).toEqual(['a', 'b']);
    expect(paintState(row('A', { datasets: {} }), {}, true)).toBe('stale');
    expect(paintState(row('A'), { '1': X }, true)).toBe('ok');
  });

  it('ai-status.service の操作は失敗を actionError に置き、ファイルの選択の取りやめは出さない', async () => {
    const bridge: AiStatusBridge = {
      aiStatus: vi.fn(() => Promise.resolve(ok({ provider: 'local' } as AiStatus))),
      aiInstall: vi.fn<AiBridge['aiInstall']>().mockResolvedValueOnce(err('aborted')).mockResolvedValueOnce(err('inference', { reason: 'packageHash' })),
      aiInstallConsent: vi.fn(() => Promise.resolve(ok(undefined))),
      aiInstallCancel: vi.fn(() => Promise.resolve(ok(undefined))),
      aiTokenSet: vi.fn<AiBridge['aiTokenSet']>().mockResolvedValueOnce(err('invalidArgument')),
      aiTokenClear: vi.fn(() => Promise.resolve(ok(undefined))),
      aiOpenGuide: vi.fn(() => Promise.resolve(ok({ opened: 'file' as const }))),
      aiOpenInstallLog: vi.fn(() => Promise.resolve(ok(undefined))),
      onAiChanged: () => () => undefined,
      onAiInstallProgress: (l) => {
        l({ stage: 'fetch', done: 1, total: 2 });
        return () => undefined;
      },
    };
    const s = new AiStatusService(bridge);
    expect(s.installProgress()?.stage).toBe('fetch');
    await s.load();
    expect(s.status()?.provider).toBe('local');
    await s.install('install');
    expect(s.actionError()).toBeNull();
    await s.install('remove');
    expect(s.actionError()).toMatchObject({ kind: 'inference', reason: 'packageHash' });
    expect(await s.setToken('bad')).toBe('invalidArgument');
    await s.consent(['m'], true);
    await s.cancelInstall();
    await s.clearToken();
    expect(s.actionError()).toBeNull();
    s.openDialog();
    expect(s.dialogOpen()).toBe(true);
    s.closeDialog();
    expect(s.dialogOpen()).toBe(false);
  });
});
