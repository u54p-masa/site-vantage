// 右ツールバーの並び・押下・畳み(詳細設計 §22.3、機能設計 §21.3・§21.4・§21.8)。Angular に依存しない。
// 押下は mmview2 の right-toolbar-entry.util.ts の rightToolPress、畳みは right-toolbar-fold.util.ts の foldRightToolbarTopByHeight を写す。
import type { SiteCapabilities } from '../../shared/bridge-api.ts';
import { DEFAULT_RIGHT_SECTION, type RightSectionId } from '../../shared/right-sections.ts';

/** 上段のまとまり(この順に並べ、まとまりの間に区切りを引く)。表示(display)は 2026-11-07 にペインの帯の表示設定へ移して除き、断面(clip)も 2026-11-07 に帯のクロップの設定(詳細設計 §10.15.5)へ移して除いた。 */
export const RIGHT_TOOLBAR_GROUPS: readonly (readonly RightSectionId[])[] = [
  ['poi'],
  ['measure', 'volume'],
  ['models', 'library', 'hideVolume', 'mask', 'viewPreset'],
  ['aiLabel', 'plate', 'mesh', 'bim'],
];

/** 下段(下端に固定し、畳まない)。cache は 2026-11-07 に左パネルへ移したので今は空(空なら下段と区切りを描かない)。 */
export const RIGHT_TOOLBAR_BOTTOM: readonly RightSectionId[] = [];

/** ボタンの高さ(px)。mmview2 の .icon-button.tool と同じ。 */
export const RIGHT_TOOL_PX = 40;
/** 区切りの高さ(px)。線 1 を上下 4 の空きで挟む。mmview2 の RIGHT_TOOLBAR_CLUSTER_GAP と同じ。 */
export const RIGHT_TOOLBAR_GAP_PX = 9;
/** 右ツールバーの幅(px)。 */
export const RIGHT_TOOLBAR_PX = 40;

/** 区画の名前の辞書キー。 */
export const RIGHT_SECTION_LABEL_KEYS: Readonly<Record<RightSectionId, string>> = {
  poi: 'rightToolbar.section.poi',
  measure: 'rightToolbar.section.measure',
  volume: 'rightToolbar.section.volume',
  models: 'rightToolbar.section.models',
  library: 'rightToolbar.section.library',
  hideVolume: 'rightToolbar.section.hideVolume',
  mask: 'rightToolbar.section.mask',
  viewPreset: 'rightToolbar.section.viewPreset',
  aiLabel: 'rightToolbar.section.aiLabel',
  plate: 'rightToolbar.section.plate',
  mesh: 'rightToolbar.section.mesh',
  bim: 'rightToolbar.section.bim',
};

/** 区画の絵柄(16 × 16 の viewBox の線画の path。計測の種類のアイコンと同じ描き方)。 */
export const RIGHT_SECTION_ICONS: Readonly<Record<RightSectionId, string>> = {
  poi: 'M8 14.5s-4.5-4.6-4.5-8a4.5 4.5 0 0 1 9 0c0 3.4-4.5 8-4.5 8zM8 6.5m-1.5 0a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0',
  // 計測の種類の「距離」の絵柄(measure-panel.ts の KIND_ICONS.polyline)と同じ値。部品を import しないので写す(単体試験が一致を見る)。
  measure: 'M2 12l5-5 7-3M2 12m-1 0h2M7 7m-1 0h2M14 4m-1 0h2',
  volume: 'M1.5 13.5h13M2.5 13.5l3.5-7 2.5 3 2-4.5 3 8.5',
  models: 'M8 1.5l5.5 3v7L8 14.5l-5.5-3v-7zM2.5 4.5L8 7.5l5.5-3M8 7.5v7',
  library: 'M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4zM9.5 9.5h4v4h-4z',
  // スペースクリア: mmview2 の右ツールの絵(pointcloud-hide-volume.gate.ts の rightTools の icon。24 × 24)を 2/3 にして 16 × 16 へ写す(点の入った箱に斜線)。
  hideVolume:
    'M3.33 6l2.67-2h6.67v6l-2.67 2H3.33ZM3.33 6h6.67v6M10 6l2.67-2M5.33 8.67m-.6 0a.6.6 0 1 0 1.2 0a.6.6 0 1 0-1.2 0M7.33 9.33m-.6 0a.6.6 0 1 0 1.2 0a.6.6 0 1 0-1.2 0M6.33 10.67m-.6 0a.6.6 0 1 0 1.2 0a.6.6 0 1 0-1.2 0M2 2l12 12',
  // マスク: 点の入った箱に、ぼかしの格子(箱の手前の面に 2 × 2 の升目。詳細設計 §73.5)。
  mask: 'M3.33 6l2.67-2h6.67v6l-2.67 2H3.33ZM3.33 6h6.67v6M10 6l2.67-2M3.33 9h6.67M6.67 6v6',
  // ビュープリセット: mmview2 の右ツールの絵(2 枚重ねの栞 bookmarks)を 16 × 16 の線画で描く。
  viewPreset: 'M5.5 3.5h6.5v11l-3.25-2.5-3.25 2.5zM3.5 12V1.5h6.5',
  aiLabel: 'M2 2.5h5.5L14 9l-5 5-6.5-6.5zM5 5.5h.01',
  plate: 'M1.5 4h13v8h-13zM4 7h8M4 9.5h5',
  mesh: 'M2 13.5L8 2.5l6 11zM5 8h6M8 13.5L5 8M8 13.5L11 8',
  bim: 'M1.5 3h13v10h-13zM1.5 6.33h13M1.5 9.67h13M6 3v3.33M10.5 6.33v3.34M6 9.67V13',
};

/** 押せないときの title の辞書キー(無い区画は bundle.unsupported。詳細設計 §73.5.1)。{name} は区画の名前。 */
export const RIGHT_SECTION_UNSUPPORTED_KEYS: Readonly<Partial<Record<RightSectionId, string>>> = { mask: 'mask.unsupported' };

/** 「⋯」の絵柄。 */
export const RIGHT_TOOLBAR_MORE_ICON = 'M3.5 8h.01M8 8h.01M12.5 8h.01';

export interface RightPanelState {
  readonly open: boolean;
  readonly section: RightSectionId;
}

/** アイコンの押下(機能設計 §21.4)。閉なら押した区画で開き、開で同じなら閉じて区画を残し、開で別なら替える。左ツールバーの節(機能設計 §23.4)にも使う。 */
export function pressSection<T extends string = RightSectionId>(open: boolean, section: T, pressed: T): { readonly open: boolean; readonly section: T } {
  if (!open) return { open: true, section: pressed };
  return section === pressed ? { open: false, section } : { open: true, section: pressed };
}

const NO_SECTIONS: ReadonlySet<RightSectionId> = new Set();

/**
 * 出す区画。覚えた区画のアイコンを出していない・押せない間は既定の区画(機能設計 §21.6)。
 * 既定の区画も押せない(bundle の poi)ときは、右ツールバーの並びで最初の押せる区画(詳細設計 §72.7.6)。覚えた区画は書き換えない。
 */
export function shownSection(saved: RightSectionId, hidden: ReadonlySet<RightSectionId>, disabled: ReadonlySet<RightSectionId> = NO_SECTIONS): RightSectionId {
  const usable = (id: RightSectionId): boolean => !hidden.has(id) && !disabled.has(id);
  if (usable(saved)) return saved;
  if (usable(DEFAULT_RIGHT_SECTION)) return DEFAULT_RIGHT_SECTION;
  return [...RIGHT_TOOLBAR_GROUPS.flat(), ...RIGHT_TOOLBAR_BOTTOM].find(usable) ?? DEFAULT_RIGHT_SECTION;
}

/** 機能の有無で押せない区画(詳細設計 §72.7.6)。IVION のサイトでは mask だけ(詳細設計 §73.5.1)。 */
export function disabledRightSections(c: SiteCapabilities): ReadonlySet<RightSectionId> {
  const out = new Set<RightSectionId>();
  if (!c.poi) out.add('poi');
  if (!c.model3d) {
    out.add('models');
    out.add('library');
  }
  if (!c.aiLabel) out.add('aiLabel');
  if (!c.plate) out.add('plate');
  if (!c.mesh) out.add('mesh');
  if (!c.bim) out.add('bim');
  if (!c.mask) out.add('mask');
  return out;
}

export interface RightToolbarItem {
  readonly id: RightSectionId;
  /** この項目の上に区切りを引く。 */
  readonly divider: boolean;
}

/** 上段の項目。出さない区画を除き、2 つ目以降のまとまりの最初の項目に区切りを付ける(空のまとまりは数えない)。 */
export function topItems(hidden: ReadonlySet<RightSectionId>): readonly RightToolbarItem[] {
  const out: RightToolbarItem[] = [];
  for (const group of RIGHT_TOOLBAR_GROUPS) {
    const ids = group.filter((id) => !hidden.has(id));
    ids.forEach((id, i) => out.push({ id, divider: i === 0 && out.length > 0 }));
  }
  return out;
}

/** 下段の高さ(上段との区切りを含む)。 */
export function bottomHeight(): number {
  if (RIGHT_TOOLBAR_BOTTOM.length === 0) return 0;
  return RIGHT_TOOLBAR_GAP_PX + RIGHT_TOOL_PX * RIGHT_TOOLBAR_BOTTOM.length;
}

export interface RightToolbarFold {
  /** 上段にそのまま描く数(先頭から)。 */
  readonly visibleCount: number;
  /** 「⋯」へ畳む数。0 なら「⋯」を描かない。 */
  readonly overflowCount: number;
}

/** 上段の畳み(機能設計 §21.8)。available は上段に使える高さ(px)。収まらなければ「⋯」の 1 枠を先に数え、先頭から入る数だけを描く。 */
export function foldTopItems(items: readonly RightToolbarItem[], available: number): RightToolbarFold {
  const height = (item: RightToolbarItem): number => RIGHT_TOOL_PX + (item.divider ? RIGHT_TOOLBAR_GAP_PX : 0);
  const room = Number.isNaN(available) ? 0 : available;
  const all = items.reduce((sum, item) => sum + height(item), 0);
  if (all <= room) return { visibleCount: items.length, overflowCount: 0 };
  let used = RIGHT_TOOL_PX;
  let visibleCount = 0;
  for (const item of items) {
    used += height(item);
    // 高さは正で累積は単調なので、初めて超えたところで止めてよい。
    if (used > room) break;
    visibleCount++;
  }
  return { visibleCount, overflowCount: items.length - visibleCount };
}

/** 節の状態から、アイコンを出さない区画を集める(機能設計 §21.7)。AI のラベル付けは推論の部品の入口を持つので集めない。 */
export function hiddenSections(kinds: { readonly plate: string; readonly mesh: string }): ReadonlySet<RightSectionId> {
  const out = new Set<RightSectionId>();
  if (kinds.plate === 'hidden') out.add('plate');
  if (kinds.mesh === 'hidden') out.add('mesh');
  return out;
}
