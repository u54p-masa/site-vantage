// dollhouse.service.ts(詳細設計 §12.3・§12.7.1)。偽の橋で、サイトの切り替え・古い handle の結果の破棄・既定の当て直し・保存と知らせを見る。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type FloorView, type SiteModel, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { DollhouseService, NOTICE_DOLLHOUSE, NOTICE_DOLLHOUSE_SAVE_FAILED } from '../../../src/renderer/services/dollhouse.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { flush } from './service-fakes.ts';

const BOX = { min: [0, 0, 0], max: [10, 10, 20] } as const;
const F = (name: string, floor: number, top: number | null = null): FloorView => ({ name, building: null, floor, top, id: null, region: null });

function harness(start: Partial<AppSettings> = {}, saved: () => Result<boolean> = () => ok(true)) {
  let confirmed: AppSettings = { ...DEFAULT_SETTINGS, ...start };
  const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (patch) => {
    const r = saved();
    if (!r.ok) return r;
    confirmed = mergeSettings(confirmed, patch);
    return ok({ settings: confirmed, saved: r.value });
  });
  const settings = new SettingsService({ settingsGet: async () => ok({ settings: confirmed, osLanguage: 'ja', encryptionAvailable: true, loadFailed: false }), settingsUpdate });
  const pending: { handle: number; resolve: (r: Result<SiteModel>) => void }[] = [];
  const siteModel = vi.fn<SiteVantageBridge['siteModel']>((handle) => new Promise((resolve) => pending.push({ handle, resolve })));
  const notices = new NoticeService();
  let bounds: typeof BOX | null = BOX;
  const s = new DollhouseService({ settings, notices, bridge: { siteModel }, bounds: () => bounds });
  return { s, settings, settingsUpdate, siteModel, pending, notices, setBounds: (b: typeof BOX | null) => (bounds = b), load: () => settings.load() };
}

describe('UT-1033 サイトの切り替えでその組の保存した状態を置き、無ければ通常で始める', () => {
  it('a〜d', async () => {
    const h = harness({ dollhouses: [{ instanceId: 'A', siteId: 1, state: { mode: 'dollhouse', ceiling: 5 } }] });
    await h.load();
    h.s.follow({ instanceId: 'A', siteId: 1 });
    h.s.handleChanged(1);
    expect(h.s.mode()).toEqual({ value: 'dollhouse', byUser: false });
    expect(h.s.ceiling()).toBe(5);
    h.s.follow({ instanceId: 'A', siteId: 2 });
    h.s.handleChanged(2);
    expect(h.s.mode()).toEqual({ value: 'normal', byUser: false });
    expect(h.s.ceiling()).toBeUndefined();
    h.settings.settings.update((v) => ({ ...v, dollhouses: [{ instanceId: 'A', siteId: 2, state: { mode: 'dollhouse', ceiling: 1 } }] }));
    h.s.follow({ instanceId: 'A', siteId: 2 });
    expect(h.s.mode().value).toBe('normal');
    expect(h.s.ceiling()).toBeUndefined();
    h.pending.at(-1)!.resolve(ok({ floors: [F('1F', 0)] }));
    await flush();
    h.s.follow(null);
    h.s.handleChanged(null);
    expect(h.s.mode().value).toBe('normal');
    expect(h.s.floors()).toBeNull();
  });
});

describe('UT-1034 site:model は今の handle で 1 回呼び、古い handle の結果を捨てる', () => {
  it('a. 1 件 b. 古い応答 c. 失敗 d. 空', async () => {
    const h = harness();
    h.s.follow({ instanceId: 'A', siteId: 1 });
    h.s.handleChanged(1);
    h.s.handleChanged(1);
    expect(h.siteModel).toHaveBeenCalledExactlyOnceWith(1);
    expect(h.s.floorsState()).toBe('loading');
    h.pending[0]!.resolve(ok({ floors: [F('1F', 0)] }));
    await flush();
    expect(h.s.floorsState()).toBe('ready');
    expect(h.s.floors()).toHaveLength(1);
    // b. 応答を止めたまま別のサイトへ。
    h.s.follow({ instanceId: 'A', siteId: 2 });
    h.s.handleChanged(null);
    h.s.handleChanged(2);
    h.s.follow({ instanceId: 'A', siteId: 3 });
    h.s.handleChanged(null);
    h.s.handleChanged(3);
    h.pending[1]!.resolve(ok({ floors: [F('x', 1), F('y', 2)] }));
    await flush();
    expect(h.s.floors()).toBeNull();
    expect(h.s.floorsState()).toBe('loading');
    // c. 失敗 d. 空。
    h.pending[2]!.resolve(err('server'));
    await flush();
    expect(h.s.floorsState()).toBe('failed');
    expect(h.s.floors()).toBeNull();
    h.s.handleChanged(4);
    h.pending[3]!.resolve(ok({ floors: [] }));
    await flush();
    expect(h.s.floorsState()).toBe('ready');
    expect(h.s.floors()).toEqual([]);
  });
});

describe('UT-1035 未決の高さは階が届くと既定になり、切らないは既定に変わらない', () => {
  const floors = [F('1F', 0), F('3F', 7)];
  it.each([
    ['normal', undefined, null, null],
    ['dollhouse', undefined, null, 9.5],
    ['dollhouse', null, null, null],
    ['dollhouse', 4, 4, 4],
  ] as const)('%s・ceiling %s', async (mode, ceiling, before, after) => {
    const state = { mode, ...(ceiling === undefined ? {} : { ceiling }) };
    const h = harness({ dollhouses: [{ instanceId: 'A', siteId: 1, state }] });
    await h.load();
    h.s.follow({ instanceId: 'A', siteId: 1 });
    h.s.handleChanged(1);
    expect(h.s.effectiveCeiling()).toBe(before);
    h.pending[0]!.resolve(ok({ floors }));
    await flush();
    expect(h.s.effectiveCeiling()).toBe(after);
    expect(h.settingsUpdate).not.toHaveBeenCalled();
  });
});

describe('UT-1036 表示の切り替え・階の選択・スライダーを離した時だけ保存する', () => {
  it('a〜d', async () => {
    const h = harness();
    h.s.follow({ instanceId: 'A', siteId: 1 });
    h.s.setMode('dollhouse');
    expect(h.s.mode()).toEqual({ value: 'dollhouse', byUser: true });
    const last = () => h.settingsUpdate.mock.lastCall![0].dollhouse!;
    expect(last()).toEqual({ instanceId: 'A', siteId: 1, state: { mode: 'dollhouse' } });
    expect(last().state).not.toHaveProperty('ceiling');
    h.s.selectFloor(F('2F', 3));
    expect(last().state).toEqual({ mode: 'dollhouse', ceiling: 5.5 });
    h.s.selectFloor(null);
    expect(last().state).toEqual({ mode: 'dollhouse', ceiling: null });
    const calls = h.settingsUpdate.mock.calls.length;
    for (const v of [1, 2, 3]) h.s.slide(v);
    expect(h.s.ceiling()).toBe(3);
    expect(h.settingsUpdate).toHaveBeenCalledTimes(calls);
    h.s.commitSlide();
    expect(h.settingsUpdate).toHaveBeenCalledTimes(calls + 1);
    expect(last().state).toEqual({ mode: 'dollhouse', ceiling: 3 });
  });
});

describe('UT-1037 保存できなければ app:dollhouse に知らせ、次に保存できたら消す', () => {
  it('a. saved 偽 b. 失敗 c. saved 真', async () => {
    const answers: Result<boolean>[] = [ok(false), err('invalidArgument'), ok(true)];
    const h = harness({}, () => answers.shift()!);
    h.s.follow({ instanceId: 'A', siteId: 1 });
    h.s.setMode('dollhouse');
    await flush();
    expect(h.notices.of(NOTICE_DOLLHOUSE)?.kind).toBe(NOTICE_DOLLHOUSE_SAVE_FAILED);
    expect(h.s.mode().value).toBe('dollhouse');
    h.s.setMode('normal');
    await flush();
    expect(h.notices.of(NOTICE_DOLLHOUSE)?.kind).toBe(NOTICE_DOLLHOUSE_SAVE_FAILED);
    expect(h.s.mode().value).toBe('normal');
    h.s.setMode('dollhouse');
    await flush();
    expect(h.notices.of(NOTICE_DOLLHOUSE)).toBeNull();
  });
});

describe('UT-W606 dollhouse.service.ts の追従と保存の分岐', () => {
  it('閉じた後の結果・handle が null の間の組の変化・インスタンスだけが変わった組', async () => {
    const h = harness({ dollhouses: [{ instanceId: 'B', siteId: 1, state: { mode: 'dollhouse', ceiling: 2 } }] });
    await h.load();
    h.s.follow({ instanceId: 'A', siteId: 1 });
    h.s.handleChanged(1);
    h.s.follow(null);
    h.s.handleChanged(null);
    h.pending[0]!.resolve(ok({ floors: [F('1F', 0)] }));
    await flush();
    expect(h.s.floors()).toBeNull();
    expect(h.s.floorsState()).toBe('none');
    // handle が null の間は呼ばない。
    h.s.follow({ instanceId: 'A', siteId: 2 });
    expect(h.siteModel).toHaveBeenCalledOnce();
    // 同じサイト ID で別のインスタンス。
    h.s.follow({ instanceId: 'B', siteId: 1 });
    expect(h.s.mode().value).toBe('dollhouse');
    expect(h.s.ceiling()).toBe(2);
    // サイトの無い間の操作は保存しない。通常の表示の間の階・スライダーは効かない。
    const none = harness();
    none.s.setMode('dollhouse');
    none.s.follow({ instanceId: 'A', siteId: 1 });
    none.s.selectFloor(F('1F', 0));
    none.s.slide(3);
    none.s.commitSlide();
    expect(none.s.ceiling()).toBeUndefined();
    expect(none.settingsUpdate).not.toHaveBeenCalled();
    // 切り替えられるのはサイトを開いていて箱があるとき。
    expect(none.s.canToggle()).toBe(true);
    none.setBounds(null);
    const other = harness();
    other.setBounds(null);
    other.s.follow({ instanceId: 'A', siteId: 1 });
    expect(other.s.canToggle()).toBe(false);
  });
});
