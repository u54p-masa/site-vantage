// 計測の値の文字列(詳細設計 §13.8・§13.19.2)。単位系で換えた値の toFixed(桁) に空白と単位(m・m²・ft・ft²)を付け、° は空白を置かない。桁区切りは付けず、−0 は 0 と書く。
import type { MeasureCoords, MeasureDigits, MeasureFormat, Measurement, MeasurePoint, MeasureUnits, ToGeo } from '../../shared/measure.ts';
import type { LabelFormatter } from './measure-draw.ts';
import type { MeasureReason, MeasureValues } from './measure-math.ts';

/** 小数の桁で丸めた数字。−0 は 0 にする。 */
export function formatNumber(value: number, digits: number): string {
  const s = value.toFixed(digits);
  return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
}

/** 正なら + を付ける(高さの差の詳細)。 */
export function formatSigned(value: number, digits: number): string {
  const s = formatNumber(value, digits);
  return s.startsWith('-') || /^0(\.0*)?$/.test(s) ? s : `+${s}`;
}

/** 1 ft の長さ(m。国際フィート)。 */
export const METERS_PER_FOOT = 0.3048;

/** 長さ(m)を単位系の長さの単位の数へ換える。 */
export const toLengthUnit = (meters: number, units: MeasureUnits = 'metric'): number => (units === 'imperial' ? meters / METERS_PER_FOOT : meters);
/** 面積(m²)を単位系の面積の単位の数へ換える。 */
export const toAreaUnit = (squareMeters: number, units: MeasureUnits = 'metric'): number => (units === 'imperial' ? squareMeters / (METERS_PER_FOOT * METERS_PER_FOOT) : squareMeters);
/** 長さの単位の記号。 */
export const lengthUnit = (units: MeasureUnits = 'metric'): string => (units === 'imperial' ? 'ft' : 'm');
/** 面積の単位の記号。 */
export const areaUnit = (units: MeasureUnits = 'metric'): string => (units === 'imperial' ? 'ft²' : 'm²');

export const formatLength = (value: number, digits: number, units: MeasureUnits = 'metric'): string => `${formatNumber(toLengthUnit(value, units), digits)} ${lengthUnit(units)}`;
export const formatSignedLength = (value: number, digits: number, units: MeasureUnits = 'metric'): string => `${formatSigned(toLengthUnit(value, units), digits)} ${lengthUnit(units)}`;
export const formatArea = (value: number, digits: number, units: MeasureUnits = 'metric'): string => `${formatNumber(toAreaUnit(value, units), digits)} ${areaUnit(units)}`;
export const formatAngle = (value: number, digits: number): string => `${formatNumber(value, digits)}°`;
/** 座標の 1 成分(単位を付けない。単位系の長さの単位の数)。 */
export const formatCoord = (value: number, digits: number, units: MeasureUnits = 'metric'): string => formatNumber(toLengthUnit(value, units), digits);

/** 経度・緯度の小数の桁(詳細設計 §13.22.4。IVION の地理座標の表示の最大の桁)。 */
export const GEO_DIGITS = 8;
/** 経度・緯度の 1 成分(小数 8 桁と °)。 */
export const formatDegree = (value: number): string => `${formatNumber(value, GEO_DIGITS)}°`;
/** 地理座標を求められない点の文字。 */
export const GEO_MISSING = '—';

/**
 * 設定から値の文字列の決め方を組む。座標系が geo で、サイトの地理座標への変換(toGeo)があるときだけ geo を持たせる
 * (地理基準の無いサイトはサイト座標で出す。詳細設計 §13.22.4)。
 */
export const measureFormatOf = (s: { readonly measureDigits: MeasureDigits; readonly measureUnits: MeasureUnits; readonly measureCoords?: MeasureCoords }, toGeo: ToGeo | null = null): MeasureFormat => ({
  ...s.measureDigits,
  units: s.measureUnits,
  ...(s.measureCoords === 'geo' && toGeo !== null ? { geo: toGeo } : {}),
});

/** 点の座標の成分の文字列(サイト座標は単位系の数を 3 つ、地理座標は経度°・緯度°・高さ)。地理座標を求められなければ 3 つとも GEO_MISSING。 */
export function coordParts(p: MeasurePoint, d: MeasureFormat): [string, string, string] {
  const u = d.units;
  if (d.geo === undefined) return [formatCoord(p[0], d.length, u), formatCoord(p[1], d.length, u), formatCoord(p[2], d.length, u)];
  const g = d.geo(p);
  return g === null ? [GEO_MISSING, GEO_MISSING, GEO_MISSING] : [formatDegree(g[0]), formatDegree(g[1]), formatCoord(g[2], d.length, u)];
}

/** 点の座標の 1 行の文字列(成分を「, 」でつなぐ)。 */
export const pointText = (p: MeasurePoint, d: MeasureFormat): string => coordParts(p, d).join(', ');

/** 主な値の文字列(一覧の行とラベル。機能設計 §12.5)。求められなければ null(呼び手が理由を出す)。 */
export function mainValue(v: MeasureValues, d: MeasureFormat): string | null {
  const u = d.units;
  switch (v.kind) {
    case 'point':
      return pointText([v.x, v.y, v.z], d);
    case 'distance':
      return formatLength(v.total, d.length, u);
    case 'orthogonal':
      return formatLength(v.slope, d.length, u);
    case 'angle':
      return v.angle === null ? null : formatAngle(v.angle, d.angle);
    case 'area':
      return v.area === null ? null : formatArea(v.area, d.area, u);
    case 'rectangle':
      return formatArea(v.area, d.area, u);
    case 'circle':
      return v.radius === null ? null : formatLength(v.radius, d.length, u);
    case 'azimuth':
      return v.azimuth === null ? null : formatAngle(v.azimuth, d.angle);
    case 'section':
      return v.reason !== undefined ? null : formatLength(v.horizontal, d.length, u);
  }
}

/** 値を求められない理由(無ければ null)。 */
export function reasonOf(v: MeasureValues): MeasureReason | null {
  return 'reason' in v && v.reason !== undefined ? v.reason : null;
}

/** 文言を引く関数(I18nService.t の形)。 */
export type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** 3D のラベルの文字列(機能設計 §12.8)。値を求められなければ理由を出す。 */
export function createLabelFormatter(d: MeasureFormat, t: Translate): LabelFormatter {
  const u = d.units;
  return {
    main: (m: Measurement, v: MeasureValues): string => {
      const reason = reasonOf(v);
      if (reason !== null) return t(`measure.reason.${reason}`);
      const value = mainValue(v, d) ?? '';
      switch (v.kind) {
        case 'circle':
          return t('measure.label.radius', { value });
        case 'azimuth':
          return t('measure.label.azimuth', { value });
        case 'section':
          return t('measure.label.section', { name: m.name, width: formatLength(v.width, d.length, u) });
        default:
          return value;
      }
    },
    segment: (length) => formatLength(length, d.length, u),
    leg: (leg, length) => t(`measure.label.${leg}`, { value: formatLength(length, d.length, u) }),
    total: (length) => t('measure.label.total', { value: formatLength(length, d.length, u) }),
    cursor: (p) => {
      const [a, b, c] = coordParts([p[0], p[1], p[2]], d);
      return d.geo === undefined ? t('measure.label.cursor', { x: a, y: b, z: c }) : t('measure.label.cursorGeo', { lon: a, lat: b, z: c });
    },
  };
}
