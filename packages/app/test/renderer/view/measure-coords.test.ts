// 計測の座標系(サイト座標・地理座標。詳細設計 §13.22.4〜§13.22.7。単体試験仕様 test-unit/measure-coords.yml の UT-9225〜UT-9230)。
// 地理座標への変換は偽の ToGeo(経度 = 135 + x/1000、緯度 = 35 + y/1000、高さ = z + 100)で与え、文字列の組み立てだけを見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../../src/shared/bridge-api.ts';
import { DEFAULT_MEASURE_COORDS, MEASURE_COORDS, type MeasureFormat, type MeasureKind, type MeasurePoint, type Measurement, type ToGeo, isMeasureCoords } from '../../../src/shared/measure.ts';
import { ok } from '../../../src/shared/result.ts';
import { detailRows } from '../../../src/renderer/app/measure-panel.ts';
import { interpolate } from '../../../src/renderer/services/i18n.service.ts';
import { MeasureService } from '../../../src/renderer/services/measure.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { CSV_GEO_HEADER, measureCsv, measurePdfRows } from '../../../src/renderer/view/measure-export.ts';
import { GEO_DIGITS, GEO_MISSING, coordParts, createLabelFormatter, formatDegree, mainValue, measureFormatOf, pointText } from '../../../src/renderer/view/measure-format.ts';
import { computeValues } from '../../../src/renderer/view/measure-math.ts';

const geo: ToGeo = (p) => [135 + p[0] / 1000, 35 + p[1] / 1000, p[2] + 100];
const GEO: MeasureFormat = { length: 3, area: 2, angle: 1, units: 'metric', geo };
const GEO_IMP: MeasureFormat = { ...GEO, units: 'imperial' };
const ja = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
const en = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/en.json'), 'utf8')) as Record<string, unknown>;
const lookup = (dict: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
const t = (key: string, params?: Readonly<Record<string, unknown>>): string => {
  const raw = lookup(ja, key);
  return interpolate(typeof raw === 'string' ? raw : key, params);
};
const meas = (kind: MeasureKind, points: MeasurePoint[]): Measurement => ({ id: kind, kind, name: `${kind} 1`, visible: true, points, createdAt: 0 });
const src = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');
const dec = (b: Uint8Array): string => new TextDecoder().decode(b.subarray(3));

describe('UT-9225 設定の座標系は site と geo だけを受け、変換があるときだけ地理座標の決め方にする', () => {
  it('型・既定・設定の書きの検証・measureFormatOf', () => {
    expect(MEASURE_COORDS).toEqual(['site', 'geo']);
    expect(DEFAULT_MEASURE_COORDS).toBe('site');
    expect(DEFAULT_SETTINGS.measureCoords).toBe('site');
    expect([isMeasureCoords('site'), isMeasureCoords('geo'), isMeasureCoords('Geo'), isMeasureCoords('wgs84'), isMeasureCoords(0)]).toEqual([true, true, false, false, false]);
    expect(parseSettingsPatch({ measureCoords: 'geo' })).toEqual({ measureCoords: 'geo' });
    for (const measureCoords of ['latlon', '', null, 1]) expect(parseSettingsPatch({ measureCoords }), JSON.stringify(measureCoords)).toBeNull();
    const s = { measureDigits: { length: 3, area: 2, angle: 1 }, measureUnits: 'metric' as const };
    expect(measureFormatOf({ ...s, measureCoords: 'geo' }, geo)).toEqual({ length: 3, area: 2, angle: 1, units: 'metric', geo });
    expect(measureFormatOf({ ...s, measureCoords: 'geo' }, null)).toEqual({ length: 3, area: 2, angle: 1, units: 'metric' });
    expect(measureFormatOf({ ...s, measureCoords: 'site' }, geo)).toEqual({ length: 3, area: 2, angle: 1, units: 'metric' });
    expect(measureFormatOf(s, geo)).toEqual({ length: 3, area: 2, angle: 1, units: 'metric' });
  });
});

describe('UT-9226 地理座標の点は経度・緯度を小数 8 桁の度、高さを単位系の長さで出す', () => {
  it('coordParts・pointText・ポイントの主な値・カーソルの座標のラベル', () => {
    expect(GEO_DIGITS).toBe(8);
    expect(formatDegree(139.123456789)).toBe('139.12345679°');
    expect(coordParts([1000, -500, 2], GEO)).toEqual(['136.00000000°', '34.50000000°', '102.000']);
    expect(pointText([0, 0, 0.3048 - 100], GEO_IMP)).toBe('135.00000000°, 35.00000000°, 1.000');
    expect(coordParts([1, 2, 3], { ...GEO, geo: () => null })).toEqual([GEO_MISSING, GEO_MISSING, GEO_MISSING]);
    expect(coordParts([1, 2, 3], { length: 3, area: 2, angle: 1 })).toEqual(['1.000', '2.000', '3.000']);
    const point = computeValues('point', [[1000, 2000, 3]]);
    expect(mainValue(point, GEO)).toBe('136.00000000°, 37.00000000°, 103.000');
    const labels = createLabelFormatter(GEO, t);
    expect(labels.cursor!([1000, 0, 0])).toBe('経度 136.00000000°  緯度 35.00000000°  Z 100.000');
    expect(createLabelFormatter({ length: 3, area: 2, angle: 1 }, t).cursor!([1, 2, 3])).toBe('X 1.000  Y 2.000  Z 3.000');
    // 長さ・面積は座標系によらない。
    expect(mainValue(computeValues('distanceFree', [[0, 0, 0], [6, 8, 0]]), GEO)).toBe('10.000 m');
  });
});

describe('UT-9227 詳細の行は地理座標でポイントを経度・緯度・Z、点ごとの座標と円の中心を地理座標で出す', () => {
  it('ポイント・距離の点・円の中心', () => {
    expect(detailRows(meas('point', [[1000, 2000, 3]]), GEO, t)).toEqual([
      { label: '経度', value: '136.00000000°' },
      { label: '緯度', value: '37.00000000°' },
      { label: 'Z', value: '103.000' },
    ]);
    const rows = detailRows(meas('distanceFree', [[0, 0, 0], [1000, 0, 0]]), GEO, t);
    expect(rows.find((r) => r.label === '長さ')?.value).toBe('1000.000 m');
    expect(rows.filter((r) => r.label.endsWith('点目')).map((r) => r.value)).toEqual(['135.00000000°, 35.00000000°, 100.000', '136.00000000°, 35.00000000°, 100.000']);
    const circle = detailRows(meas('circle', [[0, 1000, 0], [1000, 0, 0], [0, -1000, 0]]), GEO, t);
    expect(circle.find((r) => r.label === '中心')?.value).toBe('135.00000000°, 35.00000000°, 100.000');
  });
});

describe('UT-9228 書き出しは地理座標で CSV の座標の欄を lon・lat・z に、PDF の点の座標を地理座標にする', () => {
  it('CSV の見出しと値・変換できない点・PDF の行', () => {
    const list = [meas('polyline', [[0, 0, 0], [1000, 500, 1.5]])];
    expect(CSV_GEO_HEADER.join(',')).toBe('name,kind,value,unit,point,lon,lat,z,color,folder,note');
    const csv = dec(measureCsv(list, 'metric', geo)).split('\r\n');
    expect(csv[0]).toBe(CSV_GEO_HEADER.join(','));
    expect(csv[1]).toBe('polyline 1,polyline,1118.0350,m,1,135.00000000,35.00000000,100.0000,#f57c00,,');
    expect(csv[2]).toBe('polyline 1,polyline,1118.0350,m,2,136.00000000,35.50000000,101.5000,#f57c00,,');
    expect(dec(measureCsv(list, 'metric', () => null)).split('\r\n')[1]).toBe('polyline 1,polyline,1118.0350,m,1,,,,#f57c00,,');
    expect(dec(measureCsv(list, 'metric')).split('\r\n')[1]).toBe('polyline 1,polyline,1118.0350,m,1,0.0000,0.0000,0.0000,#f57c00,,');
    expect(measurePdfRows(list, GEO, t)[0]![3]).toBe('1: 135.00000000°, 35.00000000°, 100.000\n2: 136.00000000°, 35.50000000°, 101.500');
  });
});

describe('UT-9229 MeasureService は開いたサイトの地理座標への変換を読み、サイトを替えると捨てる', () => {
  const harness = (geoRef?: (h: number) => Promise<ToGeo | null>) => {
    const bridge = {
      measureList: vi.fn(async () => ok({ measurements: [], loadFailed: false })),
      measurePut: vi.fn(async (_h: number, measurement: Measurement) => ok({ measurement, saved: true })),
      measureRemove: vi.fn(async () => ok({ saved: true })),
    };
    return new MeasureService({ bridge, notices: new NoticeService(), kindName: (k) => k, ...(geoRef === undefined ? {} : { geoRef }) });
  };
  it('a 読む b 古い handle の応答を捨てる c 失敗と口の無い deps は null d 閉じると null', async () => {
    const s = harness(async () => geo);
    await s.siteChanged(1);
    await vi.waitFor(() => expect(s.geo()).toBe(geo));
    let release!: (g: ToGeo | null) => void;
    const slow = harness((h) => (h === 1 ? new Promise((r) => (release = r)) : Promise.resolve(null)));
    void slow.siteChanged(1);
    await slow.siteChanged(2);
    release(geo);
    await Promise.resolve();
    expect(slow.geo()).toBeNull();
    const failing = harness(async () => {
      throw new Error('x');
    });
    await failing.siteChanged(1);
    await Promise.resolve();
    expect(failing.geo()).toBeNull();
    const none = harness();
    await none.siteChanged(1);
    expect(none.geo()).toBeNull();
    await s.siteChanged(null);
    expect(s.geo()).toBeNull();
  });
});

describe('UT-9230 画面・書き出し・地図・3D の配線と辞書', () => {
  it('原文と ja / en の辞書', () => {
    const panel = src('src/renderer/app/measure-panel.ts');
    expect(panel).toContain('data-testid="measure-coords" (change)="onCoords($event)"');
    expect(panel).toContain(`[disabled]="c === 'geo' && measure.geo() === null"`);
    expect(panel).toContain('if (isMeasureCoords(value)) void this.#settings.patch({ measureCoords: value });');
    expect(panel).toContain('measureFormatOf(this.#settings.settings(), this.measure.geo())');
    const config = src('src/renderer/app.config.ts');
    expect(config).toContain('const r = await bridge.siteGeoRef(handle);');
    expect(config).toContain('const c = createGeoConverter(r.value);');
    expect(config).toContain('digits: () => measureFormatOf(settings.settings(), measure.geo()),');
    const service = src('src/renderer/services/measure-export.service.ts');
    expect(service).toContain("t(d.geo === undefined ? 'measure.export.pdfSubtitle' : 'measure.export.pdfSubtitleGeo'");
    expect(service).toContain('measureCsv(list, d.units, geo)');
    expect(service).toContain('dxfLabel(m, site, t)');
    expect(src('src/renderer/app/viewport.ts')).toContain('measureFormatOf(this.#settings.settings(), this.measure.geo())');
    expect(src('src/renderer/app/floor-map.ts')).toContain('measureFormatOf(this.#settings.settings(), this.#measure.geo())');
    for (const dict of [ja, en]) {
      for (const key of ['measure.coords.title', 'measure.coords.site', 'measure.coords.geo', 'measure.coords.unavailable', 'measure.value.lon', 'measure.value.lat', 'measure.label.cursorGeo', 'measure.export.pdfSubtitleGeo']) {
        expect(typeof lookup(dict, key), key).toBe('string');
      }
      expect(lookup(dict, 'measure.label.cursorGeo')).toMatch(/\{lon\}.*\{lat\}.*\{z\}/);
      expect(lookup(dict, 'measure.export.pdfSubtitleGeo')).toMatch(/\{date\}.*\{count\}.*\{unit\}/);
    }
    expect(lookup(ja, 'measure.coords.site')).toBe('サイト座標');
    expect(lookup(ja, 'measure.coords.geo')).toBe('地理座標(WGS 84)');
  });
});

describe('UT-9323 地理基準が null なら、座標系の設定が geo でも書き出しに地理座標の列を持たない(詳細設計 §72.7.6。bundle が通る今の道)', () => {
  it('measureFormatOf は geo を持たず、CSV の頭と行はサイト座標の x・y・z', () => {
    const settings = { measureDigits: { length: 3, area: 2, angle: 1 }, measureUnits: 'metric' as const, measureCoords: 'geo' as const };
    const d = measureFormatOf(settings, null);
    expect(d.geo).toBeUndefined();
    const list = [meas('polyline', [[0, 0, 0], [1000, 500, 1.5]])];
    const lines = dec(measureCsv(list, d.units, d.geo)).split('\r\n');
    expect(lines[0]).toBe('name,kind,value,unit,point,x,y,z,color,folder,note');
    expect(lines[0]).not.toBe(CSV_GEO_HEADER.join(','));
    expect(lines[1]).toBe('polyline 1,polyline,1118.0350,m,1,0.0000,0.0000,0.0000,#f57c00,,');
    // 地理基準があれば同じ設定で lon・lat・z になる(比べのため)。
    expect(dec(measureCsv(list, 'metric', measureFormatOf(settings, geo).geo)).split('\r\n')[0]).toBe(CSV_GEO_HEADER.join(','));
  });
});
