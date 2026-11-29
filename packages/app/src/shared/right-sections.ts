// 右パネルの区画(詳細設計 §22.2、機能設計 §21.3)。main と renderer の両方が読む。1 つの区画は 1 つの機能だけを受け持つ(機能設計 §21.11)。
/** 区画の ID(右ツールバーの上段の順 → 下段の順)。 */
export const RIGHT_SECTIONS = ['poi', 'measure', 'volume', 'models', 'library', 'hideVolume', 'mask', 'viewPreset', 'aiLabel', 'plate', 'mesh', 'bim'] as const;
export type RightSectionId = (typeof RIGHT_SECTIONS)[number];

/** 区画の記録が無い・知らない値(無くなった区画を含む。2026-11-05 に除いた settings と 2026-11-06 に左パネルへ移した site、2026-11-07 に左パネルへ移した cache も、2026-11-07 にペインの表示設定へ移した display も、2026-11-07 に帯のクロップの設定へ移した clip も)のときに開く区画。右ツールバーの上段の先頭の区画(機能設計 §21.3・§21.6)。 */
export const DEFAULT_RIGHT_SECTION: RightSectionId = 'poi';

export const isRightSection = (v: unknown): v is RightSectionId => typeof v === 'string' && (RIGHT_SECTIONS as readonly string[]).includes(v);
