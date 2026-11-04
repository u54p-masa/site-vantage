// 右パネルの区画(詳細設計 §22.2、機能設計 §21.3)。main と renderer の両方が読む。
/** 区画の ID(右ツールバーの上段の順 → 下段の順)。 */
export const RIGHT_SECTIONS = ['site', 'poi', 'measure', 'volume', 'models', 'library', 'aiLabel', 'plate', 'mesh', 'bim', 'settings', 'cache'] as const;
export type RightSectionId = (typeof RIGHT_SECTIONS)[number];

/** 区画の記録が無い・知らない値のときに開く区画。 */
export const DEFAULT_RIGHT_SECTION: RightSectionId = 'settings';

export const isRightSection = (v: unknown): v is RightSectionId => typeof v === 'string' && (RIGHT_SECTIONS as readonly string[]).includes(v);
