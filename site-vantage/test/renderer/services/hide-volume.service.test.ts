// hide-volume.service.ts(詳細設計 §62.7・§62.26.4。hide-volume-8.yml の UT-8695。単体試験仕様 test-unit/hide-volume.yml の UT-6858〜UT-6860・UT-6867・UT-6883、hide-volume-3.yml の UT-7236〜UT-7241、
// hide-volume-5.yml の UT-7280〜UT-7286)。
// TestBed を使わず、実物の SettingsService と NoticeService を偽の bridge の上で作る。視点の口 HideVolumeViewPort は camera・aspect・placeViewAt を記録する偽物。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { HIDE_VOLUME_LIMITS, type HideVolume } from '../../../src/shared/hide-volume.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { HideVolumeService, NOTICE_HIDE_VOLUME, type HideVolumeViewPort } from '../../../src/renderer/services/hide-volume.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { hideViewpoint, hideVolumeBox } from '../../../src/renderer/view/hide-volume.ts';
import { nudgeMove, nudgeRotate, setMode, startCreateSession, toPolygon } from '../../../src/renderer/view/hide-volume-session.ts';

const SITE_BOX: Box3 = { min: [0, 0, -1.234], max: [50, 20, 16.001] };
const CAMERA: CloudCamera = { position: [11, 1, 1], yaw: 180, pitch: 0, fov: 60 };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const vol = (id: string, name: string, enabled = true, shape: 'rect' | 'polygon' = 'polygon', top = 3): HideVolume => ({
  id,
  name,
  version: 2,
  origin: [0, 0, 0],
  orientationDeg: [0, 0, 0],
  shape,
  vertices: [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ],
  bottom: 0,
  top,
  enabled,
});
const many = (n: number, enabled = true, prefix = 'v'): HideVolume[] => Array.from({ length: n }, (_, i) => vol(`${prefix}${i}`, `${prefix.toUpperCase()}${i}`, enabled));

function harness(options: { volumes?: HideVolume[]; bounds?: Box3 | null; camera?: CloudCamera | null; aspect?: number; attach?: boolean } = {}) {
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
  const confirmRemoveMany = vi.fn(async (_count: number, _excluded: number) => answer);
  const beforeStart = vi.fn();
  const hide = new HideVolumeService({ settings, notices, bounds: () => bounds, busy: () => busy, nameFor: (k) => `スペースクリア ${k}`, confirmRemoveMany, beforeStart, newId: () => `new${++n}` });
  const camera = options.camera === undefined ? CAMERA : options.camera;
  const aspect = options.aspect ?? 2;
  const place = vi.fn<HideVolumeViewPort['placeViewAt']>();
  const view: HideVolumeViewPort = { camera: () => camera, aspect: () => aspect, placeViewAt: place };
  if (options.attach !== false) hide.attachView(view);
  return {
    hide,
    place,
    view,
    camera,
    aspect,
    notices,
    settingsUpdate,
    confirmRemoveMany,
    beforeStart,
    saves: () => settingsUpdate.mock.calls.length,
    setBounds: (b: Box3 | null) => (bounds = b),
    setBusy: (v: boolean) => (busy = v),
    setSaved: (v: boolean) => (saved = v),
    setFail: () => settingsUpdate.mockImplementationOnce(async () => err('invalidArgument')),
    setAnswer: (v: boolean) => (answer = v),
    hoverOf: () => hide.hoverId(),
    lastVolumes: () => settingsUpdate.mock.lastCall![0].hideVolume!.volumes,
  };
}

describe('UT-6858 follow・startCreate(null) → place → save で除去 OFF・形状 非表示の矩形を末尾に足す', () => {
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
    expect(shape).toEqual({
      kind: 'rect',
      origin: [10, 20, 3],
      orientationDeg: [0, 0, 0],
      vertices: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      bottom: 0,
      top: 1,
    });
    h.hide.place([0, 0, 0]);
    expect(h.hide.session()!.shape).toBe(shape);
    // d. 保存(除去 OFF・形状 非表示)
    h.hide.save();
    await flush();
    const list = h.lastVolumes();
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({ id: 'new1', version: 2, shape: 'rect', enabled: false, name: 'スペースクリア 2' });
    expect(h.hide.outlined().has('new1')).toBe(false);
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
    expect(s.shape).toEqual({ kind: 'polygon', origin: [0, 0, 0], orientationDeg: [0, 0, 0], vertices: vol('x', 'X').vertices, bottom: 0, top: 3 });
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

describe('UT-6860 toggle・shapes・enabledCount・保存の失敗', () => {
  it('a. 入切', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.toggle('x', false);
    await flush();
    expect(h.lastVolumes().map((v) => v.enabled)).toEqual([false, true]);
    expect(h.hide.shapes()).toHaveLength(1);
    expect(h.hide.shapes()[0]).toEqual({ origin: [0, 0, 0], orientationDeg: [0, 0, 0], vertices: vol('y', 'Y').vertices, bottom: 0, top: 3 });
    expect(h.hide.enabledCount()).toBe(1);
    h.hide.toggle('x', true);
    await flush();
    expect(h.lastVolumes().map((v) => v.enabled)).toEqual([true, true]);
  });
  it('b. 保存の失敗と成功', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.setFail();
    h.hide.toggle('y', false);
    await flush();
    expect(h.notices.notices().some((x) => x.target === NOTICE_HIDE_VOLUME && x.kind === 'hideVolumeSaveFailed')).toBe(true);
    h.hide.toggle('y', true);
    await flush();
    expect(h.notices.notices().some((x) => x.target === NOTICE_HIDE_VOLUME)).toBe(false);
  });
});

describe('UT-6867 created は新規の保存だけで置き、focus は切っていれば入りにして立体を見る視点へ移す', () => {
  it('a. created', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.created()).toBeNull();
    h.hide.startCreate([0, 0, 0]);
    h.hide.save();
    expect(h.hide.created()).toEqual({ id: 'new1', name: 'スペースクリア 2', seq: 1 });
    h.hide.startEdit('x');
    h.hide.setName('直した');
    h.hide.save();
    await flush();
    expect(h.hide.created()).toEqual({ id: 'new1', name: 'スペースクリア 2', seq: 1 });
    h.hide.startCreate([5, 5, 0]);
    h.hide.save();
    expect(h.hide.created()).toEqual({ id: 'new2', name: 'スペースクリア 1', seq: 2 });
  });
  it('b〜d. focus', async () => {
    const h = harness({ volumes: [vol('x', 'X', false), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // b
    const saves0 = h.saves();
    h.hide.focus('none');
    expect(h.saves()).toBe(saves0);
    expect(h.place).not.toHaveBeenCalled();
    h.hide.focus('x');
    await flush();
    expect(h.hide.volumes()[0]!.enabled).toBe(true);
    expect(h.lastVolumes()[0]!.enabled).toBe(true);
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.place.mock.calls[0]![1]).toEqual([1, 1, 1.5]);
    const vp = hideViewpoint(hideVolumeBox(vol('x', 'X')), CAMERA, 2);
    expect(h.place.mock.calls[0]![0]).toEqual(vp.camera);
    // c. 直している立体は入切を替えず、セッションの形で視点を移す
    h.hide.toggle('x', false);
    await flush();
    h.hide.startEdit('x');
    h.hide.setShape({ ...h.hide.session()!.shape!, top: 7 });
    const saves = h.saves();
    h.hide.focus('x');
    expect(h.saves()).toBe(saves);
    expect(h.hide.volumes()[0]!.enabled).toBe(false);
    expect(h.place).toHaveBeenCalledTimes(2);
    expect(h.place.mock.lastCall![1]).toEqual([1, 1, 3.5]);
    expect(h.hide.session()!.targetId).toBe('x');
  });
  it('d. 入り 64 個のとき切りの z は入らず知らせ、視点は移す', () => {
    const h = harness({ volumes: [...many(64), vol('z', 'Z', false)] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const saves = h.saves();
    h.hide.focus('z');
    expect(h.hide.volumes()[64]!.enabled).toBe(false);
    expect(h.hide.notice()).toBe('hideLimit');
    expect(h.saves()).toBe(saves);
    expect(h.place).toHaveBeenCalledTimes(1);
  });
});

describe('UT-6883 setEnabled はまとめて入切を替えて変わるときだけ保存し、removeMany は確認(件数)の後に除いて outlined から消す', () => {
  it('a. setEnabled', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y'), vol('z', 'Z', false)] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.setEnabled(['x', 'z', 'none'], false);
    await flush();
    expect(h.lastVolumes().map((v) => v.enabled)).toEqual([false, true, false]);
    const saves = h.saves();
    h.hide.setEnabled(['x', 'z'], false);
    h.hide.setEnabled([], true);
    expect(h.saves()).toBe(saves);
    h.hide.setEnabled(['x', 'y', 'z'], true);
    await flush();
    expect(h.lastVolumes().map((v) => v.enabled)).toEqual([true, true, true]);
    expect(h.hide.notice()).toBeNull();
  });
  it('b. removeMany', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y'), vol('z', 'Z')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.setOutlinedMany(['x', 'y'], true);
    expect(await h.hide.removeMany(['none'])).toBe(false);
    expect(h.confirmRemoveMany).not.toHaveBeenCalled();
    h.setAnswer(false);
    expect(await h.hide.removeMany(['x', 'y', 'none'])).toBe(false);
    expect(h.confirmRemoveMany.mock.lastCall![0]).toBe(2);
    expect(h.hide.volumes()).toHaveLength(3);
    h.setAnswer(true);
    expect(await h.hide.removeMany(['x', 'y'])).toBe(true);
    await flush();
    expect(h.lastVolumes().map((v) => v.id)).toEqual(['z']);
    expect([...h.hide.outlined()]).toEqual([]);
  });
});

describe('UT-7236 startCreate は beforeStart の後に既定の名前で追加のセッションを始め、点があれば置いた後、place は置く前のときだけ', () => {
  it('a〜f', () => {
    const h = harness({ volumes: [] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a
    h.hide.startCreate([1, 2, 3]);
    expect(h.beforeStart).toHaveBeenCalledTimes(1);
    const s = h.hide.session()!;
    expect(s.name).toBe('スペースクリア 1');
    expect(h.hide.placing()).toBe(false);
    expect(s.shape).toEqual({
      kind: 'rect',
      origin: [1, 2, 3],
      orientationDeg: [0, 0, 0],
      vertices: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      bottom: 0,
      top: 1,
    });
    // d. 置いた後の place は形を変えない
    h.hide.place([0, 0, 0]);
    expect(h.hide.session()!.shape).toBe(s.shape);
    h.hide.cancel();
    // e. セッションが無いときの place
    h.hide.place([0, 0, 0]);
    expect(h.hide.session()).toBeNull();
    // b
    h.hide.volumes.set([vol('p', 'スペースクリア 1'), vol('q', ' スペースクリア 2 ')]);
    h.hide.startCreate(null);
    expect(h.hide.session()!.name).toBe('スペースクリア 3');
    expect(h.hide.placing()).toBe(true);
    h.hide.cancel();
    // c
    const h2 = new HideVolumeService({
      settings: { settings: () => DEFAULT_SETTINGS, patch: async () => true } as never,
      notices: new NoticeService(),
      bounds: () => SITE_BOX,
      busy: () => false,
      nameFor: (k) => `Clear ${k}`,
      confirmRemoveMany: async () => true,
      beforeStart: () => {},
    });
    h2.follow({ instanceId: 'B', siteId: 1 });
    h2.startCreate(null);
    expect(h2.session()!.name).toBe('Clear 1');
    // f. 70 個(入り 64 個)でも始められる
    const h3 = harness({ volumes: [...many(64), ...many(6, false, 'w')] });
    h3.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h3.hide.volumes()).toHaveLength(70);
    expect(h3.hide.canStart()).toBe(true);
    h3.hide.startCreate(null);
    expect(h3.hide.session()).not.toBeNull();
  });
});

describe('UT-8885 startCreate と place は面の法線を受けて置く向きを決め、法線を省けば床の置き方(詳細設計 §62.25.11)', () => {
  it('a〜c', () => {
    const h = harness({ volumes: [] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a. メニューの入口: 壁の法線で垂直に置いた後で始まる
    h.hide.startCreate([50, 64, 1.5], [1, 0, 0]);
    expect(h.hide.session()!.shape).toMatchObject({ origin: [50, 64, 1.5], orientationDeg: [90, 0, 90], bottom: 0, top: 1 });
    h.hide.cancel();
    // b. 追加 → 置く: 天井の法線で上面を押した点にして置く
    h.hide.startCreate(null);
    h.hide.place([4.25, 3.1, 2.7], [0, 0, -1]);
    expect(h.hide.session()!.shape).toMatchObject({ origin: [4.25, 3.1, 1.7], orientationDeg: [0, 0, 0] });
    h.hide.cancel();
    // c. 法線を省くと床の置き方
    h.hide.startCreate(null);
    h.hide.place([1, 2, 3]);
    expect(h.hide.session()!.shape).toMatchObject({ origin: [1, 2, 3], orientationDeg: [0, 0, 0] });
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
    // e. 無い ID の編集は何もしない
    h.hide.cancel();
    h.hide.startEdit('none');
    expect(h.hide.session()).toBeNull();
    // f
    expect(h.hide.canStart()).toBe(true);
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
      confirmRemoveMany: async () => true,
      beforeStart: () => {},
    });
    h2.follow({ instanceId: 'B', siteId: 1 });
    h2.startCreate([0, 0, 0]);
    h2.save();
    expect(h2.volumes()[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('UT-7239 サービスの遷移の口は純関数を当て、setShape は形と知らせを置き、removeSelected は拒まれると知らせだけ、shapes は直している立体を外す', () => {
  it('a〜d', () => {
    const h = harness({
      volumes: [
        vol('x', 'X'),
        {
          ...vol('y', 'Y'),
          vertices: [
            [0, 0],
            [2, 0],
            [0, 2],
          ],
        },
      ],
    });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a. 純関数を同じ順に当てた値
    h.hide.startCreate([0, 0, 0]);
    h.hide.toPolygon();
    h.hide.setMode('move');
    h.hide.nudgeMove('x', 1);
    h.hide.nudgeRotate('z', 1);
    const expected = nudgeRotate(nudgeMove(setMode(toPolygon(startCreateSession('スペースクリア 1', [0, 0, 0])), 'move'), 'x', 1), 'z', 1);
    expect(h.hide.session()).toEqual(expected);
    // b
    const shape = h.hide.session()!.shape!;
    h.hide.setShape(shape, 'intersect');
    expect(h.hide.session()!.shape).toBe(shape);
    expect(h.hide.session()!.notice).toBe('intersect');
    h.hide.cancel();
    // c
    h.hide.startEdit('y');
    h.hide.selectVertex(0);
    h.hide.removeSelected();
    expect(h.hide.session()!.shape!.vertices).toHaveLength(3);
    expect(h.hide.session()!.notice).toBe('minVertices');
    // d
    expect(h.hide.shapes()).toEqual([{ origin: [0, 0, 0], orientationDeg: [0, 0, 0], vertices: vol('x', 'X').vertices, bottom: 0, top: 3 }]);
    expect(h.hide.editing()).toBe(true);
    // 残りの口(名前・座標系・量・再配置)と知らせだけの reject
    h.hide.setName('名前');
    h.hide.setSpace('site');
    h.hide.setMoveStep(100);
    h.hide.setRotateStep(90);
    h.hide.setRelocation({ limit: 'horizontal' });
    const t = h.hide.session()!;
    expect([t.name, t.space, t.moveStepMm, t.rotateStepDeg, t.relocation.limit]).toEqual(['名前', 'site', 100, 90, 'horizontal']);
    h.hide.reject('vertexLimit');
    expect(h.hide.session()!.notice).toBe('vertexLimit');
    expect(h.hide.session()!.shape).toBe(t.shape);
  });
});

describe('UT-7240 setHover・viewSession・viewVolume', () => {
  it('a〜e', () => {
    const h = harness({ volumes: [vol('x', 'X'), { ...vol('y', 'Y'), vertices: [[4, 4], [6, 4], [6, 8], [4, 8]] }] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a
    h.hide.setHover('x');
    expect(h.hoverOf()).toBe('x');
    h.hide.setHover('none');
    expect(h.hoverOf()).toBeNull();
    h.hide.setHover(null);
    expect(h.hoverOf()).toBeNull();
    // b
    h.hide.viewSession();
    h.hide.startCreate(null);
    h.hide.viewSession();
    expect(h.place).not.toHaveBeenCalled();
    // c
    h.hide.cancel();
    h.hide.startCreate([10, 10, 0]);
    h.hide.viewSession();
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.place.mock.calls[0]![1]).toEqual([10, 10, 0.5]);
    h.hide.cancel();
    // d
    const saves = h.saves();
    h.hide.viewVolume('x');
    expect(h.place.mock.lastCall![1]).toEqual([1, 1, 1.5]);
    expect(h.place.mock.lastCall![0]).toEqual(hideViewpoint(hideVolumeBox(vol('x', 'X')), CAMERA, 2).camera);
    expect(h.saves()).toBe(saves);
    expect(h.hide.outlined().size).toBe(0);
    expect(h.hide.volumes().every((v) => v.enabled)).toBe(true);
    // e
    h.hide.startEdit('x');
    h.hide.setShape({ ...h.hide.session()!.shape!, top: 7 });
    h.hide.viewVolume('x');
    expect(h.place.mock.lastCall![1]).toEqual([1, 1, 3.5]);
    h.hide.viewVolume('y');
    expect(h.place.mock.lastCall![1]).toEqual([5, 6, 1.5]);
    expect(h.hide.session()!.targetId).toBe('x');
  });
});

describe('UT-7241 サービスのセッションの分岐', () => {
  it('a〜d', () => {
    const h = harness({ volumes: [...many(64), vol('x', 'X', false), vol('y', 'Y')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a. 組が変わる follow はセッションを捨てて形状の表示・ホバー・知らせを外す
    h.hide.setOutlined('x', true);
    h.hide.setHover('x');
    h.hide.toggle('x', true);
    expect(h.hide.notice()).toBe('hideLimit');
    h.hide.startEdit('x');
    h.hide.follow({ instanceId: 'A', siteId: 2 });
    expect(h.hide.session()).toBeNull();
    expect(h.hide.outlined().size).toBe(0);
    expect(h.hoverOf()).toBeNull();
    expect(h.hide.notice()).toBeNull();
    // b. セッションの間の startEdit は何もしない
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.startCreate(null);
    h.hide.startEdit('x');
    expect(h.hide.session()!.kind).toBe('create');
    h.hide.cancel();
    // c. セッションが無いときの cancel・removeSelected・setShape・遷移は何もしない
    const saves = h.saves();
    h.hide.cancel();
    h.hide.removeSelected();
    h.hide.setShape({ kind: 'rect', origin: [0, 0, 0], orientationDeg: [0, 0, 0], vertices: [], bottom: 0, top: 1 }, null);
    h.hide.reject('intersect');
    h.hide.setMode('move');
    expect(h.hide.session()).toBeNull();
    expect(h.saves()).toBe(saves);
    // 置く前の setShape は受けない
    h.hide.startCreate(null);
    h.hide.setShape({ kind: 'rect', origin: [0, 0, 0], orientationDeg: [0, 0, 0], vertices: [], bottom: 0, top: 1 });
    expect(h.hide.session()!.shape).toBeNull();
    h.hide.cancel();
    // d. 頂点を選んでいない多角形の removeSelected
    h.hide.startEdit('y');
    const before = h.hide.session();
    h.hide.removeSelected();
    expect(h.hide.session()).toBe(before);
  });
});

describe('UT-7280 setOutlined・setOutlinedMany は形状の表示の集合だけを替えて保存しない', () => {
  it('a〜d', () => {
    const h = harness({ volumes: [...many(64), vol('x', 'X'), vol('y', 'Y', false), vol('z', 'Z')].slice(62) });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const saves = h.saves();
    // a
    expect(h.hide.outlined().size).toBe(0);
    // b
    h.hide.setOutlined('y', true);
    expect([...h.hide.outlined()]).toEqual(['y']);
    h.hide.setOutlined('y', false);
    expect(h.hide.outlined().size).toBe(0);
    expect(h.hide.volumes().find((v) => v.id === 'y')!.enabled).toBe(false);
    // c
    h.hide.notice.set('hideLimit');
    h.hide.setOutlined('x', true);
    expect([...h.hide.outlined()]).toEqual(['x']);
    expect(h.hide.notice()).toBeNull();
    h.hide.setOutlined('x', false);
    // d
    h.hide.startEdit('z');
    h.hide.setOutlinedMany(['x', 'y', 'z', 'none'], true);
    expect([...h.hide.outlined()].sort()).toEqual(['x', 'y']);
    h.hide.setOutlinedMany(['x', 'y'], false);
    expect(h.hide.outlined().size).toBe(0);
    expect(h.saves()).toBe(saves);
  });
});

describe('UT-7281 toggle は除去 ON が 64 個のとき切りの立体を入れず hideLimit を置く', () => {
  it('a〜d', async () => {
    const h = harness({ volumes: [...many(64), vol('w', 'W', false)] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a
    const saves = h.saves();
    h.hide.toggle('w', true);
    expect(h.hide.volumes()[64]!.enabled).toBe(false);
    expect(h.hide.notice()).toBe('hideLimit');
    expect(h.saves()).toBe(saves);
    expect(h.hide.enabledCount()).toBe(64);
    // b
    h.hide.toggle('v0', false);
    await flush();
    expect(h.saves()).toBe(saves + 1);
    expect(h.hide.notice()).toBeNull();
    expect(h.hide.enabledCount()).toBe(63);
    // c
    h.hide.toggle('w', true);
    await flush();
    expect(h.lastVolumes()[64]!.enabled).toBe(true);
    expect(h.hide.enabledCount()).toBe(64);
    expect(h.hide.notice()).toBeNull();
    // d
    expect(HIDE_VOLUME_LIMITS.maxEnabled).toBe(64);
  });
});

describe('UT-7282 setEnabled の ON は一覧の順に 64 個まで入れ、shapes は先頭の 64 個だけ', () => {
  it('a. 一覧の順に入れる', async () => {
    const h = harness({ volumes: [...many(62), vol('p', 'P', false), vol('q', 'Q', false), vol('r', 'R', false)] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const saves = h.saves();
    h.hide.setEnabled(['r', 'q', 'p'], true);
    await flush();
    expect(h.saves()).toBe(saves + 1);
    expect(h.lastVolumes().slice(62).map((v) => v.enabled)).toEqual([true, true, false]);
    expect(h.hide.notice()).toBe('hideLimit');
  });
  it('b. 読んだ 70 個', () => {
    const h = harness({ volumes: many(70) });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.volumes()).toHaveLength(70);
    expect(h.hide.shapes()).toHaveLength(64);
    expect(h.hide.enabledCount()).toBe(70);
  });
  it('c. 変わる立体が無い', () => {
    const h = harness({ volumes: many(64) });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.notice.set('hideLimit');
    const saves = h.saves();
    h.hide.setEnabled(['v0'], true);
    expect(h.saves()).toBe(saves);
    expect(h.hide.notice()).toBeNull();
  });
});

describe('UT-7283 一覧を置き換えるときは outlined を残る ID だけに絞り、編集の保存は入切と形状の表示を保つ', () => {
  it('a〜c', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y', false)] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.setOutlinedMany(['x', 'y'], true);
    // a
    h.hide.startEdit('x');
    h.hide.setShape({ ...h.hide.session()!.shape!, top: 5 });
    h.hide.save();
    await flush();
    expect(h.lastVolumes()[0]).toMatchObject({ id: 'x', enabled: true, top: 5 });
    expect([...h.hide.outlined()].sort()).toEqual(['x', 'y']);
    // b
    const volumes = h.hide.volumes();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.volumes()).toBe(volumes);
    expect([...h.hide.outlined()].sort()).toEqual(['x', 'y']);
    // c
    h.hide.startCreate([0, 0, 0]);
    h.hide.save();
    await flush();
    expect(h.hide.volumes()).toHaveLength(3);
    expect([...h.hide.outlined()].sort()).toEqual(['x', 'y']);
  });
});

describe('UT-7284 removeMany はセッションの間も行い、直している立体を除く', () => {
  it('a〜c', async () => {
    const h = harness({ volumes: [vol('x', 'X'), vol('y', 'Y'), vol('z', 'Z')] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a
    h.hide.startEdit('z');
    expect(await h.hide.removeMany(['x', 'z'])).toBe(true);
    await flush();
    expect(h.confirmRemoveMany.mock.lastCall![0]).toBe(1);
    expect(h.lastVolumes().map((v) => v.id)).toEqual(['y', 'z']);
    expect(h.hide.session()!.targetId).toBe('z');
    // b
    const asked = h.confirmRemoveMany.mock.calls.length;
    expect(await h.hide.removeMany(['z'])).toBe(false);
    expect(h.confirmRemoveMany.mock.calls.length).toBe(asked);
    // c
    h.hide.cancel();
    h.hide.startCreate(null);
    expect(await h.hide.removeMany(['y'])).toBe(true);
    await flush();
    expect(h.lastVolumes().map((v) => v.id)).toEqual(['z']);
    expect(h.hide.placing()).toBe(true);
  });
});

describe('UT-7285 viewVolume と viewSession は視点の口から読んで hideViewpoint の値で placeViewAt を 1 回呼ぶ', () => {
  const X = vol('X', 'X', true, 'polygon', 2);
  it('a. attachView の前', () => {
    const h = harness({ volumes: [X], attach: false });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.viewVolume('X');
    expect(h.place).not.toHaveBeenCalled();
  });
  it('b. camera() が null', () => {
    const h = harness({ volumes: [X], camera: null });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.viewVolume('X');
    expect(h.place).not.toHaveBeenCalled();
  });
  it('c・d', () => {
    const h = harness({ volumes: [X] });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const saves = h.saves();
    h.hide.viewVolume('X');
    const vp = hideViewpoint(hideVolumeBox(X), CAMERA, 2);
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.place.mock.calls[0]).toEqual([vp.camera, vp.target]);
    expect(vp.target).toEqual([1, 1, 1]);
    h.hide.viewVolume('none');
    expect(h.place).toHaveBeenCalledTimes(1);
    // d
    h.hide.startCreate(null);
    h.hide.viewSession();
    expect(h.place).toHaveBeenCalledTimes(1);
    expect(h.hide.outlined().size).toBe(0);
    expect(h.hide.volumes()[0]!.enabled).toBe(true);
    expect(h.saves()).toBe(saves);
  });
});

describe('UT-7286 サービスの揃えた分の分岐', () => {
  it('a〜e', async () => {
    const h = harness({ volumes: many(64) });
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    // a
    const saves = h.saves();
    h.hide.toggle('v0', true);
    expect(h.hide.volumes()[0]!.enabled).toBe(true);
    expect(h.hide.notice()).toBeNull();
    expect(h.saves()).toBe(saves);
    // b
    h.hide.setEnabled(['v1', 'v2'], false);
    await flush();
    expect(h.saves()).toBe(saves + 1);
    expect(h.hide.notice()).toBeNull();
    h.hide.setEnabled([], false);
    expect(h.saves()).toBe(saves + 1);
    // c
    h.hide.setOutlinedMany([], true);
    expect(h.hide.outlined().size).toBe(0);
    // d
    h.hide.focus('none');
    expect(h.place).not.toHaveBeenCalled();
    h.hide.startEdit('v1');
    h.hide.focus('v1');
    expect(h.hide.volumes()[1]!.enabled).toBe(false);
    expect(h.place).toHaveBeenCalledTimes(1);
    h.hide.cancel();
    h.hide.focus('v3');
    expect(h.place).toHaveBeenCalledTimes(2);
    expect(h.saves()).toBe(saves + 1);
    // e
    expect(await h.hide.removeMany([])).toBe(false);
    expect(h.confirmRemoveMany).not.toHaveBeenCalled();
    // 一覧に無い ID の toggle・setOutlined は何もしない
    h.hide.toggle('none', true);
    h.hide.setOutlined('none', true);
    expect(h.hide.outlined().size).toBe(0);
    expect(h.saves()).toBe(saves + 1);
    // 確認の間にセッションで対象を直し始めたら除かない
    h.setAnswer(true);
    h.confirmRemoveMany.mockImplementationOnce(async () => {
      h.hide.startEdit('v5');
      return true;
    });
    expect(await h.hide.removeMany(['v5'])).toBe(false);
  });
});

describe('UT-8695 pointDisplay は設定の 2 つの真偽、editShape はセッションの置いた形、toggle* は押した側の鍵だけを設定へ書く(詳細設計 §62.26.4)', () => {
  it('UT-8695 a. 既定の pointDisplay は 2 つとも偽', () => {
    expect(harness().hide.pointDisplay()).toEqual({ insideOnly: false, highlight: false });
  });
  it('UT-8695 b. editShape はセッションが無い・置く前で null、置いた後・編集はセッションの形(姿勢・局所の形)で、形が変わると追随する', () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.editShape()).toBeNull();
    h.hide.startCreate(null);
    expect(h.hide.editShape()).toBeNull();
    h.hide.place([10, 20, 3]);
    const s = h.hide.session()!.shape!;
    expect(h.hide.editShape()).toEqual({ origin: s.origin, orientationDeg: s.orientationDeg, vertices: s.vertices, bottom: s.bottom, top: s.top });
    h.hide.nudgeMove('x', 1);
    expect(h.hide.editShape()!.origin).toEqual(h.hide.session()!.shape!.origin);
    expect(h.hide.editShape()!.origin).not.toEqual(s.origin);
    h.hide.cancel();
    expect(h.hide.editShape()).toBeNull();
    h.hide.startEdit('x');
    expect(h.hide.editShape()).toEqual({ origin: [0, 0, 0], orientationDeg: [0, 0, 0], vertices: vol('x', '').vertices, bottom: 0, top: 3 });
  });
  it('UT-8695 c. toggle* は押した側の鍵だけを 1 回書き、楽観の重ねで pointDisplay がすぐ変わる。セッションの有無によらない', async () => {
    const h = harness();
    h.hide.togglePointsHighlight();
    expect(h.settingsUpdate).toHaveBeenCalledTimes(1);
    expect(h.settingsUpdate.mock.lastCall![0]).toEqual({ panels: { hideVolume: { pointsHighlight: true } } });
    await flush();
    expect(h.hide.pointDisplay()).toEqual({ insideOnly: false, highlight: true });
    h.hide.togglePointsInsideOnly();
    expect(h.settingsUpdate.mock.lastCall![0]).toEqual({ panels: { hideVolume: { pointsInsideOnly: true } } });
    await flush();
    expect(h.hide.pointDisplay()).toEqual({ insideOnly: true, highlight: true });
    h.hide.togglePointsHighlight();
    expect(h.settingsUpdate.mock.lastCall![0]).toEqual({ panels: { hideVolume: { pointsHighlight: false } } });
    await flush();
    expect(h.hide.pointDisplay()).toEqual({ insideOnly: true, highlight: false });
    expect(h.settingsUpdate).toHaveBeenCalledTimes(3);
  });
  it('UT-8695 d. セッションの開始・置く・終わりでは設定を書かない', () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    h.hide.startCreate(null);
    h.hide.place([10, 20, 3]);
    h.hide.cancel();
    expect(h.saves()).toBe(0);
  });
});
