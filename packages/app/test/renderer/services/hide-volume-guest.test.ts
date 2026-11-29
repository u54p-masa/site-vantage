// hide-volume.service.ts の客のセッション(詳細設計 §62.28。単体試験仕様 test-unit/mask.yml の UT-9357〜UT-9365)。
// 組み立ては hide-volume.service.test.ts と同じ: TestBed を使わず、実物の SettingsService と NoticeService を偽の bridge の上で作り、視点の口は placeViewAt を記録する偽物。
// 客の section は今ある区画の ID('models')で代える('mask' の区画はまだ無い)。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { HideVolume } from '../../../src/shared/hide-volume.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { ok } from '../../../src/shared/result.ts';
import { HIDE_TEXT_KEYS, HideVolumeService, type HideGuest, type HideVolumeViewPort } from '../../../src/renderer/services/hide-volume.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { hideViewpoint, hideVolumeBox, type HideShape } from '../../../src/renderer/view/hide-volume.ts';
import { setName, startCreateSession, startEditSession, type HideSession } from '../../../src/renderer/view/hide-volume-session.ts';

const SITE_BOX: Box3 = { min: [0, 0, -1], max: [50, 20, 16] };
const CAMERA: CloudCamera = { position: [11, 1, 1], yaw: 180, pitch: 0, fov: 60 };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const vol = (id: string, enabled = true): HideVolume => ({
  id,
  name: id.toUpperCase(),
  version: 2,
  origin: [0, 0, 0],
  orientationDeg: [0, 0, 0],
  shape: 'polygon',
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

function harness(options: { bounds?: Box3 | null } = {}) {
  let bounds = options.bounds === undefined ? SITE_BOX : options.bounds;
  let busy = false;
  let current: () => AppSettings = () => DEFAULT_SETTINGS;
  const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(current(), p), saved: true }));
  const settings = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
  current = () => settings.settings();
  settings.settings.set({ ...DEFAULT_SETTINGS, hideVolumes: [{ instanceId: 'A', siteId: 1, volumes: [vol('x'), vol('y'), vol('z', false)] }] } satisfies AppSettings);
  const beforeStart = vi.fn();
  const hide = new HideVolumeService({
    settings,
    notices: new NoticeService(),
    bounds: () => bounds,
    busy: () => busy,
    nameFor: (k) => `スペースクリア ${k}`,
    confirmRemoveMany: async () => true,
    beforeStart,
    newId: () => 'new',
  });
  const place = vi.fn<HideVolumeViewPort['placeViewAt']>();
  hide.attachView({ camera: () => CAMERA, aspect: () => 2, placeViewAt: place });
  return { hide, place, beforeStart, settingsUpdate, setBounds: (b: Box3 | null) => (bounds = b), setBusy: (v: boolean) => (busy = v) };
}

/** 客(save の答えは resolve で返す。呼ばれた session と ended の回数を記録する)。 */
function guest(textKeys: HideGuest['textKeys'] = {}) {
  const resolvers: ((v: boolean) => void)[] = [];
  const save = vi.fn((_s: HideSession) => new Promise<boolean>((r) => resolvers.push(r)));
  const ended = vi.fn();
  const g: HideGuest = { key: 'mask', section: 'models', textKeys, attributes: null, save, ended };
  return { g, save, ended, answer: (v: boolean) => resolvers.shift()!(v) };
}

/** 置いた後の、客の立体を直すセッション(targetId は除去が入っているスペースクリアの立体と同じ 'x')。 */
const guestSession = (): HideSession => startEditSession(vol('x'));

describe('UT-9357 startGuest は canStart が偽なら何もせず偽を返す', () => {
  it('サイト無し・箱無し・busy・セッション中', () => {
    const cases: ((h: ReturnType<typeof harness>) => void)[] = [
      () => {},
      (h) => {
        h.hide.follow({ instanceId: 'A', siteId: 1 });
        h.setBounds(null);
      },
      (h) => {
        h.hide.follow({ instanceId: 'A', siteId: 1 });
        h.setBusy(true);
      },
      (h) => {
        h.hide.follow({ instanceId: 'A', siteId: 1 });
        h.hide.startCreate(null);
      },
    ];
    for (const [i, prepare] of cases.entries()) {
      const h = harness();
      prepare(h);
      const before = h.hide.session();
      const calls = h.beforeStart.mock.calls.length;
      const { g } = guest();
      expect(h.hide.startGuest(g, guestSession()), `case ${i}`).toBe(false);
      expect(h.hide.session()).toBe(before);
      expect(h.hide.guest()).toBeNull();
      expect(h.beforeStart.mock.calls.length).toBe(calls);
    }
  });
});

describe('UT-9358 startGuest は真のとき beforeStart を 1 回呼び、session と guest に渡した物を入れる', () => {
  it('editing は真、canStart は偽', () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const { g } = guest();
    const s = guestSession();
    expect(h.hide.startGuest(g, s)).toBe(true);
    expect(h.beforeStart).toHaveBeenCalledTimes(1);
    expect(h.hide.session()).toBe(s);
    expect(h.hide.guest()).toBe(g);
    expect(h.hide.editing()).toBe(true);
    expect(h.hide.canStart()).toBe(false);
  });
});

describe('UT-9359 save(客)は guest.save を session で 1 回呼び、真なら session と guest を外して ended を 1 回呼ぶ', () => {
  it('settings.patch を呼ばず、volumes と created は変わらない', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const volumes = h.hide.volumes();
    const { g, save, ended, answer } = guest();
    const s = guestSession();
    h.hide.startGuest(g, s);
    h.hide.save();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toBe(s);
    answer(true);
    await flush();
    expect(h.hide.session()).toBeNull();
    expect(h.hide.guest()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(h.settingsUpdate).not.toHaveBeenCalled();
    expect(h.hide.volumes()).toBe(volumes);
    expect(h.hide.created()).toBeNull();
  });
});

describe('UT-9360 save(客)は guest.save が偽なら session と guest をそのままにし、ended を呼ばない', () => {
  it('偽', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const { g, ended, answer } = guest();
    const s = guestSession();
    h.hide.startGuest(g, s);
    h.hide.save();
    answer(false);
    await flush();
    expect(h.hide.session()).toBe(s);
    expect(h.hide.guest()).toBe(g);
    expect(ended).not.toHaveBeenCalled();
  });
  it('失敗(reject)は偽と同じで、次の save を呼べる', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const save = vi.fn(async () => Promise.reject(new Error('x')));
    const ended = vi.fn();
    const g: HideGuest = { key: 'mask', section: 'models', textKeys: {}, attributes: null, save, ended };
    const s = guestSession();
    h.hide.startGuest(g, s);
    h.hide.save();
    await flush();
    expect(h.hide.session()).toBe(s);
    expect(h.hide.guest()).toBe(g);
    expect(ended).not.toHaveBeenCalled();
    h.hide.save();
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe('UT-9361 save(客)は待つ間の 2 度目を捨て、待つ間に cancel されたら真が返っても何もしない', () => {
  it('a. 待つ間の 2 度目の save は guest.save を呼ばない', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const { g, save, ended, answer } = guest();
    h.hide.startGuest(g, guestSession());
    h.hide.save();
    h.hide.save();
    expect(save).toHaveBeenCalledTimes(1);
    answer(true);
    await flush();
    expect(ended).toHaveBeenCalledTimes(1);
  });
  it('b. 待つ間に cancel → 真が返っても ended は cancel の 1 回だけ', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const { g, ended, answer } = guest();
    h.hide.startGuest(g, guestSession());
    h.hide.save();
    h.hide.cancel();
    expect(ended).toHaveBeenCalledTimes(1);
    // 次の客のセッションを始めても、前の答えでは終わらない。
    const next = guest();
    const s2 = guestSession();
    h.hide.startGuest(next.g, s2);
    answer(true);
    await flush();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(h.hide.session()).toBe(s2);
    expect(h.hide.guest()).toBe(next.g);
    expect(next.ended).not.toHaveBeenCalled();
    // 前の save を待っていた間の印が残らず、今の客の save を呼べる。
    h.hide.save();
    expect(next.save).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9362 save(客)は saveBlock があれば guest.save を呼ばない', () => {
  it('名前が空', () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const { g, save } = guest();
    h.hide.startGuest(g, setName(guestSession(), ''));
    expect(h.hide.saveBlock()).not.toBeNull();
    h.hide.save();
    expect(save).not.toHaveBeenCalled();
    // 置く前の追加のセッションも保存できない。
    const h2 = harness();
    h2.hide.follow({ instanceId: 'A', siteId: 1 });
    const q = guest();
    h2.hide.startGuest(q.g, startCreateSession('マスク 1', null));
    h2.hide.save();
    expect(q.save).not.toHaveBeenCalled();
  });
});

describe('UT-9363 cancel と follow(別のサイト)は guest を外して ended を 1 回呼ぶ', () => {
  it('cancel', () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const { g, ended } = guest();
    h.hide.startGuest(g, guestSession());
    h.hide.cancel();
    expect(h.hide.session()).toBeNull();
    expect(h.hide.guest()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    h.hide.cancel();
    expect(ended).toHaveBeenCalledTimes(1);
  });
  it('follow(別のサイト)。同じサイトでは終えない', () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const { g, ended } = guest();
    h.hide.startGuest(g, guestSession());
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.guest()).toBe(g);
    expect(ended).not.toHaveBeenCalled();
    h.hide.follow({ instanceId: 'A', siteId: 2 });
    expect(h.hide.session()).toBeNull();
    expect(h.hide.guest()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9364 textKey は客の鍵があればそれ、無ければ HIDE_TEXT_KEYS の値', () => {
  it('客なし・客あり', () => {
    expect(HIDE_TEXT_KEYS.guideBeforePlace).toBe('hideVolume.editor.guide.beforePlace');
    expect(HIDE_TEXT_KEYS).toEqual({
      titleCreate: 'hideVolume.editor.titleCreate',
      titleEdit: 'hideVolume.editor.titleEdit',
      guideBeforePlace: 'hideVolume.editor.guide.beforePlace',
      pointsInsideOnly: 'hideVolume.editor.pointDisplay.insideOnly',
      pointsHighlight: 'hideVolume.editor.pointDisplay.highlight',
    });
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    for (const name of Object.keys(HIDE_TEXT_KEYS) as (keyof typeof HIDE_TEXT_KEYS)[]) expect(h.hide.textKey(name)).toBe(HIDE_TEXT_KEYS[name]);
    const { g } = guest({ titleCreate: 'mask.editor.titleCreate', pointsHighlight: 'mask.editor.pointDisplay.highlight' });
    h.hide.startGuest(g, guestSession());
    expect(h.hide.textKey('titleCreate')).toBe('mask.editor.titleCreate');
    expect(h.hide.textKey('pointsHighlight')).toBe('mask.editor.pointDisplay.highlight');
    expect(h.hide.textKey('titleEdit')).toBe(HIDE_TEXT_KEYS.titleEdit);
    expect(h.hide.textKey('guideBeforePlace')).toBe(HIDE_TEXT_KEYS.guideBeforePlace);
    h.hide.cancel();
    expect(h.hide.textKey('titleCreate')).toBe(HIDE_TEXT_KEYS.titleCreate);
  });
});

describe('UT-9365 客のセッションの間 shapes() は除去が入っている立体を全部含み、viewShape は placeViewAt を 1 回呼ぶ', () => {
  it('shapes・viewShape', () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    expect(h.hide.shapes()).toHaveLength(2);
    const { g } = guest();
    h.hide.startGuest(g, guestSession());
    expect(h.hide.session()!.targetId).toBe('x');
    expect(h.hide.shapes()).toHaveLength(2);
    const shape: HideShape = { origin: [1, 2, 0], orientationDeg: [0, 0, 0], vertices: [[0, 0], [1, 0], [1, 1]], bottom: 0, top: 2 };
    h.hide.viewShape(shape);
    expect(h.place).toHaveBeenCalledTimes(1);
    const vp = hideViewpoint(hideVolumeBox(shape), CAMERA, 2);
    expect(h.place.mock.calls[0]).toEqual([vp.camera, vp.target]);
  });
});

describe('UT-9415 客の save を待つ間は、セッションを替える操作を受けない(cancel は受ける)', () => {
  it('待つ間の setMode・setName・nudge・setShape・removeSelected は session を替えない。答えの後は受ける', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const { g, answer } = guest();
    const s = guestSession();
    h.hide.startGuest(g, s);
    h.hide.save();
    h.hide.setMode('rotate');
    h.hide.setName('別の名前');
    h.hide.setMoveStep(5);
    h.hide.nudgeMove('x', 1);
    h.hide.nudgeRotate('z', 1);
    h.hide.toPolygon();
    h.hide.selectVertex(0);
    h.hide.setShape({ ...s.shape!, bottom: -1 });
    h.hide.removeSelected();
    expect(h.hide.session()).toBe(s);
    answer(false);
    await flush();
    h.hide.setName('別の名前');
    expect(h.hide.session()!.name).toBe('別の名前');
  });
  it('待つ間の cancel は受けて session と guest を外し、ended を 1 回呼ぶ', async () => {
    const h = harness();
    h.hide.follow({ instanceId: 'A', siteId: 1 });
    const { g, ended } = guest();
    h.hide.startGuest(g, guestSession());
    h.hide.save();
    h.hide.cancel();
    expect(h.hide.session()).toBeNull();
    expect(h.hide.guest()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9416 客の save が失敗(reject)したら console.error に出し、偽と同じに扱う', () => {
  it('console.error を 1 回呼び、session と guest はそのまま', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const h = harness();
      h.hide.follow({ instanceId: 'A', siteId: 1 });
      const failure = new Error('x');
      const save = vi.fn(async () => Promise.reject(failure));
      const g: HideGuest = { key: 'mask', section: 'models', textKeys: {}, attributes: null, save };
      const s = guestSession();
      h.hide.startGuest(g, s);
      h.hide.save();
      await flush();
      expect(errors).toHaveBeenCalledTimes(1);
      expect(errors.mock.calls[0]).toContain(failure);
      expect(h.hide.session()).toBe(s);
      expect(h.hide.guest()).toBe(g);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
