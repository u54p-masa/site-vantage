// 計測の書き出しの中身(詳細設計 §13.14、様式の正は機能設計 §12.14)。CSV・DXF のバイト列と PDF の表の文字列を作る純関数。
import { type MeasureFormat, type MeasureKind, type MeasurePoint, type Measurement, type MeasureShape, type MeasureUnits, type ToGeo, shapeOf } from '../../shared/measure.ts';
import { circlePoints, ringPoints } from './measure-draw.ts';
import { MEASURE_DEFAULT_COLOR } from './measure-edit.ts';
import { discAxes } from './measure-plane.ts';
import { GEO_DIGITS, formatNumber, mainValue, pointText, reasonOf, toAreaUnit, toLengthUnit, type Translate } from './measure-format.ts';
import { type MeasureValues, measureValues } from './measure-math.ts';

/** CSV の数の小数の桁(長さ・面積・角度で共通。表示の桁に依らない)。 */
export const CSV_DIGITS = 4;
/** DXF の座標の小数の桁。 */
export const DXF_DIGITS = 6;
/** DXF の文字の高さ(m)。 */
export const DXF_TEXT_HEIGHT = 0.1;
/** CSV の見出し(言語で変えない)。 */
export const CSV_HEADER = ['name', 'kind', 'value', 'unit', 'point', 'x', 'y', 'z', 'color', 'folder', 'note'] as const;
/** 地理座標で書くときの CSV の見出し(x・y・z の欄を lon・lat・z にする。詳細設計 §13.22.6)。 */
export const CSV_GEO_HEADER = ['name', 'kind', 'value', 'unit', 'point', 'lon', 'lat', 'z', 'color', 'folder', 'note'] as const;

/** 形の組ごとの DXF の画層の色(AutoCAD の色番号)。同じ組の種類は同じ色にする。 */
export const DXF_LAYER_COLORS: Readonly<Record<MeasureShape, number>> = {
  point: 7,
  distance: 30,
  polyline: 30,
  orthogonal: 3,
  angle: 5,
  area: 4,
  rectangle: 4,
  circle: 6,
  disc: 6,
  azimuth: 2,
  section: 1,
};

/** 書き出す計測: 表示を入れているもの(一覧の順)。 */
export const exportTargets = (list: readonly Measurement[]): Measurement[] => list.filter((m) => m.visible);

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** 既定のファイル名 `measurements_YYYYMMDD-HHmmss.<拡張子>`(端末の現地時刻)。 */
export function exportFileName(now: Date, extension: string): string {
  const d = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const t = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `measurements_${d}-${t}.${extension}`;
}

/** CSV の単位の欄の値。 */
export type MeasureCsvUnit = 'm' | 'm2' | 'ft' | 'ft2' | 'deg';

/** 主な値の数と単位(求められない種類・形は null)。点は座標を各行に出すので値を持たない。長さと面積は単位系の単位へ換える(詳細設計 §13.19.3)。 */
export function mainNumber(v: MeasureValues, units: MeasureUnits = 'metric'): { readonly value: number; readonly unit: MeasureCsvUnit } | null {
  const len = (x: number): { readonly value: number; readonly unit: MeasureCsvUnit } => ({ value: toLengthUnit(x, units), unit: units === 'imperial' ? 'ft' : 'm' });
  const area = (x: number): { readonly value: number; readonly unit: MeasureCsvUnit } => ({ value: toAreaUnit(x, units), unit: units === 'imperial' ? 'ft2' : 'm2' });
  switch (v.kind) {
    case 'point':
      return null;
    case 'distance':
      return len(v.total);
    case 'orthogonal':
      return len(v.slope);
    case 'angle':
      return v.angle === null ? null : { value: v.angle, unit: 'deg' };
    case 'area':
      return v.area === null ? null : area(v.area);
    case 'rectangle':
      return area(v.area);
    case 'circle':
      return v.radius === null ? null : len(v.radius);
    case 'azimuth':
      return v.azimuth === null ? null : { value: v.azimuth, unit: 'deg' };
    case 'section':
      return v.reason !== undefined ? null : len(v.horizontal);
  }
}

/** CSV の 1 欄(RFC 4180)。文字列が数式と見なされる先頭の文字で始まるときは ' を前に付ける。 */
export function csvField(value: string, text: boolean): string {
  const s = text && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const num = (x: number, digits: number): string => formatNumber(x, digits);

/** 計測の見えている色(当てていなければ既定の橙)。 */
export const effectiveColor = (m: Measurement): string => m.color ?? MEASURE_DEFAULT_COLOR;

/** CSV の色・フォルダ・説明の欄(機能設計 §12.14.2)。色は見えている色、フォルダと説明は無ければ空。 */
export const csvAttrs = (m: Measurement): string[] => [effectiveColor(m), csvField(m.folder ?? '', true), csvField(m.note ?? '', true)];

/**
 * CSV(UTF-8 の BOM 付き・CRLF)。計測の点ごとに 1 行。主な値は単位系の単位、点の座標はサイト座標(m)のまま。
 * geo を渡すと座標を地理座標(経度・緯度は小数 8 桁の度、高さは m の小数 4 桁)で書き、見出しを CSV_GEO_HEADER にする(詳細設計 §13.22.6)。
 */
export function measureCsv(list: readonly Measurement[], units: MeasureUnits = 'metric', geo?: ToGeo): Uint8Array {
  const lines: string[] = [(geo === undefined ? CSV_HEADER : CSV_GEO_HEADER).join(',')];
  const coords = (p: MeasurePoint): string[] => {
    if (geo === undefined) return [num(p[0], CSV_DIGITS), num(p[1], CSV_DIGITS), num(p[2], CSV_DIGITS)];
    const g = geo(p);
    return g === null ? ['', '', ''] : [num(g[0], GEO_DIGITS), num(g[1], GEO_DIGITS), num(g[2], CSV_DIGITS)];
  };
  for (const m of list) {
    const attrs = csvAttrs(m);
    const main = mainNumber(measureValues(m), units);
    const value = main === null ? '' : num(main.value, CSV_DIGITS);
    const unit = main === null ? '' : main.unit;
    m.points.forEach((p, i) => {
      lines.push([csvField(m.name, true), m.kind, value, unit, String(i + 1), ...coords(p), ...attrs].join(','));
    });
  }
  const body = new TextEncoder().encode(`${lines.join('\r\n')}\r\n`);
  const out = new Uint8Array(body.length + 3);
  out.set([0xef, 0xbb, 0xbf]);
  out.set(body, 3);
  return out;
}

/** DXF の文字列: ASCII の外の文字は \U+XXXX、制御文字は空白、基本面の外の文字は ? にする。 */
export function dxfText(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x20 || c === 0x7f) out += ' ';
    else if (c < 0x80) out += ch;
    else if (c <= 0xffff) out += `\\U+${c.toString(16).toUpperCase().padStart(4, '0')}`;
    else out += '?';
  }
  return out;
}

/** 画層の名前。 */
export const dxfLayer = (kind: MeasureKind): string => `SV_${kind.replace(/[A-Z]/g, '_$&').toUpperCase()}`;

type Pair = readonly [number, string];

const xyz = (p: MeasurePoint, base = 10): Pair[] => [
  [base, num(p[0], DXF_DIGITS)],
  [base + 10, num(p[1], DXF_DIGITS)],
  [base + 20, num(p[2], DXF_DIGITS)],
];

function polyline(layer: string, points: readonly MeasurePoint[], closed: boolean): Pair[] {
  const out: Pair[] = [[0, 'POLYLINE'], [8, layer], [66, '1'], [10, '0.0'], [20, '0.0'], [30, '0.0'], [70, closed ? '9' : '8']];
  for (const p of points) out.push([0, 'VERTEX'], [8, layer], ...xyz(p), [70, '32']);
  out.push([0, 'SEQEND'], [8, layer]);
  return out;
}

const line = (layer: string, a: MeasurePoint, b: MeasurePoint): Pair[] => [[0, 'LINE'], [8, layer], ...xyz(a), ...xyz(b, 11)];
const point = (layer: string, p: MeasurePoint): Pair[] => [[0, 'POINT'], [8, layer], ...xyz(p)];

/** 1 件の図形(詳細設計 §13.14.2)。 */
export function dxfShapes(m: Measurement, v: MeasureValues): Pair[] {
  const layer = dxfLayer(m.kind);
  const p = m.points;
  switch (shapeOf(m.kind)) {
    case 'point':
      return point(layer, p[0]!);
    case 'polyline':
    case 'angle':
      return polyline(layer, p, false);
    case 'area':
      return polyline(layer, p, true);
    case 'rectangle':
      return polyline(layer, v.kind === 'rectangle' ? v.corners : p, true);
    case 'circle':
      if (v.kind === 'circle' && v.center !== null) return [...polyline(layer, circlePoints(v.center, p[0]!, p[1]!, p[2]!), true), ...point(layer, v.center)];
      return polyline(layer, p, false);
    case 'disc': {
      const axes = discAxes(m.kind, p[0]!, p[1]!);
      if (axes === null) return line(layer, p[0]!, p[1]!);
      return [...polyline(layer, ringPoints(p[0]!, axes.e1, axes.e2, axes.radius), true), ...point(layer, p[0]!)];
    }
    default:
      return line(layer, p[0]!, p[1]!);
  }
}

/** AutoCAD の色番号 1〜255 の標準の RGB(10〜249 は色相 15° 刻みの 24 色 × 明度 5 段 × 彩度 2 段)。 */
export function aciRgb(n: number): readonly [number, number, number] {
  const fixed: Readonly<Record<number, number>> = { 1: 0xff0000, 2: 0xffff00, 3: 0x00ff00, 4: 0x00ffff, 5: 0x0000ff, 6: 0xff00ff, 7: 0xffffff, 8: 0x808080, 9: 0xc0c0c0, 250: 0x333333, 251: 0x505050, 252: 0x696969, 253: 0x828282, 254: 0xbebebe, 255: 0xffffff };
  const f = fixed[n];
  if (f !== undefined) return [(f >> 16) & 0xff, (f >> 8) & 0xff, f & 0xff];
  const hue = Math.floor((n - 10) / 10) * 15;
  const step = (n - 10) % 10;
  const value = [255, 204, 153, 127, 76][Math.floor(step / 2)]!;
  const sat = step % 2 === 0 ? 1 : 0.5;
  const channel = (k: number): number => {
    const h = (k + hue / 60) % 6;
    const w = Math.max(0, Math.min(h, 4 - h, 1));
    return Math.floor(value * (1 - sat * w));
  };
  return [channel(5), channel(3), channel(1)];
}

/** `#rrggbb` に RGB の距離が最も近い色番号(1〜255。同じ距離なら小さい番号)。 */
export function nearestAci(hex: string): number {
  const v = Number.parseInt(hex.slice(1), 16);
  const r = (v >> 16) & 0xff;
  const g = (v >> 8) & 0xff;
  const b = v & 0xff;
  let best = 1;
  let bestD = Number.POSITIVE_INFINITY;
  for (let n = 1; n <= 255; n++) {
    const [ar, ag, ab] = aciRgb(n);
    const d = (ar - r) ** 2 + (ag - g) ** 2 + (ab - b) ** 2;
    if (d < bestD) {
      best = n;
      bestD = d;
    }
  }
  return best;
}

/** 色を当てた計測の図形と文字に色番号(62)を足す。当てていなければ画層の色(BYLAYER)のまま。 */
export function dxfColored(m: Measurement, pairs: readonly Pair[]): Pair[] {
  if (m.color === undefined) return [...pairs];
  const aci = String(nearestAci(m.color));
  return pairs.flatMap((p): Pair[] => (p[0] === 8 ? [p, [62, aci]] : [p]));
}

/** DXF(R12 の ASCII・CRLF)。座標はサイト座標(m)。各計測の 1 点目に名前と主な値の文字を置く。 */
export function measureDxf(list: readonly Measurement[], label: (m: Measurement) => string): Uint8Array {
  const kinds = [...new Set(list.map((m) => m.kind))];
  const pairs: Pair[] = [
    [0, 'SECTION'], [2, 'HEADER'], [9, '$ACADVER'], [1, 'AC1009'], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'TABLES'],
    [0, 'TABLE'], [2, 'LTYPE'], [70, '1'],
    [0, 'LTYPE'], [2, 'CONTINUOUS'], [70, '0'], [3, 'Solid line'], [72, '65'], [73, '0'], [40, '0.0'],
    [0, 'ENDTAB'],
    [0, 'TABLE'], [2, 'LAYER'], [70, String(kinds.length)],
  ];
  for (const k of kinds) pairs.push([0, 'LAYER'], [2, dxfLayer(k)], [70, '0'], [62, String(DXF_LAYER_COLORS[shapeOf(k)])], [6, 'CONTINUOUS']);
  pairs.push([0, 'ENDTAB'], [0, 'ENDSEC'], [0, 'SECTION'], [2, 'ENTITIES']);
  for (const m of list) {
    const text: Pair[] = [[0, 'TEXT'], [8, dxfLayer(m.kind)], ...xyz(m.points[0]!), [40, num(DXF_TEXT_HEIGHT, 3)], [1, dxfText(label(m))]];
    pairs.push(...dxfColored(m, [...dxfShapes(m, measureValues(m)), ...text]));
  }
  pairs.push([0, 'ENDSEC'], [0, 'EOF']);
  return new TextEncoder().encode(`${pairs.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n')}\r\n`);
}

/** 主な値の文字列(表示の桁で丸め、求められなければ理由)。 */
export function valueText(m: Measurement, d: MeasureFormat, t: Translate): string {
  const v = measureValues(m);
  const reason = reasonOf(v);
  return reason !== null ? t(`measure.reason.${reason}`) : (mainValue(v, d) ?? '');
}

/** DXF の文字: 名前と主な値。 */
export const dxfLabel = (m: Measurement, d: MeasureFormat, t: Translate): string => `${m.name} ${valueText(m, d, t)}`;

/** PDF の表の行(名前・種類・主な値・点の座標を 1 行ずつ・フォルダ・説明)。値と座標は画面と同じ単位系で出す。 */
export function measurePdfRows(list: readonly Measurement[], d: MeasureFormat, t: Translate): string[][] {
  return list.map((m) => [
    m.name,
    t(`measure.kind.${m.kind}`),
    valueText(m, d, t),
    m.points.map((p, i) => `${i + 1}: ${pointText(p, d)}`).join('\n'),
    m.folder ?? '',
    m.note ?? '',
  ]);
}

/** PDF の表の行ごとの色の見本(見えている色)。 */
export const measurePdfSwatches = (list: readonly Measurement[]): string[] => list.map(effectiveColor);
