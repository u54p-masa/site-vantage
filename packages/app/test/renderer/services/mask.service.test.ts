// マスクの一覧と編集(詳細設計 §73.4。単体試験仕様 test-unit/mask.yml の UT-9402〜UT-9414・UT-9419・UT-9420・UT-9436〜UT-9438)。
// bridge は作り物(応答を試験が返す)。hide は本物の HideVolumeService を、hide-volume-guest.test.ts と同じ組み立て(実物の SettingsService と NoticeService)で使う。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { defaultStrengthDeg, newVolumeProcesses, resolveVolumePanorama, resolveVolumePointCloud, type Volume } from '../../../src/shared/be-core.ts';
import { hideOrientationMatrix } from '../../../src/shared/hide-volume-pose.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { MaskProjectView } from '../../../src/shared/mask-api.ts';
import { applyMaskShape, maskShapeOf, newMaskVolume, type MaskShape } from '../../../src/shared/mask-volume.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { HideVolumeService } from '../../../src/renderer/services/hide-volume.service.ts';
import { MASK_TEXT_KEYS, MaskService } from '../../../src/renderer/services/mask.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';

// 方式ごとの強さの既定は core ではどれも 1.0 で、方式を替えたときの強さの寄せ方(UT-9436)が見分けられない。試験の間だけ値を差し替えられるようにする。
vi.mock(import('../../../src/shared/be-core.ts'), async (orig) => {
  const actual = await orig();
  return { ...actual, defaultStrengthDeg: vi.fn(actual.defaultStrengthDeg) };
});

const SITE_BOX: Box3 = { min: [0, 0, -1], max: [50, 20, 16] };
const CAMERA: CloudCamera = { position: [11, 1, 1], yaw: 180, pitch: 0, fov: 60 };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const PATH = '/data/site.mask.json';
/** 自由の見本の軸(姿勢 [25, −35, 60] の行列の 1 列目と 3 列目)。 */
const FREE_R = hideOrientationMatrix([25, -35, 60]);
const FREE_U: Vec3 = [FREE_R[0], FREE_R[3], FREE_R[6]];
const FREE_W: Vec3 = [FREE_R[2], FREE_R[5], FREE_R[8]];

const hRect = (): Volume => ({
  id: 'a',
  name: '受付の机',
  'x-note': { keep: 1 },
  shape: { type: 'rect', center: [10.5, -3.25], width: 2, depth: 1.5, rotationDeg: 30 },
  zBottom: 0.25,
  zTop: 2.5,
  panorama: { method: 'gaussian', strengthDeg: 1 },
  pointCloud: { method: 'cut' },
});
const vertical = (): Volume => ({
  id: 'b',
  name: '掲示板',
  orientation: 'vertical',
  plane: { origin: [3.0000007, 4], headingDeg: 40 },
  shape: { type: 'rect', center: [1, 1.5], width: 2, depth: 1, rotationDeg: 0 },
  zBottom: -0.1,
  zTop: 0.2,
  panorama: { method: 'fill', fillColor: '#ABCDEF' },
  pointCloud: { method: 'blur', strengthCm: 7 },
});
const free = (): Volume => ({
  id: 'c',
  name: '自由',
  orientation: 'free',
  plane: { origin: [1.2345678, 2, 3], u: FREE_U, w: FREE_W },
  shape: { type: 'polygon', points: [[0, 0], [2, 0], [2.5, 1], [1, 2], [-0.5, 1]] },
  zBottom: 0,
  zTop: 0.3,
  panorama: { method: 'mosaic' },
  pointCloud: { method: 'mosaic' },
});
/** 向きに合う plane が無い(読めない形の)区画。 */
const unreadable = (): Volume => ({ id: 'u', name: '読めない', orientation: 'vertical', shape: { type: 'polygon', points: [[0, 0], [1, 0], [1, 1]] }, zBottom: 0, zTop: 1, panorama: { method: 'none' }, pointCloud: { method: 'cut' } });

const ready = (volumes: readonly Volume[], extra: Partial<{ masks2dCount: number; migrated: boolean }> = {}): MaskProjectView => ({ kind: 'ready', path: PATH, volumes, masks2dCount: extra.masks2dCount ?? 0, migrated: extra.migrated ?? false });

/** 答えを試験が返す bridge(呼ばれた順に resolvers に積む)。 */
function fakeBridge() {
  const loads: ((r: Result<MaskProjectView>) => void)[] = [];
  const saves: ((r: Result<null>) => void)[] = [];
  const resets: ((r: Result<null>) => void)[] = [];
  const maskLoad = vi.fn((_h: number) => new Promise<Result<MaskProjectView>>((r) => loads.push(r)));
  const maskSave = vi.fn((_h: number, _v: readonly Volume[]) => new Promise<Result<null>>((r) => saves.push(r)));
  const maskReset = vi.fn((_h: number) => new Promise<Result<null>>((r) => resets.push(r)));
  return {
    bridge: { maskLoad, maskSave, maskReset } satisfies Pick<SiteVantageBridge, 'maskLoad' | 'maskSave' | 'maskReset'>,
    maskLoad,
    maskSave,
    maskReset,
    load: async (r: Result<MaskProjectView>) => {
      loads.shift()!(r);
      await flush();
    },
    save: async (r: Result<null>) => {
      saves.shift()!(r);
      await flush();
    },
    reset: async (r: Result<null>) => {
      resets.shift()!(r);
      await flush();
    },
  };
}

function harness(options: { confirmRemove?: boolean; confirmReset?: boolean } = {}) {
  let current: () => AppSettings = () => DEFAULT_SETTINGS;
  const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(current(), p), saved: true }));
  const settings = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
  current = () => settings.settings();
  // canStart は computed なので、busy は signal で持つ(読み直させるため)。
  const busy = signal(false);
  const hide = new HideVolumeService({
    settings,
    notices: new NoticeService(),
    bounds: () => SITE_BOX,
    busy: () => busy(),
    nameFor: (k) => `スペースクリア ${k}`,
    confirmRemoveMany: async () => true,
    beforeStart: () => undefined,
  });
  const place = vi.fn();
  hide.attachView({ camera: () => CAMERA, aspect: () => 2, placeViewAt: place });
  hide.follow({ instanceId: 'bundle:s', siteId: 1 });
  const b = fakeBridge();
  const confirmRemoveMany = vi.fn(async (_n: number) => options.confirmRemove ?? true);
  const confirmReset = vi.fn(async () => options.confirmReset ?? true);
  let n = 0;
  const mask = new MaskService({ bridge: b.bridge, hide, nameFor: (k) => `マスク ${k}`, confirmRemoveMany, confirmReset, newId: () => `new-${++n}` });
  /** handle 5 の bundle を開いて view を返す。 */
  const open = async (view: MaskProjectView, handle = 5) => {
    mask.follow({ handle, mask: true });
    await b.load(ok(view));
  };
  return { mask, hide, place, confirmRemoveMany, confirmReset, setBusy: (v: boolean) => busy.set(v), ...b, open };
}

/** maskSave に n 回目に渡った区画の列。 */
const savedAt = (h: ReturnType<typeof harness>, n = 0): readonly Volume[] => h.maskSave.mock.calls[n]![1];

describe('UT-9402 follow(mask 偽)・follow(null) は status を off にし、bridge を 1 度も呼ばない', () => {
  it('偽・null', async () => {
    const h = harness();
    h.mask.follow({ handle: 3, mask: false });
    expect(h.mask.status()).toBe('off');
    h.mask.follow(null);
    expect(h.mask.status()).toBe('off');
    await flush();
    expect(h.maskLoad).not.toHaveBeenCalled();
    expect(h.maskSave).not.toHaveBeenCalled();
    expect(h.maskReset).not.toHaveBeenCalled();
    expect(h.mask.canEdit()).toBe(false);
  });
});

describe('UT-9403 follow(mask 真)は loading の後、応えで none・ready・mismatch・invalid・error になる', () => {
  it('none', async () => {
    const h = harness();
    h.mask.follow({ handle: 5, mask: true });
    expect(h.mask.status()).toBe('loading');
    expect(h.maskLoad).toHaveBeenCalledWith(5);
    await h.load(ok({ kind: 'none', path: PATH }));
    expect(h.mask.status()).toBe('none');
    expect(h.mask.path()).toBe(PATH);
    expect(h.mask.volumes()).toEqual([]);
    expect(h.mask.notice()).toBeNull();
  });
  it('ready: rows は volumes の順、masks2dCount。migrated なら notice が migrated', async () => {
    const h = harness();
    const volumes = [hRect(), vertical(), free()];
    await h.open(ready(volumes, { masks2dCount: 2, migrated: true }));
    expect(h.mask.status()).toBe('ready');
    expect(h.mask.volumes()).toBe(volumes);
    expect(h.mask.rows().map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(h.mask.rows()[1]).toEqual({ id: 'b', name: '掲示板', shape: maskShapeOf(volumes[1]!), panorama: 'fill', pointCloud: 'blur' });
    expect(h.mask.masks2dCount()).toBe(2);
    expect(h.mask.notice()).toEqual({ kind: 'migrated' });
    const plain = harness();
    await plain.open(ready(volumes));
    expect(plain.mask.notice()).toBeNull();
  });
  it('mismatch: mismatch() に項目', async () => {
    const h = harness();
    await h.open({ kind: 'mismatch', path: PATH, fields: ['size', 'serial'] });
    expect(h.mask.status()).toBe('mismatch');
    expect(h.mask.mismatch()).toEqual(['size', 'serial']);
    expect(h.mask.volumes()).toEqual([]);
  });
  it('invalid: invalidCode に符号', async () => {
    const h = harness();
    await h.open({ kind: 'invalid', path: PATH, code: 'PROJECT_VERSION' });
    expect(h.mask.status()).toBe('invalid');
    expect(h.mask.invalidCode()).toBe('PROJECT_VERSION');
  });
  it('maskLoad の失敗は error', async () => {
    const h = harness();
    h.mask.follow({ handle: 5, mask: true });
    await h.load(err('invalid'));
    expect(h.mask.status()).toBe('error');
    expect(h.mask.path()).toBeNull();
  });
});

describe('UT-9404 follow を続けて 2 回呼ぶと、先の応えを捨てる', () => {
  it('後のサイトの値だけが入る', async () => {
    const h = harness();
    h.mask.follow({ handle: 5, mask: true });
    h.mask.follow({ handle: 6, mask: true });
    expect(h.maskLoad.mock.calls.map((c) => c[0])).toEqual([5, 6]);
    await h.load(ok(ready([hRect()])));
    expect(h.mask.status()).toBe('loading');
    expect(h.mask.volumes()).toEqual([]);
    await h.load(ok({ kind: 'none', path: '/other.mask.json' }));
    expect(h.mask.status()).toBe('none');
    expect(h.mask.path()).toBe('/other.mask.json');
    // 閉じた後に届いた応えも捨てる。
    h.mask.follow({ handle: 7, mask: true });
    h.mask.follow(null);
    await h.load(ok(ready([hRect()])));
    expect(h.mask.status()).toBe('off');
    expect(h.mask.volumes()).toEqual([]);
  });
});

describe('UT-9405 canEdit は status が none か ready で、hide.canStart() が真で、locked が偽のときだけ真', () => {
  it('status・canStart・locked', async () => {
    const h = harness();
    expect(h.mask.canEdit()).toBe(false);
    h.mask.follow({ handle: 5, mask: true });
    expect(h.mask.canEdit()).toBe(false);
    await h.load(ok({ kind: 'none', path: PATH }));
    expect(h.mask.canEdit()).toBe(true);
    h.setBusy(true);
    expect(h.mask.canEdit()).toBe(false);
    h.setBusy(false);
    h.mask.locked.set(true);
    expect(h.mask.canEdit()).toBe(false);
    h.mask.locked.set(false);
    expect(h.mask.canEdit()).toBe(true);
    for (const [view, label] of [
      [ready([hRect()]), 'ready'],
      [{ kind: 'mismatch', path: PATH, fields: ['serial'] }, 'mismatch'],
      [{ kind: 'invalid', path: PATH, code: 'X' }, 'invalid'],
    ] as const) {
      const x = harness();
      await x.open(view);
      expect(x.mask.canEdit(), label).toBe(label === 'ready');
    }
    const e = harness();
    e.mask.follow({ handle: 5, mask: true });
    await e.load(err('invalid'));
    expect(e.mask.canEdit()).toBe(false);
    // スペースクリアのセッションの間も偽。
    const s = harness();
    await s.open(ready([]));
    s.hide.startCreate(null);
    expect(s.mask.canEdit()).toBe(false);
  });
});

describe('UT-9406 startCreate は hide.startGuest を、次の名前と客の key mask で呼ぶ', () => {
  it('名前「マスク 1」、在れば「マスク 2」。draft は newVolumeProcesses()', async () => {
    const h = harness();
    await h.open(ready([]));
    const startGuest = vi.spyOn(h.hide, 'startGuest');
    h.mask.startCreate([1, 2, 0], [0, 0, 1]);
    expect(startGuest).toHaveBeenCalledTimes(1);
    const [guest, session] = startGuest.mock.calls[0]!;
    expect(guest.key).toBe('mask');
    expect(guest.section).toBe('mask');
    expect(guest.textKeys).toEqual(MASK_TEXT_KEYS);
    expect(Object.values(MASK_TEXT_KEYS).every((k) => k.startsWith('mask.editor.'))).toBe(true);
    expect(Object.keys(MASK_TEXT_KEYS).sort()).toEqual(['guideBeforePlace', 'pointsHighlight', 'pointsInsideOnly', 'titleCreate', 'titleEdit']);
    expect(guest.attributes).toBeNull();
    expect(session.kind).toBe('create');
    expect(session.name).toBe('マスク 1');
    expect(session.shape).not.toBeNull();
    expect(h.mask.editing()).toBe(true);
    expect(h.mask.draft()).toEqual(newVolumeProcesses());

    const x = harness();
    await x.open(ready([{ ...hRect(), name: 'マスク 1' }]));
    x.mask.startCreate(null);
    expect(x.hide.session()!.name).toBe('マスク 2');
    expect(x.hide.session()!.shape).toBeNull();
  });
  it('canEdit が偽なら何もしない', async () => {
    const h = harness();
    await h.open({ kind: 'mismatch', path: PATH, fields: ['serial'] });
    h.mask.startCreate(null);
    expect(h.hide.session()).toBeNull();
    expect(h.mask.draft()).toBeNull();
  });
});

describe('UT-9407 追加の保存は、元の volumes の後ろに新しい 1 件を足して maskSave へ渡す', () => {
  it('id は newId、形は applyMaskShape 相当。成功で volumes が増え、セッションが終わる', async () => {
    const h = harness();
    const before = [hRect()];
    await h.open(ready(before));
    h.mask.startCreate([1, 2, 0], [0, 0, 1]);
    h.hide.setName('  新しいマスク ');
    const shape = h.hide.session()!.shape! as MaskShape;
    h.hide.save();
    await flush();
    expect(h.maskSave).toHaveBeenCalledTimes(1);
    expect(h.maskSave.mock.calls[0]![0]).toBe(5);
    const list = savedAt(h);
    expect(list).toHaveLength(2);
    expect(list[0]).toBe(before[0]);
    const added = list[1]!;
    // 形は applyMaskShape(newMaskVolume が通す)、処理は core の newVolumeProcesses()。
    expect(added).toEqual(newMaskVolume('new-1', '新しいマスク', shape));
    expect(added.panorama).toEqual(newVolumeProcesses().panorama);
    expect(added.pointCloud).toEqual(newVolumeProcesses().pointCloud);
    // 成功の前は volumes を変えない。
    expect(h.mask.volumes()).toBe(before);
    await h.save(ok(null));
    expect(h.mask.volumes()).toBe(list);
    expect(h.hide.session()).toBeNull();
    expect(h.mask.editing()).toBe(false);
    expect(h.mask.draft()).toBeNull();
  });
  it('none から保存すると ready になる', async () => {
    const h = harness();
    await h.open({ kind: 'none', path: PATH });
    h.mask.startCreate([1, 2, 0]);
    h.hide.save();
    await flush();
    await h.save(ok(null));
    expect(h.mask.status()).toBe('ready');
    expect(h.mask.volumes()).toHaveLength(1);
  });
});

describe('UT-9408 編集で名前だけを変えて保存すると、形の項目もほかの区画も元の物のまま', () => {
  it('垂直と自由の見本で', async () => {
    for (const id of ['b', 'c']) {
      const h = harness();
      const before = [hRect(), vertical(), free()];
      await h.open(ready(before));
      h.mask.startEdit(id);
      expect(h.hide.session()!.kind).toBe('edit');
      h.hide.setName('新しい名前');
      h.hide.save();
      await flush();
      const list = savedAt(h);
      const i = before.findIndex((v) => v.id === id);
      const [orig, saved] = [before[i]!, list[i]!];
      expect(saved.name).toBe('新しい名前');
      for (const key of ['orientation', 'plane', 'shape', 'zBottom', 'zTop', 'panorama', 'pointCloud'] as const) expect(saved[key], `${id} ${key}`).toBe(orig[key]);
      for (const [k, v] of list.entries()) if (k !== i) expect(v, `${id} の ほか ${k}`).toBe(before[k]);
    }
  });
});

describe('UT-9409 編集で形を動かして保存すると、形の項目が替わり、ほかの項目はそのまま', () => {
  it('id・知らない項目・触っていない処理の項目はそのまま', async () => {
    const h = harness();
    const before = [hRect(), vertical()];
    await h.open(ready(before));
    h.mask.startEdit('a');
    h.hide.nudgeMove('x', 1);
    const shape = h.hide.session()!.shape! as MaskShape;
    h.hide.save();
    await flush();
    const saved = savedAt(h)[0]!;
    expect(saved).toEqual(applyMaskShape(before[0]!, shape));
    expect(saved.shape).not.toEqual(before[0]!.shape);
    expect(saved.id).toBe('a');
    expect(saved['x-note']).toBe(before[0]!['x-note']);
    expect(saved.panorama).toBe(before[0]!.panorama);
    expect(saved.pointCloud).toBe(before[0]!.pointCloud);
    expect(savedAt(h)[1]).toBe(before[1]);
  });
});

describe('UT-9410 強さと色を省いてある区画の方式だけを変えて保存しても、省いた項目を書き足さない', () => {
  it('panorama の方式だけ・pointCloud の強さだけ', async () => {
    const h = harness();
    const before = [free(), vertical()];
    await h.open(ready(before));
    h.mask.startEdit('c');
    // draft は省いた強さと色を core の既定で埋めた値。
    expect(h.mask.draft()).toEqual({ panorama: resolveVolumePanorama({ method: 'mosaic' }), pointCloud: resolveVolumePointCloud({ method: 'mosaic' }) });
    expect(h.mask.draft()!.panorama.strengthDeg).toBeTypeOf('number');
    h.mask.setPanorama({ method: 'gaussian' });
    h.hide.save();
    await flush();
    const saved = savedAt(h)[0]!;
    expect(saved.panorama).toEqual({ method: 'gaussian' });
    expect(saved.pointCloud).toBe(before[0]!.pointCloud);
    await h.save(ok(null));

    // 色を大文字で持つ区画: 触っていない色は元の書き方のまま、変えた強さだけが替わる。
    h.mask.startEdit('b');
    h.mask.setPointCloud({ strengthCm: 9 });
    h.hide.save();
    await flush();
    const second = savedAt(h, 1)[1]!;
    expect(second.pointCloud).toEqual({ method: 'blur', strengthCm: 9 });
    expect(second.panorama).toBe(before[1]!.panorama);
    expect(second.panorama.fillColor).toBe('#ABCDEF');
  });
});

describe('UT-9411 保存の失敗(denied)は偽を返し、notice が saveFailed/denied、volumes は元のまま', () => {
  it('forbidden は denied、ほかは other。セッションは閉じない', async () => {
    const h = harness();
    const before = [hRect()];
    await h.open(ready(before));
    h.mask.startEdit('a');
    h.hide.setName('x');
    h.hide.save();
    await flush();
    await h.save(err('forbidden'));
    expect(h.mask.notice()).toEqual({ kind: 'saveFailed', reason: 'denied' });
    expect(h.mask.volumes()).toBe(before);
    expect(h.hide.session()).not.toBeNull();
    expect(h.mask.editing()).toBe(true);
    h.hide.save();
    await flush();
    await h.save(err('invalid'));
    expect(h.mask.notice()).toEqual({ kind: 'saveFailed', reason: 'other' });
    expect(h.mask.volumes()).toBe(before);
  });
});

describe('UT-9412 読めない形の行は shape が null で、startEdit は何もせず、notice が unreadable', () => {
  it('件数 1', async () => {
    const h = harness();
    await h.open(ready([hRect(), unreadable()]));
    expect(h.mask.rows()[1]!.shape).toBeNull();
    expect(h.mask.rows()[1]!.panorama).toBe('none');
    expect(h.mask.notice()).toEqual({ kind: 'unreadable', count: 1 });
    h.mask.startEdit('u');
    expect(h.hide.session()).toBeNull();
    h.mask.viewVolume('u');
    expect(h.place).not.toHaveBeenCalled();
    h.mask.viewVolume('a');
    expect(h.place).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9413 removeMany は確認が偽なら何もせず、真なら残りを maskSave する。編集中の区画は消さない', () => {
  it('確認が偽', async () => {
    const h = harness({ confirmRemove: false });
    await h.open(ready([hRect(), vertical()]));
    expect(await h.mask.removeMany(['a'])).toBe(false);
    expect(h.confirmRemoveMany).toHaveBeenCalledWith(1);
    expect(h.maskSave).not.toHaveBeenCalled();
  });
  it('真: 編集中の区画を外して数え、残りを保存する', async () => {
    const h = harness();
    const before = [hRect(), vertical(), free()];
    await h.open(ready(before));
    h.mask.setOutlined('a', true);
    h.mask.setOutlined('b', true);
    h.mask.startEdit('b');
    const removing = h.mask.removeMany(['a', 'b']);
    await flush();
    expect(h.confirmRemoveMany).toHaveBeenCalledWith(1);
    expect(savedAt(h)).toEqual([before[1], before[2]]);
    await h.save(ok(null));
    expect(await removing).toBe(true);
    expect(h.mask.volumes().map((v) => v.id)).toEqual(['b', 'c']);
    expect([...h.mask.outlined()]).toEqual(['b']);
    // 編集中の区画だけなら確認を出さない。
    expect(await h.mask.removeMany(['b'])).toBe(false);
    expect(h.confirmRemoveMany).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9414 reset は確認が真なら maskReset の後に読み直し、偽なら呼ばない', () => {
  it('偽', async () => {
    const h = harness({ confirmReset: false });
    await h.open({ kind: 'mismatch', path: PATH, fields: ['serial'] });
    await h.mask.reset();
    expect(h.maskReset).not.toHaveBeenCalled();
    expect(h.maskLoad).toHaveBeenCalledTimes(1);
  });
  it('真', async () => {
    const h = harness();
    await h.open({ kind: 'mismatch', path: PATH, fields: ['serial'] });
    const resetting = h.mask.reset();
    await flush();
    expect(h.maskReset).toHaveBeenCalledWith(5);
    expect(h.maskLoad).toHaveBeenCalledTimes(1);
    await h.reset(ok(null));
    expect(h.maskLoad).toHaveBeenCalledTimes(2);
    expect(h.mask.status()).toBe('loading');
    await h.load(ok({ kind: 'none', path: PATH }));
    await resetting;
    expect(h.mask.status()).toBe('none');
    expect(h.mask.mismatch()).toEqual([]);
  });
});

describe('UT-9419 書き込みは 1 つずつ順に流し、後の書き込みは前の書き込みの結果から列を作る', () => {
  it('保存を待つ間に確定した removeMany は、保存の後に、直した区画を含む列で書く', async () => {
    const h = harness();
    const before = [hRect(), vertical(), free()];
    await h.open(ready(before));
    h.mask.startEdit('b');
    h.hide.setName('直した掲示板');
    h.hide.save();
    await flush();
    expect(h.maskSave).toHaveBeenCalledTimes(1);
    const removing = h.mask.removeMany(['a']);
    await flush();
    // 前の書き込みの応えを待つ間は、次の maskSave を出さない。
    expect(h.maskSave).toHaveBeenCalledTimes(1);
    await h.save(ok(null));
    expect(h.maskSave).toHaveBeenCalledTimes(2);
    const second = savedAt(h, 1);
    expect(second.map((v) => v.id)).toEqual(['b', 'c']);
    expect(second[0]!.name).toBe('直した掲示板');
    expect(second[0]).toBe(savedAt(h, 0)[1]);
    await h.save(ok(null));
    expect(await removing).toBe(true);
    expect(h.mask.volumes()).toBe(second);
  });
});

describe('UT-9420 前の書き込みが失敗しても、次の書き込みは止まらず、元の列から作る', () => {
  it('保存の失敗の後の removeMany は、元の列から消した列を書く', async () => {
    const h = harness();
    const before = [hRect(), vertical(), free()];
    await h.open(ready(before));
    h.mask.startEdit('b');
    h.hide.setName('直した掲示板');
    h.hide.save();
    await flush();
    const removing = h.mask.removeMany(['a']);
    await flush();
    await h.save(err('forbidden'));
    expect(h.mask.notice()).toEqual({ kind: 'saveFailed', reason: 'denied' });
    expect(h.maskSave).toHaveBeenCalledTimes(2);
    const second = savedAt(h, 1);
    expect(second).toEqual([before[1], before[2]]);
    expect(second[0]).toBe(before[1]);
    await h.save(ok(null));
    expect(await removing).toBe(true);
    expect(h.mask.volumes()).toBe(second);
    expect(h.mask.notice()).toBeNull();
    // 編集のセッションは閉じていない(保存の失敗)。
    expect(h.mask.editing()).toBe(true);
  });
});

describe('UT-9436 setPanorama・setPointCloud は bundle-editor の patch の規則に従う(色は小文字、方式を替えて強さが前の方式の既定のままなら新しい方式の既定)', () => {
  it('強さの寄せ方と色', async () => {
    // gaussian の既定 1、mosaic の既定 2 に差し替える(fill・none は gaussian と同じ)。
    vi.mocked(defaultStrengthDeg).mockImplementation((m) => (m === 'mosaic' ? 2 : 1));
    try {
      const h = harness();
      await h.open(ready([hRect(), vertical()]));
      h.mask.startEdit('a');
      expect(h.mask.draft()!.panorama.strengthDeg).toBe(1);
      // 既定のまま方式を替えると、新しい方式の既定へ。
      h.mask.setPanorama({ method: 'mosaic' });
      expect(h.mask.draft()!.panorama).toEqual({ method: 'mosaic', strengthDeg: 2, fillColor: '#808080' });
      // 既定でない強さは方式を替えても残す。
      h.mask.setPanorama({ strengthDeg: 3.5 });
      h.mask.setPanorama({ method: 'gaussian' });
      expect(h.mask.draft()!.panorama.strengthDeg).toBe(3.5);
      // 同じ patch で強さを渡したら、その値。
      h.mask.setPanorama({ method: 'mosaic', strengthDeg: 1 });
      expect(h.mask.draft()!.panorama).toMatchObject({ method: 'mosaic', strengthDeg: 1 });
      // 同じ方式を渡しても強さは変えない。
      h.mask.setPanorama({ method: 'mosaic' });
      expect(h.mask.draft()!.panorama.strengthDeg).toBe(1);
      // 色は小文字にそろえる。
      h.mask.setPanorama({ fillColor: '#ABCDEF' });
      h.mask.setPointCloud({ fillColor: '#FFAA00', method: 'fill' });
      expect(h.mask.draft()!.panorama.fillColor).toBe('#abcdef');
      expect(h.mask.draft()!.pointCloud).toEqual({ method: 'fill', strengthCm: 5, fillColor: '#ffaa00' });
      h.hide.save();
      await flush();
      const saved = savedAt(h)[0]!;
      expect(saved.panorama).toEqual({ method: 'mosaic', strengthDeg: 1, fillColor: '#abcdef' });
      expect(saved.pointCloud).toEqual({ method: 'fill', fillColor: '#ffaa00' });
    } finally {
      vi.mocked(defaultStrengthDeg).mockReset();
      const actual = await vi.importActual<typeof import('../../../src/shared/be-core.ts')>('../../../src/shared/be-core.ts');
      vi.mocked(defaultStrengthDeg).mockImplementation(actual.defaultStrengthDeg);
    }
  });
});

describe('UT-9437 保存した名前が前後の空白を持つ区画は、名前に触らなければ名前を書き換えない', () => {
  it('触らない・直す', async () => {
    const h = harness();
    const spaced: Volume = { ...hRect(), name: '  受付の机 ' };
    const before = [spaced, vertical()];
    await h.open(ready(before));
    h.mask.startEdit('a');
    expect(h.hide.session()!.name).toBe('  受付の机 ');
    h.hide.save();
    await flush();
    // 何も変えていないので、区画は元の物のまま。
    expect(savedAt(h)[0]).toBe(spaced);
    await h.save(ok(null));
    // 名前を直したときは前後の空白を除いて書く。
    h.mask.startEdit('a');
    h.hide.setName('  新しい名前  ');
    h.hide.save();
    await flush();
    expect(savedAt(h, 1)[0]!.name).toBe('新しい名前');
  });
});

describe('UT-9438 maskLoad の約束が reject したら status は error(loading のまま残さない)。reload で読み直せる', () => {
  it('reject・古い reject・読み直し', async () => {
    const h = harness();
    h.maskLoad.mockImplementationOnce(() => Promise.reject(new Error('reader gone')));
    h.mask.follow({ handle: 5, mask: true });
    expect(h.mask.status()).toBe('loading');
    await flush();
    expect(h.mask.status()).toBe('error');
    // 読み直す: loading の後、応えで ready。
    h.mask.reload();
    expect(h.mask.status()).toBe('loading');
    expect(h.maskLoad).toHaveBeenCalledTimes(2);
    await h.load(ok(ready([hRect()])));
    expect(h.mask.status()).toBe('ready');
    // 別のサイトへ移った後に届いた古い reject は捨てる。
    let rejectOld: (e: unknown) => void = () => {};
    h.maskLoad.mockImplementationOnce(() => new Promise((_r, j) => (rejectOld = j)));
    h.mask.follow({ handle: 6, mask: true });
    h.mask.follow({ handle: 7, mask: true });
    rejectOld(new Error('late'));
    await flush();
    expect(h.mask.status()).toBe('loading');
    await h.load(ok({ kind: 'none', path: PATH }));
    expect(h.mask.status()).toBe('none');
    // 機能の口が偽のサイトでは reload は IPC を出さない。
    const off = harness();
    off.mask.follow({ handle: 5, mask: false });
    off.mask.reload();
    expect(off.maskLoad).not.toHaveBeenCalled();
    expect(off.mask.status()).toBe('off');
  });
});

