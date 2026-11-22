// 計測の値の文字列(詳細設計 §13.8・§13.19.2)。単位系で換えた値の toFixed(桁) に空白と単位(m・m²・ft・ft²)を付け、° は空白を置かない。桁区切りは付けず、−0 は 0 と書く。
import type { MeasureDigits, MeasureFormat, Measurement, MeasureUnits } from '../../shared/measure.ts';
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

/** 設定から値の文字列の決め方を組む。 */
export const measureFormatOf = (s: { readonly measureDigits: MeasureDigits; readonly measureUnits: MeasureUnits }): MeasureFormat => ({ ...s.measureDigits, units: s.measureUnits });

/** 主な値の文字列(一覧の行とラベル。機能設計 §12.5)。求められなければ null(呼び手が理由を出す)。 */
export function mainValue(v: MeasureValues, d: MeasureFormat): string | null {
  const u = d.units;
  switch (v.kind) {
    case 'point':
      return [v.x, v.y, v.z].map((c) => formatCoord(c, d.length, u)).join(', ');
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
    cursor: (p) => t('measure.label.cursor', { x: formatCoord(p[0], d.length, u), y: formatCoord(p[1], d.length, u), z: formatCoord(p[2], d.length, u) }),
  };
}
