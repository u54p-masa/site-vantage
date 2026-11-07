// crop.service.ts のクロップのモード(詳細設計 §10.15.3)。実物の SettingsService を偽の bridge の上で作り、モード・フロアの箱・地図の箱・奥行き・保存を見る。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type FloorView, type SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { ok } from '../../../src/shared/result.ts';
import { CropService } from '../../../src/renderer/services/crop.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { floorCropBox } from '../../../src/renderer/view/crop-mode.ts';

const BOX: CropBox = { center: [1, 2, 3], size: [1, 1, 1], yaw: 0.5 };
const SITE: Box3 = { min: [0, 0, 0], max: [10, 20, 12] };
const F = (name: string, floor: number): FloorView => ({ name, building: null, floor, top: null, id: null, region: null });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function harness(start: Partial<AppSettings> = {}) {
  let current: () => AppSettings = () => DEFAULT_SETTINGS;
  const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(current(), p), saved: true }));
  const settings = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
  current = () => settings.settings();
  settings.settings.set({ ...DEFAULT_SETTINGS, crops: [{ instanceId: 'A', siteId: 1, box: BOX }], ...start });
  const floors = signal<readonly FloorView[] | null>(null);
  const bounds = signal<Box3 | null>(SITE);
  const crop = new CropService({ settings, notices: new NoticeService(), bounds: () => bounds(), floors: () => floors() });
  crop.follow({ instanceId: 'A', siteId: 1 });
  return { crop, settings, settingsUpdate, floors, bounds, patches: () => settingsUpdate.mock.calls.map((c) => c[0]) };
}

describe('UT-7520 3D に当てる箱は矩形なら箱、フロアならフロアの箱、奥行きなら null で、地図の箱は矩形のときだけ、奥行きの範囲は奥行きのときだけ', () => {
  it('a〜e', () => {
    const h = harness();
    expect([h.crop.mode(), h.crop.viewBox(), h.crop.mapBox(), h.crop.depth(), h.crop.boxEditable()]).toEqual(['box', BOX, BOX, null, true]);
    h.settings.settings.update((s) => ({ ...s, cropMode: 'floor' }));
    expect(h.crop.viewBox()).toEqual(floorCropBox(SITE, null, 12));
    expect([h.crop.mapBox(), h.crop.depth(), h.crop.boxEditable(), h.crop.active()]).toEqual([null, null, false, true]);
    h.settings.settings.update((s) => ({ ...s, cropMode: 'depth' }));
    expect([h.crop.viewBox(), h.crop.mapBox(), h.crop.depth(), h.crop.boxEditable()]).toEqual([null, null, { near: 0, far: 20 }, false]);
    // d. 矩形へ戻すと覚えていた箱になる。
    h.settings.settings.update((s) => ({ ...s, cropMode: 'box' }));
    expect(h.crop.viewBox()).toBe(h.crop.box());
    // e. クロップを切るとどのモードでも何も当てない。
    for (const cropMode of ['box', 'floor', 'depth'] as const) {
      const g = harness({ cropMode, crops: [] });
      expect([g.crop.viewBox(), g.crop.mapBox(), g.crop.depth()]).toEqual([null, null, null]);
    }
  });
});

describe('UT-7521 フロアの箱は選んだ階(無ければ床の最も低い階)の床から、決めた高さ(無ければ既定)まで', () => {
  it('a〜d', () => {
    const h = harness({ cropMode: 'floor' });
    h.floors.set([F('2F', 4), F('1F', 0), F('3F', 8)]);
    expect(h.crop.floorChoice()?.name).toBe('1F');
    expect(h.crop.floorHeight()).toBe(4);
    expect(h.crop.viewBox()).toEqual(floorCropBox(SITE, 0, 4));
    h.settings.settings.update((s) => ({ ...s, cropFloor: { floor: 4, height: null } }));
    expect(h.crop.viewBox()).toEqual(floorCropBox(SITE, 4, 4));
    h.settings.settings.update((s) => ({ ...s, cropFloor: { floor: 8, height: 2 } }));
    expect(h.crop.viewBox()).toEqual(floorCropBox(SITE, 8, 2));
    // c. 階が無ければサイトの箱の下面から、高さの既定はサイトの箱の高さ。
    h.floors.set(null);
    h.settings.settings.update((s) => ({ ...s, cropFloor: { floor: 8, height: null } }));
    expect([h.crop.floorChoice(), h.crop.floorHeight()]).toEqual([null, 12]);
    // d. サイトの箱も無ければ 3D に箱を当てない。
    h.bounds.set(null);
    expect([h.crop.floorHeight(), h.crop.viewBox()]).toEqual([null, null]);
  });
});

describe('UT-7522 モード・階は選んだ時に、高さ・奥行きはスライダーを離した時だけ保存し、動かす間は写しだけを替える', () => {
  it('a〜e', async () => {
    const h = harness();
    h.crop.setMode('box');
    expect(h.settingsUpdate).not.toHaveBeenCalled();
    h.crop.setMode('floor');
    await flush();
    expect(h.patches().at(-1)).toEqual({ cropMode: 'floor' });
    expect(h.crop.mode()).toBe('floor');
    // b. 階を選ぶと高さは既定へ戻す。
    h.settings.settings.update((s) => ({ ...s, cropFloor: { floor: 0, height: 3 } }));
    h.crop.setFloor(4);
    expect(h.patches().at(-1)).toEqual({ cropFloor: { floor: 4, height: null } });
    await flush();
    // c. 高さ。
    const n = h.settingsUpdate.mock.calls.length;
    h.crop.previewFloorHeight(2.34);
    h.crop.previewFloorHeight(2.66);
    expect(h.crop.floorSetting()).toEqual({ floor: 4, height: 2.7 });
    expect(h.settingsUpdate).toHaveBeenCalledTimes(n);
    h.crop.commitFloorHeight();
    expect(h.patches().at(-1)).toEqual({ cropFloor: { floor: 4, height: 2.7 } });
    h.crop.commitFloorHeight();
    expect(h.settingsUpdate).toHaveBeenCalledTimes(n + 1);
    // d. 奥行き。
    h.crop.previewDepth({ near: 1, far: 9 });
    expect(h.crop.depthSetting()).toEqual({ near: 1, far: 9 });
    expect(h.settingsUpdate).toHaveBeenCalledTimes(n + 1);
    h.crop.commitDepth();
    expect(h.patches().at(-1)).toEqual({ cropDepth: { near: 1, far: 9 } });
    h.crop.commitDepth();
    expect(h.settingsUpdate).toHaveBeenCalledTimes(n + 2);
    // e. モードを替えても入切と矩形の箱は変えない。
    expect(h.crop.box()).toEqual(BOX);
    expect(h.patches().some((p) => p.crop !== undefined)).toBe(false);
  });
});

describe('UT-7523 副ペインの自分の箱のリセットはサイトの箱にして保存し、サイトの箱が無ければ何もしない', () => {
  it('a. リセット b. 箱が無い', () => {
    const h = harness();
    h.crop.resetPaneBox('top-right');
    expect(h.crop.paneBox('top-right')).toEqual({ center: [5, 10, 6], size: [10, 20, 12], yaw: 0 });
    expect(h.patches().at(-1)).toEqual({ paneCrop: { instanceId: 'A', siteId: 1, pane: 'top-right', box: { center: [5, 10, 6], size: [10, 20, 12], yaw: 0 } } });
    const n = h.settingsUpdate.mock.calls.length;
    h.bounds.set(null);
    h.crop.resetPaneBox('bottom-left');
    expect(h.crop.paneBox('bottom-left')).toBeNull();
    expect(h.settingsUpdate).toHaveBeenCalledTimes(n);
  });
});
