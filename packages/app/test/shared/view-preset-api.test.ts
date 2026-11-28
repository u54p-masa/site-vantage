// ビュープリセットの型・上限・検証(詳細設計 §70.2)。
import { describe, expect, it } from 'vitest';
import { VIEW_PRESET_LIMITS, VIEW_PRESET_THUMB_PREFIX, type ViewPreset, isPresetThumb, normalizePresetMemo, normalizePresetName, parsePresetIds, parsePresetState, parseViewPreset, putPreset, sanitizePresets } from '../../src/shared/view-preset-api.ts';

const view = { position: [1, 2, 3], yaw: 30, pitch: -10, fov: 60, projection: 'perspective', nav: 'orbit' } as const;
const box = { center: [1, 2, 3], size: [4, 5, 6], yaw: 0.5 } as const;
const preset = (id: string, over: Partial<ViewPreset> = {}): ViewPreset => ({ id, name: `ビュー ${id}`, memo: '', createdAt: 1, updatedAt: 2, state: { display: 'cloud', view }, thumb: null, ...over });

describe('view-preset-api', () => {
  it('UT-8761 parsePresetState は点群(crop の項目なし・null・箱)とパノラマを受け、形の違うものは null', () => {
    expect(parsePresetState({ display: 'cloud', view })).toEqual({ display: 'cloud', view });
    expect(parsePresetState({ display: 'cloud', view, crop: null })).toEqual({ display: 'cloud', view, crop: null });
    expect(parsePresetState({ display: 'cloud', view, crop: box })).toEqual({ display: 'cloud', view, crop: box });
    const pano = { imageId: 7, position: [1, 2, 3], yaw: 10, pitch: 5, fov: 75 };
    expect(parsePresetState({ display: 'pano', pano })).toEqual({ display: 'pano', pano });
    for (const bad of [null, {}, { display: 'map' }, { display: 'cloud' }, { display: 'cloud', view: { ...view, fov: 0 } }, { display: 'cloud', view, crop: { ...box, size: [0, 1, 1] } }, { display: 'pano', pano: { ...pano, imageId: -1 } }, { display: 'pano', pano: { ...pano, imageId: 1.5 } }, { display: 'pano', pano: { ...pano, position: [1, 2] } }, { display: 'pano', pano: { ...pano, fov: -1 } }]) {
      expect(parsePresetState(bad)).toBeNull();
    }
  });

  it('UT-8762 名前は前後の空白を除いて 1〜100 字、メモは 0〜1000 字、サムネイルは JPEG の base64 の data URL で上限の字数まで', () => {
    expect(normalizePresetName('  a  ')).toBe('a');
    expect(normalizePresetName('   ')).toBeNull();
    expect(normalizePresetName('あ'.repeat(100))).toBe('あ'.repeat(100));
    expect(normalizePresetName('あ'.repeat(101))).toBeNull();
    expect(normalizePresetName(3)).toBeNull();
    expect(normalizePresetMemo('  ')).toBe('');
    expect(normalizePresetMemo('x'.repeat(1000))).toHaveLength(1000);
    expect(normalizePresetMemo('x'.repeat(1001))).toBeNull();
    expect(normalizePresetMemo(null)).toBeNull();
    expect(isPresetThumb(`${VIEW_PRESET_THUMB_PREFIX}QUJD`)).toBe(true);
    expect(isPresetThumb(VIEW_PRESET_THUMB_PREFIX)).toBe(false);
    expect(isPresetThumb('data:image/png;base64,QUJD')).toBe(false);
    expect(isPresetThumb(`${VIEW_PRESET_THUMB_PREFIX}<script>`)).toBe(false);
    expect(isPresetThumb(`${VIEW_PRESET_THUMB_PREFIX}${'A'.repeat(VIEW_PRESET_LIMITS.thumbLength)}`)).toBe(false);
  });

  it('UT-8763 parseViewPreset は ID・時刻・名前・メモ・状態・サムネイルを確かめ、sanitizePresets は読めない行・同じ ID の 2 件目・上限を超えた分を捨てる', () => {
    const p = preset('a', { name: ' 名前 ', memo: ' メモ ', thumb: `${VIEW_PRESET_THUMB_PREFIX}QUJD` });
    expect(parseViewPreset(p)).toEqual({ ...p, name: '名前', memo: 'メモ' });
    expect(parseViewPreset({ ...preset('a'), thumb: undefined })).toEqual(preset('a'));
    for (const bad of [{ ...preset('a'), id: 'a/b' }, { ...preset('a'), createdAt: -1 }, { ...preset('a'), name: '' }, { ...preset('a'), memo: 1 }, { ...preset('a'), state: {} }, { ...preset('a'), thumb: 'x' }]) expect(parseViewPreset(bad)).toBeNull();
    expect(sanitizePresets([preset('a'), { bad: true }, preset('a', { name: '2 件目' }), preset('b')]).map((x) => x.id)).toEqual(['a', 'b']);
    expect(sanitizePresets('x')).toEqual([]);
    const many = Array.from({ length: VIEW_PRESET_LIMITS.presets + 3 }, (_, i) => preset(`p${i}`));
    expect(sanitizePresets(many)).toHaveLength(VIEW_PRESET_LIMITS.presets);
  });

  it('UT-8764 putPreset は同じ ID を同じ位置で置き換え、新しい ID は末尾に足し、上限なら null。parsePresetIds は ID の形と上限を見て重複を除く', () => {
    const list = [preset('a'), preset('b')];
    expect(putPreset(list, preset('a', { name: '替え' }))!.map((x) => x.name)).toEqual(['替え', 'ビュー b']);
    expect(putPreset(list, preset('c'))!.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    const full = Array.from({ length: VIEW_PRESET_LIMITS.presets }, (_, i) => preset(`p${i}`));
    expect(putPreset(full, preset('new'))).toBeNull();
    expect(putPreset(full, preset('p3', { name: '替え' }))).toHaveLength(VIEW_PRESET_LIMITS.presets);
    expect(parsePresetIds(['a', 'b', 'a'])).toEqual(['a', 'b']);
    expect(parsePresetIds(['a/b'])).toBeNull();
    expect(parsePresetIds('a')).toBeNull();
    expect(parsePresetIds(Array.from({ length: VIEW_PRESET_LIMITS.removeIds + 1 }, (_, i) => `x${i}`))).toBeNull();
  });
});
