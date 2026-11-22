// measure-format.ts(詳細設計 §13.8)。
import { describe, expect, it } from 'vitest';
import type { Measurement } from '../../../src/shared/measure.ts';
import { createLabelFormatter, formatAngle, formatArea, formatLength, formatSignedLength, mainValue, reasonOf } from '../../../src/renderer/view/measure-format.ts';
import { computeValues } from '../../../src/renderer/view/measure-math.ts';

describe('measure-format', () => {
  it('UT-1110 長さ・面積・角度の文字列は桁と単位で書き、桁区切りと −0 を出さない', () => {
    expect([1, 3, 4].map((d) => formatLength(12.3456, d))).toEqual(['12.3 m', '12.346 m', '12.3456 m']);
    expect([1, 2, 3].map((d) => formatArea(34.5612, d))).toEqual(['34.6 m²', '34.56 m²', '34.561 m²']);
    expect([0, 1, 2].map((d) => formatAngle(92.43, d))).toEqual(['92°', '92.4°', '92.43°']);
    expect(formatLength(123456.789, 3)).toBe('123456.789 m');
    expect(formatLength(-0.0001, 3)).toBe('0.000 m');
    expect(formatLength(-0, 3)).toBe('0.000 m');
    expect(formatLength(-1.5, 3)).toBe('-1.500 m');
    expect(formatAngle(-0.01, 1)).toBe('0.0°');
    expect(formatSignedLength(2.345, 3)).toBe('+2.345 m');
    expect(formatSignedLength(-0.0001, 3)).toBe('0.000 m');
    expect(formatSignedLength(-2, 1)).toBe('-2.0 m');
  });

  it('主な値と理由、ラベルの文字列', () => {
    const d = { length: 2, area: 1, angle: 0 };
    expect(mainValue(computeValues('point', [[1, 2, 3]]), d)).toBe('1.00, 2.00, 3.00');
    expect(mainValue(computeValues('orthogonal', [[0, 0, 3], [0, 0, 1]]), d)).toBe('2.00 m');
    expect(mainValue(computeValues('circle', [[1, 0, 0], [2, 0, 0], [3, 0, 0]]), d)).toBeNull();
    expect(mainValue(computeValues('azimuth', [[0, 0, 0], [0, 0, 1]]), d)).toBeNull();
    expect(mainValue(computeValues('angle', [[0, 0, 0], [0, 0, 0], [1, 0, 0]]), d)).toBeNull();
    expect(mainValue(computeValues('areaFree', [[0, 0, 0], [2, 0, 0], [0, 2, 0], [2, 2, 0]]), d)).toBeNull();
    expect(mainValue(computeValues('section', [[0, 0, 0], [0, 0, 1]], 0.5), d)).toBeNull();
    expect(reasonOf(computeValues('point', [[0, 0, 0]]))).toBeNull();
    const t = (key: string, p: Readonly<Record<string, unknown>> = {}) => `${key}${JSON.stringify(p)}`;
    const f = createLabelFormatter(d, t);
    const sec: Measurement = { id: 's', kind: 'section', name: '断面 1', visible: true, points: [[0, 0, 0], [3, 4, 0]], width: 0.5, createdAt: 0 };
    expect(f.main(sec, computeValues('section', sec.points, 0.5))).toBe('measure.label.section{"name":"断面 1","width":"0.50 m"}');
    expect(f.main(sec, computeValues('azimuth', [[0, 0, 0], [1, 0, 0]]))).toBe('measure.label.azimuth{"value":"90°"}');
    expect(f.main(sec, computeValues('circle', [[1, 0, 0], [2, 0, 0], [3, 0, 0]]))).toBe('measure.reason.collinear{}');
    expect(f.segment(1.234)).toBe('1.23 m');
    expect(f.total(1.234)).toBe('measure.label.total{"value":"1.23 m"}');
  });
});
