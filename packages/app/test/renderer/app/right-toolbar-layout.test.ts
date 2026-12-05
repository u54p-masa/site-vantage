// 右ツールバーの並び・押下・畳みの純関数(詳細設計 §22.3、機能設計 §21.3・§21.4・§21.8)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLE_CAPABILITIES, IVION_CAPABILITIES } from '../../../src/shared/bridge-api.ts';
import { RIGHT_SECTIONS, type RightSectionId } from '../../../src/shared/right-sections.ts';
import { KIND_ICONS } from '../../../src/renderer/app/measure-panel.ts';
import {
  RIGHT_SECTION_ICONS,
  RIGHT_SECTION_LABEL_KEYS,
  RIGHT_SECTION_UNSUPPORTED_KEYS,
  RIGHT_TOOLBAR_BOTTOM,
  RIGHT_TOOLBAR_GAP_PX,
  RIGHT_TOOLBAR_GROUPS,
  RIGHT_TOOLBAR_PX,
  RIGHT_TOOL_PX,
  bottomHeight,
  disabledRightSections,
  foldTopItems,
  hiddenSections,
  pressSection,
  shownSection,
  topItems,
} from '../../../src/renderer/app/right-toolbar-layout.ts';

const set = (...ids: RightSectionId[]): ReadonlySet<RightSectionId> => new Set(ids);
const dict = (lang: string): Record<string, unknown> => JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf8')) as Record<string, unknown>;
const lookup = (d: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined), d);

describe('右ツールバーの押下と出す区画', () => {
  it('UT-3010 pressSection は閉なら押した区画で開き、開で同じなら閉じて区画を残し、開で別なら替える', () => {
    expect(pressSection(false, 'poi', 'volume')).toEqual({ open: true, section: 'volume' });
    expect(pressSection(false, 'volume', 'volume')).toEqual({ open: true, section: 'volume' });
    expect(pressSection(true, 'volume', 'volume')).toEqual({ open: false, section: 'volume' });
    expect(pressSection(true, 'volume', 'mesh')).toEqual({ open: true, section: 'mesh' });
  });

  it('UT-3011 shownSection は覚えた区画が出さない区画なら既定の区画を返す', () => {
    expect(shownSection('plate', set())).toBe('plate');
    expect(shownSection('plate', set('plate'))).toBe('poi');
    expect(shownSection('bim', set('plate', 'mesh'))).toBe('bim');
  });
});

describe('右ツールバーの並び', () => {
  const dividers = (items: ReturnType<typeof topItems>): RightSectionId[] => items.filter((i) => i.divider).map((i) => i.id);

  it('UT-3012 topItems は上段の 12 区画を 4 つのまとまりの順に並べ、2 つ目以降のまとまりの先頭に区切りを付ける', () => {
    const items = topItems(set());
    expect(items.map((i) => i.id)).toEqual(['poi', 'measure', 'volume', 'models', 'library', 'hideVolume', 'mask', 'viewPreset', 'aiLabel', 'plate', 'mesh', 'bim']);
    expect(dividers(items)).toEqual(['measure', 'models', 'aiLabel']);
  });

  it('UT-3013 topItems は出さない区画を除き、まとまりの先頭が除かれたら残りの先頭に区切りを付け、空のまとまりは数えない', () => {
    const a = topItems(set('plate', 'mesh'));
    expect(a).toHaveLength(10);
    expect(dividers(a)).toEqual(['measure', 'models', 'aiLabel']);
    expect(a.at(-1)).toEqual({ id: 'bim', divider: false });
    const b = topItems(set('poi'));
    expect(b).toHaveLength(11);
    expect(b[0]).toEqual({ id: 'measure', divider: false });
    expect(dividers(b)).toEqual(['models', 'aiLabel']);
    const c = topItems(set('aiLabel', 'plate', 'mesh', 'bim'));
    expect(c).toHaveLength(8);
    expect(dividers(c)).toEqual(['measure', 'models']);
  });

  it('UT-3014 foldTopItems は高さの和が収まれば畳まず、超えれば「⋯」の 40 px を先に数えて入る数だけを描く', () => {
    const items = topItems(set());
    const fold = (available: number): [number, number] => {
      const f = foldTopItems(items, available);
      return [f.visibleCount, f.overflowCount];
    };
    expect(fold(507)).toEqual([12, 0]);
    expect(fold(506)).toEqual([10, 2]);
    expect(fold(80)).toEqual([1, 11]);
    expect(fold(79)).toEqual([0, 12]);
    for (const v of [0, -5, Number.NaN]) expect(fold(v)).toEqual([0, 12]);
    expect(fold(Number.POSITIVE_INFINITY)).toEqual([12, 0]);
  });

  it('UT-3015 hiddenSections はプレートとメッシュ化のうち節の状態が hidden の区画だけを集め、AI のラベル付けは集めない', () => {
    expect([...hiddenSections({ plate: 'hidden', mesh: 'hidden' })].sort()).toEqual(['mesh', 'plate']);
    expect([...hiddenSections({ plate: 'unusable', mesh: 'usable' })]).toEqual([]);
    expect([...hiddenSections({ plate: 'hidden', mesh: 'listOnly' })]).toEqual(['plate']);
    // AI のラベル付けの節が hidden(推論の部品が無い)でも、入口を持つのでアイコンは残る(機能設計 §21.7)。
    expect(topItems(hiddenSections({ plate: 'hidden', mesh: 'hidden' })).map((i) => i.id)).toContain('aiLabel');
  });

  it('UT-3016 上段と下段で 12 の区画を 1 度ずつ持ち、下段は空で高さは 0 px', () => {
    const all = [...RIGHT_TOOLBAR_GROUPS.flat(), ...RIGHT_TOOLBAR_BOTTOM];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...RIGHT_SECTIONS].sort());
    expect(RIGHT_TOOLBAR_BOTTOM).toEqual([]);
    expect([bottomHeight(), RIGHT_TOOL_PX, RIGHT_TOOLBAR_GAP_PX, RIGHT_TOOLBAR_PX]).toEqual([0, 40, 9, 40]);
  });

  it('UT-3017 各区画の名前のキーが ja と en の辞書にあり、絵柄が空でなく、計測の絵柄は計測の距離の絵柄と同じ', () => {
    const ja = dict('ja');
    const en = dict('en');
    for (const id of RIGHT_SECTIONS) {
      expect(RIGHT_SECTION_LABEL_KEYS[id]).toBe(`rightToolbar.section.${id}`);
      expect(typeof lookup(ja, RIGHT_SECTION_LABEL_KEYS[id])).toBe('string');
      expect(typeof lookup(en, RIGHT_SECTION_LABEL_KEYS[id])).toBe('string');
      expect(RIGHT_SECTION_ICONS[id]).toMatch(/^M/);
    }
    expect(RIGHT_SECTION_ICONS.measure).toBe(KIND_ICONS.polyline);
    for (const key of ['rightToolbar.label', 'rightToolbar.more']) {
      expect(typeof lookup(ja, key)).toBe('string');
      expect(typeof lookup(en, key)).toBe('string');
    }
  });
});

describe('bundle で使えない区画(詳細設計 §72.7.6)', () => {
  it('UT-9319 disabledRightSections は IVION では mask だけ、bundle では poi だけで、3D モデル・ライブラリ・AI ラベル・プレート・メッシュ・BIM・計測・体積・スペースクリア・ビュープリセットを含まない。理由の文言は ja と en にある', () => {
    expect([...disabledRightSections(IVION_CAPABILITIES)]).toEqual(['mask']);
    const off = disabledRightSections(BUNDLE_CAPABILITIES);
    expect([...off]).toEqual(['poi']);
    for (const id of ['models', 'library', 'aiLabel', 'plate', 'mesh', 'bim', 'measure', 'volume', 'hideVolume', 'viewPreset'] as const) expect(off.has(id)).toBe(false);
    // 1 つずつ: その機能だけが偽なら、その区画だけ。
    expect([...disabledRightSections({ ...IVION_CAPABILITIES, mask: true, model3d: false })].sort()).toEqual(['library', 'models']);
    expect([...disabledRightSections({ ...IVION_CAPABILITIES, mask: true, geoRef: false, cache: false })]).toEqual([]);
    for (const lang of ['ja', 'en']) {
      const text = lookup(dict(lang), 'bundle.unsupported');
      expect(typeof text, lang).toBe('string');
      expect(text as string).toContain('{name}');
    }
    expect(lookup(dict('ja'), 'bundle.unsupported')).toBe('{name} — bundle では使えません');
  });

  it('UT-9321 覚えた区画が押せない区画なら、既定の区画、それも押せなければ並びで最初の押せる区画(measure)を出す', () => {
    const off = disabledRightSections(BUNDLE_CAPABILITIES);
    expect(shownSection('poi', set(), off)).toBe('measure');
    expect(shownSection('models', set(), off)).toBe('models');
    expect(shownSection('plate', set('plate'), off)).toBe('measure');
    expect(shownSection('plate', set(), off)).toBe('plate');
    expect(shownSection('volume', set(), off)).toBe('volume');
    expect(shownSection('viewPreset', set('plate', 'mesh'), off)).toBe('viewPreset');
    // IVION は今と同じ(押せない区画はマスクだけ)。
    const none = disabledRightSections(IVION_CAPABILITIES);
    expect(shownSection('poi', set(), none)).toBe('poi');
    expect(shownSection('plate', set('plate'), none)).toBe('poi');
    expect(shownSection('bim', set('plate', 'mesh'), none)).toBe('bim');
  });
});

describe('区画「マスク」(詳細設計 §73.5.1)', () => {
  it('UT-9423 disabledRightSections は mask が偽なら mask を含み、真なら含まない。RIGHT_SECTIONS で mask は hideVolume のすぐ後ろ。押せないときの title は「マスク — bundle を開くと使えます」', () => {
    expect(disabledRightSections({ ...BUNDLE_CAPABILITIES, mask: false }).has('mask')).toBe(true);
    expect(disabledRightSections(BUNDLE_CAPABILITIES).has('mask')).toBe(false);
    expect(disabledRightSections(IVION_CAPABILITIES).has('mask')).toBe(true);
    expect(RIGHT_SECTIONS.indexOf('mask')).toBe(RIGHT_SECTIONS.indexOf('hideVolume') + 1);
    expect(RIGHT_TOOLBAR_GROUPS[2]).toEqual(['models', 'library', 'hideVolume', 'mask', 'viewPreset']);
    // 押せない区画を選んでいたら、押せる区画へ寄せる(IVION の既定は poi)。
    expect(shownSection('mask', set(), disabledRightSections(IVION_CAPABILITIES))).toBe('poi');
    expect(shownSection('mask', set(), disabledRightSections(BUNDLE_CAPABILITIES))).toBe('mask');
    expect(RIGHT_SECTION_UNSUPPORTED_KEYS).toEqual({ mask: 'mask.unsupported' });
    expect(lookup(dict('ja'), 'rightToolbar.section.mask')).toBe('マスク');
    expect((lookup(dict('ja'), 'mask.unsupported') as string).replace('{name}', 'マスク')).toBe('マスク — bundle を開くと使えます');
    expect(lookup(dict('en'), 'mask.unsupported') as string).toContain('{name}');
    const toolbar = readFileSync(join(process.cwd(), 'src/renderer/app/right-toolbar.ts'), 'utf8');
    expect(toolbar).toContain('if (own !== undefined && this.disabled().has(id)) return this.i18n.t(own, { name: this.i18n.t(this.labels[id]) });');
  });
});
