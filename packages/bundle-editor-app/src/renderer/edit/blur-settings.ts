// ぼかしの設定(詳細設計 §2.19・§4.41・§4.49・機能設計 §2.21.1・§2.23・§2.26)。DOM を持たない純関数。
// 入力の文字列 → 強さ(度・cm)の確定値か拒否、べた塗りの色の見本の表、押せるかの判定。既定値は core の EXPORT_DEFAULTS を幾何の入口から読む(2 か所目を持たない)。
// 処理の値の書き込みは mask-ops.ts の patchPanorama・patchPointCloud が守る。
import { EXPORT_DEFAULTS, STRENGTH_CM_MAX, STRENGTH_CM_MIN, STRENGTH_DEG_MAX } from '@bundle-editor/core/geometry';

/** 強さ(視角の度)の下限と刻み(機能設計 §2.21.1)。上限は core の STRENGTH_DEG_MAX。 */
export const STRENGTH_DEG_MIN = 0.1;
export const STRENGTH_DEG_STEP = 0.1;

/**
 * 道具の行のスライダーを隠すビューの幅(px。仮の値。実物レビューで決め直す。詳細設計 §4.41)。道具の行は右下の段の表示と重ならない幅に
 * 抑えて折り返す(edit-toolbar.ts)ので、折り返した 2 行目に方式・スライダー・数値が収まる幅を目安にした(1600 × 1000 の窓でビューは約 980 px)。
 */
export const BLUR_SLIDER_MIN_VIEW_WIDTH = 800;

/** 属性の欄でスライダーを隠す欄の幅(px。仮の値。機能設計 §2.23。数値の入力と単位・ドロップダウンが 1 行に収まる幅)。 */
export const ATTR_SLIDER_MIN_WIDTH = 220;

/** 塗りつぶしの色の値(小文字の `#rrggbb` か `average`)。 */
export type FillColorValue = string;

/** 色を選ぶ枠の見本 1 つ。key は辞書の表示名のキー(`edit.fillSwatch.<key>`)。 */
export interface ColorSwatch {
  readonly value: FillColorValue;
  readonly key: string;
}

/** 塗りつぶしの色の見本の表(機能設計 §2.21.1 の 10 色。2 行 × 5 列の順)。 */
export const FILL_SWATCHES: readonly ColorSwatch[] = [
  { value: '#808080', key: 'gray' },
  { value: 'average', key: 'average' },
  { value: '#000000', key: 'black' },
  { value: '#ffffff', key: 'white' },
  { value: '#404040', key: 'darkGray' },
  { value: '#c0c0c0', key: 'lightGray' },
  { value: '#e8e4dc', key: 'offWhite' },
  { value: '#b8a88a', key: 'beige' },
  { value: '#6b5b4b', key: 'brown' },
  { value: '#1f2a44', key: 'navy' },
];

/** パノラマのべた塗りの㊙の模様の値(core の FILL_SECRET と同じ)。 */
export const FILL_SECRET_VALUE = 'secret';

/** 「その他の色…」の初期値に渡す色(average と模様は色の値を持たないので既定の灰色を渡す)。 */
export function colorInputValue(fillColor: FillColorValue): string {
  return fillColor === 'average' || fillColor === FILL_SECRET_VALUE ? EXPORT_DEFAULTS.panorama.fillColor : fillColor;
}

/**
 * 強さの入力の共通の読み方(機能設計 §2.21.1): 範囲は生の値で見て、範囲の内なら刻み(1 / perUnit)に丸める。
 * 数でない・範囲の外は null(書かずに戻す)。丸めてから範囲を見ると、範囲の外の値(0.05 など)が端の値として通ってしまうため。
 */
function parseStepped(text: string, min: number, max: number, perUnit: number): number | null {
  if (text.trim() === '') return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n * perUnit) / perUnit;
}

/** 強さ(度)の入力: 生の値が 0.1〜5.0 の内なら 0.1 に丸めた値、数でない・範囲の外は null(書かずに戻す)。 */
export function parseStrengthDeg(text: string): number | null {
  return parseStepped(text, STRENGTH_DEG_MIN, STRENGTH_DEG_MAX, 10);
}

/** 点群のぼかしの強さ(cm)の入力: 生の値が 1〜30 の内なら整数に丸めた値、数でない・範囲の外は null(書かずに戻す)。 */
export function parseStrengthCm(text: string): number | null {
  return parseStepped(text, STRENGTH_CM_MIN, STRENGTH_CM_MAX, 1);
}

/** ぼかしの設定を変えられるか: 書き出し中(EditStore.readOnly)は道具の行・属性の欄とも押せない(§2.19)。 */
export function settingsEditable(readOnly: boolean): boolean {
  return !readOnly;
}

/** 道具の行でスライダーを出すか(ビューの幅がしきい値以上)。 */
export function sliderVisible(viewWidth: number): boolean {
  return viewWidth >= BLUR_SLIDER_MIN_VIEW_WIDTH;
}

/** 属性の欄でスライダーを出すか(欄の幅がしきい値以上)。 */
export function attrSliderVisible(width: number): boolean {
  return width >= ATTR_SLIDER_MIN_WIDTH;
}

/** 色を選ぶ枠に渡す見本(値と表示名)。t は辞書の引き方(`edit.fillSwatch.<key>`)。 */
export function fillPickerSwatches(t: (key: string) => string): readonly { readonly value: string; readonly label: string }[] {
  return FILL_SWATCHES.map((s) => ({ value: s.value, label: t(`edit.fillSwatch.${s.key}`) }));
}

/** パノラマのべた塗りの見本(色の表の後ろに㊙の模様を足す)。 */
export function panoFillPickerSwatches(t: (key: string) => string): readonly { readonly value: string; readonly label: string }[] {
  return [...fillPickerSwatches(t), { value: FILL_SECRET_VALUE, label: t('edit.fillSecret') }];
}

/** べた塗りの色の値の表示(`#rrggbb` はそのまま、average は辞書の「平均色」、模様は「㊙ の模様」)。 */
export function fillColorText(fillColor: FillColorValue, t: (key: string) => string): string {
  return fillColor === 'average' ? t('edit.fillAverage') : fillColor === FILL_SECRET_VALUE ? t('edit.fillSecret') : fillColor;
}
