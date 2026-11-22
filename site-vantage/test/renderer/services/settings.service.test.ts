// settings.service.ts(詳細設計 §1.4)。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { SettingsService, lowerBudget, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { DEFAULT_CENTER_LAYOUT, paneAt, setPaneView } from '../../../src/shared/center-layout.ts';
import { DEFAULT_PANE_DISPLAY } from '../../../src/shared/pane-display.ts';

describe('settings.service', () => {
  it('すぐ写しへ当て、応答(メインの値)で揃える', async () => {
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: { ...DEFAULT_SETTINGS, pointSize: p.pointSize ?? 2 }, saved: true }));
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
    expect(m.panels.left).toEqual({ open: true, width: 300, section: 'site' });
    expect(m.panels.right).toEqual(DEFAULT_SETTINGS.panels.right);
    expect(lowerBudget(8_000_000)).toBe(4_000_000);
    expect(lowerBudget(2_000_000)).toBeNull();
    const s = new SettingsService({ settingsGet: async () => err('network'), settingsUpdate: async (p) => ok({ settings: mergeSettings(DEFAULT_SETTINGS, p), saved: true }) });
    expect(s.stepDownBudget()).toBe(true);
    expect(s.settings().pointBudget).toBe(4_000_000);
    // プライマリも副ペイン(既定の top-right・bottom-right)も最小なら偽。
    const minPanes = setPaneView(setPaneView(DEFAULT_CENTER_LAYOUT, 'top-right', { display: { ...DEFAULT_PANE_DISPLAY, pointBudget: 2_000_000 } }), 'bottom-right', { display: { ...DEFAULT_PANE_DISPLAY, pointBudget: 2_000_000 } });
    s.settings.set({ ...DEFAULT_SETTINGS, pointBudget: 2_000_000, center: minPanes });
    expect(s.stepDownBudget()).toBe(false);
    // 副ペインの上限もそれぞれ 1 段下げる(プライマリが最小でも副ペインが下げられれば真。2026-11-07)。
    const withPane = setPaneView(minPanes, 'top-right', { display: { ...DEFAULT_PANE_DISPLAY, pointBudget: 16_000_000 } });
    s.settings.set({ ...DEFAULT_SETTINGS, pointBudget: 2_000_000, center: withPane });
    expect(s.stepDownBudget()).toBe(true);
    expect(s.settings().pointBudget).toBe(2_000_000);
    expect(paneAt(s.settings().center, 'top-right').view.display.pointBudget).toBe(8_000_000);
    expect(paneAt(s.settings().center, 'top-right').view.display.cloudQuality.preset).toBe('custom');
  });
});

const loaded = async () => ok({ settings: DEFAULT_SETTINGS, osLanguage: 'ja' as const, encryptionAvailable: true, loadFailed: false });

describe('UT-285 設定は変えた時点で settings:update を呼ぶ', () => {
  it('変えるたびに変更した項目だけで呼ぶ', async () => {
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(DEFAULT_SETTINGS, p), saved: true }));
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate });
    await s.patch({ pointBudget: 4_000_000 });
    await s.patch({ pointSize: 5 });
    await s.patch({ measureDigits: { length: 4, area: 2, angle: 1 } });
    expect(settingsUpdate.mock.calls.map((c) => c[0])).toEqual([{ pointBudget: 4_000_000 }, { pointSize: 5 }, { measureDigits: { length: 4, area: 2, angle: 1 } }]);
    expect(s.settings().measureDigits).toEqual({ length: 4, area: 2, angle: 1 });
  });

  it('拒まれたら signal が前の値のまま', async () => {
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate: async () => err('invalidArgument') });
    const before = s.settings().pointBudget;
    await s.patch({ pointBudget: 4_000_000 });
    expect(s.settings().pointBudget).toBe(before);
  });
});

describe('UT-286 メインが返した反映後の設定を signal の写しにする', () => {
  it('signal の値が戻りの settings になる', async () => {
    const returned = { ...DEFAULT_SETTINGS, pointSize: 7 };
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate: async () => ok({ settings: returned, saved: true }) });
    await s.patch({ pointSize: 3 });
    expect(s.settings()).toEqual(returned);
  });
});

describe('UT-811 写しは同じ関数で crop を先に当て、patch は保存できたかを返す', () => {
  const BOX1 = { center: [1, 2, 3], size: [1, 1, 1], yaw: 0 } as const;
  const BOX2 = { center: [4, 5, 6], size: [2, 2, 2], yaw: 0.5 } as const;
  const start = { ...DEFAULT_SETTINGS, crops: [{ instanceId: 'A', siteId: 1, box: BOX1 }] };

  function make(response: Awaited<ReturnType<SiteVantageBridge['settingsUpdate']>>) {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const s = new SettingsService({
      settingsGet: async () => ok({ settings: start, osLanguage: 'ja', encryptionAvailable: true, loadFailed: false }),
      settingsUpdate: async () => {
        await gate;
        return response;
      },
    });
    return { s, release };
  }

  it.each([
    ['a. saved 真', true, true],
    ['b. saved 偽', false, false],
  ] as const)('%s: 応答の前は写しに (A, 1) と (A, 2)、戻りは saved、写しは応答の settings', async (_n, saved, expected) => {
    const answered = { ...DEFAULT_SETTINGS, crops: [{ instanceId: 'A', siteId: 2, box: BOX2 }] };
    const { s, release } = make(ok({ settings: answered, saved }));
    await s.load();
    const p = s.patch({ crop: { instanceId: 'A', siteId: 2, box: BOX2 } });
    expect(s.settings().crops).toEqual([
      { instanceId: 'A', siteId: 1, box: BOX1 },
      { instanceId: 'A', siteId: 2, box: BOX2 },
    ]);
    release();
    expect(await p).toBe(expected);
    expect(s.settings()).toEqual(answered);
  });

  it('c. invalidArgument: 戻りは偽で、確定した値に戻る', async () => {
    const { s, release } = make(err('invalidArgument'));
    await s.load();
    const p = s.patch({ crop: { instanceId: 'A', siteId: 2, box: BOX2 } });
    release();
    expect(await p).toBe(false);
    expect(s.settings()).toEqual(start);
  });

  it('mergeSettings は crop が無ければ列を同じ参照のまま残し、null で消す', () => {
    expect(mergeSettings(start, { pointSize: 3 }).crops).toBe(start.crops);
    expect(mergeSettings(start, { crop: { instanceId: 'A', siteId: 1, box: null } }).crops).toEqual([]);
  });
});

describe('UT-1058 設定の写しへメインと同じ規則で dollhouse の書き込みを先に当てる', () => {
  it('応答の前から写しが (A, 2)・(A, 1) で、揃えた後も同じ。crops は変わらない', async () => {
    const crops = [{ instanceId: 'A', siteId: 9, box: { center: [0, 0, 0] as const, size: [1, 1, 1] as const, yaw: 0 } }];
    const start = { ...DEFAULT_SETTINGS, crops, dollhouses: [{ instanceId: 'A', siteId: 1, state: { mode: 'normal' as const } }, { instanceId: 'A', siteId: 2, state: { mode: 'normal' as const } }] };
    const patch = { dollhouse: { instanceId: 'A', siteId: 1, state: { mode: 'dollhouse' as const, ceiling: 5 } } };
    let answer!: (v: Awaited<ReturnType<SiteVantageBridge['settingsUpdate']>>) => void;
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(() => new Promise((r) => (answer = r)));
    const s = new SettingsService({ settingsGet: async () => ok({ settings: start, osLanguage: 'ja', encryptionAvailable: true, loadFailed: false }), settingsUpdate });
    await s.load();
    const p = s.patch(patch);
    const expected = [
      { instanceId: 'A', siteId: 2, state: { mode: 'normal' } },
      { instanceId: 'A', siteId: 1, state: { mode: 'dollhouse', ceiling: 5 } },
    ];
    expect(s.settings().dollhouses).toEqual(expected);
    answer(ok({ settings: mergeSettings(start, patch), saved: true }));
    expect(await p).toBe(true);
    expect(s.settings().dollhouses).toEqual(expected);
    expect(s.settings().crops).toBe(crops);
    expect(mergeSettings(start, { pointSize: 3 }).dollhouses).toBe(start.dollhouses);
  });
});

describe('UT-561 上限の変更が cacheTooSmall で拒まれたら値を戻して呼び手へ返す', () => {
  it('cloud を 10 から 2 へ変えて拒まれると、戻りが cacheTooSmall と detail で、signal の cloud が 10 に戻る', async () => {
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate: async () => err('cacheTooSmall', { detail: 5_000_000_000 }) });
    await s.load();
    expect(await s.patchChecked({ cacheLimits: { cloud: 2 } })).toEqual({ kind: 'cacheTooSmall', detail: 5_000_000_000 });
    expect(s.settings().cacheLimits.cloud).toBe(10);
  });

  it('cacheTooSmall の拒否は理由と合計を返し、写しを確定した値へ戻す。成功は null', async () => {
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => (p.cacheLimits?.pano === 0.5 ? err('cacheTooSmall', { detail: 600_000_000 }) : ok({ settings: mergeSettings(DEFAULT_SETTINGS, p), saved: true })));
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate });
    await s.load();
    const rejected = s.patchChecked({ cacheLimits: { pano: 0.5 } });
    expect(s.settings().cacheLimits).toEqual({ cloud: 10, pano: 0.5 });
    expect(await rejected).toEqual({ kind: 'cacheTooSmall', detail: 600_000_000 });
    expect(s.settings().cacheLimits).toEqual({ cloud: 10, pano: 1 });
    expect(await s.patchChecked({ cacheLimits: { cloud: 50 } })).toBeNull();
    expect(s.settings().cacheLimits).toEqual({ cloud: 50, pano: 1 });
  });

  it('mergeSettings は上限の片方だけを併合する', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { cacheLimits: { pano: 5 } }).cacheLimits).toEqual({ cloud: 10, pano: 5 });
    expect(mergeSettings(DEFAULT_SETTINGS, {}).cacheLimits).toEqual(DEFAULT_SETTINGS.cacheLimits);
  });
});

describe('UT-669 mergeSettings は showPois を扱わない(2026-11-05 に除いた。詳細設計 §33.2)', () => {
  it('{pointSize: 3} を併合しても showPois を持たない', () => {
    const b = mergeSettings(DEFAULT_SETTINGS, { pointSize: 3 });
    expect('showPois' in b).toBe(false);
    expect(b.pointSize).toBe(3);
  });
});

describe('UT-1388 3D モデルの設定は変えた時点で settings:update を model3d の項目だけで呼ぶ', () => {
  it('変えるたびに model3d の項目だけで呼び、拒まれたら前の値のまま', async () => {
    // メインは値を持ち、変更を重ねて返す。
    let main = DEFAULT_SETTINGS;
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: (main = mergeSettings(main, p)), saved: true }));
    const s = new SettingsService({ settingsGet: async () => ok({ settings: DEFAULT_SETTINGS, osLanguage: 'ja', encryptionAvailable: true, loadFailed: false }), settingsUpdate });
    await s.load();
    await s.setModel3d({ autoPreview: false });
    await s.setModel3d({ selectionBox: { opacity: 0.8 } });
    await s.setModel3d({ libraryView: 'list' });
    expect(settingsUpdate.mock.calls.map((c) => c[0])).toEqual([{ model3d: { autoPreview: false } }, { model3d: { selectionBox: { opacity: 0.8 } } }, { model3d: { libraryView: 'list' } }]);
    expect(settingsUpdate.mock.calls.every((c) => Object.keys(c[0]).join() === 'model3d' && !('storage' in c[0]))).toBe(true);
    expect(s.settings().model3d).toEqual({ ...DEFAULT_SETTINGS.model3d, autoPreview: false, selectionBox: { ...DEFAULT_SETTINGS.model3d.selectionBox, opacity: 0.8 }, libraryView: 'list' });
    // 拒まれたら前の値のまま。
    const before = s.settings().model3d;
    settingsUpdate.mockResolvedValueOnce(err('invalidArgument'));
    await s.setModel3d({ simultaneous: true });
    expect(s.settings().model3d).toEqual(before);
  });
});

describe('UT-1075 設定の写しへ新しい 3 つの項目の書き込みを先に当てる', () => {
  it('その項目だけが替わる', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { pointSizeMode: 'fixed' })).toEqual({ ...DEFAULT_SETTINGS, pointSizeMode: 'fixed' });
    expect(mergeSettings(DEFAULT_SETTINGS, { attenuatedPointSize: 0.5 })).toEqual({ ...DEFAULT_SETTINGS, attenuatedPointSize: 0.5 });
    expect(mergeSettings(DEFAULT_SETTINGS, { background: '#ffffff' })).toEqual({ ...DEFAULT_SETTINGS, background: '#ffffff' });
  });
});

describe('UT-7042 mergeSettings は modelPhysics と physicsVoxel を main と同じ合わせ方で写しに当てる(詳細設計 §65.12.4)', () => {
  it('clearance だけが替わり、physicsVoxels に 1 行', () => {
    const a = mergeSettings(DEFAULT_SETTINGS, { modelPhysics: { clearance: 0.03 } });
    expect(a.modelPhysics).toEqual({ ...DEFAULT_SETTINGS.modelPhysics, clearance: 0.03 });
    const b = mergeSettings(a, { physicsVoxel: { instanceId: 'A', siteId: 1, voxel: 0.02 } });
    expect(b.physicsVoxels).toEqual([{ instanceId: 'A', siteId: 1, voxel: 0.02 }]);
    expect(mergeSettings(b, { modelPhysics: { targets: { cloud: false } } }).modelPhysics.targets).toEqual({ cloud: false, models: true });
  });
});

describe('UT-7271 レンダラの設定の重ねは panels.hideVolume を浅く重ねて fill を通し、fill を持たない変更では今の fill を残す', () => {
  it('UT-7271 a・b. mergeSettings', () => {
    const a = mergeSettings(DEFAULT_SETTINGS, { panels: { hideVolume: { fill: 'all' } } });
    expect(a.panels.hideVolume).toEqual({ ...DEFAULT_SETTINGS.panels.hideVolume, fill: 'all' });
    const b = mergeSettings(a, { panels: { hideVolume: { embedHeight: 240 } } });
    expect(b.panels.hideVolume).toEqual({ ...DEFAULT_SETTINGS.panels.hideVolume, fill: 'all', embedHeight: 240 });
  });
  it('UT-7271 c. 保存できなくても写しの fill は当てた値', async () => {
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(DEFAULT_SETTINGS, p), saved: false }));
    const s = new SettingsService({ settingsGet: async () => ok({ settings: DEFAULT_SETTINGS, osLanguage: 'ja', encryptionAvailable: true, loadFailed: false }), settingsUpdate });
    await s.load();
    await s.patch({ panels: { hideVolume: { fill: 'all' } } });
    expect(settingsUpdate).toHaveBeenCalledWith({ panels: { hideVolume: { fill: 'all' } } });
    expect(s.settings().panels.hideVolume.fill).toBe('all');
  });
});

describe('UT-9103 計測の単位系は変えた時点でその項目だけで settings:update を呼び、写しへ当てる', () => {
  it('measureUnits の patch と mergeSettings', async () => {
    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(DEFAULT_SETTINGS, p), saved: true }));
    const s = new SettingsService({ settingsGet: loaded, settingsUpdate });
    expect(s.settings().measureUnits).toBe('metric');
    await s.patch({ measureUnits: 'imperial' });
    expect(settingsUpdate.mock.calls.map((c) => c[0])).toEqual([{ measureUnits: 'imperial' }]);
    expect(s.settings().measureUnits).toBe('imperial');
    expect(s.settings().measureDigits).toEqual(DEFAULT_SETTINGS.measureDigits);
    expect(mergeSettings({ ...DEFAULT_SETTINGS, measureUnits: 'imperial' }, { pointSize: 3 }).measureUnits).toBe('imperial');
  });
});
