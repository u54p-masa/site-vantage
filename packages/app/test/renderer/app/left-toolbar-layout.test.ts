// 左ツールバーの出し分け・押せない節・押下の純関数(詳細設計 §24.3、機能設計 §23.3〜§23.6)。
import { describe, expect, it } from 'vitest';
import { BUNDLE_CAPABILITIES, IVION_CAPABILITIES } from '../../../src/shared/bridge-api.ts';
import { LEFT_SECTIONS, type LeftSectionId } from '../../../src/shared/left-sections.ts';
import { LEFT_SECTION_ICONS, LEFT_SECTION_LABEL_KEYS, LEFT_TOOLBAR_ITEMS, LEFT_TOOLBAR_PX, disabledLeftSections, leftPanelParts, shownLeftSection, unsupportedLeftSections } from '../../../src/renderer/app/left-toolbar-layout.ts';
import { RIGHT_TOOLBAR_PX, pressSection } from '../../../src/renderer/app/right-toolbar-layout.ts';

describe('左ツールバーの純関数', () => {
  it('UT-3210 leftPanelParts はインスタンスの選択とログインとオフラインのサイトから、ログインとサイトの出し分けを返す', () => {
    for (const loggedIn of [false, true]) for (const offlineSites of [false, true]) expect(leftPanelParts({ selected: false, loggedIn, offlineSites })).toEqual({ login: false, sites: false });
    for (const offlineSites of [false, true]) expect(leftPanelParts({ selected: true, loggedIn: true, offlineSites })).toEqual({ login: false, sites: true });
    for (const offlineSites of [false, true]) expect(leftPanelParts({ selected: true, loggedIn: false, offlineSites })).toEqual({ login: true, sites: offlineSites });
  });

  it('UT-3211 disabledLeftSections はサイトの節を出さない間だけデータセットの節を押せなくする', () => {
    expect([...disabledLeftSections({ login: false, sites: false }, true, IVION_CAPABILITIES)]).toEqual(['dataset']);
    expect([...disabledLeftSections({ login: true, sites: false }, true, IVION_CAPABILITIES)]).toEqual(['dataset']);
    expect(disabledLeftSections({ login: false, sites: true }, true, IVION_CAPABILITIES).size).toBe(0);
    expect(disabledLeftSections({ login: true, sites: true }, true, IVION_CAPABILITIES).size).toBe(0);
  });

  it('UT-4030 POI の節はサイトを開いていない間だけ押せず、題と絵柄を持つ(詳細設計 §33.1)', () => {
    expect(LEFT_SECTIONS).toEqual(['site', 'dataset', 'poi', 'project', 'cache']);
    expect([...disabledLeftSections({ login: false, sites: true }, false, IVION_CAPABILITIES)]).toEqual(['poi', 'project']);
    expect([...disabledLeftSections({ login: false, sites: false }, false, IVION_CAPABILITIES)]).toEqual(['dataset', 'poi', 'project']);
    expect(disabledLeftSections({ login: false, sites: true }, true, IVION_CAPABILITIES).has('poi')).toBe(false);
    expect(LEFT_SECTION_LABEL_KEYS.poi).toBe('leftToolbar.section.poi');
    expect(LEFT_SECTION_ICONS.poi).not.toBe(LEFT_SECTION_ICONS.dataset);
    expect(shownLeftSection('poi', disabledLeftSections({ login: false, sites: true }, false, IVION_CAPABILITIES))).toBe('site');
  });

  it('UT-3212 shownLeftSection は覚えた節が押せないなら既定の節を返す', () => {
    expect(shownLeftSection('dataset', new Set())).toBe('dataset');
    expect(shownLeftSection('dataset', new Set<LeftSectionId>(['dataset']))).toBe('site');
    expect(shownLeftSection('site', new Set<LeftSectionId>(['dataset']))).toBe('site');
  });

  it('UT-3213 pressSection は左パネルの節にも右と同じ表で働く', () => {
    expect(pressSection<LeftSectionId>(false, 'site', 'dataset')).toEqual({ open: true, section: 'dataset' });
    expect(pressSection<LeftSectionId>(true, 'dataset', 'dataset')).toEqual({ open: false, section: 'dataset' });
    expect(pressSection<LeftSectionId>(true, 'site', 'dataset')).toEqual({ open: true, section: 'dataset' });
  });

  it('UT-3214 左ツールバーの表は 4 つの節の名前の辞書キーと絵柄を持ち、幅は 40 px', () => {
    expect(LEFT_TOOLBAR_ITEMS).toEqual(LEFT_SECTIONS);
    for (const id of LEFT_SECTIONS) {
      expect(LEFT_SECTION_LABEL_KEYS[id]).toBe(`leftToolbar.section.${id}`);
      expect(LEFT_SECTION_ICONS[id].length).toBeGreaterThan(0);
    }
    expect(new Set(Object.values(LEFT_SECTION_ICONS)).size).toBe(LEFT_SECTIONS.length);
    expect(LEFT_TOOLBAR_PX).toBe(40);
    expect(LEFT_TOOLBAR_PX).toBe(RIGHT_TOOLBAR_PX);
  });
});

describe('bundle で使えない節(詳細設計 §72.7.6)', () => {
  it('UT-9320 disabledLeftSections は bundle でサイトを開いているとき poi と cache を含み、site・dataset・project を含まない。IVION では今の結果と同じ', () => {
    const parts = [{ login: false, sites: false }, { login: true, sites: false }, { login: false, sites: true }, { login: true, sites: true }];
    const off = disabledLeftSections({ login: false, sites: true }, true, BUNDLE_CAPABILITIES);
    expect([...off].sort()).toEqual(['cache', 'poi']);
    for (const id of ['site', 'dataset', 'project'] as const) expect(off.has(id)).toBe(false);
    expect(shownLeftSection('poi', off)).toBe('site');
    expect(shownLeftSection('cache', off)).toBe('site');
    expect(shownLeftSection('project', off)).toBe('project');
    // 機能の有無で押せない節(ツールチップに理由を出すもの)。サイトを開いていないことで押せない節は含めない。
    expect([...unsupportedLeftSections(BUNDLE_CAPABILITIES)].sort()).toEqual(['cache', 'poi']);
    expect(unsupportedLeftSections(IVION_CAPABILITIES).size).toBe(0);
    // IVION は今の表と同じ(UT-3211・UT-4030 の値)。
    const before = (p: { login: boolean; sites: boolean }, open: boolean): LeftSectionId[] => [...(p.sites ? [] : ['dataset' as const]), ...(open ? [] : ['poi' as const, 'project' as const])];
    for (const p of parts) for (const open of [false, true]) expect([...disabledLeftSections(p, open, IVION_CAPABILITIES)]).toEqual(before(p, open));
  });
});
