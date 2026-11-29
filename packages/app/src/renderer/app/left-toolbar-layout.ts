// 左ツールバーの並び・出し分け・押せない節(詳細設計 §24.3、機能設計 §23.3〜§23.6)。Angular に依存しない。
// 押下は右ツールバーと同じ pressSection(right-toolbar-layout.ts)を使う。
import type { SiteCapabilities } from '../../shared/bridge-api.ts';
import { DEFAULT_LEFT_SECTION, LEFT_SECTIONS, type LeftSectionId } from '../../shared/left-sections.ts';

/** 並び(上から。区切りと「⋯」は持たない)。 */
export const LEFT_TOOLBAR_ITEMS: readonly LeftSectionId[] = LEFT_SECTIONS;

/** 左ツールバーの幅(px)。右ツールバーと同じ。 */
export const LEFT_TOOLBAR_PX = 40;

/** 節の名前の辞書キー。 */
export const LEFT_SECTION_LABEL_KEYS: Readonly<Record<LeftSectionId, string>> = {
  site: 'leftToolbar.section.site',
  dataset: 'leftToolbar.section.dataset',
  poi: 'leftToolbar.section.poi',
  project: 'leftToolbar.section.project',
  cache: 'leftToolbar.section.cache',
};

/** 節の絵柄(16 × 16 の viewBox の線画の path。右ツールバーと同じ描き方)。site はサーバーの箱 2 段、dataset は重ねた 3 枚の板、poi は地図のピン、project はフォルダの中に木の枝、cache は円筒(右ツールバーに在ったものと同じ。2026-11-07)(詳細設計 §63)。 */
export const LEFT_SECTION_ICONS: Readonly<Record<LeftSectionId, string>> = {
  site: 'M2.5 2.5h11v4.5h-11zM2.5 9h11v4.5h-11zM5 4.75h.01M5 11.25h.01M8.5 4.75h2.5M8.5 11.25h2.5',
  dataset: 'M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3',
  poi: 'M8 14.5s-4.5-4.6-4.5-8a4.5 4.5 0 0 1 9 0c0 3.4-4.5 8-4.5 8zM8 4.75a1.75 1.75 0 1 0 0 3.5a1.75 1.75 0 1 0 0-3.5z',
  project: 'M1.5 3.5h4.5l1.5 1.5h7v8.5h-13zM5 7.5v4M5 9h3M5 11.5h3M8 9h1.5M8 11.5h1.5',
  cache: 'M3 4c0-1.1 2.2-2 5-2s5 .9 5 2-2.2 2-5 2-5-.9-5-2zM3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2',
};

/** 「接続先とサイト」の節の中の出し分け(機能設計 §23.3。これまでの AppShell のテンプレートの条件と同じ)。 */
export interface LeftPanelParts {
  /** ログインの節を出す。 */
  readonly login: boolean;
  /** サイトの節(とデータセットの節)を出す。 */
  readonly sites: boolean;
}

export function leftPanelParts(s: { readonly selected: boolean; readonly loggedIn: boolean; readonly offlineSites: boolean }): LeftPanelParts {
  if (!s.selected) return { login: false, sites: false };
  if (s.loggedIn) return { login: false, sites: true };
  // ログインが無くてもオフラインで開ける PIN があれば、ログインの節の下にサイトの節を置く(機能設計 §7.15.6)。
  return { login: true, sites: s.offlineSites };
}

/**
 * 押せない節(機能設計 §23.5・§33.3・§63.3)。データセットの節はサイトの節を出していない間、POI とプロジェクトの節はサイトを開いていない間だけ押せない。
 * キャッシュの節は IVION のサイトでは常に押せる。開いているサイトが持たない機能の節(bundle の poi・cache)も押せない(詳細設計 §72.7.6)。
 */
export function disabledLeftSections(parts: LeftPanelParts, siteOpen: boolean, c: SiteCapabilities): ReadonlySet<LeftSectionId> {
  const out = new Set<LeftSectionId>();
  if (!parts.sites) out.add('dataset');
  if (!siteOpen) {
    out.add('poi');
    out.add('project');
  }
  for (const id of unsupportedLeftSections(c)) out.add(id);
  return out;
}

/** 機能の有無で押せない節(詳細設計 §72.7.6)。ツールチップに理由を出すのはこの節だけ(サイトを開いていないことで押せない節には出さない)。 */
export function unsupportedLeftSections(c: SiteCapabilities): ReadonlySet<LeftSectionId> {
  const out = new Set<LeftSectionId>();
  if (!c.poi) out.add('poi');
  if (!c.cache) out.add('cache');
  return out;
}

/** 出す節。覚えた節が押せない間は既定の節(機能設計 §23.6)。 */
export function shownLeftSection(saved: LeftSectionId, disabled: ReadonlySet<LeftSectionId>): LeftSectionId {
  return disabled.has(saved) ? DEFAULT_LEFT_SECTION : saved;
}
