// 点群表示と 2D 地図の背景色の値(機能設計 §2.13.4・詳細設計 §2.29)。DOM・WebGL・localStorage を持たない(vitest で試すため)。
import { normalizeColor } from './dataset-style.ts';

/** 点群表示の背景色の既定。 */
export const CLOUD_BACKGROUND_DEFAULT = '#202124';
/** 2D 地図の背景色の既定。 */
export const MAP_BACKGROUND_DEFAULT = '#16171a';
/** パノラマ表示へ戻すクリアの色(背景色の選択の対象外で、いつもこの値。詳細設計 §4.69)。 */
export const PANO_CLEAR_COLOR = 0x202124;
/** 覚える localStorage のキー。 */
export const BACKGROUND_STORAGE_KEY = 'bundle-editor:view-background';

/** 既定以外の見本(黒・濃い灰・灰・白)。 */
const FIXED_SWATCHES = [
  { value: '#000000', key: 'background.black' },
  { value: '#404040', key: 'background.darkGray' },
  { value: '#808080', key: 'background.gray' },
  { value: '#ffffff', key: 'background.white' },
] as const;

/** 2 つの背景色。 */
export interface ViewBackgrounds {
  readonly cloud: string;
  readonly map: string;
}

export const BACKGROUND_DEFAULTS: ViewBackgrounds = { cloud: CLOUD_BACKGROUND_DEFAULT, map: MAP_BACKGROUND_DEFAULT };

/** 枠の見本 5 色: 先頭がその表示の既定、続けて黒・濃い灰・灰・白。 */
export function backgroundSwatches(defaultColor: string, t: (key: string) => string): { readonly value: string; readonly label: string }[] {
  return [{ value: defaultColor, label: t('background.default') }, ...FIXED_SWATCHES.map((s) => ({ value: s.value, label: t(s.key) }))];
}

/** `#rrggbb` → 0xrrggbb(three のクリアの色へ渡す)。 */
export function colorNumber(color: string): number {
  return Number.parseInt(color.slice(1), 16);
}

/** 覚えた文字列を読む。壊れた文字列は両方、形に合わない項はその項だけ既定へ戻す。 */
export function parseStoredBackgrounds(text: string | null): ViewBackgrounds {
  if (text === null) return BACKGROUND_DEFAULTS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return BACKGROUND_DEFAULTS;
  }
  if (typeof parsed !== 'object' || parsed === null) return BACKGROUND_DEFAULTS;
  const o = parsed as { version?: unknown; cloud?: unknown; map?: unknown };
  if (o.version !== 1) return BACKGROUND_DEFAULTS;
  return { cloud: normalizeColor(o.cloud) ?? CLOUD_BACKGROUND_DEFAULT, map: normalizeColor(o.map) ?? MAP_BACKGROUND_DEFAULT };
}

/** 覚える形(version 1)。既定と同じ項は書かない。両方とも既定なら null(キーを消す)。 */
export function storedBackgroundsText(values: ViewBackgrounds): string | null {
  const cloud = values.cloud === CLOUD_BACKGROUND_DEFAULT ? {} : { cloud: values.cloud };
  const map = values.map === MAP_BACKGROUND_DEFAULT ? {} : { map: values.map };
  return Object.keys(cloud).length + Object.keys(map).length === 0 ? null : JSON.stringify({ version: 1, ...cloud, ...map });
}
