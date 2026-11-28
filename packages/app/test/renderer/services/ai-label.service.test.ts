// ai-label.service.ts(詳細設計 §15.10.1・§15.10.2・§15.10.4、機能設計 §14.5.3・§14.5.6)。AiRun は本物を偽の bridge・worker・読み取りで回す。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computed, signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { AiPanorama, AiStatus, LabelRow } from '../../../src/shared/ai-api.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { AiRun } from '../../../src/renderer/ai/ai-run.ts';
import { AiLabelService, isPrintableAscii, sectionKind, type AiLabelServiceDeps, type AiSectionState } from '../../../src/renderer/services/ai-label.service.ts';
import type { LabelItem } from '../../../src/renderer/services/label.service.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { flush, runHarness, source } from '../ai/ai-run-fakes.ts';

const STATUS: AiStatus = {
  provider: 'local',
  installed: true,
  version: '1.0.0',
  judgement: 'usable',
  reasons: [],
  modes: ['word', 'sentence'],
  tiers: [1, 2],
  autoTier: 2,
  tier: 2,
  tierFallback: [],
  process: { state: 'idle' },
  form: 'native',
  precision: 'fp16',
  gpu: { name: 'RTX 2060', totalMiB: 6144, freeMiB: 5000 },
  models: [{ id: 'facebook/sam3.1', licenseName: 'SAM' }],
  tokenSaved: false,
  job: null, notices: [],
  running: null, plates: { usable: false, reasons: [], ocr: { installed: false, version: null } }, mesh: { variant: 'gpu', meshing: { usable: true }, holes: { usable: true }, mask: { usable: true }, pointing: { usable: true }, reasons: [], notices: [] }, bim: { usable: true, reasons: [], objects: { available: true, reasons: [] } }, bundledVersion: null,
};

const pano = (imageId: number, datasetId: number, hidden = false): AiPanorama => ({ imageId, datasetId, position: [4, 4, 4], hidden });

function harness(options: { status?: AiStatus | null; labels?: readonly LabelRow[]; panoramas?: readonly AiPanorama[] } = {}) {
  const run = runHarness();
  const status = signal<AiStatus | null>(options.status === undefined ? STATUS : options.status);
  const settings = signal<AppSettings>(DEFAULT_SETTINGS);
  const patch = vi.fn(async (p: SettingsPatch) => {
    settings.set(mergeSettings(settings(), p));
    return true;
  });
  const items = signal<LabelItem[]>((options.labels ?? []).map((row) => ({ row, visible: true, state: 'ok' })));
  const handle = signal<number | null>(9);
  const datasets = signal([{ id: 1, visible: true }, { id: 2, visible: true }]);
  const aiPanoramas = vi.fn<AiLabelServiceDeps['bridge']['aiPanoramas']>(() => Promise.resolve(ok([...(options.panoramas ?? [pano(11, 1), pano(12, 1)])])));
  const reload = vi.fn(() => Promise.resolve());
  const confirmReplace = vi.fn(() => Promise.resolve(true));
  const created: AiRun[] = [];
  const deps: AiLabelServiceDeps = {
    bridge: { aiPanoramas },
    status: () => status(),
    settings: { settings, patch },
    labels: {
      items,
      usedColors: computed(() => items().map((i) => i.row.color)),
      idByName: (name: string) => items().find((i) => i.row.name === name.trim())?.row.id ?? null,
      reload,
    },
    site: { handle: () => handle(), datasets: () => datasets(), volumeSources: () => [source(1)] },
    createRun: (input, changed) => {
      const r = new AiRun({ ...run.deps, changed }, input);
      created.push(r);
      return r;
    },
    confirmReplace,
  };
  const service = new AiLabelService(deps);
  /** 実行を押せる形にする(サイト 9 を開いて語を入れ、2 枚を選ぶ)。 */
  const ready = async (): Promise<void> => {
    await service.siteChanged(9);
    service.setPrompt('fire extinguisher');
    service.toggle(11);
    service.toggle(12);
  };
  return { service, run, status, settings, patch, items, handle, datasets, aiPanoramas, reload, confirmReplace, created, ready };
}

const cols = (s: AiSectionState) => ({ kind: s.kind, run: s.run, editable: s.editable, cancel: s.cancel, list: s.list });

describe('UT-1795 節の状態は状態表どおり', () => {
  const label: LabelRow = { id: 'L', name: 'x', color: 0, createdAt: '2026-11-01T00:00:00.000Z', pointCount: 1, bounds: null, datasets: {}, readable: true, reason: null };

  it('未導入・ラベルなしは出さない、未導入・ラベルありは一覧だけ', () => {
    expect(cols(harness({ status: { ...STATUS, judgement: 'notInstalled', installed: false } }).service.section())).toEqual({ kind: 'hidden', run: 'none', editable: false, cancel: false, list: 'none' });
    expect(cols(harness({ status: { ...STATUS, judgement: 'notInstalled', installed: false }, labels: [label] }).service.section())).toEqual({ kind: 'listOnly', run: 'none', editable: false, cancel: false, list: 'full' });
  });

  it('調べ中は実行を押せず変えられる、使えないは実行も指示も出さない', () => {
    expect(cols(harness({ status: { ...STATUS, judgement: 'probing' } }).service.section())).toEqual({ kind: 'probing', run: 'disabled', editable: true, cancel: false, list: 'full' });
    expect(cols(harness({ status: { ...STATUS, judgement: 'unusable', reasons: ['noGpu'] } }).service.section())).toEqual({ kind: 'unusable', run: 'none', editable: false, cancel: false, list: 'full' });
  });

  it.each(['stopped', 'idle', 'failed'] as const)('使える(%s)はサイト・指示・名前・対象がそろえば押せ、1 つでも空なら押せない', async (state) => {
    const h = harness({ status: { ...STATUS, process: { state } } });
    await h.ready();
    expect(cols(h.service.section())).toEqual({ kind: 'usable', run: 'enabled', editable: true, cancel: false, list: 'full' });
    h.handle.set(null);
    expect(h.service.section().run).toBe('disabled');
    expect(h.service.runBlock()).toBe('noSite');
    h.handle.set(9);
    h.service.setPrompt('');
    expect(h.service.runBlock()).toBe('noPrompt');
    h.service.setPrompt('fire');
    h.service.setName(' ');
    expect(h.service.runBlock()).toBe('noName');
    h.service.setName('fire');
    h.service.clearSelection();
    expect(h.service.runBlock()).toBe('noTarget');
    expect(h.service.section().run).toBe('disabled');
  });

  it('準備・実行中・保存中は変えられず、取り消しは準備と実行中だけ。一覧は表示の入切だけ', async () => {
    const h = harness();
    await h.ready();
    let releasePrepare!: () => void;
    h.run.state.prepare = () => new Promise((r) => (releasePrepare = () => r(ok({ samPrompt: 'fire extinguisher' }))));
    h.run.state.segment = () => 'hold';
    const running = h.service.run();
    await flush();
    expect(cols(h.service.section())).toEqual({ kind: 'preparing', run: 'none', editable: false, cancel: true, list: 'toggleOnly' });
    releasePrepare();
    await flush();
    expect(cols(h.service.section())).toEqual({ kind: 'running', run: 'none', editable: false, cancel: true, list: 'toggleOnly' });
    // 変えられない間は入力を受けない。
    h.service.setPrompt('other');
    expect(h.service.prompt()).toBe('fire extinguisher');
    let releaseSave!: () => void;
    h.run.state.save = () => new Promise((r) => (releaseSave = () => r(ok({ id: 'L1' }))));
    h.run.segments.forEach((s) => s.done.resolve(ok({ union: new Uint8Array(1024 * 1024), edge: new Uint8Array(1024 * 1024), objects: 1, pose: { position: [4, 4, 4], quaternion: [1, 0, 0, 0] } })));
    await flush(40);
    h.run.segments.forEach((s) => s.done.resolve(ok({ union: new Uint8Array(1024 * 1024), edge: new Uint8Array(1024 * 1024), objects: 1, pose: { position: [4, 4, 4], quaternion: [1, 0, 0, 0] } })));
    await flush(80);
    expect(cols(h.service.section())).toEqual({ kind: 'saving', run: 'none', editable: false, cancel: false, list: 'toggleOnly' });
    releaseSave();
    await running;
    expect(h.service.section().kind).toBe('usable');
    expect(h.service.outcome()?.kind).toBe('saved');
    expect(h.reload).toHaveBeenCalled();
  });

  it('全部を飛ばした・見つからなかったは結果の行を出して押せる', async () => {
    const h = harness();
    await h.ready();
    h.run.state.segment = () => err('skipped', { reason: 'panoCorrupt' });
    await h.service.run();
    expect(h.service.outcome()).toMatchObject({ kind: 'allSkipped', skipped: { panoCorrupt: 2 } });
    expect(cols(h.service.section())).toEqual({ kind: 'usable', run: 'enabled', editable: true, cancel: false, list: 'full' });
  });

  it('保存の失敗はどちらかを選ぶまで押せず変えられない。保存し直す・捨てるで戻る', async () => {
    const h = harness();
    await h.ready();
    let n = 0;
    h.run.state.save = () => Promise.resolve(n++ === 0 ? err('storage') : ok({ id: 'L1' }));
    await h.service.run();
    expect(cols(h.service.section())).toEqual({ kind: 'saveFailed', run: 'disabled', editable: false, cancel: false, list: 'full' });
    await h.service.retrySave();
    expect(h.service.section().kind).toBe('usable');
    expect(h.service.outcome()?.kind).toBe('saved');
    h.run.state.save = () => Promise.resolve(err('storage'));
    await h.service.run();
    expect(h.service.section().kind).toBe('saveFailed');
    h.service.discardResult();
    expect(h.service.section().kind).toBe('usable');
    expect(h.service.outcome()).toBeNull();
  });

  it('導入・更新・戻し中は押せず変えられる', () => {
    for (const op of ['install', 'update', 'rollback'] as const) {
      expect(cols(harness({ status: { ...STATUS, job: { op, stage: 'fetch' } } }).service.section())).toEqual({ kind: 'updating', run: 'disabled', editable: true, cancel: false, list: 'full' });
    }
  });

  it('プレートの読み取りの実行中(running が plate)は、そろっていても押せず変えられ、状態の行に理由を出す', async () => {
    const h = harness({ status: { ...STATUS, running: 'plate' } });
    await h.ready();
    expect(h.service.runBlock()).toBeNull();
    expect(cols(h.service.section())).toEqual({ kind: 'plateRunning', run: 'disabled', editable: true, cancel: false, list: 'full' });
    await h.service.run();
    expect(h.run.bridge.aiPrepare).not.toHaveBeenCalled();
    // 状態の行の文言(実行を押せない理由)は辞書にある。
    const src = readFileSync(join(process.cwd(), 'src/renderer/app/ai-label-section.ts'), 'utf8');
    expect(src).toContain("@case ('plateRunning')");
    expect(src).toContain("i18n.t('aiLabel.plateRunning')");
    const ja = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/ja.json'), 'utf8')) as { aiLabel: Record<string, unknown> };
    expect(ja.aiLabel['plateRunning']).toBeTypeOf('string');
    // 錠を返せば使えるに戻る。
    expect(sectionKind({ ...STATUS, running: null }, null, false)).toBe('usable');
    expect(sectionKind({ ...STATUS, running: 'label' }, null, false)).toBe('usable');
  });
});

describe('UT-1784 サイトの世代が変わる・ログアウト・更新の拒否で実行を取り消す', () => {
  it.each([
    ['a 別のサイトを開く', (h: ReturnType<typeof harness>) => void h.service.siteChanged(10)],
    ['b auth:changed で未ログイン', (h: ReturnType<typeof harness>) => h.service.authChanged({ state: 'loggedOut' })],
    ['c auth:changed で更新の拒否', (h: ReturnType<typeof harness>) => h.service.authChanged({ state: 'loggedOut', reason: 'refreshRejected' })],
  ])('%s', async (_name, act) => {
    const h = harness();
    await h.ready();
    h.run.state.segment = () => 'hold';
    const running = h.service.run();
    await flush(20);
    expect(h.service.section().kind).toBe('running');
    act(h);
    await running;
    expect(h.run.aiCancel).toHaveBeenCalledTimes(1);
    expect(h.run.labelsSave).not.toHaveBeenCalled();
    expect(h.service.outcome()).toBeNull();
    expect(h.service.runState()).toBeNull();
    // 取り消しは 1 回だけ。
    h.service.authChanged({ state: 'loggedOut' });
    expect(h.run.aiCancel).toHaveBeenCalledTimes(1);
  });

  it('保存の最中に別のサイトを開くと、古い世代の結果を出さない', async () => {
    const h = harness();
    await h.ready();
    let releaseSave!: () => void;
    h.run.state.save = () => new Promise((r) => (releaseSave = () => r(ok({ id: 'L1' }))));
    const running = h.service.run();
    await flush(120);
    expect(h.service.section().kind).toBe('saving');
    void h.service.siteChanged(10);
    releaseSave();
    await running;
    expect(h.service.outcome()).toBeNull();
    expect(h.reload).not.toHaveBeenCalled();
  });

  it('保存の失敗の後でサイトを閉じると結果を捨て、保存し直すを出さない(UT-1787)', async () => {
    const h = harness();
    await h.ready();
    h.run.state.save = () => Promise.resolve(err('storage'));
    await h.service.run();
    expect(h.service.section().kind).toBe('saveFailed');
    await h.service.siteChanged(null);
    expect(h.service.outcome()).toBeNull();
    expect(h.service.section().kind).toBe('usable');
    await h.service.retrySave();
    expect(h.run.labelsSave).toHaveBeenCalledTimes(1);
  });

  it('取り消しは ai:cancel の戻りがそろってから使えるへ戻す(UT-1783)', async () => {
    const h = harness();
    await h.ready();
    h.run.state.segment = () => 'hold';
    let resolveCancel!: () => void;
    h.run.state.cancelResult = () => new Promise((r) => (resolveCancel = () => r(ok(undefined))));
    const running = h.service.run();
    await flush(20);
    const cancelled = h.service.cancel();
    await flush();
    expect(h.service.section().kind).toBe('running');
    resolveCancel();
    await cancelled;
    await running;
    expect(h.service.section().kind).toBe('usable');
    expect(h.service.outcome()).toBeNull();
  });
});

describe('UT-1794 印は表示中のデータセットの非表示でないパノラマで、外れたものを選びから外す', () => {
  it('データセット 1・2 のパノラマ(2 の 1 枚は hidden)を選び、2 の表示を切ると印も選びも 1 の分だけになる', async () => {
    const h = harness({ panoramas: [pano(11, 1), pano(12, 1), pano(21, 2), pano(22, 2, true)] });
    await h.service.siteChanged(9);
    expect(h.service.markers().map((m) => m.imageId)).toEqual([11, 12, 21]);
    for (const id of [11, 21, 22]) h.service.toggle(id);
    expect([...h.service.selected()]).toEqual([11, 21]);
    h.datasets.set([{ id: 1, visible: true }, { id: 2, visible: false }]);
    h.service.syncDatasets();
    expect(h.service.markers().map((m) => m.imageId)).toEqual([11, 12]);
    expect([...h.service.selected()]).toEqual([11]);
    // 表示に戻しても選びは戻さない。
    h.datasets.set([{ id: 1, visible: true }, { id: 2, visible: true }]);
    h.service.syncDatasets();
    expect([...h.service.selected()]).toEqual([11]);
    expect(h.service.markerItems().map((m) => [m.imageId, m.state])).toEqual([[11, 'selected'], [12, 'normal'], [21, 'normal']]);
  });
});

describe('UT-W968 サービスの状態の算出の分岐', () => {
  it('ai:changed の前(null)は節を出さない', () => {
    expect(harness({ status: null }).service.section().kind).toBe('hidden');
    expect(sectionKind(null, null, true)).toBe('listOnly');
    expect(sectionKind({ ...STATUS, job: { op: 'remove', stage: 'cleanup' } }, null, false)).toBe('usable');
  });

  it('名前を手で直した後は指示に追従しない', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    h.service.setPrompt('fire');
    expect(h.service.name()).toBe('fire');
    h.service.setPrompt('x'.repeat(70));
    expect(h.service.name()).toBe('x'.repeat(64));
    h.service.setName('mine');
    h.service.setPrompt('valve');
    expect(h.service.name()).toBe('mine');
  });

  it('英字以外の語は文の指示を使えなければ始めない。方式は使えるものだけ', async () => {
    const h = harness({ status: { ...STATUS, modes: ['word'], reasons: ['noTier'] } });
    await h.ready();
    h.service.setPrompt('消火器');
    expect(isPrintableAscii('消火器')).toBe(false);
    expect(h.service.runBlock()).toBe('needEnglish');
    h.service.setMethod('sentence');
    expect(h.patch).not.toHaveBeenCalled();
    h.service.setPrompt('x'.repeat(65));
    expect(h.service.runBlock()).toBe('tooLong');
  });

  it('条件は範囲の外を受けず、範囲の中は設定へ保存する。全パノラマは印の全部を対象にする', async () => {
    const h = harness();
    await h.ready();
    expect(h.service.setConditions({ radius: 4 })).toBe(false);
    expect(h.service.setConditions({ ratio: 0.15 })).toBe(false);
    expect(h.service.setConditions({ threshold: 0.12 })).toBe(false);
    expect(h.service.setConditions({ tier: 0 })).toBe(false);
    expect(h.patch).not.toHaveBeenCalled();
    expect(h.service.setConditions({ radius: 20, tier: 1 })).toBe(true);
    expect(h.service.conditions()).toMatchObject({ radius: 20, tier: 1 });
    h.service.setMethod('sentence');
    expect(h.service.method()).toBe('sentence');
    h.service.setTargetMode('all');
    expect(h.service.targets().map((t) => t.imageId)).toEqual([11, 12]);
    // 全パノラマのときは印を押しても選びを変えない。
    h.service.toggle(11);
    expect(h.service.selected().has(11)).toBe(true);
  });

  it('同じ名前のラベルがあれば確かめ、やめれば始めない。置き換えるなら元の色を使う', async () => {
    const label: LabelRow = { id: 'L7', name: 'fire extinguisher', color: 5, createdAt: '2026-11-01T00:00:00.000Z', pointCount: 1, bounds: null, datasets: {}, readable: true, reason: null };
    const h = harness({ labels: [label] });
    await h.ready();
    h.confirmReplace.mockResolvedValueOnce(false);
    await h.service.run();
    expect(h.created.length).toBe(0);
    await h.service.run();
    expect(h.run.labelsSave.mock.calls[0]![0]).toMatchObject({ replaceId: 'L7', record: { color: 5 } });
  });

  it('パノラマの一覧を読めない・古いサイトの一覧は捨てる。試験の口は前の実行の値を返す', async () => {
    const h = harness();
    expect(h.service.probe()).toBeNull();
    h.aiPanoramas.mockResolvedValueOnce(err('network'));
    await h.service.siteChanged(9);
    expect(h.service.panoramas()).toEqual([]);
    let release!: () => void;
    h.aiPanoramas.mockImplementationOnce(() => new Promise((r) => (release = () => r(ok([pano(99, 1)])))));
    const pending = h.service.siteChanged(9);
    void h.service.siteChanged(null);
    release();
    await pending;
    expect(h.service.panoramas()).toEqual([]);
    await h.ready();
    await h.service.run();
    expect(h.service.probe()).toMatchObject({ state: 'saved', pointCount: 2, pointsSha256: 'a'.repeat(64) });
    // 実行が無い・取り消せない状態の取り消しと保存し直しは何もしない。
    await h.service.cancel();
    await h.service.retrySave();
    h.service.discardResult();
  });
});
