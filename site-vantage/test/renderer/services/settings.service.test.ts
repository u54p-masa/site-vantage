// settings.service.ts(詳細設計 §1.4)。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { SettingsService, lowerBudget, mergeSettings } from '../../../src/renderer/services/settings.service.ts';

describe('settings.service', () => {
  it('すぐ写しへ当て、応答(メインの値)で揃える', async () => {
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ ...DEFAULT_SETTINGS, pointSize: p.pointSize ?? 2 }));
    const s = new SettingsService({ settingsGet: async () => ok({ settings: DEFAULT_SETTINGS, osLanguage: 'ja', encryptionAvailable: false, loadFailed: true }), settingsUpdate });
    await s.load();
    expect(s.osLanguage()).toBe('ja');
    expect(s.encryptionAvailable()).toBe(false);
    expect(s.loadFailed()).toBe(true);
    const p = s.patch({ pointSize: 4 });
    expect(s.settings().pointSize).toBe(4);
    await p;
    expect(s.settings().pointSize).toBe(4);
  });

  it('拒まれたら確定した値へ戻す。控えがある間は巻き戻さない', async () => {
    const resolvers: ((r: Awaited<ReturnType<SiteVantageBridge['settingsUpdate']>>) => void)[] = [];
    const s = new SettingsService({ settingsGet: async () => err('network'), settingsUpdate: () => new Promise((r) => resolvers.push(r)) });
    await s.load();
    expect(s.settings()).toEqual(DEFAULT_SETTINGS);
    const a = s.patch({ pointSize: 3 });
    const b = s.patch({ pointSize: 4 });
    resolvers[0]!(err('invalidArgument'));
    await a;
    expect(s.settings().pointSize).toBe(4);
    resolvers[1]!(err('invalidArgument'));
    await b;
    expect(s.settings().pointSize).toBe(2);
  });

  it('パネルの片方だけを併合し、上限を 1 段ずつ下げる', () => {
    const m = mergeSettings(DEFAULT_SETTINGS, { panels: { left: { width: 300 } }, theme: null });
    expect(m.panels.left).toEqual({ open: true, width: 300 });
    expect(m.panels.right).toEqual(DEFAULT_SETTINGS.panels.right);
    expect(lowerBudget(8_000_000)).toBe(4_000_000);
    expect(lowerBudget(2_000_000)).toBeNull();
    const s = new SettingsService({ settingsGet: async () => err('network'), settingsUpdate: async (p) => ok(mergeSettings(DEFAULT_SETTINGS, p)) });
    expect(s.stepDownBudget()).toBe(true);
    expect(s.settings().pointBudget).toBe(4_000_000);
    s.settings.set({ ...DEFAULT_SETTINGS, pointBudget: 2_000_000 });
    expect(s.stepDownBudget()).toBe(false);
  });
});

const loaded = async () => ok({ settings: DEFAULT_SETTINGS, osLanguage: 'ja' as const, encryptionAvailable: true, loadFailed: false });

describe('UT-285 設定は変えた時点で settings:update を呼ぶ', () => {
  it('変えるたびに変更した項目だけで呼ぶ', async () => {
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok(mergeSettings(DEFAULT_SETTINGS, p)));
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate });
    await s.patch({ pointBudget: 4_000_000 });
    await s.patch({ pointSize: 5 });
    expect(settingsUpdate.mock.calls.map((c) => c[0])).toEqual([{ pointBudget: 4_000_000 }, { pointSize: 5 }]);
  });

  it('拒まれたら signal が前の値のまま', async () => {
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate: async () => err('invalidArgument') });
    const before = s.settings().pointBudget;
    await s.patch({ pointBudget: 4_000_000 });
    expect(s.settings().pointBudget).toBe(before);
  });
});

describe('UT-286 メインが返した反映後の設定を signal の写しにする', () => {
  it('signal の値が戻りの値になる', async () => {
    const returned = { ...DEFAULT_SETTINGS, pointSize: 7 };
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate: async () => ok(returned) });
    await s.patch({ pointSize: 3 });
    expect(s.settings()).toEqual(returned);
  });
});

describe('UT-561 上限の変更が cacheTooSmall で拒まれたら値を戻して呼び手へ返す', () => {
  it('cloud を 10 から 2 へ変えて拒まれると、戻りが cacheTooSmall と detail で、signal の cloud が 10 に戻る', async () => {
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate: async () => err('cacheTooSmall', { detail: 5_000_000_000 }) });
    await s.load();
    expect(await s.patch({ cacheLimits: { cloud: 2 } })).toEqual({ kind: 'cacheTooSmall', detail: 5_000_000_000 });
    expect(s.settings().cacheLimits.cloud).toBe(10);
  });

  it('cacheTooSmall の拒否は理由と合計を返し、写しを確定した値へ戻す。成功は null', async () => {
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => (p.cacheLimits?.pano === 0.5 ? err('cacheTooSmall', { detail: 600_000_000 }) : ok(mergeSettings(DEFAULT_SETTINGS, p))));
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate });
    await s.load();
    const rejected = s.patch({ cacheLimits: { pano: 0.5 } });
    expect(s.settings().cacheLimits).toEqual({ cloud: 10, pano: 0.5 });
    expect(await rejected).toEqual({ kind: 'cacheTooSmall', detail: 600_000_000 });
    expect(s.settings().cacheLimits).toEqual({ cloud: 10, pano: 1 });
    expect(await s.patch({ cacheLimits: { cloud: 50 } })).toBeNull();
    expect(s.settings().cacheLimits).toEqual({ cloud: 50, pano: 1 });
  });

  it('mergeSettings は上限の片方だけを併合する', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { cacheLimits: { pano: 5 } }).cacheLimits).toEqual({ cloud: 10, pano: 5 });
    expect(mergeSettings(DEFAULT_SETTINGS, {}).cacheLimits).toEqual(DEFAULT_SETTINGS.cacheLimits);
  });
});
