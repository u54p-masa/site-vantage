// 計測の値の文字列(詳細設計 §13.8)。toFixed(桁) に空白と単位(m・m²)を付け、° は空白を置かない。桁区切りは付けず、−0 は 0 と書く。
import type { MeasureDigits, Measurement } from '../../shared/measure.ts';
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

export const formatLength = (value: number, digits: number): string => `${formatNumber(value, digits)} m`;
export const formatSignedLength = (value: number, digits: number): string => `${formatSigned(value, digits)} m`;
export const formatArea = (value: number, digits: number): string => `${formatNumber(value, digits)} m²`;
export const formatAngle = (value: number, digits: number): string => `${formatNumber(value, digits)}°`;

/** 主な値の文字列(一覧の行とラベル。機能設計 §12.5)。求められなければ null(呼び手が理由を出す)。 */
export function mainValue(v: MeasureValues, d: MeasureDigits): string | null {
  switch (v.kind) {
    case 'point':
      return [v.x, v.y, v.z].map((c) => formatNumber(c, d.length)).join(', ');
    case 'distance':
      return formatLength(v.total, d.length);
    case 'orthogonal':
      return formatLength(v.slope, d.length);
    case 'angle':
      return v.angle === null ? null : formatAngle(v.angle, d.angle);
    case 'area':
      return v.area === null ? null : formatArea(v.area, d.area);
    case 'rectangle':
      return formatArea(v.area, d.area);
    case 'circle':
      return v.radius === null ? null : formatLength(v.radius, d.length);
    case 'azimuth':
      return v.azimuth === null ? null : formatAngle(v.azimuth, d.angle);
    case 'section':
      return v.reason !== undefined ? null : formatLength(v.horizontal, d.length);
  }
}

/** 値を求められない理由(無ければ null)。 */
export function reasonOf(v: MeasureValues): MeasureReason | null {
  return 'reason' in v && v.reason !== undefined ? v.reason : null;
}

/** 文言を引く関数(I18nService.t の形)。 */
export type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** 3D のラベルの文字列(機能設計 §12.8)。値を求められなければ理由を出す。 */
export function createLabelFormatter(d: MeasureDigits, t: Translate): LabelFormatter {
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
          return t('measure.label.section', { name: m.name, width: formatLength(v.width, d.length) });
        default:
          return value;
      }
    },
    segment: (length) => formatLength(length, d.length),
    leg: (leg, length) => t(`measure.label.${leg}`, { value: formatLength(length, d.length) }),
    total: (length) => t('measure.label.total', { value: formatLength(length, d.length) }),
    cursor: (p) => t('measure.label.cursor', { x: formatNumber(p[0], d.length), y: formatNumber(p[1], d.length), z: formatNumber(p[2], d.length) }),
  };
}
