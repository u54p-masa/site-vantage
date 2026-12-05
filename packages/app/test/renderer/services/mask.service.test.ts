// マスクの一覧と編集と書き出し(詳細設計 §73.4・§73.9。単体試験仕様 test-unit/mask.yml の UT-9402〜UT-9414・UT-9419・UT-9420・UT-9436〜UT-9438・UT-9466〜UT-9473、mask-3.yml の UT-9492〜UT-9496、mask-5.yml の UT-9558、nvd.yml の UT-9807・UT-9974)。
// bridge は作り物(応答を試験が返す)。hide は本物の HideVolumeService を、hide-volume-guest.test.ts と同じ組み立て(実物の SettingsService と NoticeService)で使う。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { defaultStrengthDeg, newVolumeProcesses, resolveVolumePanorama, resolveVolumePointCloud, type Volume } from '../../../src/shared/be-core.ts';
import { hideOrientationMatrix } from '../../../src/shared/hide-volume-pose.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { DEFAULT_SETTINGS, type AppSettings, type InstanceView, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { MaskExportRejected, MaskExportTarget, MaskProjectView, MaskToolsStatus } from '../../../src/shared/mask-api.ts';
import type { MaskPanoSave, MaskPanoView } from '../../../src/shared/mask-pano.ts';
import { applyMaskShape, maskShapeOf, newMaskVolume, type MaskShape } from '../../../src/shared/mask-volume.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { HideVolumeService } from '../../../src/renderer/services/hide-volume.service.ts';
import { MASK_DRAFT_VOLUME_ID, MASK_TEXT_KEYS, MaskService, maskOverwriteAsk, sameMaskVolumes, type MaskOverwrite } from '../../../src/renderer/services/mask.service.ts';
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

const PANO_A: MaskPanoView = { id: 'p1', mask: { id: 'p1', shape: { type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 20 }, panorama: { method: 'gaussian' } }, imageId: 1_000_000 };
const PANO_B: MaskPanoView = { id: 'p2', mask: { id: 'p2', shape: { type: 'rect', latMin: -5, latMax: 5, lonMin: 30, lonMax: 40 }, panorama: { method: 'gaussian' } }, imageId: null };
const ready = (volumes: readonly Volume[], extra: Partial<{ masks2d: readonly MaskPanoView[]; migrated: boolean }> = {}): MaskProjectView => ({ kind: 'ready', path: PATH, volumes, masks2d: extra.masks2d ?? [], migrated: extra.migrated ?? false });

/** 答えを試験が返す bridge(呼ばれた順に resolvers に積む)。 */
function fakeBridge() {
  const loads: ((r: Result<MaskProjectView>) => void)[] = [];
  const saves: ((r: Result<null>) => void)[] = [];
  const resets: ((r: Result<null>) => void)[] = [];
  const maskLoad = vi.fn((_h: number) => new Promise<Result<MaskProjectView>>((r) => loads.push(r)));
  const maskSave = vi.fn((_h: number, _v: readonly Volume[], _m: readonly MaskPanoSave[]) => new Promise<Result<null>>((r) => saves.push(r)));
  const maskReset = vi.fn((_h: number) => new Promise<Result<null>>((r) => resets.push(r)));
  // 書き出しの口: tools・reveal・abort・open はすぐ応える。pick と start は試験が応える。
  const picks: ((r: Result<MaskExportTarget | MaskExportRejected | null>) => void)[] = [];
  const starts: ((r: Result<'started' | 'busy' | 'unavailable'>) => void)[] = [];
  const maskTools = vi.fn(async (): Promise<Result<MaskToolsStatus>> => ok({ ok: true }));
  const maskExportPick = vi.fn((_h: number) => new Promise<Result<MaskExportTarget | MaskExportRejected | null>>((r) => picks.push(r)));
  const maskExportStart = vi.fn((_h: number, _force: boolean) => new Promise<Result<'started' | 'busy' | 'unavailable'>>((r) => starts.push(r)));
  const maskExportAbort = vi.fn(async (): Promise<Result<null>> => ok(null));
  const maskExportReveal = vi.fn(async (): Promise<Result<null>> => ok(null));
  const maskExportOpen = vi.fn(async (): Promise<Result<InstanceView | null>> => ok(EXPORTED_ROW));
  return {
    bridge: { maskLoad, maskSave, maskReset, maskTools, maskExportPick, maskExportStart, maskExportAbort, maskExportReveal, maskExportOpen } satisfies Pick<
      SiteVantageBridge,
      'maskLoad' | 'maskSave' | 'maskReset' | 'maskTools' | 'maskExportPick' | 'maskExportStart' | 'maskExportAbort' | 'maskExportReveal' | 'maskExportOpen'
    >,
    maskLoad,
    maskSave,
    maskReset,
    maskTools,
    maskExportPick,
    maskExportStart,
    maskExportAbort,
    maskExportReveal,
    maskExportOpen,
    pick: async (r: Result<MaskExportTarget | MaskExportRejected | null>) => {
      picks.shift()!(r);
      await flush();
    },
    start: async (r: Result<'started' | 'busy' | 'unavailable'>) => {
      starts.shift()!(r);
      await flush();
    },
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

/** 「この bundle を開く」で main が足す行。 */
const EXPORTED_ROW: InstanceView = { id: 'bundle:x', kind: 'bundle', url: '', name: 'site_masked.bundle', auth: 'loggedIn', connectivity: 'online', reason: null, lastOnlineAt: null };

function harness(options: { confirmRemove?: boolean; confirmReset?: boolean; confirmOverwrite?: boolean } = {}) {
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
  const confirmOverwrite = vi.fn(async (_what: MaskOverwrite, _paths: readonly string[]) => options.confirmOverwrite ?? true);
  const openInstance = vi.fn(async (_row: InstanceView) => undefined);
  let n = 0;
  const mask = new MaskService({ bridge: b.bridge, hide, nameFor: (k) => `マスク ${k}`, confirmRemoveMany, confirmReset, confirmOverwrite, openInstance, newId: () => `new-${++n}` });
  /** handle 5 の bundle を開いて view を返す。 */
  const open = async (view: MaskProjectView, handle = 5) => {
    mask.follow({ handle, mask: true });
    await b.load(ok(view));
  };
  return { mask, hide, place, confirmRemoveMany, confirmReset, confirmOverwrite, openInstance, setBusy: (v: boolean) => busy.set(v), ...b, open };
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
    await h.open(ready(volumes, { masks2d: [PANO_A, PANO_B], migrated: true }));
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


// ---- 書き出し(§73.9) ----

/** 選んだ出力先(confirmed は保存のダイアログが bundle の上書きを確かめたか。既定は偽で Linux と試験の口の値)。 */
const target = (existing: MaskExportTarget['existing'] = [], confirmed = false): MaskExportTarget => ({ output: '/out/site_masked.bundle', report: '/out/site_masked.report.json', existing, confirmed, kind: 'bundle' });

/** ready の bundle を開き、書き出しを running まで進める(existing は空)。 */
async function running(h: ReturnType<typeof harness>): Promise<void> {
  await h.open(ready([hRect()]));
  void h.mask.exportRun();
  await h.pick(ok(target()));
  await h.start(ok('started'));
}

describe('UT-9466 exportBlock は notReady・empty・editing・道具の理由の順に理由を返し、押せれば null', () => {
  it('理由', async () => {
    const h = harness();
    h.mask.follow({ handle: 5, mask: true });
    expect(h.mask.exportBlock()).toBe('notReady');
    await h.load(ok({ kind: 'none', path: PATH }));
    expect(h.mask.exportBlock()).toBe('empty');
    const only2d = harness();
    await only2d.open(ready([], { masks2d: [PANO_A] }));
    expect(only2d.mask.exportBlock()).toBeNull();
    // パノラマが見つからないマスク(imageId が null)が 1 つでもあれば押せない(§73.18.5)。
    const lost = harness();
    await lost.open(ready([], { masks2d: [PANO_A, PANO_B] }));
    expect(lost.mask.exportBlock()).toBe('mask2dTarget');
    const vols = harness();
    await vols.open(ready([hRect()]));
    expect(vols.mask.exportBlock()).toBeNull();
    vols.mask.startEdit('a');
    expect(vols.mask.editing()).toBe(true);
    expect(vols.mask.exportBlock()).toBe('editing');
    for (const status of ['mismatch', 'invalid'] as const) {
      const x = harness();
      await x.open(status === 'mismatch' ? { kind: 'mismatch', path: PATH, fields: ['size'] } : { kind: 'invalid', path: PATH, code: 'PROJECT_VERSION' });
      expect(x.mask.exportBlock()).toBe('notReady');
    }
    const off = harness();
    off.mask.follow({ handle: 5, mask: false });
    expect(off.mask.exportBlock()).toBe('notReady');
  });

  it('tools は mask が真のサイトで 1 度だけ引き、失敗の理由を返す。mask が偽のサイトでは引かない', async () => {
    const h = harness();
    h.mask.follow({ handle: 5, mask: false });
    await flush();
    expect(h.maskTools).not.toHaveBeenCalled();
    expect(h.mask.tools()).toBeNull();
    h.maskTools.mockResolvedValueOnce(ok({ ok: false, reason: 'nodeNotFound' }));
    await h.open(ready([hRect()]));
    expect(h.maskTools).toHaveBeenCalledTimes(1);
    expect(h.mask.tools()).toEqual({ ok: false, reason: 'nodeNotFound' });
    expect(h.mask.exportBlock()).toBe('nodeNotFound');
    h.mask.follow({ handle: 6, mask: true });
    await h.load(ok(ready([hRect()])));
    expect(h.maskTools).toHaveBeenCalledTimes(1);
    // 引けなかったら次の follow で引き直す。
    const retry = harness();
    retry.maskTools.mockResolvedValueOnce(err('server'));
    await retry.open(ready([hRect()]));
    expect(retry.mask.tools()).toBeNull();
    expect(retry.mask.exportBlock()).toBeNull();
    retry.mask.follow({ handle: 6, mask: true });
    await retry.load(ok(ready([hRect()])));
    expect(retry.maskTools).toHaveBeenCalledTimes(2);
    expect(retry.mask.tools()).toEqual({ ok: true });
  });
});

describe('UT-9467 exportRun は選ぶ → (既にあるものがあれば maskOverwriteAsk で)上書きの確かめ → 始める。busy・unavailable は failed', () => {
  it('pick が null なら start を呼ばない', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    void h.mask.exportRun();
    expect(h.mask.exportBlock()).toBe('running');
    expect(h.maskExportPick).toHaveBeenCalledWith(5);
    await h.pick(ok(null));
    expect(h.maskExportStart).not.toHaveBeenCalled();
    expect(h.mask.exportState()).toEqual({ kind: 'idle' });
    expect(h.mask.exportBlock()).toBeNull();
  });
  it('existing [] → start(handle, false)', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    void h.mask.exportRun();
    await h.pick(ok(target()));
    expect(h.confirmOverwrite).not.toHaveBeenCalled();
    expect(h.maskExportStart).toHaveBeenCalledWith(5, false);
    expect(h.mask.exportState()).toEqual({ kind: 'running', phase: null, done: 0, total: 0, aborting: false, format: 'bundle' });
    await h.start(ok('started'));
    expect(h.mask.exportState().kind).toBe('running');
  });
  it("['bundle','report'] で confirmed 真 → 確認を出さず start(handle, true)", async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    void h.mask.exportRun();
    await h.pick(ok(target(['bundle', 'report'], true)));
    expect(h.confirmOverwrite).not.toHaveBeenCalled();
    expect(h.maskExportStart).toHaveBeenCalledWith(5, true);
  });
  it("['report'] → 確認を出し、真なら start(handle, true)、偽なら start を呼ばない", async () => {
    const yes = harness();
    await yes.open(ready([hRect()]));
    void yes.mask.exportRun();
    await yes.pick(ok(target(['report'])));
    expect(yes.confirmOverwrite).toHaveBeenCalledWith('report', ['/out/site_masked.report.json']);
    expect(yes.maskExportStart).toHaveBeenCalledWith(5, true);
    const no = harness({ confirmOverwrite: false });
    await no.open(ready([hRect()]));
    void no.mask.exportRun();
    await no.pick(ok(target(['report'])));
    expect(no.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(no.maskExportStart).not.toHaveBeenCalled();
    expect(no.mask.exportState()).toEqual({ kind: 'idle' });
  });
  it('busy・unavailable・start の失敗は failed の行。押せないときは pick を呼ばない', async () => {
    for (const [answer, code] of [[ok('busy'), 'busy'], [ok('unavailable'), 'unavailable'], [err('invalidArgument'), 'invalidArgument']] as const) {
      const h = harness();
      await h.open(ready([hRect()]));
      void h.mask.exportRun();
      await h.pick(ok(target()));
      await h.start(answer as Result<'started' | 'busy' | 'unavailable'>);
      expect(h.mask.exportState()).toEqual({ kind: 'failed', code, warnings: [] });
      expect(h.mask.locked()).toBe(false);
    }
    const empty = harness();
    await empty.open({ kind: 'none', path: PATH });
    await empty.mask.exportRun();
    expect(empty.maskExportPick).not.toHaveBeenCalled();
  });
});

describe('UT-9468 pick が { rejected } なら始めず、その符号の failed にする', () => {
  it('rejected', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    void h.mask.exportRun();
    await h.pick(ok({ rejected: 'OUTPUT_SAME_AS_INPUT' }));
    expect(h.maskExportStart).not.toHaveBeenCalled();
    expect(h.confirmOverwrite).not.toHaveBeenCalled();
    expect(h.mask.exportState()).toEqual({ kind: 'failed', code: 'OUTPUT_SAME_AS_INPUT', warnings: [] });
    expect(h.mask.locked()).toBe(false);
    expect(h.mask.exportBlock()).toBeNull();
  });
});

describe('UT-9469 running の間 locked が真で canEdit が偽。done・aborted・failed で locked が偽に戻る', () => {
  it('錠', async () => {
    for (const end of [{ kind: 'done', outputName: 'site_masked.bundle', elapsedMs: 1000 }, { kind: 'aborted' }, { kind: 'failed', code: 'EXPORT_PROCESS_EXITED' }] as const) {
      const h = harness();
      await running(h);
      expect(h.mask.locked()).toBe(true);
      expect(h.mask.canEdit()).toBe(false);
      expect(h.mask.exportBlock()).toBe('running');
      // 錠の間は追加・削除・読み直し・新しく始めるを受けない。
      h.mask.startCreate(null);
      expect(h.mask.editing()).toBe(false);
      expect(await h.mask.removeMany(['a'])).toBe(false);
      h.mask.exportEvent(end);
      expect(h.mask.exportState().kind).toBe(end.kind);
      expect(h.mask.locked()).toBe(false);
      expect(h.mask.canEdit()).toBe(true);
    }
  });
});

describe('UT-9470 progress は phase・done・total を写し、warning を 2 つ受けて done → warnings が 2 件', () => {
  it('出来事', async () => {
    const h = harness();
    await running(h);
    h.mask.exportEvent({ kind: 'progress', phase: 'transform', done: 412, total: 980 });
    expect(h.mask.exportState()).toEqual({ kind: 'running', phase: 'transform', done: 412, total: 980, aborting: false, format: 'bundle' });
    h.mask.exportEvent({ kind: 'warning', code: 'VOLUME_NOT_VISIBLE' });
    h.mask.exportEvent({ kind: 'warning', code: 'PROJECT_SOURCE_NAME_DIFFERS' });
    h.mask.exportEvent({ kind: 'done', outputName: 'site_masked.bundle', elapsedMs: 192000 });
    expect(h.mask.exportState()).toEqual({ kind: 'done', outputName: 'site_masked.bundle', elapsedMs: 192000, warnings: ['VOLUME_NOT_VISIBLE', 'PROJECT_SOURCE_NAME_DIFFERS'], format: 'bundle' });
    // running でない間に届いた出来事は捨てる。
    h.mask.exportEvent({ kind: 'progress', phase: 'write', done: 1, total: 2 });
    expect(h.mask.exportState().kind).toBe('done');
    // 次の書き出しは注意を持ち越さない。failed にも注意が載る。
    void h.mask.exportRun();
    await h.pick(ok(target()));
    await h.start(ok('started'));
    h.mask.exportEvent({ kind: 'warning', code: 'VOLUME_NO_POINTS' });
    h.mask.exportEvent({ kind: 'failed', code: 'VOXEL_LIMIT' });
    expect(h.mask.exportState()).toEqual({ kind: 'failed', code: 'VOXEL_LIMIT', warnings: ['VOLUME_NO_POINTS'] });
  });
});

describe('UT-9471 exportAbort は maskExportAbort を 1 回呼んで aborting を真にし、2 度目は呼ばない', () => {
  it('取り消し', async () => {
    const h = harness();
    h.mask.exportAbort();
    expect(h.maskExportAbort).not.toHaveBeenCalled();
    await running(h);
    h.mask.exportEvent({ kind: 'progress', phase: 'open', done: 0, total: 0 });
    h.mask.exportAbort();
    expect(h.maskExportAbort).toHaveBeenCalledTimes(1);
    expect(h.mask.exportState()).toMatchObject({ kind: 'running', aborting: true });
    h.mask.exportAbort();
    expect(h.maskExportAbort).toHaveBeenCalledTimes(1);
    // 中止を頼んだ後の進み具合でも aborting は残る。
    h.mask.exportEvent({ kind: 'progress', phase: 'transform', done: 3, total: 9 });
    expect(h.mask.exportState()).toMatchObject({ aborting: true, done: 3 });
    h.mask.exportEvent({ kind: 'aborted' });
    expect(h.mask.exportState()).toEqual({ kind: 'aborted' });
  });
});

describe('UT-9472 follow(別のサイト)で exportState が idle、locked が偽。後から届いた出来事と応えは捨てる', () => {
  it('サイトの切り替え', async () => {
    const h = harness();
    await running(h);
    h.mask.follow({ handle: 6, mask: true });
    expect(h.mask.exportState()).toEqual({ kind: 'idle' });
    expect(h.mask.locked()).toBe(false);
    h.mask.exportEvent({ kind: 'aborted' });
    expect(h.mask.exportState()).toEqual({ kind: 'idle' });
    // 選ぶ・始めるを待つ間に切り替わったら、応えを捨てる。
    const p = harness();
    await p.open(ready([hRect()]));
    void p.mask.exportRun();
    p.mask.follow(null);
    await p.pick(ok(target()));
    expect(p.maskExportStart).not.toHaveBeenCalled();
    const s = harness();
    await s.open(ready([hRect()]));
    void s.mask.exportRun();
    await s.pick(ok(target()));
    s.mask.follow({ handle: 6, mask: true });
    await s.start(ok('busy'));
    expect(s.mask.exportState()).toEqual({ kind: 'idle' });
    expect(s.mask.locked()).toBe(false);
  });
});

describe('UT-9473 exportReveal・exportOpen は done のときだけ。exportOpen は足した行を openInstance で開く。× で idle に戻す', () => {
  it('結果の行の操作', async () => {
    const h = harness();
    await running(h);
    h.mask.exportReveal();
    expect(await h.mask.exportOpen()).toBeNull();
    h.mask.exportDismiss();
    expect(h.mask.exportState().kind).toBe('running');
    expect(h.maskExportReveal).not.toHaveBeenCalled();
    expect(h.maskExportOpen).not.toHaveBeenCalled();
    h.mask.exportEvent({ kind: 'done', outputName: 'site_masked.bundle', elapsedMs: 5 });
    h.mask.exportReveal();
    expect(h.maskExportReveal).toHaveBeenCalledTimes(1);
    expect(await h.mask.exportOpen()).toBe(EXPORTED_ROW);
    expect(h.openInstance).toHaveBeenCalledWith(EXPORTED_ROW);
    // main が null を返したら開かない。
    h.maskExportOpen.mockResolvedValueOnce(ok(null));
    expect(await h.mask.exportOpen()).toBeNull();
    expect(h.openInstance).toHaveBeenCalledTimes(1);
    h.mask.exportDismiss();
    expect(h.mask.exportState()).toEqual({ kind: 'idle' });
  });
});

describe('UT-9492 上書きの確かめ: 既にあるものがあれば聞き、bundle が既にあり confirmed 真のときだけ聞かない。断れば始めず idle のまま', () => {
  it('maskOverwriteAsk の組み合わせ', () => {
    const cases: readonly [MaskExportTarget['existing'], boolean, MaskOverwrite | null][] = [
      [[], false, null],
      [[], true, null],
      [['report'], false, 'report'],
      [['report'], true, 'report'],
      [['bundle'], false, 'bundle'],
      [['bundle'], true, null],
      [['bundle', 'report'], false, 'both'],
      [['bundle', 'report'], true, null],
    ];
    for (const [existing, confirmed, want] of cases) expect(maskOverwriteAsk({ existing, confirmed }), `${existing.join('+')} ${confirmed}`).toBe(want);
  });
  it('exportRun は聞く対象と、そのパスを渡す', async () => {
    const cases: readonly [MaskExportTarget['existing'], boolean, [MaskOverwrite, string[]] | null][] = [
      [['bundle'], false, ['bundle', ['/out/site_masked.bundle']]],
      [['bundle', 'report'], false, ['both', ['/out/site_masked.bundle', '/out/site_masked.report.json']]],
      [['report'], true, ['report', ['/out/site_masked.report.json']]],
      [['bundle'], true, null],
      [['bundle', 'report'], true, null],
    ];
    for (const [existing, confirmed, want] of cases) {
      const h = harness();
      await h.open(ready([hRect()]));
      void h.mask.exportRun();
      await h.pick(ok(target(existing, confirmed)));
      const label = `${existing.join('+')} ${confirmed}`;
      if (want === null) expect(h.confirmOverwrite, label).not.toHaveBeenCalled();
      else expect(h.confirmOverwrite, label).toHaveBeenCalledWith(...want);
      expect(h.maskExportStart, label).toHaveBeenCalledWith(5, true);
    }
  });
  it('断れば maskExportStart を呼ばず idle のまま、錠も掛けない', async () => {
    for (const existing of [['bundle'], ['bundle', 'report'], ['report']] as const) {
      const h = harness({ confirmOverwrite: false });
      await h.open(ready([hRect()]));
      void h.mask.exportRun();
      await h.pick(ok(target(existing, false)));
      expect(h.confirmOverwrite).toHaveBeenCalledTimes(1);
      expect(h.maskExportStart).not.toHaveBeenCalled();
      expect(h.mask.exportState()).toEqual({ kind: 'idle' });
      expect(h.mask.locked()).toBe(false);
      expect(h.mask.exportBlock()).toBeNull();
      expect(h.mask.canEdit()).toBe(true);
    }
  });
});

describe('UT-9493 exportRun の失敗の道: pick・start の reject は failed/other で錠を外す。pick の aborted は idle で失敗の行を出さない。ほかの失敗はその種類の failed', () => {
  it('maskExportPick の reject', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    h.maskExportPick.mockRejectedValueOnce(new Error('ipc'));
    await h.mask.exportRun();
    expect(h.mask.exportState()).toEqual({ kind: 'failed', code: 'other', warnings: [] });
    expect(h.mask.locked()).toBe(false);
    expect(h.mask.exportBlock()).toBeNull();
    expect(h.maskExportStart).not.toHaveBeenCalled();
  });
  it('maskExportStart の reject', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    h.maskExportStart.mockRejectedValueOnce(new Error('ipc'));
    const run = h.mask.exportRun();
    await h.pick(ok(target()));
    await run;
    expect(h.mask.exportState()).toEqual({ kind: 'failed', code: 'other', warnings: [] });
    expect(h.mask.locked()).toBe(false);
    expect(h.mask.canEdit()).toBe(true);
    expect(h.mask.exportBlock()).toBeNull();
  });
  it('pick の aborted は idle のまま(失敗の行を出さない)', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    const run = h.mask.exportRun();
    await h.pick(err('aborted'));
    await run;
    expect(h.mask.exportState()).toEqual({ kind: 'idle' });
    expect(h.mask.locked()).toBe(false);
    expect(h.mask.exportBlock()).toBeNull();
    expect(h.maskExportStart).not.toHaveBeenCalled();
  });
  it('pick のほかの失敗はその種類の failed', async () => {
    for (const kind of ['unsupported', 'invalidArgument', 'server', 'network'] as const) {
      const h = harness();
      await h.open(ready([hRect()]));
      const run = h.mask.exportRun();
      await h.pick(err(kind));
      await run;
      expect(h.mask.exportState(), kind).toEqual({ kind: 'failed', code: kind, warnings: [] });
      expect(h.mask.locked(), kind).toBe(false);
      expect(h.maskExportStart, kind).not.toHaveBeenCalled();
    }
  });
});

describe('UT-9494 出力先を選ぶ・上書きを確かめる間(書き出しの始め)は canEdit が偽で、追加・削除・新しく始める・読み直しを受けない', () => {
  it('pick を待つ間', async () => {
    const h = harness();
    await h.open(ready([hRect(), vertical()]));
    expect(h.mask.canEdit()).toBe(true);
    const run = h.mask.exportRun();
    expect(h.mask.locked()).toBe(false);
    expect(h.mask.canEdit()).toBe(false);
    h.mask.startCreate(null);
    h.mask.startEdit('a');
    expect(h.mask.editing()).toBe(false);
    expect(await h.mask.removeMany(['a'])).toBe(false);
    await h.mask.reset();
    h.mask.reload();
    expect(h.confirmRemoveMany).not.toHaveBeenCalled();
    expect(h.confirmReset).not.toHaveBeenCalled();
    expect(h.maskSave).not.toHaveBeenCalled();
    expect(h.maskReset).not.toHaveBeenCalled();
    expect(h.maskLoad).toHaveBeenCalledTimes(1);
    // 取りやめれば戻る。
    await h.pick(ok(null));
    await run;
    expect(h.mask.canEdit()).toBe(true);
  });
  it('上書きの確かめを待つ間も同じ', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    let answer: (v: boolean) => void = () => undefined;
    h.confirmOverwrite.mockImplementationOnce(() => new Promise<boolean>((r) => (answer = r)));
    const run = h.mask.exportRun();
    await h.pick(ok(target(['report'])));
    expect(h.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(h.mask.canEdit()).toBe(false);
    expect(await h.mask.removeMany(['a'])).toBe(false);
    answer(false);
    await run;
    expect(h.mask.canEdit()).toBe(true);
  });
  it('削除・新しく始めるの確認を待つ間に書き出しが始まったら、書かない', async () => {
    const h = harness();
    await h.open(ready([hRect(), vertical()]));
    let yes: (v: boolean) => void = () => undefined;
    h.confirmRemoveMany.mockImplementationOnce(() => new Promise<boolean>((r) => (yes = r)));
    const removing = h.mask.removeMany(['a']);
    await flush();
    void h.mask.exportRun();
    yes(true);
    expect(await removing).toBe(false);
    expect(h.maskSave).not.toHaveBeenCalled();
    const r = harness();
    await r.open(ready([hRect()]));
    let yesReset: (v: boolean) => void = () => undefined;
    r.confirmReset.mockImplementationOnce(() => new Promise<boolean>((res) => (yesReset = res)));
    const resetting = r.mask.reset();
    await flush();
    void r.mask.exportRun();
    yesReset(true);
    await resetting;
    expect(r.maskReset).not.toHaveBeenCalled();
  });
});

describe('UT-9495 maskSave・maskReset の約束の reject は、Result の失敗と同じく notice が saveFailed/other', () => {
  it('客の保存(セッションは閉じない)・removeMany・reset', async () => {
    const h = harness();
    const before = [hRect(), vertical()];
    await h.open(ready(before));
    h.mask.startEdit('a');
    h.hide.setName('x');
    h.maskSave.mockRejectedValueOnce(new Error('ipc'));
    h.hide.save();
    await flush();
    expect(h.mask.notice()).toEqual({ kind: 'saveFailed', reason: 'other' });
    expect(h.mask.volumes()).toBe(before);
    expect(h.mask.editing()).toBe(true);
    h.hide.cancel();
    const del = harness();
    await del.open(ready(before));
    del.maskSave.mockRejectedValueOnce(new Error('ipc'));
    expect(await del.mask.removeMany(['a'])).toBe(false);
    expect(del.mask.notice()).toEqual({ kind: 'saveFailed', reason: 'other' });
    expect(del.mask.volumes()).toBe(before);
    // 次の書き込みは止まらない。
    const again = del.mask.removeMany(['a']);
    await flush();
    await del.save(ok(null));
    expect(await again).toBe(true);
    expect(del.mask.notice()).toBeNull();
    const rs = harness();
    await rs.open({ kind: 'mismatch', path: PATH, fields: ['serial'] });
    rs.maskReset.mockRejectedValueOnce(new Error('ipc'));
    await rs.mask.reset();
    expect(rs.mask.notice()).toEqual({ kind: 'saveFailed', reason: 'other' });
    expect(rs.maskLoad).toHaveBeenCalledTimes(1);
    expect(rs.mask.status()).toBe('mismatch');
  });
});

describe('UT-9496 maskExportAbort が reject・Result の失敗なら、同じ書き出しの running のまま aborting を偽に戻し、もう一度押せる', () => {
  it('reject と失敗', async () => {
    for (const fail of ['reject', 'result'] as const) {
      const h = harness();
      await running(h);
      if (fail === 'reject') h.maskExportAbort.mockRejectedValueOnce(new Error('ipc'));
      else h.maskExportAbort.mockResolvedValueOnce(err('server'));
      h.mask.exportAbort();
      expect(h.mask.exportState()).toMatchObject({ kind: 'running', aborting: true });
      await flush();
      expect(h.mask.exportState(), fail).toMatchObject({ kind: 'running', aborting: false });
      h.mask.exportAbort();
      expect(h.maskExportAbort).toHaveBeenCalledTimes(2);
      await flush();
      expect(h.mask.exportState()).toMatchObject({ kind: 'running', aborting: true });
    }
  });
  it('成功なら aborting のまま。応えの前に別の書き出しに替わっていたら触らない', async () => {
    const h = harness();
    await running(h);
    h.mask.exportAbort();
    await flush();
    expect(h.mask.exportState()).toMatchObject({ kind: 'running', aborting: true });
    const late = harness();
    await running(late);
    let answer: (r: Result<null>) => void = () => undefined;
    late.maskExportAbort.mockImplementationOnce(() => new Promise<Result<null>>((r) => (answer = r)));
    late.mask.exportAbort();
    late.mask.exportEvent({ kind: 'aborted' });
    void late.mask.exportRun();
    await late.pick(ok(target()));
    await late.start(ok('started'));
    late.mask.exportAbort();
    late.maskExportAbort.mockClear();
    // 2 つ目の書き出しで中止を頼んだ後に、1 つ目の取り消しの失敗が届いても aborting を戻さない。
    answer(err('server'));
    await flush();
    expect(late.mask.exportState()).toMatchObject({ kind: 'running', aborting: true });
  });
});

describe('UT-9558 effectiveVolumes はセッションが無ければ volumes と同じ参照。編集のセッションはその区画だけ形と属性が替わり、追加のセッションは置いた後に 1 つ増える(詳細設計 §73.14.4)', () => {
  it('UT-9558 a. セッションが無い・スペースクリアのセッションは volumes と同じ参照', async () => {
    const h = harness();
    const before = [hRect(), vertical()];
    await h.open(ready(before));
    expect(h.mask.effectiveVolumes()).toBe(h.mask.volumes());
    // スペースクリア(客でない)のセッションは当てない。
    h.hide.startCreate([1, 2, 0]);
    expect(h.hide.session()).not.toBeNull();
    expect(h.mask.effectiveVolumes()).toBe(h.mask.volumes());
  });
  it('UT-9558 b. 編集のセッション: 形を動かす・処理を替えるとその区画だけ替わり、ほかは同じ物。形や処理に触らない操作では同じ参照のまま', async () => {
    const h = harness();
    const before = [hRect(), vertical()];
    await h.open(ready(before));
    h.mask.startEdit('a');
    // 始めただけ(形・処理に触っていない)なら、中身は保存してある列と同じ。
    expect(h.mask.effectiveVolumes()).toEqual(before);
    const untouched = h.mask.effectiveVolumes();
    h.hide.setName('名前だけ');
    expect(h.mask.effectiveVolumes()).toBe(untouched);
    h.hide.nudgeMove('x', 1);
    const shape = h.hide.session()!.shape! as MaskShape;
    const moved = h.mask.effectiveVolumes();
    expect(moved[0]).toEqual(applyMaskShape(before[0]!, shape));
    expect(moved[0]!.name).toBe(before[0]!.name);
    expect(moved[1]).toBe(before[1]);
    h.mask.setPanorama({ method: 'fill', fillColor: '#FF0000' });
    const filled = h.mask.effectiveVolumes()[0]!;
    expect(filled.panorama).toMatchObject({ method: 'fill', fillColor: '#ff0000' });
    expect(maskShapeOf(filled)).toEqual(maskShapeOf(applyMaskShape(before[0]!, shape)));
    // 保存前の volumes は替わらない。セッションを取り消すと、volumes と同じ参照へ戻る。
    expect(h.mask.volumes()).toEqual(before);
    h.hide.cancel();
    expect(h.mask.effectiveVolumes()).toBe(h.mask.volumes());
  });
  it('UT-9558 c. 追加のセッション: 置く前は volumes と同じ参照、置いた後は後ろに 1 つ(形はセッションの形、処理は処理の欄)', async () => {
    const h = harness();
    const before = [hRect()];
    await h.open(ready(before));
    h.mask.startCreate(null);
    expect(h.hide.session()!.shape).toBeNull();
    expect(h.mask.effectiveVolumes()).toBe(h.mask.volumes());
    h.hide.cancel();
    h.mask.startCreate([1, 2, 0], [0, 0, 1]);
    h.mask.setPanorama({ method: 'mosaic' });
    const shape = h.hide.session()!.shape! as MaskShape;
    const list = h.mask.effectiveVolumes();
    expect(list).toHaveLength(2);
    expect(list[0]).toBe(before[0]);
    expect(maskShapeOf(list[1]!)).toEqual(maskShapeOf(newMaskVolume('x', 'x', shape)));
    expect(list[1]!.panorama.method).toBe('mosaic');
    expect(new Set(list.map((v) => v.id)).size).toBe(2);
  });
});

describe('UT-9596 editingId は編集のセッションでその区画の id、追加のセッションで sv-mask-draft、セッションが無い・スペースクリアのセッションでは null(詳細設計 §73.15.2)', () => {
  it('UT-9596', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    expect(h.mask.editingId()).toBeNull();
    h.hide.startCreate([1, 2, 0]);
    expect(h.mask.editingId()).toBeNull();
    h.hide.cancel();
    h.mask.startEdit('a');
    expect(h.mask.editingId()).toBe('a');
    h.hide.cancel();
    h.mask.startCreate(null);
    expect(h.mask.editingId()).toBe(MASK_DRAFT_VOLUME_ID);
    expect(MASK_DRAFT_VOLUME_ID).toBe('sv-mask-draft');
    h.hide.cancel();
    expect(h.mask.editingId()).toBeNull();
  });
});

describe('UT-9558 d. 保存した後(セッションが終わった)は volumes と同じ参照へ戻り、sameMaskVolumes は中身で比べる', () => {
  it('UT-9558 d. 保存の後', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    h.mask.startEdit('a');
    h.hide.nudgeMove('x', 1);
    const during = h.mask.effectiveVolumes();
    h.hide.save();
    await flush();
    await h.save(ok(null));
    expect(h.mask.effectiveVolumes()).toBe(h.mask.volumes());
    expect(sameMaskVolumes(during, h.mask.volumes())).toBe(true);
    expect(sameMaskVolumes(during, [hRect()])).toBe(false);
    expect(sameMaskVolumes([], [hRect()])).toBe(false);
  });
});

describe('UT-9647 b 保存後の masks2d は、読んだ id の imageId を前のまま保つ', () => {
  it('送った imageId を採らない', async () => {
    const h = harness();
    await h.open(ready([], { masks2d: [PANO_A] }));
    const done = h.mask.savePano([{ ...PANO_A, imageId: 2_000_000 }]);
    await flush();
    await h.save(ok(null));
    expect(await done).toBe(true);
    expect(h.mask.masks2d()[0]!.imageId).toBe(1_000_000);
  });
});

describe('UT-9647 savePano: 2D のマスクの列を maskSave へ 3D の区画と一緒に 1 回で渡す。区画だけの保存は今の 2D のマスクをそのまま書き戻す(詳細設計 §73.18.3)', () => {
  const NEW: MaskPanoView = { id: 'n1', mask: { id: 'n1', shape: { type: 'rect', latMin: -1, latMax: 1, lonMin: 0, lonMax: 1 }, panorama: { method: 'gaussian' } }, imageId: 1_000_001 };
  it('savePano: volumes の既定は今の区画。成功したら masks2d と数が替わる', async () => {
    const h = harness();
    await h.open(ready([hRect()], { masks2d: [PANO_A] }));
    const done = h.mask.savePano([PANO_A, NEW]);
    await flush();
    expect(h.maskSave).toHaveBeenCalledTimes(1);
    expect(h.maskSave.mock.calls[0]![1]).toBe(h.mask.volumes());
    expect(h.maskSave.mock.calls[0]![2]).toEqual([PANO_A, NEW]);
    // 応えの前は替えない。
    expect(h.mask.masks2d()).toEqual([PANO_A]);
    await h.save(ok(null));
    expect(await done).toBe(true);
    expect(h.mask.masks2d()).toEqual([PANO_A, NEW]);
    expect(h.mask.masks2dCount()).toBe(2);
  });
  it('volumes を渡せば、その列と一緒に 1 回で書く', async () => {
    const h = harness();
    await h.open(ready([hRect()], { masks2d: [PANO_A] }));
    const volumes = [hRect(), { ...hRect(), id: 'z' }];
    const done = h.mask.savePano([], volumes);
    await flush();
    expect(h.maskSave.mock.calls[0]![1]).toBe(volumes);
    expect(h.maskSave.mock.calls[0]![2]).toEqual([]);
    await h.save(ok(null));
    expect(await done).toBe(true);
    expect(h.mask.volumes()).toBe(volumes);
    expect(h.mask.masks2d()).toEqual([]);
  });
  it('区画だけの保存(removeMany)は 2D のマスクを今の値のまま渡す。失敗(断られた・書けない)は notice が saveFailed で、列は替えない', async () => {
    const h = harness();
    await h.open(ready([hRect()], { masks2d: [PANO_A] }));
    const failed = h.mask.savePano([NEW]);
    await flush();
    await h.save(err('invalidArgument'));
    expect(await failed).toBe(false);
    expect(h.mask.masks2d()).toEqual([PANO_A]);
    expect(h.mask.notice()?.kind).toBe('saveFailed');
    const del = h.mask.removeMany(['a']);
    await flush();
    expect(h.maskSave.mock.calls[1]![2]).toEqual([PANO_A]);
    await h.save(ok(null));
    await del;
  });
});

describe('UT-9807 done の format は maskExportPick の答えの kind(NVD は nvd)。続けて bundle で書き出すと bundle に戻る(詳細設計 §75.2)', () => {
  it('nvd → bundle', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    void h.mask.exportRun();
    await h.pick(ok({ ...target(), output: '/out/site_masked.nvd', kind: 'nvd' }));
    await h.start(ok('started'));
    h.mask.exportEvent({ kind: 'done', outputName: 'site_masked.nvd', elapsedMs: 1000 });
    expect(h.mask.exportState()).toMatchObject({ kind: 'done', outputName: 'site_masked.nvd', format: 'nvd' });
    void h.mask.exportRun();
    await h.pick(ok(target()));
    await h.start(ok('started'));
    h.mask.exportEvent({ kind: 'done', outputName: 'site_masked.bundle', elapsedMs: 1000 });
    expect(h.mask.exportState()).toMatchObject({ kind: 'done', format: 'bundle' });
  });
  it('bundle → nvd', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    void h.mask.exportRun();
    await h.pick(ok(target()));
    await h.start(ok('started'));
    h.mask.exportEvent({ kind: 'done', outputName: 'site_masked.bundle', elapsedMs: 1000 });
    expect(h.mask.exportState()).toMatchObject({ kind: 'done', format: 'bundle' });
    void h.mask.exportRun();
    await h.pick(ok({ ...target(), output: '/out/site_masked.nvd', kind: 'nvd' }));
    await h.start(ok('started'));
    h.mask.exportEvent({ kind: 'done', outputName: 'site_masked.nvd', elapsedMs: 1000 });
    expect(h.mask.exportState()).toMatchObject({ kind: 'done', outputName: 'site_masked.nvd', format: 'nvd' });
  });
});

describe('UT-9974 running の状態は書き出す入力の種類 format を持ち、done はその format を使う(届かない既定の枝を持たない。詳細設計 §75.2.3)', () => {
  it('UT-9974 nvd の running → progress → done', async () => {
    const h = harness();
    await h.open(ready([hRect()]));
    void h.mask.exportRun();
    await h.pick(ok({ ...target(), output: '/out/site_masked.nvd', kind: 'nvd' }));
    expect(h.mask.exportState()).toEqual({ kind: 'running', phase: null, done: 0, total: 0, aborting: false, format: 'nvd' });
    await h.start(ok('started'));
    h.mask.exportEvent({ kind: 'progress', phase: 'transform', done: 1, total: 2 });
    expect(h.mask.exportState()).toEqual({ kind: 'running', phase: 'transform', done: 1, total: 2, aborting: false, format: 'nvd' });
    h.mask.exportEvent({ kind: 'done', outputName: 'site_masked.nvd', elapsedMs: 1000 });
    expect(h.mask.exportState()).toMatchObject({ kind: 'done', format: 'nvd' });
  });
});

describe('UT-10003 c. 道具の確かめの IPC が失敗・reject したら toolsFailed が真。retryTools で確かめ直し、通れば偽に戻る', () => {
  it('UT-10003 c', async () => {
    const h = harness();
    h.maskTools.mockResolvedValueOnce(err('server'));
    await h.open(ready([hRect()]));
    expect([h.mask.tools(), h.mask.toolsFailed()]).toEqual([null, true]);
    h.maskTools.mockRejectedValueOnce(new Error('ipc'));
    h.mask.retryTools();
    await flush();
    expect([h.maskTools.mock.calls.length, h.mask.toolsFailed()]).toEqual([2, true]);
    h.mask.retryTools();
    await flush();
    expect([h.maskTools.mock.calls.length, h.mask.tools(), h.mask.toolsFailed()]).toEqual([3, { ok: true }, false]);
    // 確かめ終えた後と、mask が偽のサイトでは引かない。
    h.mask.retryTools();
    h.mask.follow({ handle: 6, mask: false });
    h.mask.retryTools();
    await flush();
    expect(h.maskTools).toHaveBeenCalledTimes(3);
  });
});
