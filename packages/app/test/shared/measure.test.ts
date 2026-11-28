// shared/measure.ts の検証と 1 サイトの列への書き・消し(詳細設計 §13.2・§13.3.1)。
import { describe, expect, it } from 'vitest';
import { MEASURE_KINDS, type MeasureKind, type Measurement, parseMeasurement, putMeasurement, removeMeasurement } from '../../src/shared/measure.ts';

const pts = (n: number) => Array.from({ length: n }, (_, i) => [i, i * 2, -i] as const);
const COUNTS: Record<MeasureKind, number> = {
  distanceFree: 2, distanceHorizontal: 2, distanceVertical: 2, areaFree: 3, areaHorizontal: 3, areaVertical: 3, rectangleHorizontal: 3, rectangleVertical: 3,
  orthogonal: 2, circleHorizontal: 2, circleVertical: 2, point: 1, polyline: 2, angle: 3, azimuth: 2, section: 2, circle: 3,
};
const make = (kind: MeasureKind, n = COUNTS[kind], over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: `id-${kind}`,
  kind,
  name: kind,
  visible: true,
  points: pts(n),
  createdAt: 1_700_000_000_000,
  ...(kind === 'section' ? { width: 0.5 } : {}),
  ...over,
});
const m = (id: string, name = id): Measurement => ({ id, kind: 'point', name, visible: true, points: [[0, 0, 0]], createdAt: 0 });

describe('parseMeasurement', () => {
  it('UT-1150 parseMeasurement は 17 種類の正しい計測を通す', () => {
    for (const kind of MEASURE_KINDS) {
      const v = make(kind);
      expect(parseMeasurement(v), kind).toEqual(v);
    }
  });

  it('UT-1151 点の数が種類に合わない計測を拒む', () => {
    const cases: [MeasureKind, number, boolean][] = [
      ['polyline', 1, false], ['polyline', 2, true], ['polyline', 200, true], ['polyline', 201, false],
      ['areaFree', 2, false], ['areaFree', 3, true], ['areaFree', 200, true], ['areaFree', 201, false],
      ['point', 0, false], ['point', 2, false],
      ['orthogonal', 1, false], ['orthogonal', 3, false], ['azimuth', 1, false], ['azimuth', 3, false], ['section', 1, false], ['section', 3, false],
      ['angle', 2, false], ['angle', 4, false], ['circle', 2, false], ['circle', 4, false],
    ];
    for (const [kind, n, pass] of cases) expect(parseMeasurement(make(kind, n)) !== null, `${kind} ${n}`).toBe(pass);
  });

  it('UT-1152 座標は 3 つの有限の数で絶対値 10⁸ 以下', () => {
    expect(parseMeasurement(make('point', 1, { points: [[1e8, -1e8, 0]] }))).not.toBeNull();
    for (const points of [[[1.0000001e8, 0, 0]], [[Number.NaN, 0, 0]], [[Number.POSITIVE_INFINITY, 0, 0]], [[0, 0]], [[0, 0, 0, 0]], [['1', 0, 0]], 'x']) {
      expect(parseMeasurement(make('point', 1, { points })), JSON.stringify(points)).toBeNull();
    }
  });

  it('UT-1153 名前・ID・種類・表示・時刻の形を確かめる', () => {
    // 日本語の字(サロゲートペアを含む)はコードポイントで数える。
    expect(parseMeasurement(make('point', 1, { name: '' }))).toBeNull();
    expect(parseMeasurement(make('point', 1, { name: '計' }))).not.toBeNull();
    expect(parseMeasurement(make('point', 1, { name: '計'.repeat(100) }))).not.toBeNull();
    expect(parseMeasurement(make('point', 1, { name: '𠮷'.repeat(100) }))).not.toBeNull();
    expect(parseMeasurement(make('point', 1, { name: '計'.repeat(101) }))).toBeNull();
    for (const over of [{ id: '' }, { id: 1 }, { kind: 'volume' }, { visible: 1 }, { createdAt: 1.5 }, { createdAt: '1' }, { createdAt: -1 }, { extra: 1 }, { width: 0.5 }]) {
      expect(parseMeasurement(make('point', 1, over)), JSON.stringify(over)).toBeNull();
    }
    for (const v of [null, [], 'x']) expect(parseMeasurement(v)).toBeNull();
  });

  it('UT-1154 断面の帯の幅は 0.05〜50 m', () => {
    for (const [width, pass] of [[0.049, false], [0.05, true], [50, true], [50.01, false], [Number.NaN, false], [undefined, false]] as const) {
      const v = make('section');
      if (width === undefined) delete v['width'];
      else v['width'] = width;
      expect(parseMeasurement(v) !== null, String(width)).toBe(pass);
    }
  });

  it('UT-W710 parseMeasurement の型の分岐', () => {
    for (const over of [{ points: [null] }, { points: [] }, { name: 1 }, { kind: 1 }]) expect(() => parseMeasurement(make('point', 1, over))).not.toThrow();
    for (const over of [{ points: [null] }, { points: [] }, { name: 1 }, { kind: 1 }]) expect(parseMeasurement(make('point', 1, over))).toBeNull();
    expect(parseMeasurement(make('section', 2, { width: '0.5' }))).toBeNull();
  });
});

describe('1 サイトの列', () => {
  it('UT-1155 1 サイトの列への書きは同じ id を置き換え、新しい id を末尾へ足し、1,000 件を超えない', () => {
    const X = m('x');
    const Y = m('y');
    const list = [X, Y];
    const X2 = m('x', 'renamed');
    expect(putMeasurement(list, X2)).toEqual({ ok: true, value: [X2, Y] });
    expect(putMeasurement(list, m('z'))).toEqual({ ok: true, value: [X, Y, m('z')] });
    const full = Array.from({ length: 1000 }, (_, i) => m(`m${i}`));
    expect(putMeasurement(full, m('new'))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(full).toHaveLength(1000);
    const replaced = putMeasurement(full, m('m499', 'r'));
    expect(replaced.ok && replaced.value.length).toBe(1000);
    expect(replaced.ok && replaced.value[499]!.name).toBe('r');
    expect(removeMeasurement(list, 'x')).toEqual({ ok: true, value: [Y] });
    expect(removeMeasurement(list, 'none')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(list).toEqual([X, Y]);
    expect(full[499]!.name).toBe('m499');
  });
});
