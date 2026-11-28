// crop.service.ts(詳細設計 §10.3.2・§10.4・§10.8)。TestBed を使わず、実物の SettingsService と NoticeService を偽の bridge の上で作る。
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { CropService, NOTICE_CROP, type CropViewPort } from '../../../src/renderer/services/crop.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';

const BOX_A1: CropBox = { center: [1, 2, 3], size: [1, 1, 1], yaw: 0 };
const X: CropBox = { center: [5, 5, 5], size: [2, 2, 2], yaw: 0.2 };
const Y: CropBox = { center: [6, 5, 5], size: [2, 2, 2], yaw: 0.2 };
const Z: CropBox = { center: [7, 5, 5], size: [2, 2, 2], yaw: 0.2 };
const SITE_BOX: Box3 = { min: [0, 0, 0], max: [10, 20, 4] };
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function harness(options: { bounds?: Box3 | null; saved?: boolean } = {}) {
  let bounds: Box3 | null = options.bounds === undefined ? SITE_BOX : options.bounds;
  let saved = options.saved ?? true;
  let fail = false;
  let current: () => AppSettings = () => DEFAULT_SETTINGS;
  const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => (fail ? err('invalidArgument') : ok({ settings: mergeSettings(current(), p), saved })));
  const settings = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
  current = () => settings.settings();
  settings.settings.set({ ...DEFAULT_SETTINGS, crops: [{ instanceId: 'A', siteId: 1, box: BOX_A1 }] } satisfies AppSettings);
  const notices = new NoticeService();
  const crop = new CropService({ settings, notices, bounds: () => bounds, floors: () => null });
  const initialCropBox = vi.fn<CropViewPort['initialCropBox']>(() => X);
  crop.attachView({ initialCropBox });
  return {
    crop,
    settings,
    notices,
    settingsUpdate,
    initialCropBox,
    setBounds: (b: Box3 | null) => (bounds = b),
    setSaved: (v: boolean) => (saved = v),
    setFail: (v: boolean) => (fail = v),
    crops: () => settingsUpdate.mock.calls.map((c) => c[0].crop),
  };
}

describe('UT-847 選択中の組が変わった時だけ写しから箱を引き、写しの変化では動かない', () => {
  it('a〜e', () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    expect(h.crop.box()).toEqual(BOX_A1);
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    expect(h.crop.box()).toBeNull();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    h.settings.settings.update((s) => ({ ...s, crops: [{ instanceId: 'A', siteId: 1, box: X }] }));
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    expect(h.crop.box()).toEqual(BOX_A1);
    h.crop.follow(null);
    expect(h.crop.box()).toBeNull();
    h.crop.follow({ instanceId: 'B', siteId: 1 });
    expect(h.crop.box()).toBeNull();
  });
});

describe('UT-848 入れると入れたときの箱を置いて保存し、サイトの箱が無ければ何もしない', () => {
  it('a. 箱 X を置いて保存する', () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    h.crop.enable();
    expect(h.crop.box()).toBe(X);
    expect(h.crops()).toEqual([{ instanceId: 'A', siteId: 2, box: X }]);
  });
  it('b. サイトの箱が無い c. サイトを開いていない', () => {
    const b = harness({ bounds: null });
    b.crop.follow({ instanceId: 'A', siteId: 2 });
    b.crop.enable();
    const c = harness();
    c.crop.enable();
    for (const h of [b, c]) {
      expect(h.crop.box()).toBeNull();
      expect(h.settingsUpdate).not.toHaveBeenCalled();
    }
    expect(b.crop.canToggle()).toBe(false);
    expect(c.crop.canToggle()).toBe(false);
  });
});

describe('UT-849 切ると box null で保存し、入っている間はサイトの箱が無くても切れる', () => {
  it('a. 切る', () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    h.crop.setEnabled(false);
    expect(h.crop.box()).toBeNull();
    expect(h.crops()).toEqual([{ instanceId: 'A', siteId: 1, box: null }]);
  });
  it('b. サイトの箱が無い状態', () => {
    const h = harness({ bounds: null });
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    expect(h.crop.box()).toEqual(BOX_A1);
    expect(h.settingsUpdate).not.toHaveBeenCalled();
    // 入っている間はサイトの箱が無くても切れる。
    expect(h.crop.canToggle()).toBe(true);
  });
});

describe('UT-850 箱の変化は離した時だけ保存する', () => {
  it('X・Y・Z と替わり、保存は Z の 1 回', () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    const seen: (CropBox | null)[] = [];
    for (const [box, done] of [[X, false], [Y, false], [Z, true]] as const) {
      h.crop.viewChanged(box, done);
      seen.push(h.crop.box());
    }
    expect(seen).toEqual([X, Y, Z]);
    expect(h.crops()).toEqual([{ instanceId: 'A', siteId: 1, box: Z }]);
  });
});

describe('UT-851 保存できなかったら app:crop に知らせを出し、次に保存できたら消す', () => {
  it('a. saved 偽 b. settings:update の失敗 c. その後に saved 真', async () => {
    const h = harness({ saved: false });
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    h.crop.viewChanged(X, true);
    await flush();
    expect(h.notices.notices().filter((n) => n.target === NOTICE_CROP)).toHaveLength(1);
    expect(h.notices.appNotices().map((n) => n.kind)).toEqual(['cropSaveFailed']);
    expect(h.crop.box()).toBe(X);
    h.setFail(true);
    h.crop.viewChanged(Y, true);
    await flush();
    expect(h.notices.notices().filter((n) => n.target === NOTICE_CROP)).toHaveLength(1);
    expect(h.crop.box()).toBe(Y);
    h.setFail(false);
    h.setSaved(true);
    h.crop.viewChanged(Z, true);
    await flush();
    expect(h.notices.of(NOTICE_CROP)).toBeNull();
  });
  it('d. pointSize の保存の失敗は知らせない', async () => {
    const h = harness({ saved: false });
    await h.settings.patch({ pointSize: 3 });
    expect(h.notices.notices()).toEqual([]);
  });
});

describe('UT-W404 CropService の分岐', () => {
  it('a. クロップ中でない間の changed b. 知らせが無い間の成功 c. インスタンスなし d. 開き直し', async () => {
    const h = harness();
    h.crop.viewChanged(X, true);
    expect(h.settingsUpdate).not.toHaveBeenCalled();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    h.crop.viewChanged(X, true);
    await flush();
    expect(h.notices.notices()).toEqual([]);
    h.crop.follow(null);
    expect(h.crop.box()).toBeNull();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    // 写しは今の箱(X)を持つので、それを引き直す。
    expect(h.crop.box()).toEqual(X);
    // 切っている間の切るとクロップ中の入れるは何もしない。
    h.crop.follow({ instanceId: 'A', siteId: 3 });
    const calls = h.settingsUpdate.mock.calls.length;
    h.crop.disable();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    h.crop.enable();
    expect(h.settingsUpdate.mock.calls.length).toBe(calls);
    // 見えている側の口が無ければサイトの箱で入れる。
    h.crop.detachView();
    h.crop.follow({ instanceId: 'A', siteId: 4 });
    h.crop.setEnabled(true);
    expect(h.crop.box()).toEqual({ center: [5, 10, 2], size: [10, 20, 4], yaw: 0 });
  });
});

describe('UT-867 CropService の地図の口は動かす間 mapLive を立てて保存せず、離すと保存し、取り消しは押した時の箱へ戻して保存しない', () => {
  it('a〜c', async () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    h.crop.enable();
    await flush();
    expect(h.crop.box()).toBe(X);
    h.settingsUpdate.mockClear();
    h.crop.mapDrag(Y, false);
    expect([h.crop.box(), h.crop.mapLive()]).toEqual([Y, true]);
    await flush();
    expect(h.settingsUpdate).not.toHaveBeenCalled();
    h.crop.mapDrag(Z, true);
    expect([h.crop.box(), h.crop.mapLive()]).toEqual([Z, false]);
    await flush();
    expect(h.crops()).toEqual([{ instanceId: 'A', siteId: 2, box: Z }]);
    h.settingsUpdate.mockClear();
    h.crop.mapDrag(Y, false);
    h.crop.mapCancel(X);
    expect([h.crop.box(), h.crop.mapLive()]).toEqual([X, false]);
    await flush();
    expect(h.settingsUpdate).not.toHaveBeenCalled();
  });
  it('d. クロップしていない間 e. サイトを開いていない間', async () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    h.crop.mapDrag(Y, false);
    h.crop.mapCancel(X);
    expect([h.crop.box(), h.crop.mapLive()]).toEqual([null, false]);
    const n = harness();
    n.crop.mapDrag(Y, true);
    n.crop.mapCancel(X);
    expect([n.crop.box(), n.crop.mapLive()]).toEqual([null, false]);
    await flush();
    expect(h.settingsUpdate).not.toHaveBeenCalled();
    expect(n.settingsUpdate).not.toHaveBeenCalled();
  });
});

describe('UT-881 CropService の編集の入切はクロップ中だけ効き、保存せず、入れた時とサイトの組が変わった時に入りへ戻る', () => {
  it('a. クロップしていない間は入切できない', () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    expect(h.crop.canEdit()).toBe(false);
    h.crop.setEdit(false);
    expect(h.crop.edit()).toBe(true);
  });
  it('b. クロップ中は切れて箱を変えず保存しない c. 切って入れ直すと入り', async () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    h.crop.enable();
    await flush();
    const box = h.crop.box();
    h.crop.setEdit(false);
    await flush();
    expect(h.crop.edit()).toBe(false);
    expect(h.crop.canEdit()).toBe(true);
    expect(h.crop.box()).toBe(box);
    expect(h.settingsUpdate).toHaveBeenCalledTimes(1);
    h.crop.disable();
    h.crop.enable();
    expect(h.crop.edit()).toBe(true);
  });
  it('e. サイトの組が変わると入りへ戻る', () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    h.crop.setEdit(false);
    expect(h.crop.edit()).toBe(false);
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    expect(h.crop.edit()).toBe(true);
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    expect(h.crop.active()).toBe(true);
    h.crop.setEdit(false);
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    expect(h.crop.edit()).toBe(false);
    h.crop.follow({ instanceId: 'B', siteId: 1 });
    expect(h.crop.edit()).toBe(true);
  });
});

describe('UT-6523 ペインだけの箱: follow で読み、setPaneBox は done のときだけ保存し、ensurePaneBox は無ければ置いて保存する(§58.15)', () => {
  const paneCrops = (h: ReturnType<typeof harness>) => h.settingsUpdate.mock.calls.map((c) => c[0].paneCrop).filter((p) => p !== undefined);
  it('UT-6523 a 保存済みの行を開いたサイトの分だけ読み、サイトを替える・閉じると替わる', () => {
    const h = harness();
    h.settings.settings.update((s) => ({ ...s, paneCrops: [{ instanceId: 'A', siteId: 1, pane: 'bottom-right', box: Y }, { instanceId: 'A', siteId: 2, pane: 'top-right', box: Z }] }));
    expect(h.crop.paneBox('bottom-right')).toBeNull();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    expect(h.crop.paneBox('bottom-right')).toEqual(Y);
    expect(h.crop.paneBox('top-right')).toBeNull();
    expect([...h.crop.paneBoxes().keys()]).toEqual(['bottom-right']);
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    expect(h.crop.paneBox('bottom-right')).toBeNull();
    expect(h.crop.paneBox('top-right')).toEqual(Z);
    h.crop.follow(null);
    expect(h.crop.paneBoxes().size).toBe(0);
  });
  it('UT-6523 b setPaneBox は done 偽で保存せず、真で paneCrop を 1 回保存する。サイトが無ければ何もしない', async () => {
    const none = harness();
    none.crop.setPaneBox('bottom-right', X, true);
    expect(none.crop.paneBox('bottom-right')).toBeNull();
    expect(none.settingsUpdate).not.toHaveBeenCalled();
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    h.crop.setPaneBox('bottom-right', X, false);
    expect(h.crop.paneBox('bottom-right')).toBe(X);
    expect(h.settingsUpdate).not.toHaveBeenCalled();
    h.crop.setPaneBox('bottom-right', Y, true);
    expect(h.crop.paneBox('bottom-right')).toBe(Y);
    expect(paneCrops(h)).toEqual([{ instanceId: 'A', siteId: 1, pane: 'bottom-right', box: Y }]);
    await flush();
    expect(h.settings.settings().paneCrops).toEqual([{ instanceId: 'A', siteId: 1, pane: 'bottom-right', box: Y }]);
    // プライマリビューの箱は替えない
    expect(h.crop.box()).toEqual(BOX_A1);
  });
  it('UT-6523 c ensurePaneBox はプライマリの箱か fallback の箱を置いて保存し、既にあれば何もしない', () => {
    const h = harness();
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    const fallback = vi.fn(() => Z);
    expect(h.crop.ensurePaneBox('bottom-right', fallback)).toEqual(BOX_A1);
    expect(fallback).not.toHaveBeenCalled();
    expect(paneCrops(h)).toEqual([{ instanceId: 'A', siteId: 1, pane: 'bottom-right', box: BOX_A1 }]);
    expect(h.crop.ensurePaneBox('bottom-right', fallback)).toEqual(BOX_A1);
    expect(paneCrops(h).length).toBe(1);
    // プライマリの箱が無いサイトは fallback
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    expect(h.crop.ensurePaneBox('top-right', fallback)).toBe(Z);
    expect(fallback).toHaveBeenCalledOnce();
    expect(h.crop.paneBox('top-right')).toBe(Z);
    expect(paneCrops(h).at(-1)).toEqual({ instanceId: 'A', siteId: 2, pane: 'top-right', box: Z });
    // fallback も null なら置かない
    expect(h.crop.ensurePaneBox('bottom-left', () => null)).toBeNull();
    expect(h.crop.paneBox('bottom-left')).toBeNull();
    expect(paneCrops(h).length).toBe(2);
  });
});

describe('UT-7048 CropService.settled は離した時・入切・サイトの切り替えで替わり、ドラッグ中と取り消しでは替わらない(詳細設計 §65.12.3)', () => {
  it('a〜f', () => {
    const h = harness();
    const B2: CropBox = { center: [2, 2, 3], size: [1, 1, 1], yaw: 0 };
    const B3: CropBox = { center: [3, 2, 3], size: [1, 1, 1], yaw: 0 };
    // a. follow で保存した箱
    h.crop.follow({ instanceId: 'A', siteId: 1 });
    expect(h.crop.settled()).toEqual(BOX_A1);
    // b. ドラッグ中は box だけが替わる
    h.crop.viewChanged(B2, false);
    expect([h.crop.box(), h.crop.settled()]).toEqual([B2, BOX_A1]);
    // c. 離すと替わる
    h.crop.viewChanged(B2, true);
    expect(h.crop.settled()).toEqual(B2);
    // d. 地図のドラッグと取り消しでは替わらない
    h.crop.mapDrag(B3, false);
    expect(h.crop.box()).toEqual(B3);
    h.crop.mapCancel(B2);
    expect([h.crop.box(), h.crop.settled()]).toEqual([B2, B2]);
    // e. 切る
    h.crop.disable();
    expect(h.crop.settled()).toBeNull();
    // f. 箱の無い別のサイトへ follow して enable
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    expect(h.crop.settled()).toBeNull();
    h.crop.enable();
    expect(h.crop.settled()).toEqual(X);
  });
});

describe('UT-8783 restore はクロップ中でなくても箱を置いて保存し、サイトを開いていなければ偽(ビュープリセット。詳細設計 §70.6)', () => {
  it('restore', async () => {
    const h = harness();
    expect(h.crop.restore(Y)).toBe(false);
    h.crop.follow({ instanceId: 'A', siteId: 2 });
    expect(h.crop.active()).toBe(false);
    expect(h.crop.restore(Y)).toBe(true);
    expect(h.crop.box()).toEqual(Y);
    expect(h.crop.edit()).toBe(true);
    await flush();
    expect(h.crops().at(-1)).toEqual({ instanceId: 'A', siteId: 2, box: Y });
    expect(h.crop.restore(Z)).toBe(true);
    expect(h.crop.settled()).toEqual(Z);
  });
});
