// IVION にそろえた計測の種類とキー操作(詳細設計 §13.16、規則の正は機能設計 §12.5・§12.7・§12.8・§12.16)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IVION_MEASURE_KINDS, MEASURE_KINDS, type MeasureKind, type MeasurePoint, type Measurement, parseMeasurement, planeOf, pointCountRange, shapeOf } from '../../../src/shared/measure.ts';
import { detailRows, KIND_ICONS } from '../../../src/renderer/app/measure-panel.ts';
import { interpolate } from '../../../src/renderer/services/i18n.service.ts';
import { type DrawItem, drawList } from '../../../src/renderer/view/measure-draw.ts';
import { dxfLayer, mainNumber, measureCsv, measureDxf } from '../../../src/renderer/view/measure-export.ts';
import { createLabelFormatter, mainValue } from '../../../src/renderer/view/measure-format.ts';
import { computeValues } from '../../../src/renderer/view/measure-math.ts';
import { constrainPoint, discAxes, rectCorners } from '../../../src/renderer/view/measure-plane.ts';
import { IDLE, KIND_SHORTCUTS, type ToolEvent, type ToolState, shortcutKind, step } from '../../../src/renderer/view/measure-tool.ts';

const ja = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
const en = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/en.json'), 'utf8')) as Record<string, unknown>;
const lookup = (dict: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict);
const t = (key: string, params: Readonly<Record<string, unknown>> = {}): string => interpolate(lookup(ja, key) as string, params);
const D = { length: 3, area: 2, angle: 1 };

const close = (a: readonly number[] | null, b: readonly number[], digits = 9): void => {
  expect(a).not.toBeNull();
  a!.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, digits));
};

let seq = 0;
const click = (hit: MeasurePoint | null, o: { x?: number; onFirst?: boolean } = {}): ToolEvent => {
  seq += 1000;
  return { type: 'click', x: o.x ?? seq % 997, y: 0, time: seq, hit, label: null, fresh: { id: `id${seq}`, name: `n${seq}` }, ...(o.onFirst === undefined ? {} : { onFirst: o.onFirst }) };
};
const key = (code: string): ToolEvent => ({ type: 'key', code, selectedId: null });
function run(state: ToolState, events: ToolEvent[]) {
  let s = state;
  const commands: { type: string; measurement?: Measurement }[] = [];
  for (const e of events) {
    const r = step(s, e);
    s = r.state;
    commands.push(...(r.commands as { type: string; measurement?: Measurement }[]));
  }
  return { state: s, commands, added: commands.find((c) => c.type === 'add')?.measurement ?? null };
}
const armed = (kind: MeasureKind): ToolState => step(IDLE, { type: 'arm', kind, full: false }).state;
const meas = (kind: MeasureKind, points: MeasurePoint[], over: Partial<Measurement> = {}): Measurement => ({ id: `${kind}-${points.length}`, kind, name: kind, visible: true, points, createdAt: 0, ...over });

describe('UT-8941 種類は IVION の 13 種の後ろに独自の 4 種、点の数・形の組・面の対応', () => {
  it('並びと点の数', () => {
    expect(MEASURE_KINDS).toHaveLength(17);
    expect(IVION_MEASURE_KINDS).toEqual(['distanceFree', 'distanceHorizontal', 'distanceVertical', 'areaFree', 'areaHorizontal', 'areaVertical', 'rectangleHorizontal', 'rectangleVertical', 'orthogonal', 'circleHorizontal', 'circleVertical', 'point', 'polyline']);
    expect(MEASURE_KINDS.slice(13)).toEqual(['angle', 'azimuth', 'section', 'circle']);
    const range = (k: MeasureKind) => [pointCountRange(k).min, pointCountRange(k).max];
    for (const k of ['distanceFree', 'distanceHorizontal', 'distanceVertical', 'orthogonal', 'circleHorizontal', 'circleVertical', 'azimuth', 'section'] as const) expect(range(k), k).toEqual([2, 2]);
    for (const k of ['areaFree', 'areaHorizontal', 'areaVertical'] as const) expect(range(k), k).toEqual([3, 200]);
    for (const k of ['rectangleHorizontal', 'rectangleVertical', 'angle', 'circle'] as const) expect(range(k), k).toEqual([3, 3]);
    expect(range('polyline')).toEqual([2, 200]);
    expect(range('point')).toEqual([1, 1]);
  });
  it('形の組と面', () => {
    expect(MEASURE_KINDS.map(shapeOf)).toEqual(['distance', 'distance', 'distance', 'area', 'area', 'area', 'rectangle', 'rectangle', 'orthogonal', 'disc', 'disc', 'point', 'polyline', 'angle', 'azimuth', 'section', 'circle']);
    expect(MEASURE_KINDS.map(planeOf)).toEqual(['free', 'horizontal', 'vertical', 'free', 'horizontal', 'vertical', 'horizontal', 'vertical', 'free', 'horizontal', 'vertical', 'free', 'free', 'free', 'free', 'free', 'free']);
  });
});

describe('UT-8942 前の版で保存した種類は読むときに今の種類へ読み替える', () => {
  it('距離 → ポリライン、高さ → 直交、面積 → 多角形(自由)、知らない種類は拒む', () => {
    const row = (kind: string, n: number) => ({ id: 'a', kind, name: 'x', visible: true, points: Array.from({ length: n }, (_, i) => [i, 0, 0]), createdAt: 1 });
    expect(parseMeasurement(row('distance', 3))?.kind).toBe('polyline');
    expect(parseMeasurement(row('height', 2))?.kind).toBe('orthogonal');
    expect(parseMeasurement(row('area', 4))?.kind).toBe('areaFree');
    expect(parseMeasurement(row('height', 3))).toBeNull();
    for (const k of ['toString', 'constructor', 'volume', 'DISTANCE_FREE_MEASUREMENT']) expect(parseMeasurement(row(k, 2)), k).toBeNull();
  });
});

describe('UT-8943 水平の種類は 2 点目から 1 点目の高さの水平面へ寄せる', () => {
  it('新しい点とドラッグ', () => {
    const p0: MeasurePoint = [1, 2, 3];
    for (const k of ['distanceHorizontal', 'areaHorizontal', 'rectangleHorizontal', 'circleHorizontal'] as const) {
      expect(constrainPoint(k, [], 0, [5, 6, 7]), k).toEqual([5, 6, 7]);
      expect(constrainPoint(k, [p0], 1, [5, 6, 7]), k).toEqual([5, 6, 3]);
    }
    expect(constrainPoint('areaHorizontal', [p0, [4, 2, 3], [4, 6, 3]], 3, [0, 9, -1])).toEqual([0, 9, 3]);
    // ドラッグ: 1 点目を動かしても他の点の高さの面に留める。
    expect(constrainPoint('areaHorizontal', [p0, [4, 2, 3], [4, 6, 3]], 0, [0, 0, 9])).toEqual([0, 0, 3]);
    // 1 点だけの計測のその点は寄せない。
    expect(constrainPoint('distanceHorizontal', [p0], 0, [0, 0, 9])).toEqual([0, 0, 9]);
    // 面の無い種類はそのまま。
    for (const k of ['distanceFree', 'polyline', 'areaFree', 'orthogonal', 'circle'] as const) expect(constrainPoint(k, [p0], 1, [5, 6, 7])).toEqual([5, 6, 7]);
  });
});

describe('UT-8944 鉛直の距離はもう一方の点を通る鉛直の線へ寄せる', () => {
  it('新しい点とドラッグ', () => {
    expect(constrainPoint('distanceVertical', [[1, 2, 3]], 1, [5, 6, 7])).toEqual([1, 2, 7]);
    expect(constrainPoint('distanceVertical', [[1, 2, 3], [1, 2, 7]], 0, [9, 9, -1])).toEqual([1, 2, -1]);
    expect(constrainPoint('distanceVertical', [[1, 2, 3], [1, 2, 7]], 1, [9, 9, 4])).toEqual([1, 2, 4]);
  });
});

describe('UT-8945 鉛直の多角形・矩形・円は 1・2 点目で鉛直の面を決め、3 点目からその面へ寄せる', () => {
  it('2 点目は水平に 0.001 m 以上離れたときだけ、3 点目からは面へ垂直に投影', () => {
    for (const k of ['areaVertical', 'rectangleVertical', 'circleVertical'] as const) {
      expect(constrainPoint(k, [[0, 0, 0]], 1, [0.0009, 0, 5]), k).toBeNull();
      expect(constrainPoint(k, [[0, 0, 0]], 1, [0.001, 0, 5]), k).toEqual([0.001, 0, 5]);
    }
    // 面は x 軸を含む鉛直の面(y = 0)。
    close(constrainPoint('areaVertical', [[0, 0, 0], [2, 0, 0]], 2, [1, 3, 4]), [1, 0, 4]);
    // 斜めの面(x = y)。
    close(constrainPoint('rectangleVertical', [[0, 0, 0], [1, 1, 0]], 2, [2, 0, 1]), [1, 1, 1]);
  });
  it('ドラッグは作った時の面の上で動かし、面を決める 2 点が重なるなら置かない', () => {
    close(constrainPoint('areaVertical', [[0, 0, 0], [2, 0, 0], [2, 0, 2]], 0, [1, 5, 1]), [1, 0, 1]);
    expect(constrainPoint('circleVertical', [[0, 0, 0], [2, 0, 0]], 1, [0, 3, 2])).toBeNull();
  });
});

describe('UT-8946 矩形の 2 点目は辺の長さが 0.001 m に満たなければ置かない', () => {
  it('水平の矩形', () => {
    expect(constrainPoint('rectangleHorizontal', [[0, 0, 0]], 1, [0.0005, 0, 9])).toBeNull();
    expect(constrainPoint('rectangleHorizontal', [[0, 0, 0]], 1, [0.002, 0, 9])).toEqual([0.002, 0, 0]);
    expect(constrainPoint('rectangleHorizontal', [[0, 0, 0], [3, 0, 0], [3, 2, 0]], 1, [0, 0.0001, 5])).toBeNull();
  });
});

describe('UT-8947 矩形の 4 隅と、中心と円周の 1 点で決める円の面', () => {
  it('rectCorners は辺に垂直な成分だけを使う', () => {
    expect(rectCorners([0, 0, 0], [4, 0, 0], [7, 3, 0])).toEqual([[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]]);
    expect(rectCorners([0, 0, 0], [0, 0, 0], [1, 2, 3])).toEqual([[0, 0, 0], [0, 0, 0], [1, 2, 3], [1, 2, 3]]);
  });
  it('discAxes は面の中の直交する 2 軸と半径', () => {
    const h = discAxes('circleHorizontal', [0, 0, 1], [3, 4, 1])!;
    expect(h.radius).toBe(5);
    close(h.e1, [0.6, 0.8, 0]);
    close(h.e2, [-0.8, 0.6, 0]);
    const v = discAxes('circleVertical', [0, 0, 0], [3, 0, 4])!;
    expect(v.radius).toBe(5);
    close(v.e2, [-0.8, 0, 0.6]);
    expect(Math.abs(v.e1[0] * v.e2[0] + v.e1[1] * v.e2[1] + v.e1[2] * v.e2[2])).toBeLessThan(1e-12);
    expect(discAxes('circleVertical', [0, 0, 0], [0, 0, 4])).toBeNull();
    expect(discAxes('circleHorizontal', [0, 0, 0], [0, 0, 0])).toBeNull();
  });
});

describe('UT-8948 2 点の距離の 3 種と直交の値', () => {
  it('距離は長さ・水平距離・高さの差、直交の主な値は 2 点の距離', () => {
    expect(computeValues('distanceFree', [[0, 0, 0], [3, 4, 12]])).toMatchObject({ kind: 'distance', total: 13, horizontal: 5, dz: 12 });
    expect(computeValues('distanceHorizontal', [[0, 0, 2], [3, 4, 2]])).toMatchObject({ kind: 'distance', total: 5, horizontal: 5, dz: 0 });
    expect(computeValues('distanceVertical', [[1, 1, 2], [1, 1, -1]])).toMatchObject({ kind: 'distance', total: 3, horizontal: 0, dz: -3 });
    const o = computeValues('orthogonal', [[0, 0, 0], [3, 4, 12]]);
    expect(o).toEqual({ kind: 'orthogonal', slope: 13, horizontal: 5, dz: 12 });
    expect(mainValue(o, D)).toBe('13.000 m');
    expect(mainValue(computeValues('distanceVertical', [[1, 1, 2], [1, 1, -1]]), D)).toBe('3.000 m');
  });
});

describe('UT-8949 矩形と円の値', () => {
  it('矩形は面積・2 辺・周長、主な値は面積', () => {
    const r = computeValues('rectangleHorizontal', [[0, 0, 0], [4, 0, 0], [9, 3, 0]]);
    expect(r).toMatchObject({ kind: 'rectangle', area: 12, width: 4, depth: 3, perimeter: 14 });
    expect(mainValue(r, D)).toBe('12.00 m²');
    expect(mainNumber(r)).toEqual({ value: 12, unit: 'm2' });
  });
  it('中心と円周の 1 点の円と 3 点の円は半径・中心・面積・円周', () => {
    const c = computeValues('circleHorizontal', [[1, 1, 0], [4, 5, 0]]);
    expect(c).toEqual({ kind: 'circle', radius: 5, center: [1, 1, 0], area: 25 * Math.PI, circumference: 10 * Math.PI });
    expect(computeValues('circleVertical', [[0, 0, 0], [0, 0, 2]])).toMatchObject({ kind: 'circle', radius: null, reason: 'overlap' });
    const three = computeValues('circle', [[1, 0, 0], [0, 1, 0], [-1, 0, 0]]);
    expect(three.kind === 'circle' && three.area).toBeCloseTo(Math.PI, 12);
    expect(three.kind === 'circle' && three.circumference).toBeCloseTo(2 * Math.PI, 12);
  });
});

describe('UT-8950 Escape は 1 回で置いている計測をやめて道具も外し、ドラッグ中は押した時の点へ戻すだけ', () => {
  it('placing・armed・dragging', () => {
    const placing = run(armed('polyline'), [click([0, 0, 0]), click([1, 0, 0])]).state;
    expect(step(placing, key('Escape'))).toMatchObject({ state: IDLE, handled: true, commands: [] });
    expect(step(armed('distanceFree'), key('Escape'))).toMatchObject({ state: IDLE, handled: true });
    expect(step(IDLE, key('Escape'))).toMatchObject({ state: IDLE, handled: false });
    const m = (placing as { placing: Measurement }).placing;
    const dragging = step(placing, { type: 'handleDown', x: 0, y: 0, measurement: m, index: 0 }).state;
    const back = step(dragging, key('Escape'));
    expect(back.state).toMatchObject({ mode: 'placing', kind: 'polyline' });
    expect(back.handled).toBe(true);
  });
});

describe('UT-8951 2 点の距離は 2 回目のクリックで終わり、ポリラインと多角形は Enter で終える', () => {
  it('終え方', () => {
    const d = run(armed('distanceFree'), [click([0, 0, 0]), click([3, 4, 0])]);
    expect(d.added?.points).toEqual([[0, 0, 0], [3, 4, 0]]);
    expect(d.state).toMatchObject({ mode: 'armed', kind: 'distanceFree' });
    const p = run(armed('polyline'), [click([0, 0, 0]), click([1, 0, 0]), click([1, 1, 0]), key('Enter')]);
    expect(p.added?.points).toHaveLength(3);
    const a = run(armed('areaVertical'), [click([0, 0, 0]), click([1, 0, 0]), click([1, 0, 1]), key('Enter')]);
    expect(a.added?.kind).toBe('areaVertical');
    // 決まった数の種類の Enter は受けるだけで終えない。
    const r = step(run(armed('rectangleHorizontal'), [click([0, 0, 0]), click([1, 0, 0])]).state, key('Enter'));
    expect(r.handled).toBe(true);
    expect(r.commands).toEqual([]);
  });
});

describe('UT-8952 多角形は始点の印のクリックで閉じ、点の数が下限に満たなければ点を置く', () => {
  it('始点のクリック', () => {
    const three = run(armed('areaFree'), [click([0, 0, 0]), click([1, 0, 0]), click([1, 1, 0])]).state;
    const closed = run(three, [click([0, 0, 0], { onFirst: true })]);
    expect(closed.added?.points).toEqual([[0, 0, 0], [1, 0, 0], [1, 1, 0]]);
    const two = run(armed('areaHorizontal'), [click([0, 0, 0]), click([1, 0, 0])]).state;
    const more = run(two, [click([0, 0, 0], { onFirst: true })]);
    expect(more.added).toBeNull();
    expect((more.state as { placing: Measurement }).placing.points).toHaveLength(3);
    // ポリラインは始点で閉じない。
    const poly = run(armed('polyline'), [click([0, 0, 0]), click([1, 0, 0]), click([1, 1, 0]), click([0, 0, 0], { onFirst: true })]);
    expect(poly.added).toBeNull();
  });
});

describe('UT-8953 水平・鉛直の種類は寄せた点を置き、寄せられなければ置かず、ドラッグも面の上で動かす', () => {
  it('置くとドラッグ', () => {
    const h = run(armed('distanceHorizontal'), [click([0, 0, 1]), click([3, 4, 9])]);
    expect(h.added?.points).toEqual([[0, 0, 1], [3, 4, 1]]);
    const v = run(armed('circleVertical'), [click([0, 0, 0]), click([0, 0, 2])]);
    expect(v.added).toBeNull();
    expect(v.state.mode).toBe('placing');
    const rect = run(armed('rectangleVertical'), [click([0, 0, 0]), click([2, 0, 0]), click([1, 5, 3])]);
    expect(rect.added?.points).toEqual([[0, 0, 0], [2, 0, 0], [1, 0, 3]]);
    const m = rect.added!;
    let s = step(rect.state, { type: 'handleDown', x: 0, y: 0, measurement: m, index: 2 }).state;
    s = step(s, { type: 'dragMove', x: 50, y: 0, hit: [1, 7, 4] }).state;
    const up = step(s, { type: 'up' });
    expect((up.commands[0] as { measurement: Measurement }).measurement.points[2]).toEqual([1, 0, 4]);
  });
});

describe('UT-8954 数字のキーで種類を選ぶ(1〜6、Shift で水平、Alt で鉛直、修飾なしの 1〜3 は巡る)', () => {
  const k = (code: string, mod: { shift?: boolean; alt?: boolean; ctrl?: boolean; meta?: boolean } = {}) => ({ code, shiftKey: mod.shift === true, altKey: mod.alt === true, ctrlKey: mod.ctrl === true, metaKey: mod.meta === true });
  it('割り当て', () => {
    expect(shortcutKind(k('Digit1'), null)).toBe('distanceFree');
    expect(shortcutKind(k('Digit1'), 'distanceFree')).toBe('distanceHorizontal');
    expect(shortcutKind(k('Digit1'), 'distanceHorizontal')).toBe('distanceVertical');
    expect(shortcutKind(k('Digit1'), 'distanceVertical')).toBe('distanceFree');
    expect(shortcutKind(k('Digit1'), 'polyline')).toBe('distanceFree');
    expect(shortcutKind(k('Digit2'), 'areaFree')).toBe('areaHorizontal');
    expect(shortcutKind(k('Digit3'), null)).toBe('rectangleHorizontal');
    expect(shortcutKind(k('Digit3'), 'rectangleHorizontal')).toBe('rectangleVertical');
    expect(shortcutKind(k('Digit4'), 'orthogonal')).toBe('orthogonal');
    expect(shortcutKind(k('Digit5'), null)).toBe('point');
    expect(shortcutKind(k('Numpad6'), null)).toBe('polyline');
    const shift = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].map((c) => shortcutKind(k(c, { shift: true }), 'distanceHorizontal'));
    expect(shift).toEqual(['distanceHorizontal', 'areaHorizontal', 'rectangleHorizontal', 'circleHorizontal']);
    const alt = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].map((c) => shortcutKind(k(c, { alt: true }), null));
    expect(alt).toEqual(['distanceVertical', 'areaVertical', 'rectangleVertical', 'circleVertical']);
  });
  it('受けないキー', () => {
    for (const e of [k('Digit7'), k('Digit0'), k('KeyA'), k('Digit5', { shift: true }), k('Digit6', { alt: true }), k('Digit1', { ctrl: true }), k('Digit1', { meta: true }), k('Digit1', { shift: true, alt: true })]) expect(shortcutKind(e, null), JSON.stringify(e)).toBeNull();
  });
  it('ツールチップのキーは IVION の 13 種だけ', () => {
    expect(Object.keys(KIND_SHORTCUTS).sort()).toEqual([...IVION_MEASURE_KINDS].sort());
  });
});

const cam = { viewProjection: [100, 0, 0, 0, 0, 100, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0] as unknown as readonly number[], width: 200, height: 200, near: 0.1 };
// 視線は +Z。x・y が 0〜(画面の 200 px)。上の行列は (x, y, z) を px (100 + 100 x / z, 100 − 100 y / z) へ写す。
const labels = createLabelFormatter(D, t);
const draw = (o: Partial<Parameters<typeof drawList>[0]>): DrawItem[] => drawList({ measurements: [], selectedId: null, placing: null, candidate: null, camera: cam as never, labels, ...o });
const paths = (items: DrawItem[]) => items.filter((i): i is Extract<DrawItem, { type: 'path' }> => i.type === 'path');
const texts = (items: DrawItem[]) => items.filter((i): i is Extract<DrawItem, { type: 'label' }> => i.type === 'label').map((l) => l.text);

describe('UT-8955 置いている途中の仮の線と、寄せる前に拾った点からの青の点線', () => {
  it('矩形は 2 点の後に矩形、円は中心の後に円、多角形は始点への細い破線、寄せた点には guide', () => {
    const rect = draw({ placing: meas('rectangleHorizontal', [[0, 0, 5], [1, 0, 5]]), candidate: [1, 1, 5] });
    const rp = paths(rect).filter((p) => p.key.startsWith('preview:'));
    expect(rp).toHaveLength(1);
    expect([rp[0]!.closed, rp[0]!.points.length, rp[0]!.dash]).toEqual([true, 4, true]);
    const disc = paths(draw({ placing: meas('circleHorizontal', [[0, 0, 5]]), candidate: [1, 0, 5] })).filter((p) => p.key.startsWith('preview:'));
    expect([disc.length, disc[0]!.closed, disc[0]!.points.length]).toEqual([1, true, 128]);
    const area = paths(draw({ placing: meas('areaFree', [[0, 0, 5], [1, 0, 5]]), candidate: [1, 1, 5] })).filter((p) => p.key.startsWith('preview:'));
    expect(area.map((p) => p.thin)).toEqual([false, true]);
    const guided = paths(draw({ placing: meas('distanceHorizontal', [[0, 0, 5]]), candidate: [1, 1, 5], guide: [1, 1, 6] })).filter((p) => p.key.startsWith('guide:'));
    expect(guided).toHaveLength(1);
    expect([guided[0]!.color, guided[0]!.dash, guided[0]!.thin]).toEqual(['guide', true, true]);
    expect(paths(draw({ placing: meas('distanceFree', [[0, 0, 5]]), candidate: [1, 1, 5], guide: null })).filter((p) => p.key.startsWith('guide:'))).toEqual([]);
  });
});

describe('UT-8956 2 点の距離・直交・矩形・円の形とラベル', () => {
  it('形とラベルの文字', () => {
    expect(texts(draw({ measurements: [meas('distanceFree', [[0, 0, 5], [3, 4, 5]])] }))).toEqual(['5.000 m']);
    expect(texts(draw({ measurements: [meas('orthogonal', [[0, 0, 5], [3, 4, 17]])] }))).toEqual(['高さ 12.000 m', '水平 5.000 m', '13.000 m']);
    const rect = draw({ measurements: [meas('rectangleHorizontal', [[0, 0, 5], [4, 0, 5], [4, 3, 5]])] });
    expect(texts(rect)).toEqual(['4.000 m', '3.000 m', '12.00 m²']);
    expect(rect.filter((i) => i.type === 'fill')).toHaveLength(1);
    expect(paths(rect)[0]!.closed).toBe(true);
    const disc = draw({ measurements: [meas('circleHorizontal', [[0, 0, 5], [2, 0, 5]])] });
    expect(texts(disc)).toEqual(['半径 2.000 m']);
    expect(paths(disc).map((p) => [p.closed, p.dash])).toEqual([[false, true], [true, false]]);
  });
});

describe('UT-8957 詳細の行(2 点の距離・直交・矩形・円)', () => {
  it('行の見出し', () => {
    const heads = (m: Measurement) => detailRows(m, D, t).map((r) => r.label);
    expect(heads(meas('distanceFree', [[0, 0, 0], [3, 4, 0]]))).toEqual(['長さ', '水平距離', '高さの差', '1 点目', '2 点目']);
    expect(heads(meas('orthogonal', [[0, 0, 0], [3, 4, 0]]))).toEqual(['斜めの距離', '水平距離', '高さの差', '1 点目', '2 点目']);
    expect(heads(meas('rectangleVertical', [[0, 0, 0], [3, 0, 0], [3, 0, 2]]))).toEqual(['面積', '辺 1', '辺 2', '周長', '1 点目', '2 点目', '3 点目']);
    expect(heads(meas('circleVertical', [[0, 0, 0], [3, 0, 0]]))).toEqual(['半径', '直径', '面積', '円周', '中心', '1 点目', '2 点目']);
  });
});

describe('UT-8958 書き出しの新しい種類(画層の名前・矩形の閉じた折れ線・円の 128 分割)', () => {
  it('CSV と DXF', () => {
    const rect = meas('rectangleHorizontal', [[0, 0, 0], [4, 0, 0], [4, 3, 0]], { name: 'r' });
    const disc = meas('circleHorizontal', [[0, 0, 0], [1, 0, 0]], { name: 'c' });
    const text = new TextDecoder().decode(measureCsv([rect, disc]).slice(3)).split('\r\n');
    expect(text[1]).toBe('r,rectangleHorizontal,12.0000,m2,1,0.0000,0.0000,0.0000,#f57c00,,');
    expect(text[4]).toBe('c,circleHorizontal,1.0000,m,1,0.0000,0.0000,0.0000,#f57c00,,');
    expect(dxfLayer('rectangleHorizontal')).toBe('SV_RECTANGLE_HORIZONTAL');
    expect(dxfLayer('distanceFree')).toBe('SV_DISTANCE_FREE');
    const lines = new TextDecoder().decode(measureDxf([rect, disc], () => 'x')).split('\r\n');
    const count = (v: string) => lines.filter((l, i) => l === v && lines[i - 1]?.trim() === '0').length;
    expect(count('VERTEX')).toBe(4 + 128);
    expect(count('POINT')).toBe(1);
  });
});

describe('UT-8959 辞書と絵は 17 種のすべてを持つ', () => {
  it('ja / en の種類の名前・案内と絵、IVION の種類の名前は mmview2 と同じ', () => {
    const mm = JSON.parse(readFileSync(join(process.cwd(), '../../ng-apps/projects/mmview2/src/app/measurement/i18n/ja.json'), 'utf8')) as { sharedMeasurement: { type: Record<string, string> } };
    for (const k of MEASURE_KINDS) {
      for (const dict of [ja, en]) {
        expect(typeof lookup(dict, `measure.kind.${k}`), k).toBe('string');
        expect(typeof lookup(dict, `measure.guide.${k}`), k).toBe('string');
      }
      expect(KIND_ICONS[k], k).toMatch(/^M/);
      if (IVION_MEASURE_KINDS.includes(k)) expect(lookup(ja, `measure.kind.${k}`), k).toBe(mm.sharedMeasurement.type[k]);
    }
    expect(t('measure.kindKey', { name: '直交', key: '4' })).toBe('直交(4)');
  });
});
