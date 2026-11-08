// hide-volume.service.ts(詳細設計 §62.7。単体試験仕様 test-unit/hide-volume.yml の UT-6858〜UT-6861・UT-6867・UT-6883 と hide-volume-3.yml の UT-7236〜UT-7241)。
// TestBed を使わず、実物の SettingsService と NoticeService を偽の bridge の上で作る。視点の口は HideVolumeViewPort の形のまま(fitSphere だけ)。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { HideVolume } from '../../../src/shared/hide-volume.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { HideVolumeService, NOTICE_HIDE_VOLUME, type HideVolumeViewPort } from '../../../src/renderer/services/hide-volume.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';

const SITE_BOX: Box3 = { min: [0, 0, -1.234], max: [50, 20, 16.001] };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const vol = (id: string, name: string, enabled = true, shape: 'rect' | 'polygon' = 'polygon'): HideVolume => ({
  id,
  name,
  shape,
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
  const beforeStart = vi.fn();
  const hide = new HideVolumeService({ settings, notices, bounds: () => bounds, busy: () => busy, nameFor: (k) => `スペースクリア ${k}`, confirmRemove, confirmRemoveMany, beforeStart, newId: () => `new${++n}` });
  const fit = vi.fn<HideVolumeViewPort['fitSphere']>();
  const view: HideVolumeViewPort = { fitSphere: fit };
  hide.attachView(view);
  return {
    hide,
    fit,
    notices,
    settingsUpdate,
    confirmRemove,
    confirmRemoveMany,
    beforeStart,
    setBounds: (b: Box3 | null) => (bounds = b),
    setBusy: (v: boolean) => (busy = v),
    setSaved: (v: boolean) => (saved = v),
    setFail: () => settingsUpdate.mockImplementationOnce(async () => err('invalidArgument')),
    setAnswer: (v: boolean) => (answer = v),
    hoverOf: () => hide.hoverId(),
    lastVolumes: () => settingsUpdate.mock.lastCall![0].hideVolume!.volumes,
  };
}

describe('UT-6858 follow・startCreate(null) → place → save', () => {
  it('a〜d', async () => {
    const h = harness();
    // a. 組が変わった時だけ一覧を引く
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.volumes()).toHaveLength(1);
    h.hide.volumes.set([]);
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.volumes()).toHaveLength(0);
    h.hide.follow(null);
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.volumes()).toHaveLength(1);
    // b. 置く前の追加のセッション
    h.hide.startCreate(null);
    const s = h.hide.session()!;
    expect(s.kind).toBe('create');
    expect(s.shape).toBeNull();
    expect(s.name).toBe('スペースクリア 2');
    expect(h.hide.placing()).toBe(true);
    expect(h.hide.editing()).toBe(true);
    expect(h.beforeStart).toHaveBeenCalledTimes(1);
    expect(h.hide.saveBlock()).toBe('notPlaced');
    // c. 置く
    h.hide.place([10, 20, 3]);
    expect(h.hide.placing()).toBe(false);
    const shape = h.hide.session()!.shape!;
    expect(shape.kind).toBe('rect');
    expect(shape.vertices).toEqual([
      [9, 19],
      [11, 19],
      [11, 21],
      [9, 21],
    ]);
    expect([shape.bottom, shape.top]).toEqual([3, 4]);
    // 置いた後は置き直さない
    h.hide.place([0, 0, 0]);
    expect(h.hide.session()!.shape).toBe(shape);
    // d. 保存
    h.hide.save();
    await flush();
    const list = h.lastVolumes();
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({ id: 'new1', shape: 'rect', enabled: true, name: 'スペースクリア 2' });
    expect(h.hide.session()).toBeNull();
    expect(h.hide.editing()).toBe(false);
  });
});

describe('UT-6859 startEdit・shapes・save・cancel', () => {
  it('a〜c', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y', false)] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.shapes()).toHaveLength(1);
    // a
    h.hide.startEdit('x');
    expect(h.hide.shapes()).toHaveLength(0);
    const s = h.hide.session()!;
    expect(s).toMatchObject({ kind: 'edit', targetId: 'x', mode: 'shape', name: 'X' });
    expect(s.shape).toEqual({ kind: 'polygon', vertices: vol('x', 'X').vertices, bottom: 0, top: 3 });
    expect(h.beforeStart).toHaveBeenCalledTimes(1);
    // b. 高さを 1〜4 にして保存すると同じ行を置き換えて入切を保つ
    h.hide.setShape({ ...s.shape!, bottom: 1, top: 4 });
    h.hide.save();
    await flush();
    expect(h.lastVolumes()[0]).toMatchObject({ id: 'x', enabled: true, bottom: 1, top: 4 });
    expect(h.hide.shapes()).toHaveLength(1);
    // c. cancel は保存しない
    const saves = h.settingsUpdate.mock.calls.length;
    h.hide.startEdit('y');
    h.hide.setShape({ ...h.hide.session()!.shape!, top: 9 });
    h.hide.cancel();
    expect(h.settingsUpdate.mock.calls.length).toBe(saves);
    expect(h.hide.volumes()[1]).toEqual(vol('y', 'Y', false));
    expect(h.hide.session()).toBeNull();
    // 切っている立体の編集の保存は切りのまま
    h.hide.startEdit('y');
    h.hide.save();
    await flush();
    expect(h.lastVolumes()[1]!.enabled).toBe(false);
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

describe('UT-6861 mapMove・mapCancel・セッションの間', () => {
  it('a〜c', async () => {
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
    h.hide.startCreate([0, 0, 0]);
    const n = h.settingsUpdate.mock.calls.length;
    h.hide.mapMove(base, 1, 1, true);
    expect(h.hide.volumes()[0]).toEqual(base);
    expect(h.settingsUpdate.mock.calls.length).toBe(n);
    h.hide.cancel();
    // サイトを閉じた間は何もしない
    h.hide.follow(null);
    h.hide.mapMove(base, 1, 1, true);
    h.hide.mapCancel(base);
    expect(h.hide.volumes()).toEqual([]);
  });
});

describe('UT-6867 created は新規の保存だけで置き、focus は選んで入りにし、セッションが無ければ視点をその立体へ寄せる', () => {
  it('a. created', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.created()).toBeNull();
    h.hide.startCreate([0, 0, 0]);
    h.hide.save();
    expect(h.hide.created()).toEqual({ id: 'new1', name: 'スペースクリア 2', seq: 1 });
    // 直しの保存では置かない。
    h.hide.startEdit('x');
    h.hide.setName('直した');
    h.hide.save();
    await flush();
    expect(h.hide.created()).toEqual({ id: 'new1', name: 'スペースクリア 2', seq: 1 });
    h.hide.startCreate([5, 5, 0]);
    h.hide.save();
    expect(h.hide.created()).toEqual({ id: 'new2', name: 'スペースクリア 1', seq: 2 });
  });
  it('b. focus', async () => {
    const h = harness({ volumes: [vol('x', 'X', false), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.focus('none');
    expect(h.hide.selectedId()).toBeNull();
    expect(h.fit).not.toHaveBeenCalled();
    h.hide.focus('x');
    await flush();
    expect(h.hide.selectedId()).toBe('x');
    expect(h.hide.volumes()[0]!.enabled).toBe(true);
    expect(h.lastVolumes()[0]!.enabled).toBe(true);
    expect(h.fit).toHaveBeenCalledTimes(1);
    expect(h.fit.mock.calls[0]![0]).toEqual([1, 1, 1.5]);
    expect(h.fit.mock.calls[0]![1]).toBeCloseTo(Math.hypot(2, 2, 3) / 2, 9);
    // セッションの間は選ぶだけ(寄せない・保存しない)
    const saves = h.settingsUpdate.mock.calls.length;
    h.hide.startEdit('x');
    h.hide.focus('y');
    expect(h.hide.selectedId()).toBe('y');
    expect(h.fit).toHaveBeenCalledTimes(1);
    expect(h.settingsUpdate.mock.calls.length).toBe(saves);
    expect(h.hide.session()!.targetId).toBe('x');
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
    // セッションの間は確認を開かずに何もしない。
    h.hide.startEdit('z');
    const asked = h.confirmRemoveMany.mock.calls.length;
    expect(await h.hide.removeMany(['z'])).toBe(false);
    expect(h.confirmRemoveMany.mock.calls.length).toBe(asked);
    expect(h.hide.volumes()).toHaveLength(1);
  });
  it('c. focus(id, false)', () => {
    const h = harness({ volumes: [vol('x', 'X', false)] });
    const fit = h.fit;
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const saves = h.settingsUpdate.mock.calls.length;
    h.hide.focus('x', false);
    expect(h.hide.selectedId()).toBe('x');
    expect(h.hide.volumes()[0]!.enabled).toBe(false);
    expect(h.settingsUpdate.mock.calls.length).toBe(saves);
    expect(fit).toHaveBeenCalledTimes(1);
  });
});

describe('UT-7236 startCreate は beforeStart の後に既定の名前で追加のセッションを始め、点があれば置いた後、place は置く前のときだけ', () => {
  it('a〜c', () => {
    const h = harness({ volumes: [vol('x', 'スペースクリア 1'), vol('y', 'スペースクリア 3')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.startCreate([1, 2, 3]);
    expect(h.beforeStart).toHaveBeenCalledTimes(1);
    const s = h.hide.session()!;
    expect(s.name).toBe('スペースクリア 2');
    expect(s.shape!.vertices[0]).toEqual([0, 1]);
    expect(h.hide.placing()).toBe(false);
    h.hide.cancel();
    h.hide.startCreate(null);
    expect(h.hide.placing()).toBe(true);
    h.hide.place([5, 5, 0]);
    expect(h.hide.session()!.shape!.vertices[2]).toEqual([6, 6]);
  });
});

describe('UT-7237 canStart の偽の条件と、そのとき startCreate・startEdit は beforeStart も呼ばない', () => {
  it('a〜e', () => {
    const h = harness();
    // a. サイトを開いていない
    expect(h.hide.canStart()).toBe(false);
    h.hide.startCreate(null);
    expect(h.hide.session()).toBeNull();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.canStart()).toBe(true);
    // b. サイトの箱が無い
    h.setBounds(null);
    h.hide.follow({ instanceId: 'A', siteId: 2 });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.canStart()).toBe(false);
    h.setBounds(SITE_BOX);
    h.hide.follow({ instanceId: 'A', siteId: 2 });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // c. busy
    h.setBusy(true);
    h.hide.follow({ instanceId: 'A', siteId: 2 });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.canStart()).toBe(false);
    h.hide.startCreate(null);
    h.hide.startEdit('x');
    expect(h.beforeStart).not.toHaveBeenCalled();
    expect(h.hide.session()).toBeNull();
    h.setBusy(false);
    h.hide.follow({ instanceId: 'A', siteId: 2 });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // d. セッションの間
    h.hide.startEdit('x');
    expect(h.hide.canStart()).toBe(false);
    h.hide.startCreate(null);
    expect(h.hide.session()!.kind).toBe('edit');
    expect(h.beforeStart).toHaveBeenCalledTimes(1);
    h.hide.cancel();
    // e. 64 個に達していると追加だけ始められない(編集は始められる)
    h.hide.volumes.set(Array.from({ length: 64 }, (_, i) => vol(`v${i}`, `V${i}`)));
    expect(h.hide.canStart()).toBe(true);
    expect(h.hide.canAdd()).toBe(false);
    h.hide.startCreate(null);
    expect(h.hide.session()).toBeNull();
    h.hide.startEdit('v0');
    expect(h.hide.session()!.targetId).toBe('v0');
    // 無い ID の編集は何もしない
    h.hide.cancel();
    h.hide.startEdit('none');
    expect(h.hide.session()).toBeNull();
  });
});

describe('UT-7238 save は saveBlock があれば何もせず、保存に失敗しても帯を出してセッションを終え、saveBlock の signal はセッションの理由を写す', () => {
  it('a〜c', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.saveBlock()).toBeNull();
    h.hide.startCreate(null);
    expect(h.hide.saveBlock()).toBe('notPlaced');
    const saves = h.settingsUpdate.mock.calls.length;
    h.hide.save();
    expect(h.settingsUpdate.mock.calls.length).toBe(saves);
    h.hide.place([0, 0, 0]);
    h.hide.setName('  ');
    expect(h.hide.saveBlock()).toBe('nameEmpty');
    h.hide.save();
    expect(h.hide.session()).not.toBeNull();
    h.hide.setName('A');
    h.setFail();
    h.hide.save();
    await flush();
    expect(h.notices.notices().some((x) => x.target === NOTICE_HIDE_VOLUME && x.kind === 'hideVolumeSaveFailed')).toBe(true);
    expect(h.hide.session()).toBeNull();
    expect(h.hide.volumes().map((v) => v.name)).toEqual(['スペースクリア 1', 'A']);
    // newId が無ければ crypto.randomUUID
    const h2 = new HideVolumeService({
      settings: { settings: () => DEFAULT_SETTINGS, patch: async () => true } as never,
      notices: new NoticeService(),
      bounds: () => SITE_BOX,
      busy: () => false,
      nameFor: (k) => `N${k}`,
      confirmRemove: async () => true,
      confirmRemoveMany: async () => true,
    });
    h2.follow({ instanceId: 'B', siteId: 1 });
    h2.startCreate([0, 0, 0]);
    h2.save();
    expect(h2.volumes()[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('UT-7239 サービスの遷移の口は純関数を当て、setShape は形と知らせを置き、removeSelected は拒まれると知らせだけ、shapes は直している立体を外す', () => {
  it('a〜d', () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.startEdit('x');
    expect(h.hide.shapes()).toHaveLength(1);
    h.hide.setMode('move');
    h.hide.setSpace('site');
    h.hide.setMoveStep(100);
    h.hide.nudgeMove('x', 1);
    expect(h.hide.session()!.shape!.vertices[0]).toEqual([0.1, 0]);
    h.hide.setRotateStep(90);
    h.hide.nudgeRotate(1);
    const v = h.hide.session()!.shape!.vertices;
    expect(v[0]![0]).toBeCloseTo(2.1, 9);
    expect(v[0]![1]).toBeCloseTo(0, 9);
    h.hide.setRelocation({ limit: 'horizontal' });
    expect(h.hide.session()!.relocation.limit).toBe('horizontal');
    h.hide.setMode('shape');
    h.hide.selectVertex(1);
    expect(h.hide.session()!.selected).toBe(1);
    // setShape は形と知らせを置く
    const shape = h.hide.session()!.shape!;
    h.hide.setShape(shape, 'intersect');
    expect(h.hide.session()!.notice).toBe('intersect');
    // removeSelected: 4 頂点から 1 つ消せる → 3 頂点で拒む
    h.hide.removeSelected();
    expect(h.hide.session()!.shape!.vertices).toHaveLength(3);
    expect(h.hide.session()!.selected).toBe(0);
    h.hide.removeSelected();
    expect(h.hide.session()!.shape!.vertices).toHaveLength(3);
    expect(h.hide.session()!.notice).toBe('minVertices');
    // 矩形のポリゴン化と名前
    h.hide.cancel();
    h.hide.startCreate([0, 0, 0]);
    h.hide.toPolygon();
    expect(h.hide.session()!.shape!.kind).toBe('polygon');
    h.hide.setName('名前');
    expect(h.hide.session()!.name).toBe('名前');
    // 未選択の removeSelected は何もしない
    const before = h.hide.session();
    h.hide.removeSelected();
    expect(h.hide.session()).toBe(before);
  });
});

describe('UT-7240 setHover・fitSession・focusRow', () => {
  it('a〜c', () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a
    h.hide.setHover('x');
    expect(h.hoverOf()).toBe('x');
    h.hide.setHover('none');
    expect(h.hoverOf()).toBeNull();
    h.hide.setHover(null);
    expect(h.hoverOf()).toBeNull();
    // b
    h.hide.fitSession();
    h.hide.startCreate(null);
    h.hide.fitSession();
    expect(h.fit).not.toHaveBeenCalled();
    h.hide.place([10, 10, 0]);
    h.hide.fitSession();
    expect(h.fit).toHaveBeenCalledTimes(1);
    expect(h.fit.mock.calls[0]![0]).toEqual([10, 10, 0.5]);
    h.hide.cancel();
    // c. focusRow はセッションの間も寄せ、直している立体はセッションの形の球
    h.hide.startEdit('x');
    h.hide.setShape({ ...h.hide.session()!.shape!, top: 7 });
    h.hide.focusRow('x');
    expect(h.hide.selectedId()).toBe('x');
    expect(h.fit.mock.lastCall![0]).toEqual([1, 1, 3.5]);
    h.hide.focusRow('y');
    expect(h.fit.mock.lastCall![0]).toEqual([1, 1, 1.5]);
    const n = h.fit.mock.calls.length;
    h.hide.focusRow('none');
    expect(h.fit.mock.calls.length).toBe(n);
  });
});

describe('UT-7241 サービスのセッションの分岐', () => {
  it('a〜c', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a. 組が変わる follow はセッションを捨てて選択とホバーを外す
    h.hide.selectVolume('x');
    h.hide.setHover('y');
    h.hide.startEdit('x');
    h.hide.follow({ instanceId: 'A', siteId: 2 });
    expect(h.hide.session()).toBeNull();
    expect(h.hide.selectedId()).toBeNull();
    expect(h.hoverOf()).toBeNull();
    // b. セッションの間の remove・startEdit は何もしない
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.startEdit('x');
    await h.hide.remove('y');
    expect(h.confirmRemove).not.toHaveBeenCalled();
    h.hide.startEdit('y');
    expect(h.hide.session()!.targetId).toBe('x');
    h.hide.cancel();
    // c. セッションが無いときの cancel・removeSelected・setShape・遷移は何もしない
    h.hide.cancel();
    h.hide.removeSelected();
    h.hide.setShape({ kind: 'rect', vertices: [], bottom: 0, top: 1 });
    h.hide.setMode('move');
    h.hide.place([0, 0, 0]);
    expect(h.hide.session()).toBeNull();
    // 置く前の setShape は受けない
    h.hide.startCreate(null);
    h.hide.setShape({ kind: 'rect', vertices: [], bottom: 0, top: 1 });
    expect(h.hide.session()!.shape).toBeNull();
    // remove: 無い ID は何もせず、選んでいない立体の削除は選択を保つ
    h.hide.cancel();
    await h.hide.remove('none');
    h.hide.selectVolume('x');
    await h.hide.remove('y');
    expect(h.hide.selectedId()).toBe('x');
    // setAll は空の一覧で保存しない、detachView の後は寄せない
    h.hide.follow({ instanceId: 'Z', siteId: 1 });
    const n = h.settingsUpdate.mock.calls.length;
    h.hide.setAll(true);
    expect(h.settingsUpdate.mock.calls.length).toBe(n);
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.detachView();
    h.hide.focusRow('x');
    expect(h.fit).not.toHaveBeenCalled();
  });
});
