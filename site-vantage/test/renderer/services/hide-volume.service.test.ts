// hide-volume.service.ts(詳細設計 §62.7。単体試験仕様 test-unit/hide-volume.yml の UT-6858〜UT-6861・UT-6867・UT-6883)。TestBed を使わず、実物の SettingsService と NoticeService を偽の bridge の上で作る。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { HideVolume } from '../../../src/shared/hide-volume.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { HideVolumeService, NOTICE_HIDE_VOLUME, type HideVolumeViewPort } from '../../../src/renderer/services/hide-volume.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import type { PlanView } from '../../../src/renderer/view/plan-camera.ts';

const SITE_BOX: Box3 = { min: [0, 0, -1.234], max: [50, 20, 16.001] };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const vol = (id: string, name: string, enabled = true): HideVolume => ({
  id,
  name,
  vertices: [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ],
  bottom: 0,
  top: 3,
  enabled,
});

function harness(options: { volumes?: HideVolume[]; bounds?: Box3 | null } = {}) {
  let bounds = options.bounds === undefined ? SITE_BOX : options.bounds;
  let busy = false;
  let saved = true;
  let answer = true;
  let current: () => AppSettings = () => DEFAULT_SETTINGS;
  const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(current(), p), saved }));
  const settings = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
  current = () => settings.settings();
  settings.settings.set({ ...DEFAULT_SETTINGS, hideVolumes: [{ instanceId: 'A', siteId: 1, volumes: options.volumes ?? [vol('x', 'スペースクリア 1')] }] } satisfies AppSettings);
  const notices = new NoticeService();
  let n = 0;
  const confirmRemove = vi.fn(async () => answer);
  const confirmRemoveMany = vi.fn(async (_count: number) => answer);
  const hide = new HideVolumeService({ settings, notices, bounds: () => bounds, busy: () => busy, nameFor: (k) => `スペースクリア ${k}`, confirmRemove, confirmRemoveMany, newId: () => `new${++n}` });
  let plan: PlanView | null = { cx: 5, cy: 5, height: 20 };
  const view: HideVolumeViewPort & { begin: number; end: number } = {
    begin: 0,
    end: 0,
    beginMeasure() {
      this.begin++;
    },
    endMeasure() {
      this.end++;
    },
    get planView() {
      return plan;
    },
  };
  hide.attachView(view);
  return {
    hide,
    view,
    notices,
    settingsUpdate,
    confirmRemove,
    confirmRemoveMany,
    setBounds: (b: Box3 | null) => (bounds = b),
    setBusy: (v: boolean) => (busy = v),
    setSaved: (v: boolean) => (saved = v),
    setFail: () => settingsUpdate.mockImplementationOnce(async () => err('invalidArgument')),
    setAnswer: (v: boolean) => (answer = v),
    setPlan: (p: PlanView | null) => (plan = p),
    lastVolumes: () => settingsUpdate.mock.lastCall![0].hideVolume!.volumes,
  };
}

describe('UT-6858 follow・startPolygon・add・close・save・canStart・canSave', () => {
  it('a. 組が変わった時だけ引く', () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.volumes().map((v) => v.id)).toEqual(['x']);
    h.hide.volumes.set([]);
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.volumes()).toEqual([]);
  });
  it('b. 始められないとき', () => {
    const h = harness({ bounds: null });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.startPolygon();
    expect(h.view.begin).toBe(0);
    h.setBounds(SITE_BOX);
    h.setBusy(true);
    h.hide.startPolygon();
    expect(h.view.begin).toBe(0);
    expect(h.hide.draft()).toBeNull();
  });
  it('c. 描いて保存 d. 保存の可否', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.startPolygon();
    expect(h.view.begin).toBe(1);
    const d = h.hide.draft()!;
    expect(d.name).toBe('スペースクリア 2');
    expect(d.bottom).toBe(-1.24);
    expect(d.top).toBe(16.01);
    expect(h.hide.canSave()).toBe(false);
    h.hide.add([10, 10]);
    h.hide.add([20, 10]);
    h.hide.add([20, 20]);
    h.hide.close();
    expect(h.hide.draft()!.editor.closed).toBe(true);
    expect(h.hide.canSave()).toBe(true);
    // d
    h.hide.setName('  ');
    expect(h.hide.canSave()).toBe(false);
    h.hide.setName('足場');
    h.hide.setTop(-1.24);
    expect(h.hide.canSave()).toBe(false);
    h.hide.setTop(5);
    h.hide.save();
    await flush();
    const list = h.lastVolumes();
    expect(list).toHaveLength(2);
    expect(list[1]).toEqual({ id: 'new1', name: '足場', vertices: [[10, 10], [20, 10], [20, 20]], bottom: -1.24, top: 5, enabled: true });
    expect(h.view.end).toBe(1);
    expect(h.hide.draft()).toBeNull();
  });
});

describe('UT-6859 startRect・startEdit・shapes・save・cancel', () => {
  it('a〜d', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a
    h.hide.startRect();
    expect(h.hide.draft()!.editor).toEqual({ vertices: [[2.5, 2.5], [7.5, 2.5], [7.5, 7.5], [2.5, 7.5]], closed: true, selected: null });
    h.hide.cancel();
    // b
    expect(h.hide.shapes()).toHaveLength(2);
    h.hide.startEdit('x');
    expect(h.hide.shapes()).toHaveLength(1);
    expect(h.hide.draft()).toMatchObject({ id: 'x', name: 'X', bottom: 0, top: 3 });
    // c
    h.hide.setBottom(1);
    h.hide.setTop(4);
    h.hide.setBottom(Number.NaN);
    h.hide.save();
    await flush();
    expect(h.lastVolumes()[0]).toEqual({ ...vol('x', 'X'), bottom: 1, top: 4 });
    expect(h.hide.shapes()).toHaveLength(2);
    // d
    const calls = h.settingsUpdate.mock.calls.length;
    h.hide.startEdit('y');
    h.hide.setName('changed');
    h.hide.cancel();
    expect(h.settingsUpdate.mock.calls.length).toBe(calls);
    expect(h.hide.volumes()[1]).toEqual(vol('y', 'Y'));
    expect(h.hide.shapes()).toHaveLength(2);
  });
});

describe('UT-6860 toggle・setAll・allEnabled・remove・保存の失敗', () => {
  it('a. 入切', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.allEnabled()).toBe(true);
    h.hide.toggle('y', false);
    await flush();
    expect(h.lastVolumes().map((v) => v.enabled)).toEqual([true, false]);
    expect(h.hide.allEnabled()).toBe(false);
    expect(h.hide.shapes()).toHaveLength(1);
    h.hide.setAll(true);
    await flush();
    expect(h.hide.allEnabled()).toBe(true);
  });
  it('b. 削除', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.selectVolume('x');
    h.setAnswer(false);
    await h.hide.remove('x');
    expect(h.hide.volumes()).toHaveLength(2);
    expect(h.confirmRemove).toHaveBeenCalledWith('X');
    h.setAnswer(true);
    await h.hide.remove('x');
    await flush();
    expect(h.lastVolumes().map((v) => v.id)).toEqual(['y']);
    expect(h.hide.selectedId()).toBeNull();
  });
  it('c. 保存の失敗と成功', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.setFail();
    h.hide.toggle('x', false);
    await flush();
    expect(h.notices.notices().some((x) => x.target === NOTICE_HIDE_VOLUME && x.kind === 'hideVolumeSaveFailed')).toBe(true);
    h.hide.toggle('x', true);
    await flush();
    expect(h.notices.notices().some((x) => x.target === NOTICE_HIDE_VOLUME)).toBe(false);
  });
});

describe('UT-6861 mapMove・mapCancel・頂点の上限', () => {
  it('a〜d', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const base = h.hide.volumes()[0]!;
    const calls = h.settingsUpdate.mock.calls.length;
    // a
    h.hide.mapMove(base, 1, 2, false);
    h.hide.mapMove(base, 3, 4, false);
    expect(h.hide.volumes()[0]!.vertices[0]).toEqual([3, 4]);
    expect(h.settingsUpdate.mock.calls.length).toBe(calls);
    h.hide.mapMove(base, 3, 4, true);
    await flush();
    expect(h.settingsUpdate.mock.calls.length).toBe(calls + 1);
    expect(h.lastVolumes()[0]!.vertices[2]).toEqual([5, 6]);
    // b
    h.hide.mapMove(base, 9, 9, false);
    h.hide.mapCancel(base);
    expect(h.hide.volumes()[0]).toEqual(base);
    // c
    h.hide.startRect();
    h.hide.mapMove(base, 1, 1, false);
    expect(h.hide.volumes()[0]).toEqual(base);
    h.hide.cancel();
    // d
    h.hide.startPolygon();
    for (let i = 0; i < 64; i++) h.hide.add([Math.cos((i / 64) * Math.PI * 2) * 10, Math.sin((i / 64) * Math.PI * 2) * 10]);
    expect(h.hide.draft()!.editor.vertices).toHaveLength(64);
    h.hide.add([0, 0]);
    expect(h.hide.rejected()).toBe('tooMany');
    h.hide.close();
    h.hide.dragMove('mid', 0, [10, 0.5]);
    expect(h.hide.rejected()).toBe('tooMany');
    h.hide.dragEnd();
    expect(h.hide.draft()!.editor.vertices).toHaveLength(64);
  });
});

describe('UT-6867 created は新規の保存だけで置き、focus は選んで入りにし、下書きが無ければ視点をその立体へ寄せる', () => {
  it('a. created', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.created()).toBeNull();
    h.hide.startRect();
    h.hide.save();
    expect(h.hide.created()).toEqual({ id: 'new1', name: 'スペースクリア 2', seq: 1 });
    // 直しの保存では置かない。
    h.hide.startEdit('x');
    h.hide.setName('直した');
    h.hide.save();
    await flush();
    expect(h.hide.created()).toEqual({ id: 'new1', name: 'スペースクリア 2', seq: 1 });
    h.hide.startRect();
    h.hide.save();
    expect(h.hide.created()).toEqual({ id: 'new2', name: 'スペースクリア 1', seq: 2 });
  });
  it('b. focus', async () => {
    const h = harness({ volumes: [vol('x', 'X', false), vol('y', 'Y')] });
    const fit = vi.fn();
    (h.view as HideVolumeViewPort).fitSphere = fit;
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.focus('none');
    expect(h.hide.selectedId()).toBeNull();
    expect(fit).not.toHaveBeenCalled();
    h.hide.focus('x');
    await flush();
    expect(h.hide.selectedId()).toBe('x');
    expect(h.hide.volumes()[0]!.enabled).toBe(true);
    expect(h.lastVolumes()[0]!.enabled).toBe(true);
    expect(fit).toHaveBeenCalledTimes(1);
    expect(fit.mock.calls[0]![0]).toEqual([1, 1, 1.5]);
    expect(fit.mock.calls[0]![1]).toBeCloseTo(Math.hypot(2, 2, 3) / 2, 9);
    expect(h.hide.draft()).toBeNull();
    // 入っている立体は保存しない。下書きの間は選ぶだけ(寄せない・平面図を崩さない)。
    const saves = h.settingsUpdate.mock.calls.length;
    h.hide.startEdit('x');
    h.hide.focus('y');
    expect(h.hide.selectedId()).toBe('y');
    expect(fit).toHaveBeenCalledTimes(1);
    expect(h.settingsUpdate.mock.calls.length).toBe(saves);
    expect(h.hide.draft()!.id).toBe('x');
    expect(h.view.end).toBe(0);
  });
});

describe('UT-6883 setEnabled はまとめて入切を替えて変わるときだけ保存し、removeMany は確認(件数)の後に除き、focus(id, false) は入切を変えない', () => {
  it('a. setEnabled', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y'), vol('z', 'Z', false)] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.setEnabled(['x', 'z', 'none'], false);
    await flush();
    expect(h.lastVolumes().map((v) => v.enabled)).toEqual([false, true, false]);
    const saves = h.settingsUpdate.mock.calls.length;
    h.hide.setEnabled(['x', 'z'], false);
    h.hide.setEnabled([], true);
    expect(h.settingsUpdate.mock.calls.length).toBe(saves);
    h.hide.setEnabled(['x', 'y', 'z'], true);
    await flush();
    expect(h.lastVolumes().map((v) => v.enabled)).toEqual([true, true, true]);
  });
  it('b. removeMany', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y'), vol('z', 'Z')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.selectVolume('y');
    expect(await h.hide.removeMany(['none'])).toBe(false);
    expect(h.confirmRemoveMany).not.toHaveBeenCalled();
    h.setAnswer(false);
    expect(await h.hide.removeMany(['x', 'y', 'none'])).toBe(false);
    expect(h.confirmRemoveMany).toHaveBeenLastCalledWith(2);
    expect(h.hide.volumes()).toHaveLength(3);
    h.setAnswer(true);
    expect(await h.hide.removeMany(['x', 'y'])).toBe(true);
    await flush();
    expect(h.lastVolumes().map((v) => v.id)).toEqual(['z']);
    expect(h.hide.selectedId()).toBeNull();
    // 下書きの間は確認を開かずに何もしない。
    h.hide.startEdit('z');
    const asked = h.confirmRemoveMany.mock.calls.length;
    expect(await h.hide.removeMany(['z'])).toBe(false);
    expect(h.confirmRemoveMany.mock.calls.length).toBe(asked);
    expect(h.hide.volumes()).toHaveLength(1);
  });
  it('c. focus(id, false)', () => {
    const h = harness({ volumes: [vol('x', 'X', false)] });
    const fit = vi.fn();
    (h.view as HideVolumeViewPort).fitSphere = fit;
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const saves = h.settingsUpdate.mock.calls.length;
    h.hide.focus('x', false);
    expect(h.hide.selectedId()).toBe('x');
    expect(h.hide.volumes()[0]!.enabled).toBe(false);
    expect(h.settingsUpdate.mock.calls.length).toBe(saves);
    expect(fit).toHaveBeenCalledTimes(1);
  });
});
