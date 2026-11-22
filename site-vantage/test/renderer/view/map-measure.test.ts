// map-measure.ts と MeasureController.placeAt・置いている途中の知らせ(詳細設計 §13.17。単体試験仕様 test-unit/measure-map.yml の UT-9061〜UT-9069)。
// 地図の換算は 1 m = 40 px で y を反し、サイトの (0, 0) を px (100, 100) に置く素朴な affine(回転 0)と、90° 回した affine を使う。
import { describe, expect, it } from 'vitest';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { MEASURE_KINDS, type MeasureKind, type MeasurePoint, type Measurement } from '../../../src/shared/measure.ts';
import { type Affine2, applyAffine } from '../../../src/renderer/view/floor-map-geom.ts';
import { MAP_MEASURE_STYLE, drawMapMeasure, hitMapMeasureLabel, mapMeasureCamera, mapMeasures, mapPoint, mapPointHeight, onFirstMarker, placeableOnMap } from '../../../src/renderer/view/map-measure.ts';
import { MeasureController, type MeasureControllerEvents } from '../../../src/renderer/view/measure-controller.ts';
import { type DrawItem, type LabelFormatter, drawList, projectPoint } from '../../../src/renderer/view/measure-draw.ts';
import { FrameScheduler } from '../../../src/renderer/view/view-engine.ts';

const T0: Affine2 = [40, 0, 0, -40, 100, 100];
/** 反時計回りに 90° 回した地図(サイトの +x が画面の上)。 */
const T90: Affine2 = [0, -40, -40, 0, 100, 100];
const meas = (id: string, kind: MeasureKind, points: MeasurePoint[], over: Partial<Measurement> = {}): Measurement => ({ id, kind, name: id, visible: true, points, createdAt: 0, ...over });
const floor = (name: string, f: number, top: number | null): FloorView => ({ name, building: null, floor: f, top }) as FloorView;
const LABELS: LabelFormatter = { main: () => 'M', segment: (l) => `s${l.toFixed(1)}`, total: (l) => `t${l.toFixed(1)}` };

describe('UT-9061 地図で置ける種類は縦の 4 種と直交の他の 12 種', () => {
  it('種類ごとの真偽', () => {
    const no = new Set<MeasureKind>(['distanceVertical', 'areaVertical', 'rectangleVertical', 'circleVertical', 'orthogonal']);
    for (const k of MEASURE_KINDS) expect(placeableOnMap(k), k).toBe(!no.has(k));
    expect(MEASURE_KINDS.filter(placeableOnMap)).toHaveLength(12);
  });
});

describe('UT-9062 地図の換算のカメラは affine と同じ px へ写し、高さを写さない', () => {
  it('a. 回転 0 と 90° で applyAffine と一致し、z を変えても同じ px', () => {
    for (const t of [T0, T90]) {
      const cam = mapMeasureCamera(t, 200, 160);
      expect(cam.width).toBe(200);
      expect(cam.height).toBe(160);
      for (const p of [[0, 0, 0], [1.5, -2, 3], [-3, 0.25, -10]] as const) {
        const q = projectPoint(cam, p)!;
        const [ex, ey] = applyAffine(t, p[0], p[1]);
        expect(q.x).toBeCloseTo(ex, 9);
        expect(q.y).toBeCloseTo(ey, 9);
        const r = projectPoint(cam, [p[0], p[1], p[2] + 50])!;
        expect(r.x).toBeCloseTo(q.x, 9);
        expect(r.y).toBeCloseTo(q.y, 9);
      }
    }
  });
  it('b. drawList に渡すと、距離の線の端と点の印が affine の px、ラベルが中点に出る', () => {
    const cam = mapMeasureCamera(T0, 200, 200);
    const items = drawList({ measurements: [meas('a', 'distanceFree', [[0, 0, 0], [1, 0, 2]])], selectedId: null, placing: null, candidate: null, camera: cam, labels: LABELS });
    const path = items.find((i) => i.type === 'path') as Extract<DrawItem, { type: 'path' }>;
    expect(path.points.map((p) => p.map((v) => Math.round(v * 1e6) / 1e6))).toEqual([[100, 100], [140, 100]]);
    const label = items.find((i) => i.type === 'label') as Extract<DrawItem, { type: 'label' }>;
    expect([label.x, label.y]).toEqual([120, 100]);
    expect(items.filter((i) => i.type === 'marker')).toHaveLength(2);
  });
});

describe('UT-9063 地図に出す計測は表示を入れていて点が出している階にあるもの', () => {
  const floors = [floor('1F', -0.5, 3.5), floor('2F', 3.5, 7)];
  const list = [meas('a', 'distanceFree', [[0, 0, 0], [1, 0, 0]]), meas('b', 'distanceFree', [[0, 0, 5], [1, 0, 5]]), meas('c', 'orthogonal', [[0, 0, 1], [1, 0, 5]]), meas('d', 'point', [[0, 0, 0]], { visible: false })];
  it('a. 1F は a・c、2F は b・c(並びは保つ)', () => {
    expect(mapMeasures(list, floors, 0).map((m) => m.id)).toEqual(['a', 'c']);
    expect(mapMeasures(list, floors, 1).map((m) => m.id)).toEqual(['b', 'c']);
  });
  it('b. 階の無いサイト(出している階が null)は表示を入れている全部', () => {
    expect(mapMeasures(list, [], null).map((m) => m.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('UT-9064 地図で置く点の高さ: 置いている途中の最後の点 > パノラマの床 > 階の床 > 0', () => {
  it('順に効く', () => {
    const placing = meas('p', 'polyline', [[0, 0, 1], [1, 0, 2.5]]);
    expect(mapPointHeight(placing, 0.3, floor('1F', -0.5, 3.5))).toBe(2.5);
    expect(mapPointHeight(meas('q', 'polyline', []), 0.3, floor('1F', -0.5, 3.5))).toBe(0.3);
    expect(mapPointHeight(null, 0.3, floor('1F', -0.5, 3.5))).toBe(0.3);
    expect(mapPointHeight(null, null, floor('1F', -0.5, 3.5))).toBe(-0.5);
    expect(mapPointHeight(null, null, null)).toBe(0);
  });
});

describe('UT-9065 地図で置く点は置いている計測の面へ寄せ、寄せられなければ null', () => {
  it('a. 置いている計測が無ければ (x, y, z) のまま', () => {
    expect(mapPoint(null, [2, 3], 0.5)).toEqual([2, 3, 0.5]);
  });
  it('b. 横の種類は 1 点目の高さへ、自由の種類は渡した高さのまま', () => {
    expect(mapPoint(meas('h', 'areaHorizontal', [[0, 0, 1.2]]), [2, 3], 0)).toEqual([2, 3, 1.2]);
    expect(mapPoint(meas('f', 'areaFree', [[0, 0, 1.2]]), [2, 3], 0)).toEqual([2, 3, 0]);
  });
  it('c. 長方形(横)の 2 点目が 1 点目から水平に 0.001 m 未満なら null', () => {
    expect(mapPoint(meas('r', 'rectangleHorizontal', [[2, 3, 0]]), [2.0005, 3], 0)).toBeNull();
  });
});

describe('UT-9066 始点の印の上は 8 px の中(ちょうど 8 px を含む)', () => {
  const toScreen = (x: number, y: number): readonly [number, number] => applyAffine(T0, x, y);
  const placing = meas('p', 'areaFree', [[1, 1, 0], [2, 1, 0], [2, 2, 0]]);
  it('中・縁・外と、置いている計測が無いとき', () => {
    expect(onFirstMarker(placing, toScreen, 140, 60)).toBe(true);
    expect(onFirstMarker(placing, toScreen, 148, 60)).toBe(true);
    expect(onFirstMarker(placing, toScreen, 148.1, 60)).toBe(false);
    expect(onFirstMarker(null, toScreen, 140, 60)).toBe(false);
    expect(onFirstMarker(meas('e', 'areaFree', []), toScreen, 140, 60)).toBe(false);
  });
});

/** 呼ばれた命令と、そのときの描く値を控える偽の 2D の口。 */
function fakeCtx(textWidth = 30) {
  const calls: { op: string; args: unknown[]; fill: unknown; stroke: unknown; width: unknown; dash: unknown }[] = [];
  let dash: number[] = [];
  const ctx = {
    fillStyle: '' as unknown,
    strokeStyle: '' as unknown,
    lineWidth: 0,
    lineJoin: '',
    lineCap: '',
    font: '',
    textAlign: '',
    textBaseline: '',
    setLineDash: (d: number[]) => void (dash = d),
    measureText: () => ({ width: textWidth }),
  } as Record<string, unknown>;
  for (const op of ['beginPath', 'moveTo', 'lineTo', 'closePath', 'fill', 'stroke', 'arc', 'arcTo', 'fillText']) {
    ctx[op] = (...args: unknown[]) => void calls.push({ op, args, fill: ctx['fillStyle'], stroke: ctx['strokeStyle'], width: ctx['lineWidth'], dash: [...dash] });
  }
  return { ctx: ctx as unknown as Parameters<typeof drawMapMeasure>[0], calls };
}

describe('UT-9067 描画の列を 3D 表示の層と同じ色・太さ・破線で描き、ラベルの矩形を返す', () => {
  const items: DrawItem[] = [
    { type: 'fill', key: 'f', id: 'a', points: [[0, 0], [10, 0], [10, 10]], color: 'selected' },
    { type: 'path', key: 'l', id: 'a', points: [[0, 0], [10, 0]], closed: false, color: 'normal', dash: false, thin: false },
    { type: 'path', key: 'd', id: 'a', points: [[0, 0], [10, 0]], closed: false, color: 'normal', dash: true, thin: true },
    { type: 'path', key: 'g', id: 'a', points: [[0, 0], [10, 0]], closed: false, color: 'guide', dash: true, thin: true },
    { type: 'marker', key: 'm', id: 'a', index: 0, x: 5, y: 6, color: 'selected', size: 10 },
    { type: 'candidate', key: 'c', x: 7, y: 8 },
    { type: 'label', key: 't1', id: 'a', x: 50, y: 40, text: 'A', color: 'normal', anchor: 'center' },
    { type: 'label', key: 't2', id: 'b', x: 50, y: 40, text: 'B', color: 'selected', anchor: 'above' },
  ];
  it('a. 塗り・線・点線・印・候補の色と太さ', () => {
    const { ctx, calls } = fakeCtx();
    drawMapMeasure(ctx, items);
    const fills = calls.filter((c) => c.op === 'fill');
    const strokes = calls.filter((c) => c.op === 'stroke');
    expect(fills[0]!.fill).toBe(MAP_MEASURE_STYLE.fillSelected);
    expect([strokes[0]!.stroke, strokes[0]!.width, strokes[0]!.dash]).toEqual(['#f57c00', 2, []]);
    expect([strokes[1]!.stroke, strokes[1]!.width, strokes[1]!.dash]).toEqual(['#f57c00', 1, [6, 4]]);
    expect([strokes[2]!.stroke, strokes[2]!.width, strokes[2]!.dash]).toEqual(['#1a73e8', 1.5, [2, 3]]);
    expect(fills[1]!.fill).toBe('#1a73e8');
    expect([strokes[3]!.stroke, strokes[3]!.width]).toEqual(['#ffffff', 1.5]);
    expect(calls.filter((c) => c.op === 'arc').map((c) => c.args.slice(0, 3))).toEqual([[5, 6, 5], [7, 8, 7]]);
    expect([strokes[4]!.stroke, strokes[4]!.width]).toEqual(['#fbc02d', 2.5]);
  });
  it('b. ラベルは暗い札に白の文字で、幅は文字の幅 + 16 px・高さ 22 px。above は点の 8 px 上に下端、選んだものは青の縁', () => {
    const { ctx, calls } = fakeCtx(30);
    const rects = drawMapMeasure(ctx, items);
    expect(rects).toEqual([
      { id: 'a', x0: 27, y0: 29, x1: 73, y1: 51, text: 'A' },
      { id: 'b', x0: 27, y0: 10, x1: 73, y1: 32, text: 'B' },
    ]);
    const texts = calls.filter((c) => c.op === 'fillText');
    expect(texts.map((c) => [c.args[0], c.fill])).toEqual([['A', '#ffffff'], ['B', '#ffffff']]);
    expect(texts[1]!.args.slice(1)).toEqual([50, 21]);
    const labelStrokes = calls.filter((c) => c.op === 'stroke' && c.stroke === '#1a73e8' && c.width === 1);
    expect(labelStrokes).toHaveLength(1);
  });
});

describe('UT-9068 ラベルの当たりは後に描いたものが先で、縁を含み、外は null', () => {
  const rects = [
    { id: 'a', x0: 0, y0: 0, x1: 20, y1: 20, text: '' },
    { id: 'b', x0: 10, y0: 10, x1: 30, y1: 30, text: '' },
  ];
  it('重なり・縁・外', () => {
    expect(hitMapMeasureLabel(rects, 15, 15)).toBe('b');
    expect(hitMapMeasureLabel(rects, 5, 5)).toBe('a');
    expect(hitMapMeasureLabel(rects, 30, 30)).toBe('b');
    expect(hitMapMeasureLabel(rects, 31, 5)).toBeNull();
    expect(hitMapMeasureLabel([], 0, 0)).toBeNull();
  });
});

function controller() {
  const frames = new FrameScheduler({ request: () => undefined, cancel: () => undefined }, () => undefined);
  const log: [string, unknown][] = [];
  const events: MeasureControllerEvents = {
    add: (m) => void log.push(['add', m]),
    update: (m) => void log.push(['update', m]),
    select: (id) => void log.push(['select', id]),
    confirmRemove: (id) => void log.push(['confirmRemove', id]),
    tool: (k) => void log.push(['tool', k]),
    section: () => undefined,
    cursor: () => undefined,
    placing: (m) => void log.push(['placing', m]),
  };
  let id = 0;
  const c = new MeasureController({
    frames,
    camera: () => null,
    pickables: () => [],
    drawnNodes: () => [],
    drawnVersion: () => 0,
    moving: () => false,
    writer: { render: () => undefined, labelAt: () => null },
    events,
    nameFor: (k) => `${k} n`,
    newId: () => `id${++id}`,
  });
  const of = (type: string) => log.filter(([t]) => t === type).map(([, v]) => v);
  return { c, of, log };
}

describe('UT-9069 MeasureController.placeAt は地図のクリックで点を置き、置いている途中の計測が変わるたびに知らせる', () => {
  it('a. 道具を選んでいない間は何もしない', () => {
    const h = controller();
    h.c.placeAt([1, 2, 0], 10, 10, 0, false);
    expect(h.c.snapshot().mode).toBe('idle');
    expect(h.log).toEqual([]);
  });
  it('b. 距離(横)は 1 点目で placing・2 点目を 1 点目の高さへ寄せて終え、知らせは 1 点の計測 → null の順', () => {
    const h = controller();
    h.c.setTool('distanceHorizontal');
    h.c.placeAt([0, 0, 1], 10, 10, 0, false);
    expect(h.c.snapshot().placing?.points).toEqual([[0, 0, 1]]);
    h.c.placeAt([3, 4, 0], 50, 50, 1000, false);
    const added = h.of('add') as Measurement[];
    expect(added).toHaveLength(1);
    expect(added[0]!.points).toEqual([[0, 0, 1], [3, 4, 1]]);
    expect(added[0]!.name).toBe('distanceHorizontal n');
    expect(h.of('select')).toEqual([added[0]!.id]);
    const placing = h.of('placing') as (Measurement | null)[];
    expect(placing.map((m) => m?.points.length ?? null)).toEqual([1, null]);
    expect(h.c.snapshot().mode).toBe('armed');
  });
  it('c. 多角形は始点の印の上(onFirst)で 3 点のまま閉じ、同じ所の 2 回目(400 ms 以内)はダブルクリックで終える', () => {
    const h = controller();
    h.c.setTool('areaFree');
    h.c.placeAt([0, 0, 0], 10, 10, 0, false);
    h.c.placeAt([1, 0, 0], 50, 10, 1000, false);
    h.c.placeAt([1, 1, 0], 50, 50, 2000, false);
    h.c.placeAt([0, 0, 0], 10, 10, 3000, true);
    expect((h.of('add') as Measurement[])[0]!.points).toHaveLength(3);
    h.c.setTool('polyline');
    h.c.placeAt([0, 0, 0], 10, 10, 5000, false);
    h.c.placeAt([2, 0, 0], 90, 10, 6000, false);
    h.c.placeAt([2, 0, 0], 90, 10, 6200, false);
    const added = h.of('add') as Measurement[];
    expect(added).toHaveLength(2);
    expect(added[1]!.points).toEqual([[0, 0, 0], [2, 0, 0]]);
  });
  it('d. Escape で置いている計測をやめると null を知らせる', () => {
    const h = controller();
    h.c.setTool('polyline');
    h.c.placeAt([0, 0, 0], 10, 10, 0, false);
    h.c.key('Escape');
    expect((h.of('placing') as (Measurement | null)[]).at(-1)).toBeNull();
    expect(h.c.snapshot().mode).toBe('idle');
  });
});
