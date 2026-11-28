// 計測の単位系(詳細設計 §13.19。試験仕様 test-unit/measure-units.yml の UT-9091〜UT-9106)。期待値は手計算(1 ft = 0.3048 m、1 ft² = 0.09290304 m²)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../../src/shared/bridge-api.ts';
import { DEFAULT_MEASURE_UNITS, MEASURE_UNITS, type MeasureFormat, type MeasureKind, type MeasurePoint, type Measurement, isMeasureUnits } from '../../../src/shared/measure.ts';
import { detailRows, digitStepText } from '../../../src/renderer/app/measure-panel.ts';
import { interpolate } from '../../../src/renderer/services/i18n.service.ts';
import { dxfLabel, mainNumber, measureCsv, measurePdfRows } from '../../../src/renderer/view/measure-export.ts';
import {
  areaUnit,
  createLabelFormatter,
  formatArea,
  formatCoord,
  formatLength,
  formatSignedLength,
  lengthUnit,
  mainValue,
  measureFormatOf,
  toAreaUnit,
  toLengthUnit,
} from '../../../src/renderer/view/measure-format.ts';
import { computeValues } from '../../../src/renderer/view/measure-math.ts';

const IMP: MeasureFormat = { length: 3, area: 2, angle: 1, units: 'imperial' };
const MET: MeasureFormat = { length: 3, area: 2, angle: 1, units: 'metric' };
const ja = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
const en = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/en.json'), 'utf8')) as Record<string, unknown>;
const lookup = (dict: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
const t = (key: string, params?: Readonly<Record<string, unknown>>): string => {
  const raw = lookup(ja, key);
  return interpolate(typeof raw === 'string' ? raw : key, params);
};
const meas = (kind: MeasureKind, points: MeasurePoint[], over: Partial<Measurement> = {}): Measurement => ({ id: kind, kind, name: `${kind} 1`, visible: true, points, createdAt: 0, ...over });
const src = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

describe('UT-9091 長さと面積を単位系の単位の数へ換え、単位の記号を返す', () => {
  it('ヤード・ポンド法は 1 ft = 0.3048 m、メートル法と省略はそのまま', () => {
    expect(toLengthUnit(0.3048, 'imperial')).toBeCloseTo(1, 12);
    expect(toLengthUnit(10, 'imperial')).toBeCloseTo(32.808398950131235, 9);
    expect(toAreaUnit(1, 'imperial')).toBeCloseTo(10.763910416709722, 9);
    expect(toAreaUnit(0.09290304, 'imperial')).toBeCloseTo(1, 12);
    expect(toLengthUnit(10, 'metric')).toBe(10);
    expect(toLengthUnit(10)).toBe(10);
    expect(toAreaUnit(80)).toBe(80);
    expect([lengthUnit('metric'), lengthUnit('imperial'), lengthUnit()]).toEqual(['m', 'ft', 'm']);
    expect([areaUnit('metric'), areaUnit('imperial'), areaUnit()]).toEqual(['m²', 'ft²', 'm²']);
  });
});

describe('UT-9092 値の文字列は換えた値を桁で丸めて単位を付ける', () => {
  it('ft・ft²・符号・座標・−0', () => {
    expect(formatLength(10, 3, 'imperial')).toBe('32.808 ft');
    expect(formatLength(10, 3)).toBe('10.000 m');
    expect(formatSignedLength(0.3048, 1, 'imperial')).toBe('+1.0 ft');
    expect(formatSignedLength(-0.3048, 2, 'imperial')).toBe('-1.00 ft');
    expect(formatSignedLength(0, 2, 'imperial')).toBe('0.00 ft');
    expect(formatArea(80, 2, 'imperial')).toBe('861.11 ft²');
    expect(formatArea(80, 2)).toBe('80.00 m²');
    expect(formatCoord(3.048, 3, 'imperial')).toBe('10.000');
    expect(formatCoord(-1.5, 4, 'imperial')).toBe('-4.9213');
    expect(formatCoord(3.048, 3)).toBe('3.048');
    expect(formatLength(-0.0001, 3, 'imperial')).toBe('0.000 ft');
  });
});

describe('UT-9093 主な値は形の組ごとに単位系で換え、角度は換えない', () => {
  it('距離・多角形・長方形・円・ポイント・角度・方位角・断面', () => {
    const v = (kind: MeasureKind, points: MeasurePoint[], width = 0) => mainValue(computeValues(kind, points, width), IMP);
    expect(v('distanceFree', [[0, 0, 0], [6, 8, 0]])).toBe('32.808 ft');
    expect(v('polyline', [[0, 0, 0], [3, 4, 0], [3, 4, 5]])).toBe('32.808 ft');
    expect(v('orthogonal', [[0, 0, 0], [3, 4, 0]])).toBe('16.404 ft');
    expect(v('areaFree', [[0, 0, 0], [10, 0, 0], [10, 8, 0], [0, 8, 0]])).toBe('861.11 ft²');
    expect(v('rectangleHorizontal', [[0, 0, 0], [4, 0, 0], [4, 3, 0]])).toBe('129.17 ft²');
    expect(v('circleHorizontal', [[0, 0, 0], [2, 0, 0]])).toBe('6.562 ft');
    expect(v('point', [[0.3048, 3.048, -1.5]])).toBe('1.000, 10.000, -4.921');
    expect(v('angle', [[1, 0, 0], [0, 0, 0], [0, 1, 0]])).toBe('90.0°');
    expect(v('azimuth', [[0, 0, 0], [1, 1, 0]])).toBe('45.0°');
    expect(v('section', [[0, 0, 0], [3, 4, 0]], 0.5)).toBe('16.404 ft');
    expect(mainValue(computeValues('distanceFree', [[0, 0, 0], [6, 8, 0]]), MET)).toBe('10.000 m');
    expect(mainValue(computeValues('distanceFree', [[0, 0, 0], [6, 8, 0]]), { length: 3, area: 2, angle: 1 })).toBe('10.000 m');
  });
});

describe('UT-9094 3D と地図のラベルとカーソルの座標は単位系に従う', () => {
  it('区間・合計・直交の辺・円・断面の幅・カーソルの座標', () => {
    const f = createLabelFormatter(IMP, t);
    expect(f.segment(3)).toBe('9.843 ft');
    expect(f.total(10)).toBe('計 32.808 ft');
    expect(f.leg!('height', 0.3048)).toBe('高さ 1.000 ft');
    const circle = meas('circleHorizontal', [[0, 0, 0], [2, 0, 0]]);
    expect(f.main(circle, computeValues(circle.kind, circle.points))).toBe('半径 6.562 ft');
    const section = meas('section', [[0, 0, 0], [3, 4, 0]], { name: '断面 1', width: 0.3048 });
    expect(f.main(section, computeValues('section', section.points, 0.3048))).toBe('断面 1 幅 1.000 ft');
    const area = meas('areaFree', [[0, 0, 0], [10, 0, 0], [10, 8, 0], [0, 8, 0]]);
    expect(f.main(area, computeValues(area.kind, area.points))).toBe('861.11 ft²');
    expect(createLabelFormatter(MET, t).total(10)).toBe('計 10.000 m');
    expect(f.cursor?.([0.3048, 3.048, -1.5])).toBe('X 1.000  Y 10.000  Z -4.921');
  });
});

describe('UT-9095 設定から桁と単位系の組を作る', () => {
  it('measureFormatOf', () => {
    expect(measureFormatOf({ measureDigits: { length: 4, area: 1, angle: 0 }, measureUnits: 'imperial' })).toEqual({ length: 4, area: 1, angle: 0, units: 'imperial' });
    expect(measureFormatOf(DEFAULT_SETTINGS)).toEqual({ length: 3, area: 2, angle: 1, units: 'metric' });
  });
});

describe('UT-9096 詳細の行は長さ・高さの差・面積・座標を単位系で出し、角度は換えない', () => {
  it('2 点の距離・多角形・円・方位角', () => {
    const rows = (m: Measurement) => detailRows(m, IMP, t).map((r) => `${r.label}=${r.value}`);
    expect(rows(meas('distanceFree', [[0, 0, 0], [3, 4, -0.3048]]))).toEqual(['長さ=16.435 ft', '水平距離=16.404 ft', '高さの差=-1.000 ft', '1 点目=0.000, 0.000, 0.000', '2 点目=9.843, 13.123, -1.000']);
    expect(rows(meas('areaFree', [[0, 0, 0], [10, 0, 0], [10, 8, 0], [0, 8, 0]])).slice(0, 3)).toEqual(['面積=861.11 ft²', '水平に投影した面積=861.11 ft²', '周長=118.110 ft']);
    expect(rows(meas('circleHorizontal', [[0, 0, 0], [2, 0, 0]])).slice(0, 5)).toEqual(['半径=6.562 ft', '直径=13.123 ft', '面積=135.26 ft²', '円周=41.228 ft', '中心=0.000, 0.000, 0.000']);
    expect(rows(meas('azimuth', [[0, 0, 0], [3, 3, 0]])).slice(0, 2)).toEqual(['方位角=45.0°', '水平距離=13.919 ft']);
  });
});

describe('UT-9097 桁の選択肢は 1 桁ぶんの刻みに単位系の単位を付け、値を換えない', () => {
  it('長さ・面積・角度', () => {
    expect(digitStepText('length', 3, 'imperial')).toBe('0.001 ft');
    expect(digitStepText('area', 2, 'imperial')).toBe('0.01 ft²');
    expect(digitStepText('angle', 0, 'imperial')).toBe('1°');
    expect(digitStepText('length', 1)).toBe('0.1 m');
    expect(digitStepText('area', 3, 'metric')).toBe('0.001 m²');
    expect(digitStepText('angle', 2, 'metric')).toBe('0.01°');
  });
});

describe('UT-9098 書き出しの主な値の数と単位は単位系で ft・ft2 になり、角度は deg のまま', () => {
  it('mainNumber', () => {
    const n = (kind: MeasureKind, points: MeasurePoint[]) => mainNumber(computeValues(kind, points), 'imperial');
    const d = n('distanceFree', [[0, 0, 0], [6, 8, 0]])!;
    expect(d.unit).toBe('ft');
    expect(d.value).toBeCloseTo(32.808398950131235, 9);
    const a = n('areaFree', [[0, 0, 0], [10, 0, 0], [10, 8, 0], [0, 8, 0]])!;
    expect(a.unit).toBe('ft2');
    expect(a.value).toBeCloseTo(861.1128333367777, 7);
    expect(n('angle', [[1, 0, 0], [0, 0, 0], [0, 1, 0]])).toEqual({ value: 90, unit: 'deg' });
    expect(n('point', [[0, 0, 0]])).toBeNull();
    expect(mainNumber(computeValues('distanceFree', [[0, 0, 0], [6, 8, 0]]))).toEqual({ value: 10, unit: 'm' });
  });
});

describe('UT-9099 CSV は主な値と単位を単位系で書き、点の座標はサイト座標(m)のまま', () => {
  it('ヤード・ポンド法の距離と多角形', () => {
    const list = [meas('polyline', [[0, 0, 0], [6, 8, 0]], { name: 'L' }), meas('areaFree', [[0, 0, 1], [10, 0, 1], [10, 8, 1], [0, 8, 1]], { name: 'A' })];
    const text = new TextDecoder().decode(measureCsv(list, 'imperial').subarray(3));
    expect(text.split('\r\n')).toEqual([
      'name,kind,value,unit,point,x,y,z,color,folder,note',
      'L,polyline,32.8084,ft,1,0.0000,0.0000,0.0000,#f57c00,,',
      'L,polyline,32.8084,ft,2,6.0000,8.0000,0.0000,#f57c00,,',
      'A,areaFree,861.1128,ft2,1,0.0000,0.0000,1.0000,#f57c00,,',
      'A,areaFree,861.1128,ft2,2,10.0000,0.0000,1.0000,#f57c00,,',
      'A,areaFree,861.1128,ft2,3,10.0000,8.0000,1.0000,#f57c00,,',
      'A,areaFree,861.1128,ft2,4,0.0000,8.0000,1.0000,#f57c00,,',
      '',
    ]);
    expect(new TextDecoder().decode(measureCsv(list).subarray(3))).toContain('L,polyline,10.0000,m,1,');
  });
});

describe('UT-9100 DXF の文字と PDF の表は画面と同じ単位系で値を出し、PDF の点の座標も換える', () => {
  it('dxfLabel と measurePdfRows', () => {
    const m = meas('polyline', [[0, 0, 0], [3.048, 0, 0.3048]], { name: 'L' });
    expect(dxfLabel(m, IMP, t)).toBe('L 10.050 ft');
    expect(dxfLabel(m, MET, t)).toBe('L 3.063 m');
    expect(measurePdfRows([m], IMP, t)).toEqual([['L', 'ポリライン', '10.050 ft', '1: 0.000, 0.000, 0.000\n2: 10.000, 0.000, 1.000', '', '']]);
  });
});

describe('UT-9101 設定の単位系は metric と imperial だけを受け、既定はメートル法', () => {
  it('型・既定・設定の書きの検証', () => {
    expect(MEASURE_UNITS).toEqual(['metric', 'imperial']);
    expect(DEFAULT_MEASURE_UNITS).toBe('metric');
    expect(DEFAULT_SETTINGS.measureUnits).toBe('metric');
    expect([isMeasureUnits('metric'), isMeasureUnits('imperial'), isMeasureUnits('Imperial'), isMeasureUnits('ft'), isMeasureUnits(1), isMeasureUnits(null)]).toEqual([true, true, false, false, false, false]);
    expect(parseSettingsPatch({ measureUnits: 'imperial' })).toEqual({ measureUnits: 'imperial' });
    expect(parseSettingsPatch({ measureUnits: 'metric' })).toEqual({ measureUnits: 'metric' });
    for (const measureUnits of ['ft', 'Metric', '', 0, null, ['imperial']]) expect(parseSettingsPatch({ measureUnits }), JSON.stringify(measureUnits)).toBeNull();
  });
});

describe('UT-9104 書き出しの流れは設定の単位系を CSV・DXF・PDF に渡す', () => {
  it('measure-export.service.ts と app.config.ts の原文', () => {
    const service = src('src/renderer/services/measure-export.service.ts');
    expect(service).toContain('digits(): MeasureFormat;');
    expect(service).toContain('measureCsv(list, d.units, geo)');
    expect(service).toContain('dxfLabel(m, site, t)');
    expect(service).toContain('measurePdfRows(list, d, t)');
    expect(service).toContain('count: list.length, unit: lengthUnit(d.units) })');
    expect(src('src/renderer/app.config.ts')).toContain('digits: () => measureFormatOf(settings.settings(), measure.geo()),');
  });
});

describe('UT-9105 3D・地図・一覧・詳細・断面の図が設定の単位系を使う', () => {
  it('viewport.ts・floor-map.ts・measure-panel.ts・measure-section-band.ts の原文', () => {
    const viewport = src('src/renderer/app/viewport.ts');
    expect(viewport).toContain('const format = measureFormatOf(this.#settings.settings(), this.measure.geo());');
    expect(viewport).toContain('m?.setFormatter(createLabelFormatter(format,');
    expect(src('src/renderer/app/floor-map.ts')).toContain('createLabelFormatter(measureFormatOf(this.#settings.settings(), this.#measure.geo()),');
    const panel = src('src/renderer/app/measure-panel.ts');
    expect(panel).toContain('data-testid="measure-units" (change)="onUnits($event)"');
    expect(panel).toContain('protected readonly format = computed(() => measureFormatOf(this.#settings.settings(), this.measure.geo()));');
    expect(panel).toContain('mainValue(v, d)');
    expect(panel).toContain('detailRows(m, this.format(),');
    expect(panel).toContain("if (isMeasureUnits(value)) void this.#settings.patch({ measureUnits: value });");
    const band = src('src/renderer/app/measure-section-band.ts');
    expect(band).toContain('formatLength(r.t[i]!, d, u), z: formatLength(r.z[i]!, d, u)');
    expect(band).toContain('const k = toLengthUnit(1, units);');
    expect(band).toContain('ticks(tLo * k, tHi * k, stepT)');
    expect(band).toContain("this.i18n.t('measure.section.axisT', { unit: lengthUnit(units) })");
    expect(band).toContain("this.i18n.t('measure.section.axisZ', { unit: lengthUnit(units) })");
  });
});

describe('UT-9106 単位系の文言が両方の言語にあり、断面の図の軸は単位を差し込む', () => {
  it('ja・en の辞書', () => {
    for (const dict of [ja, en]) {
      for (const key of ['measure.units.title', 'measure.units.metric', 'measure.units.imperial']) expect(typeof lookup(dict, key), key).toBe('string');
      expect(lookup(dict, 'measure.section.axisT')).toContain('{unit}');
      expect(lookup(dict, 'measure.section.axisZ')).toBe('Z ({unit})');
    }
    expect(lookup(ja, 'measure.units.imperial')).toBe('ヤード・ポンド法(ft)');
    expect(lookup(en, 'measure.units.imperial')).toBe('Imperial (ft)');
  });
});
