// ぼかしの設定(詳細設計 §2.19・§4.41・§4.49・機能設計 §2.21.1・§2.23・§2.26)。DOM を持たない純関数。
// 入力の文字列 → 強さ(度・cm)の確定値か拒否、書き出し設定への書き込み、べた塗りの色の見本の表、押せるかの判定。
// 書き出し設定は道具の行と書き出しのダイアログの 2 か所が同じ値(ProjectStore.value の export)を読むので、
// 書き込みの規則はここだけが守る。既定値は core の EXPORT_DEFAULTS を幾何の入口から読む(2 か所目を持たない)。
// ボリュームの処理の値(属性の欄)の書き込みは mask-ops.ts の patchPanorama・patchPointCloud が守る。
import {
  EXPORT_DEFAULTS,
  resolveExportSettings,
  STRENGTH_CM_MAX,
  STRENGTH_CM_MIN,
  STRENGTH_DEG_MAX,
  type PanoramaMethod,
  type ProjectExport,
} from '@bundle-editor/core/geometry';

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

/** 「その他の色…」の初期値に渡す色(average は色の値を持たないので既定の灰色を渡す)。 */
export function colorInputValue(fillColor: FillColorValue): string {
  return fillColor === 'average' ? EXPORT_DEFAULTS.panorama.fillColor : fillColor;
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

/** 方式の既定の強さ(塗りつぶしは持たない)。 */
export function defaultStrengthDeg(method: PanoramaMethod): number | null {
  return method === 'fill' ? null : EXPORT_DEFAULTS.panorama.strengthDeg[method];
}

/** 方式を変えたときの強さ: 強さが前の方式の既定値のままなら新しい方式の既定値に替える(export-form.ts の switchMethod と共有)。 */
export function strengthAfterSwitch(from: PanoramaMethod, to: PanoramaMethod, strengthDeg: number): number {
  const before = defaultStrengthDeg(from);
  const after = defaultStrengthDeg(to);
  return before !== null && after !== null && strengthDeg === before ? after : strengthDeg;
}

/** 書き出し設定へ書く項目(省いた項目は書かない)。fillColor・cloudFillColor の null は「既定に戻す」(項目を消す)。 */
export interface BlurSettingsPatch {
  readonly method?: PanoramaMethod;
  readonly strengthDeg?: number;
  readonly fillColor?: FillColorValue | null;
  readonly strengthCm?: number;
  /** 新しいボリュームの点群のべた塗りの色の既定(export.pointCloud.fillColor)。 */
  readonly cloudFillColor?: FillColorValue | null;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * 書き出し設定に書き込む(詳細設計 §2.19)。項目ごとに、解決した値(resolveExportSettings)が変わるときだけ書く。
 * ほかの項目と知らない項目は同じ参照のまま渡し、キーの順を保つ(無かった項目は末尾に足す)。何も変わらなければ value をそのまま返す。
 * - 方式を変えたとき、強さが前の方式の既定値のままなら新しい方式の既定値に替える。fill へ変えても strengthDeg は消さない。
 * - fillColor・cloudFillColor の null は項目を消す(塗るのは既定の灰色)。消して export.panorama・export.pointCloud が空になったら枠ごと消す。
 * - 色は小文字で書く。
 */
export function writeBlurSettings(value: ProjectExport, patch: BlurSettingsPatch): ProjectExport {
  const resolved = resolveExportSettings(value);
  let panorama: Mutable<NonNullable<ProjectExport['panorama']>> | undefined = value.panorama;
  let panoramaChanged = false;
  const setPanorama = (key: string, v: unknown): void => {
    panorama = { ...(panorama ?? {}), [key]: v };
    panoramaChanged = true;
  };

  let method = resolved.panorama.method;
  if (patch.method !== undefined && patch.method !== method) {
    setPanorama('method', patch.method);
    const current = value.panorama?.strengthDeg;
    if (current !== undefined) {
      const next = strengthAfterSwitch(method, patch.method, current);
      if (next !== current) setPanorama('strengthDeg', next);
    }
    method = patch.method;
  }
  if (patch.strengthDeg !== undefined && method !== 'fill') {
    const current = panorama?.strengthDeg ?? defaultStrengthDeg(method);
    if (patch.strengthDeg !== current) setPanorama('strengthDeg', patch.strengthDeg);
  }
  if (patch.fillColor === null) {
    if (panorama?.fillColor !== undefined) {
      const { fillColor: _fillColor, ...rest } = panorama;
      panorama = rest;
      panoramaChanged = true;
    }
  } else if (patch.fillColor !== undefined) {
    const color = patch.fillColor.toLowerCase();
    if (color !== resolved.panorama.fillColor) setPanorama('fillColor', color);
  }

  let pointCloud: Mutable<NonNullable<ProjectExport['pointCloud']>> | undefined = value.pointCloud;
  let pointCloudChanged = false;
  if (patch.strengthCm !== undefined && patch.strengthCm !== resolved.pointCloud.strengthCm) {
    pointCloud = { ...(pointCloud ?? {}), strengthCm: patch.strengthCm };
    pointCloudChanged = true;
  }
  if (patch.cloudFillColor === null) {
    if (pointCloud?.fillColor !== undefined) {
      const { fillColor: _fillColor, ...rest } = pointCloud;
      pointCloud = rest;
      pointCloudChanged = true;
    }
  } else if (patch.cloudFillColor !== undefined) {
    const color = patch.cloudFillColor.toLowerCase();
    if (color !== resolved.pointCloud.fillColor) {
      pointCloud = { ...(pointCloud ?? {}), fillColor: color };
      pointCloudChanged = true;
    }
  }

  if (!panoramaChanged && !pointCloudChanged) return value;
  let out: Record<string, unknown> = { ...value };
  if (panoramaChanged) {
    if (panorama === undefined || Object.keys(panorama).length === 0) {
      const { panorama: _panorama, ...rest } = out;
      out = rest;
    } else {
      out = { ...out, panorama };
    }
  }
  if (pointCloudChanged) {
    if (pointCloud === undefined || Object.keys(pointCloud).length === 0) {
      const { pointCloud: _pointCloud, ...rest } = out;
      out = rest;
    } else {
      out = { ...out, pointCloud };
    }
  }
  return out as ProjectExport;
}

/** ぼかしの設定を変えられるか: 書き出し中(EditStore.readOnly)は道具の行・属性の欄・書き出しのダイアログの 3 か所とも押せない(§2.19)。 */
export function settingsEditable(readOnly: boolean): boolean {
  return !readOnly;
}

/** 2D マスクのべた塗りの色を押せるか(書き出しのダイアログ): 方式がべた塗りのときだけ(機能設計 §2.26)。 */
export function fillColorEnabled(method: PanoramaMethod): boolean {
  return method === 'fill';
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

/** べた塗りの色の値の表示(`#rrggbb` はそのまま、average は辞書の「平均色」)。 */
export function fillColorText(fillColor: FillColorValue, t: (key: string) => string): string {
  return fillColor === 'average' ? t('edit.fillAverage') : fillColor;
}
