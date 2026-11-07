// shared/crop-mode.ts と設定の cropMode・cropFloor・cropDepth(詳細設計 §10.15.1)。形と範囲の検証、読むときの既定、settings:update と main・renderer の当て方。
import { describe, expect, it } from 'vitest';
import { SettingsStore, normalizeSettings } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { CROP_MODES, DEFAULT_CROP_DEPTH, DEFAULT_CROP_FLOOR, DEFAULT_CROP_MODE, isCropMode, parseCropDepth, parseCropFloor, readCropDepth, readCropFloor, readCropMode } from '../../src/shared/crop-mode.ts';
import { mergeSettings } from '../../src/renderer/services/settings.service.ts';
import { applyPaneCropPatch, parsePaneCropPatch, readPaneCropRows } from '../../src/shared/crop.ts';
import { useTmp } from '../main/helpers.ts';

const tmp = useTmp();

describe('UT-7510 クロップのモードは box・floor・depth の 3 つで、既定は box・階と高さは null・奥行きは 0〜20 m', () => {
  it('a〜c', () => {
    expect(CROP_MODES).toEqual(['box', 'floor', 'depth']);
    for (const m of CROP_MODES) expect(isCropMode(m)).toBe(true);
    for (const v of ['Box', 'cut', '', null, 1, undefined]) expect(isCropMode(v)).toBe(false);
    expect([DEFAULT_CROP_MODE, DEFAULT_CROP_FLOOR, DEFAULT_CROP_DEPTH]).toEqual(['box', { floor: null, height: null }, { near: 0, far: 20 }]);
    expect([DEFAULT_SETTINGS.cropMode, DEFAULT_SETTINGS.cropFloor, DEFAULT_SETTINGS.cropDepth]).toEqual(['box', { floor: null, height: null }, { near: 0, far: 20 }]);
  });
});

describe('UT-7511 フロアと奥行きの設定は 2 項目をそろえ、範囲の外・形の違いを拒み、読むときは既定へ落とす', () => {
  it('a. フロア', () => {
    for (const v of [{ floor: null, height: null }, { floor: 3.5, height: 0.1 }, { floor: -10, height: 1000 }]) expect(parseCropFloor(v), JSON.stringify(v)).toEqual(v);
    for (const v of [{ floor: null }, { floor: null, height: null, x: 1 }, { floor: '3', height: null }, { floor: Infinity, height: null }, { floor: 0, height: 0.09 }, { floor: 0, height: 1000.1 }, { floor: 0, height: NaN }, null, [], 3]) {
      expect(parseCropFloor(v), JSON.stringify(v)).toBeNull();
      expect(readCropFloor(v), JSON.stringify(v)).toEqual(DEFAULT_CROP_FLOOR);
    }
  });
  it('b. 奥行き', () => {
    for (const v of [{ near: 0, far: 0.1 }, { near: 9999.9, far: 10_000 }, { near: 1.5, far: 20 }]) expect(parseCropDepth(v), JSON.stringify(v)).toEqual(v);
    for (const v of [{ near: 0 }, { near: 0, far: 1, x: 1 }, { near: -0.1, far: 1 }, { near: 0, far: 10_000.1 }, { near: 5, far: 5.05 }, { near: 5, far: 4 }, { near: '0', far: 1 }, { near: 0, far: Infinity }, null]) {
      expect(parseCropDepth(v), JSON.stringify(v)).toBeNull();
      expect(readCropDepth(v), JSON.stringify(v)).toEqual(DEFAULT_CROP_DEPTH);
    }
  });
  it('c. モード', () => {
    expect(readCropMode('depth')).toBe('depth');
    for (const v of ['x', null, undefined, 2]) expect(readCropMode(v)).toBe('box');
  });
});

describe('UT-7512 settings:update は cropMode・cropFloor・cropDepth を検証して通し、main は書いて残し、renderer の写しも同じに当てる', () => {
  it('a. parseSettingsPatch', () => {
    expect(parseSettingsPatch({ cropMode: 'floor' })).toEqual({ cropMode: 'floor' });
    expect(parseSettingsPatch({ cropFloor: { floor: 3, height: null } })).toEqual({ cropFloor: { floor: 3, height: null } });
    expect(parseSettingsPatch({ cropDepth: { near: 1, far: 2 } })).toEqual({ cropDepth: { near: 1, far: 2 } });
    for (const v of [{ cropMode: 'cut' }, { cropFloor: { floor: 3 } }, { cropDepth: { near: 2, far: 1 } }, { cropMode: null }]) expect(parseSettingsPatch(v), JSON.stringify(v)).toBeNull();
  });
  it('b. SettingsStore と normalizeSettings', () => {
    const d = tmp();
    const s = new SettingsStore(d);
    expect(s.settings.cropMode).toBe('box');
    s.patch({ cropMode: 'depth', cropDepth: { near: 0.5, far: 30 } });
    s.patch({ cropFloor: { floor: 3.5, height: 2.8 } });
    const again = new SettingsStore(d).settings;
    expect([again.cropMode, again.cropFloor, again.cropDepth]).toEqual(['depth', { floor: 3.5, height: 2.8 }, { near: 0.5, far: 30 }]);
    expect(s.patch({ pointSize: 3 }).settings.cropMode).toBe('depth');
    const bad = normalizeSettings({ cropMode: 'cut', cropFloor: { floor: 1 }, cropDepth: { near: 9, far: 1 } });
    expect([bad.cropMode, bad.cropFloor, bad.cropDepth]).toEqual(['box', DEFAULT_CROP_FLOOR, DEFAULT_CROP_DEPTH]);
  });
  it('c. mergeSettings', () => {
    const m = mergeSettings(DEFAULT_SETTINGS, { cropMode: 'floor', cropFloor: { floor: 1, height: 2 }, cropDepth: { near: 3, far: 4 } });
    expect([m.cropMode, m.cropFloor, m.cropDepth]).toEqual(['floor', { floor: 1, height: 2 }, { near: 3, far: 4 }]);
    expect(mergeSettings(m, { pointSize: 3 }).cropFloor).toEqual({ floor: 1, height: 2 });
  });
});

describe('UT-7513 副ペインの行(paneCrops)は箱に並べてモード・フロア・奥行きを持て、箱だけの前の版の行は矩形として読み、読むときは形の違う項目だけを捨てる', () => {
  const box = { center: [1, 2, 3] as const, size: [1, 1, 1] as const, yaw: 0 };
  const key = { instanceId: 'A', siteId: 1, pane: 'top-right' as const };
  it('a. 書き b. 読み c. 列への当て方', () => {
    expect(parsePaneCropPatch({ ...key, box, mode: 'floor', floor: { floor: 3, height: null }, depth: { near: 1, far: 5 } })).toEqual({ ...key, box, mode: 'floor', floor: { floor: 3, height: null }, depth: { near: 1, far: 5 } });
    // 矩形は mode を持たない(書きで box を渡しても省く)。
    expect(parsePaneCropPatch({ ...key, box, mode: 'box' })).toEqual({ ...key, box });
    for (const v of [{ ...key, box, mode: 'cut' }, { ...key, box, floor: { floor: 3 } }, { ...key, box, depth: { near: 5, far: 1 } }, { ...key, box: null, mode: 'depth' }]) expect(parsePaneCropPatch(v), JSON.stringify(v)).toBeNull();
    expect(parsePaneCropPatch({ ...key, box: null })).toEqual({ ...key, box: null });
    const rows = readPaneCropRows([{ ...key, box }, { ...key, pane: 'bottom-left', box, mode: 'depth', depth: { near: 2, far: 9 } }, { ...key, pane: 'bottom-right', box, mode: 'x', floor: { floor: 1, height: 0 }, depth: { near: 1, far: 3 } }], new Set(['A']));
    expect(rows).toEqual([{ ...key, box }, { ...key, pane: 'bottom-left', box, mode: 'depth', depth: { near: 2, far: 9 } }, { ...key, pane: 'bottom-right', box, depth: { near: 1, far: 3 } }]);
    const next = applyPaneCropPatch(rows, { ...key, box, mode: 'floor', floor: { floor: 0, height: 2 } });
    expect(next.at(-1)).toEqual({ ...key, box, mode: 'floor', floor: { floor: 0, height: 2 } });
    expect(applyPaneCropPatch(next, { ...key, box: null }).some((r) => r.pane === 'top-right')).toBe(false);
  });
});
