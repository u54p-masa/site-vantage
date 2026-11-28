// plate.service.ts(詳細設計 §16.11.1・§16.12、機能設計 §15.11.8)。PlateRun は本物を偽の bridge・worker・読み取りで回す。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { AiPanorama, AiStatus } from '../../../src/shared/ai-api.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import type { GroupDef } from '../../../src/shared/plate-group.ts';
import { err } from '../../../src/shared/result.ts';
import { PlateRun } from '../../../src/renderer/plates/plate-run.ts';
import { PlateService, plateSectionKind, type PlateSectionState, type PlateServiceDeps } from '../../../src/renderer/services/plate.service.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { flush, plateHarness, snapshot } from '../plates/plate-run-fakes.ts';
import { source } from '../ai/ai-run-fakes.ts';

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
  job: null,
  notices: [],
  running: null,
  plates: { usable: true, reasons: [], ocr: { installed: true, version: '3.0' } },
  mesh: { variant: 'gpu', meshing: { usable: true }, holes: { usable: true }, mask: { usable: true }, pointing: { usable: true }, reasons: [], notices: [] }, bim: { usable: true, reasons: [], objects: { available: true, reasons: [] } }, bundledVersion: null,
};

const pano = (imageId: number): AiPanorama => ({ imageId, datasetId: 1, position: [4, 4, 4], hidden: false });
const group = (id: string, enabled = true): GroupDef => ({ ...snapshot(id).def, enabled });
const cols = (s: PlateSectionState) => ({ kind: s.kind, run: s.run, editable: s.editable, cancel: s.cancel, records: s.records });

function harness(options: { status?: AiStatus | null; hasRecords?: boolean; groups?: readonly GroupDef[] } = {}) {
  const run = plateHarness({ targets: [] });
  const status = signal<AiStatus | null>(options.status === undefined ? STATUS : options.status);
  const settings = signal<AppSettings>({ ...DEFAULT_SETTINGS, plates: { ...DEFAULT_SETTINGS.plates, lastGroups: ['g1'] } });
  const patch = vi.fn(async (p: SettingsPatch) => {
    settings.set(mergeSettings(settings(), p));
    return true;
  });
  const groups = signal<readonly GroupDef[]>(options.groups ?? [group('g1'), group('g2'), group('off', false)]);
  const hasRecords = signal(options.hasRecords ?? false);
  const handle = signal<number | null>(9);
  const markers = signal<readonly AiPanorama[]>([pano(11), pano(12)]);
  const selected = signal<ReadonlySet<number>>(new Set([11]));
  const created: PlateRun[] = [];
  const deps: PlateServiceDeps = {
    status: () => status(),
    settings: { settings, patch },
    groups: () => groups(),
    hasRecords: () => hasRecords(),
    site: { handle: () => handle(), volumeSources: () => [source(1)] },
    targets: { markers: () => markers(), selected: () => selected() },
    createRun: (input, changed) => {
      const r = new PlateRun({ ...run.deps, changed }, input);
      created.push(r);
      return r;
    },
  };
  const service = new PlateService(deps);
  return { service, run, status, settings, patch, groups, hasRecords, handle, markers, selected, created };
}

describe('UT-1943 plate.service の節の状態は状態表どおり', () => {
  it('使えない: データベースがあるときだけ出し、条件と案内だけ。記録の区画は使える', () => {
    const unusable = { ...STATUS, plates: { usable: false, reasons: ['ocrNotInstalled'], ocr: { installed: false, version: null } } };
    expect(cols(harness({ status: unusable }).service.section())).toEqual({ kind: 'hidden', run: 'none', editable: false, cancel: false, records: false });
    expect(cols(harness({ status: unusable, hasRecords: true }).service.section())).toEqual({ kind: 'unusable', run: 'none', editable: false, cancel: false, records: true });
    // 推論の部品が無い(状態がまだ無い)も使えないの行。
    expect(harness({ status: null }).service.section().kind).toBe('hidden');
    expect(harness({ status: null, hasRecords: true }).service.section().kind).toBe('unusable');
  });

  it('使える: サイト・グループ・対象がそろえば押せ、1 つでも空なら押せない', () => {
    const h = harness();
    expect(cols(h.service.section())).toEqual({ kind: 'usable', run: 'enabled', editable: true, cancel: false, records: true });
    h.handle.set(null);
    expect(h.service.runBlock()).toBe('noSite');
    expect(h.service.section().run).toBe('disabled');
    h.handle.set(9);
    h.settings.set({ ...h.settings(), plates: { ...h.settings().plates, lastGroups: [] } });
    expect(h.service.runBlock()).toBe('noGroup');
    h.settings.set({ ...h.settings(), plates: { ...h.settings().plates, lastGroups: ['g1'] } });
    h.selected.set(new Set());
    expect(h.service.runBlock()).toBe('noTarget');
    h.service.setTargetMode('all');
    expect(h.service.runBlock()).toBeNull();
    expect(h.service.targets().map((t) => t.imageId)).toEqual([11, 12]);
  });

  it('AI のラベル付けの実行中(running が label)は押せず理由を出す', () => {
    const h = harness({ status: { ...STATUS, running: 'label' } });
    expect(cols(h.service.section())).toEqual({ kind: 'labelRunning', run: 'disabled', editable: true, cancel: false, records: true });
    expect(h.service.runBlock()).toBe('labelRunning');
  });

  it('準備・探す・まとめる・読む・決めるは進捗で変えられず、保存中は「保存しています」', async () => {
    const h = harness();
    h.run.state.detect = () => 'hold';
    const done = h.service.run();
    await flush(10);
    expect(cols(h.service.section())).toEqual({ kind: 'running', run: 'none', editable: false, cancel: true, records: true });
    expect(h.service.setConditions({ radius: 5 })).toBe(false);
    expect(h.service.setGroupSelected('g2', true)).toBe(false);
    expect(h.service.runGroups()).toEqual(new Set(['g1']));
    expect(plateSectionKind(STATUS, 'committing', false)).toBe('saving');
    expect(plateSectionKind(STATUS, 'cancelling', false)).toBe('running');
    await h.service.cancel();
    await done;
    expect(h.service.section().kind).toBe('usable');
    expect(h.service.runGroups().size).toBe(0);
  });

  it('保存の失敗: 結果の行に理由と「保存し直す」「捨てる」。選ぶまで実行を押せない(UT-1942)', async () => {
    const h = harness();
    let n = 0;
    h.run.state.commit = () => Promise.resolve(n++ === 0 ? err('storage', { reason: 'dbWrite' }) : { ok: true, value: { newRecords: 1, mergedRecords: 0, excludedHits: 0, sizeWarning: false } });
    await h.service.run();
    expect(cols(h.service.section())).toEqual({ kind: 'saveFailed', run: 'disabled', editable: false, cancel: false, records: true });
    expect(h.service.runBlock()).toBe('saveFailed');
    expect(h.service.outcome()).toMatchObject({ kind: 'saveFailed', error: { reason: 'dbWrite' } });
    await h.service.run();
    expect(h.created).toHaveLength(1);
    await h.service.retrySave();
    expect(h.service.section().kind).toBe('usable');
    expect(h.service.outcome()?.kind).toBe('saved');
    // 捨てる。
    h.run.state.commit = () => Promise.resolve(err('storage', { reason: 'dbFull' }));
    await h.service.run();
    expect(h.service.section().kind).toBe('saveFailed');
    await h.service.discardResult();
    expect(h.service.section().kind).toBe('usable');
    expect(h.service.outcome()).toBeNull();
    expect(h.run.log.filter((e) => e.startsWith('discard:'))).toHaveLength(1);
  });
});

describe('UT-W1064 plate.service.ts の分岐', () => {
  it('サイトの無いとき・グループの選びの上限と範囲の外の条件', async () => {
    const h = harness({ groups: Array.from({ length: 10 }, (_, i) => group(`g${i + 1}`)) });
    h.handle.set(null);
    await h.service.run();
    expect(h.created).toHaveLength(0);
    for (let i = 2; i <= 8; i++) expect(h.service.setGroupSelected(`g${i}`, true)).toBe(true);
    await flush();
    expect(h.service.selectedGroups()).toHaveLength(8);
    expect(h.service.setGroupSelected('g9', true)).toBe(false);
    expect(h.service.setGroupSelected('g1', true)).toBe(true);
    expect(h.service.setGroupSelected('nope', true)).toBe(false);
    expect(h.service.setGroupSelected('g1', false)).toBe(true);
    await flush();
    expect(h.service.selectedGroups()).not.toContain('g1');
    expect(h.service.setConditions({ radius: 16 })).toBe(false);
    expect(h.service.setConditions({ readCount: 5 })).toBe(false);
    expect(h.service.setConditions({ mergeDistanceCm: 12 })).toBe(false);
    expect(h.service.setConditions({ fine: 'yes' as unknown as boolean })).toBe(false);
    expect(h.service.setConditions({ radius: 10, fine: true })).toBe(true);
    expect(h.patch).toHaveBeenLastCalledWith({ plates: { radius: 10, fine: true } });
    expect(h.service.selectedTargetCount()).toBe(1);
    expect(h.service.allTargetCount()).toBe(2);
  });

  it('無効のグループは選びに出さない', () => {
    const h = harness();
    h.settings.set({ ...h.settings(), plates: { ...h.settings().plates, lastGroups: ['off', 'g1'] } });
    expect(h.service.selectedGroups()).toEqual(['g1']);
    expect(h.service.enabledGroups().map((g) => g.id)).toEqual(['g1', 'g2']);
  });

  it('サイトの世代の変化とログアウトで取り消し、古い世代の結果を出さない', async () => {
    const h = harness();
    h.run.state.detect = () => 'hold';
    const done = h.service.run();
    await flush(10);
    h.service.siteChanged(10);
    await done;
    expect(h.service.runState()).toBeNull();
    expect(h.service.outcome()).toBeNull();
    expect(h.run.log).toContain(`discard:${'11111111-2222-4333-8444-555555555555'}`);
    // ログアウト: 実行が無ければ何もしない。
    h.service.authChanged({ state: 'loggedOut' });
    const h2 = harness();
    h2.run.state.detect = () => 'hold';
    const done2 = h2.service.run();
    await flush(10);
    h2.service.authChanged({ state: 'loggedIn' } as Parameters<PlateService['authChanged']>[0]);
    expect(h2.service.runState()).toBe('running');
    h2.service.authChanged({ state: 'loggedOut' });
    await done2;
    expect(h2.service.runState()).toBeNull();
  });

  it('保存の失敗の間にサイトを替えると結果を捨てる。ここまでで終えるは探すの間だけ', async () => {
    const h = harness();
    h.run.state.commit = () => Promise.resolve(err('storage', { reason: 'dbWrite' }));
    await h.service.run();
    h.service.siteChanged(null);
    expect(h.service.runState()).toBeNull();
    await flush();
    expect(h.run.log).toContain('discard:11111111-2222-4333-8444-555555555555');
    // 実行が無いときの操作は何もしない。
    await h.service.cancel();
    await h.service.retrySave();
    await h.service.discardResult();
    h.service.finishEarly();
    const h2 = harness();
    h2.run.state.detect = () => 'hold';
    const done = h2.service.run();
    await flush(10);
    expect(h2.service.canFinishEarly()).toBe(true);
    h2.service.finishEarly();
    expect(h2.service.canFinishEarly()).toBe(false);
    h2.run.detects[0]!.done.resolve({ ok: true, value: { sightings: [], pose: { position: [4, 4, 4], quaternion: [1, 0, 0, 0] } } });
    await done;
    expect(h2.service.outcome()).toMatchObject({ kind: 'saved', ending: 'early' });
    expect(h2.service.probe()).not.toBeNull();
  });

  it('実行の止める失敗は結果の行に理由を出す', async () => {
    const h = harness();
    h.run.state.detect = () => err('inference', { reason: 'ocrStartFailed' });
    await h.service.run();
    expect(h.service.outcome()).toMatchObject({ kind: 'failed', failure: { reason: 'ocrStartFailed' } });
    expect(h.service.section().kind).toBe('usable');
    expect(new PlateService({ ...({} as PlateServiceDeps), status: () => null, hasRecords: () => false, groups: () => [], settings: { settings: () => DEFAULT_SETTINGS, patch: () => Promise.resolve(true) }, site: { handle: () => null, volumeSources: () => [] }, targets: { markers: () => [], selected: () => new Set() } }).probe()).toBeNull();
  });
});
