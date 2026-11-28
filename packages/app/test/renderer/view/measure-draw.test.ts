// measure-draw.ts(詳細設計 §13.8)。カメラは原点から +Y を向く縦の画角 90°・200 × 200 px(1 m 先の 1 m が 100 px)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MeasureKind, MeasurePoint, Measurement } from '../../../src/shared/measure.ts';
import { interpolate } from '../../../src/renderer/services/i18n.service.ts';
import { type DrawCamera, type DrawInput, type DrawItem, type Px, drawList } from '../../../src/renderer/view/measure-draw.ts';
import { createLabelFormatter } from '../../../src/renderer/view/measure-format.ts';
import { queryAt } from './measure-fakes.ts';

const CAM: DrawCamera = { viewProjection: queryAt(100, 100).viewProjection, width: 200, height: 200, near: 0.1 };
const ja = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
const t = (key: string, params: Readonly<Record<string, unknown>> = {}): string => interpolate(key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], ja) as string, params);
const LABELS = createLabelFormatter({ length: 2, area: 1, angle: 0 }, t);

const m = (kind: MeasureKind, points: MeasurePoint[], over: Partial<Measurement> = {}): Measurement => ({ id: kind, kind, name: kind, visible: true, points, createdAt: 0, ...(kind === 'section' ? { width: 0.4 } : {}), ...over });
const draw = (over: Partial<DrawInput>): DrawItem[] => drawList({ measurements: [], selectedId: null, placing: null, candidate: null, camera: CAM, labels: LABELS, ...over });
const paths = (items: DrawItem[]) => items.filter((i): i is Extract<DrawItem, { type: 'path' }> => i.type === 'path');
const labels = (items: DrawItem[]) => items.filter((i): i is Extract<DrawItem, { type: 'label' }> => i.type === 'label');
const markers = (items: DrawItem[]) => items.filter((i): i is Extract<DrawItem, { type: 'marker' }> => i.type === 'marker');
const near = (a: readonly Px[], b: readonly Px[]) => {
  expect(a).toHaveLength(b.length);
  a.forEach((p, i) => {
    expect(p[0]).toBeCloseTo(b[i]![0], 6);
    expect(p[1]).toBeCloseTo(b[i]![1], 6);
  });
};
const finite = (items: DrawItem[]) => JSON.stringify(items).match(/null|NaN|Infinity/) === null;

describe('drawList', () => {
  it('UT-1120 線分は近平面で切ってから写す', () => {
    const a = draw({ measurements: [m('polyline', [[-1, 10, 0], [1, 10, 0]])] });
    near(paths(a)[0]!.points, [[90, 100], [110, 100]]);
    const b = draw({ measurements: [m('polyline', [[1, 10, 0], [1, -10, 0]])] });
    near(paths(b)[0]!.points, [[110, 100], [1100, 100]]);
    expect(markers(b).map((x) => x.index)).toEqual([0]);
    // 区間の中点(y 0)と最後の点はカメラの後ろなのでラベルを出さない。
    expect(labels(b)).toEqual([]);
    const c = draw({ measurements: [m('polyline', [[0, -5, 0], [1, -5, 0]])] });
    expect(paths(c)).toEqual([]);
    expect(markers(c)).toEqual([]);
    expect(labels(c)).toEqual([]);
  });

  it('UT-1121 多角形は近平面で切り、画面の外の要素も書く', () => {
    const fillOf = (items: DrawItem[]) => items.find((i): i is Extract<DrawItem, { type: 'fill' }> => i.type === 'fill');
    near(fillOf(draw({ measurements: [m('areaFree', [[-1, 10, -1], [1, 10, -1], [1, 10, 1], [-1, 10, 1]])] }))!.points, [[90, 110], [110, 110], [110, 90], [90, 90]]);
    const b = fillOf(draw({ measurements: [m('areaFree', [[-1, 10, 0], [1, 10, 0], [1, -10, 0], [-1, -10, 0]])] }))!;
    expect(b.points).toHaveLength(4);
    // 近平面(y 0.1)の像は x が ±1000 px 先。y が 0.1 未満の頂点は無い。
    expect(b.points.map((p) => Math.round(p[0]))).toEqual([90, 110, 1100, -900]);
    const c = draw({ measurements: [m('areaFree', [[50, 10, 0], [52, 10, 0], [52, 10, 2]])] });
    near(fillOf(c)!.points, [[600, 100], [620, 100], [620, 80]]);
  });

  it('UT-1122 種類ごとの形(円の 128 分割、円弧の 32 分割と半径、高さの線、帯の外形)', () => {
    const a = draw({ measurements: [m('circle', [[1, 10, 0], [0, 10, 1], [-1, 10, 0]])] });
    expect(paths(a).find((p) => p.closed)!.points).toHaveLength(128);
    expect(markers(a).filter((x) => x.index === -1)).toHaveLength(1);
    const b = draw({ measurements: [m('angle', [[2, 10, 0], [0, 10, 0], [0, 10, 4]])] });
    const arc = paths(b).find((p) => p.points.length === 33)!;
    for (const p of arc.points) expect(Math.hypot(p[0] - 100, p[1] - 100)).toBeCloseTo(5, 6);
    expect(paths(b)).toHaveLength(2);
    const c = draw({ measurements: [m('azimuth', [[0, 10, 0], [3, 14, 0]])] });
    expect(paths(c)).toHaveLength(3);
    expect(paths(c).some((p) => p.points.length === 33)).toBe(true);
    const d = paths(draw({ measurements: [m('orthogonal', [[0, 10, 0], [1, 12, 3]])] }));
    near(d[0]!.points, [[100, 100], [100, 70]]);
    near(d[1]!.points, [[100, 70], [100 + 100 / 12, 75]]);
    expect([d[2]!.dash, d[2]!.thin]).toEqual([true, true]);
    near(d[2]!.points, [[100, 100], [100 + 100 / 12, 75]]);
    const e = paths(draw({ measurements: [m('section', [[-1, 10, 0], [1, 10, 2]])] }));
    expect(e).toHaveLength(2);
    const px = (p: MeasurePoint): Px => [100 + (p[0] / p[1]) * 100, 100 - (p[2] / p[1]) * 100];
    const corners = [[-1, 9.8, 1], [1, 9.8, 1], [1, 10.2, 1], [-1, 10.2, 1]].map((p) => px(p as unknown as MeasurePoint));
    const outline = e[1]!.points;
    expect(e[1]!.closed).toBe(true);
    for (const c of corners) expect(outline.some((p) => Math.abs(p[0] - c[0]) < 1e-6 && Math.abs(p[1] - c[1]) < 1e-6)).toBe(true);
  });

  it('UT-1123 ラベルの位置と文字(桁・理由・表示の切)', () => {
    const at = (items: DrawItem[]) => labels(items).map((l) => [Math.round(l.x * 1000) / 1000, Math.round(l.y * 1000) / 1000, l.text]);
    expect(at(draw({ measurements: [m('polyline', [[-1, 10, 0], [1, 10, 0], [1, 10, 2]])] }))).toEqual([
      [100, 100, '2.00 m'],
      [110, 90, '2.00 m'],
      [110, 80, '計 4.00 m'],
    ]);
    expect(at(draw({ measurements: [m('orthogonal', [[0, 10, 0], [1, 10, 3]])] }))).toEqual([
      [100, 85, '高さ 3.00 m'],
      [105, 70, '水平 1.00 m'],
      [105, 85, '3.16 m'],
    ]);
    expect(at(draw({ measurements: [m('angle', [[1, 10, 0], [0, 10, 0], [0, 10, 1]])] }))).toEqual([[100, 100, '90°']]);
    expect(at(draw({ measurements: [m('areaFree', [[0, 10, 0], [2, 10, 0], [2, 10, 2], [0, 10, 2]])] }))).toEqual([[110, 90, '4.0 m²']]);
    expect(at(draw({ measurements: [m('circle', [[1, 10, 0], [0, 10, 1], [-1, 10, 0]])] }))).toEqual([[100, 100, '半径 1.00 m']]);
    expect(at(draw({ measurements: [m('azimuth', [[0, 10, 0], [1, 10, 0]])] }))).toEqual([[100, 100, '方位 90°']]);
    expect(at(draw({ measurements: [m('point', [[0, 10, 0]])] }))).toEqual([[100, 100, '0.00, 10.00, 0.00']]);
    expect(labels(draw({ measurements: [m('point', [[0, 10, 0]])] }))[0]!.anchor).toBe('above');
    expect(at(draw({ measurements: [m('section', [[-1, 10, 0], [1, 10, 2]], { name: '断面 1' })] }))).toEqual([[100, 90, '断面 1 幅 0.40 m']]);
    expect(at(draw({ measurements: [m('circle', [[1, 10, 0], [2, 10, 0], [3, 10, 0]])] }))[0]![2]).toBe('3 点が一直線に並んでいます');
    expect(draw({ measurements: [m('polyline', [[0, 10, 0], [1, 10, 0]], { visible: false })] })).toEqual([]);
  });

  it('UT-1124 選んだ計測・置いている計測・候補の描き分け', () => {
    const a = m('polyline', [[0, 10, 0], [1, 10, 0]], { id: 'a' });
    const b = m('polyline', [[0, 10, 1], [1, 10, 1]], { id: 'b' });
    const placing = m('polyline', [[-1, 10, 0]], { id: 'p' });
    const items = draw({ measurements: [a, b], selectedId: 'b', placing, candidate: [-2, 10, 0] });
    const ms = markers(items);
    expect(ms.filter((x) => x.id === 'b').every((x) => x.color === 'selected' && x.size === 10)).toBe(true);
    expect(ms.filter((x) => x.id === 'a').every((x) => x.color === 'normal' && x.size === 8)).toBe(true);
    expect(paths(items).filter((p) => p.id === 'b').every((p) => p.color === 'selected')).toBe(true);
    const preview = paths(items).find((p) => p.key.startsWith('preview'))!;
    expect(preview.dash).toBe(true);
    near(preview.points, [[90, 100], [80, 100]]);
    const ring = items.find((i) => i.type === 'candidate')!;
    expect([ring.x, ring.y].map((v) => Math.round(v))).toEqual([80, 100]);
    const none = draw({ measurements: [a, b], selectedId: 'b', placing, candidate: null });
    expect(paths(none).some((p) => p.key.startsWith('preview'))).toBe(false);
    expect(none.some((i) => i.type === 'candidate')).toBe(false);
  });

  it('UT-W704 drawList の切り取りの分岐(片方の端が近平面上・全頂点が後ろ・頂点が 1 つだけ前)', () => {
    const a = draw({ measurements: [m('polyline', [[1, 0.1, 0], [1, 10, 0]])] });
    expect(paths(a)).toHaveLength(1);
    expect(finite(a)).toBe(true);
    const b = draw({ measurements: [m('areaFree', [[0, -1, 0], [1, -1, 0], [1, -2, 0]])] });
    expect(b).toEqual([]);
    const c = draw({ measurements: [m('areaFree', [[0, 10, 0], [1, -1, 0], [-1, -1, 0]])] });
    const fill = c.find((i) => i.type === 'fill');
    expect(fill).toBeDefined();
    expect(fill!.type === 'fill' && fill!.points.length).toBe(3);
    expect(finite(c)).toBe(true);
  });
});
