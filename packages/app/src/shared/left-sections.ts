// 左パネルの節(詳細設計 §24.2、機能設計 §23.3)。main と renderer の両方が読む。
/** 節の ID(左ツールバーの上からの順)。site は接続先とサイト(インスタンス・ログイン・サイトの一覧)、poi は POI の表示の木(詳細設計 §33)、cache はキャッシュ(機能設計 §7.10。2026-11-07 に右パネルから移した)、project はプロジェクトエクスプローラー(詳細設計 §63)。 */
export const LEFT_SECTIONS = ['site', 'dataset', 'poi', 'project', 'cache'] as const;
export type LeftSectionId = (typeof LEFT_SECTIONS)[number];

/** 節の記録が無い・知らない値のとき、覚えた節が押せないときに開く節。 */
export const DEFAULT_LEFT_SECTION: LeftSectionId = 'site';

export const isLeftSection = (v: unknown): v is LeftSectionId => typeof v === 'string' && (LEFT_SECTIONS as readonly string[]).includes(v);
