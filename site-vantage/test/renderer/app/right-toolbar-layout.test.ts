// 右ツールバーの並び・押下・畳みの純関数(詳細設計 §22.3、機能設計 §21.3・§21.4・§21.8)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RIGHT_SECTIONS, type RightSectionId } from '../../../src/shared/right-sections.ts';
import { KIND_ICONS } from '../../../src/renderer/app/measure-panel.ts';
import {
  RIGHT_SECTION_ICONS,
  RIGHT_SECTION_LABEL_KEYS,
  RIGHT_TOOLBAR_BOTTOM,
  RIGHT_TOOLBAR_GAP_PX,
  RIGHT_TOOLBAR_GROUPS,
  RIGHT_TOOLBAR_PX,
  RIGHT_TOOL_PX,
  bottomHeight,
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
    expect(pressSection(false, 'site', 'volume')).toEqual({ open: true, section: 'volume' });
    expect(pressSection(false, 'volume', 'volume')).toEqual({ open: true, section: 'volume' });
    expect(pressSection(true, 'volume', 'volume')).toEqual({ open: false, section: 'volume' });
    expect(pressSection(true, 'volume', 'mesh')).toEqual({ open: true, section: 'mesh' });
  });

  it('UT-3011 shownSection は覚えた区画が出さない区画なら既定の区画を返す', () => {
    expect(shownSection('plate', set())).toBe('plate');
    expect(shownSection('plate', set('plate'))).toBe('display');
    expect(shownSection('bim', set('plate', 'mesh'))).toBe('bim');
  });
});

describe('右ツールバーの並び', () => {
  const dividers = (items: ReturnType<typeof topItems>): RightSectionId[] => items.filter((i) => i.divider).map((i) => i.id);

  it('UT-3012 topItems は上段の 12 区画を 5 つのまとまりの順に並べ、2 つ目以降のまとまりの先頭に区切りを付ける', () => {
    const items = topItems(set());
    expect(items.map((i) => i.id)).toEqual(['site', 'poi', 'display', 'clip', 'measure', 'volume', 'models', 'library', 'aiLabel', 'plate', 'mesh', 'bim']);
    expect(dividers(items)).toEqual(['display', 'measure', 'models', 'aiLabel']);
  });

  it('UT-3013 topItems は出さない区画を除き、まとまりの先頭が除かれたら残りの先頭に区切りを付け、空のまとまりは数えない', () => {
    const a = topItems(set('plate', 'mesh'));
    expect(a).toHaveLength(10);
    expect(dividers(a)).toEqual(['display', 'measure', 'models', 'aiLabel']);
    expect(a.at(-1)).toEqual({ id: 'bim', divider: false });
    const b = topItems(set('site', 'poi'));
    expect(b).toHaveLength(10);
    expect(b[0]).toEqual({ id: 'display', divider: false });
    expect(dividers(b)).toEqual(['measure', 'models', 'aiLabel']);
    const c = topItems(set('aiLabel', 'plate', 'mesh', 'bim'));
    expect(c).toHaveLength(8);
    expect(dividers(c)).toEqual(['display', 'measure', 'models']);
  });

  it('UT-3014 foldTopItems は高さの和が収まれば畳まず、超えれば「⋯」の 40 px を先に数えて入る数だけを描く', () => {
    const items = topItems(set());
    const fold = (available: number): [number, number] => {
      const f = foldTopItems(items, available);
      return [f.visibleCount, f.overflowCount];
    };
    expect(fold(516)).toEqual([12, 0]);
    expect(fold(515)).toEqual([10, 2]);
    expect(fold(207)).toEqual([3, 9]);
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

  it('UT-3016 上段と下段で 14 の区画を 1 度ずつ持ち、下段は settings・cache で高さは 89 px', () => {
    const all = [...RIGHT_TOOLBAR_GROUPS.flat(), ...RIGHT_TOOLBAR_BOTTOM];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...RIGHT_SECTIONS].sort());
    expect(RIGHT_TOOLBAR_BOTTOM).toEqual(['settings', 'cache']);
    expect([bottomHeight(), RIGHT_TOOL_PX, RIGHT_TOOLBAR_GAP_PX, RIGHT_TOOLBAR_PX]).toEqual([89, 40, 9, 40]);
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
    expect(RIGHT_SECTION_ICONS.measure).toBe(KIND_ICONS.distance);
    for (const key of ['rightToolbar.label', 'rightToolbar.more', 'rightToolbar.poiNone']) {
      expect(typeof lookup(ja, key)).toBe('string');
      expect(typeof lookup(en, key)).toBe('string');
    }
  });
});
