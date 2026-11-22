// 地図での計測の編集(共有の地図のギズモ map-gizmo.ts に渡す置き方と動かした形、map-measure-edit.ts・map-measure.ts の色と主な値の矩形・MeasureController の地図の口・MeasureService.preview)
// (詳細設計 §13.21。単体試験仕様 test-unit/measure-map-edit.yml の UT-9151〜UT-9161)。
// 地図の換算は 1 m = 40 px で y を反し、サイトの (0, 0) を px (100, 100) に置く affine(回転 0)と、反時計回りに 90° 回した affine を使う。
import { describe, expect, it } from 'vitest';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { MeasurePoint, Measurement, MeasureKind } from '../../../src/shared/measure.ts';
import { type Affine2, applyAffine } from '../../../src/renderer/view/floor-map-geom.ts';
import { layoutMapGizmo, pickMapGizmo } from '../../../src/renderer/view/map-gizmo.ts';
import { mapDragPoint, mapGizmoTarget, mapHandleAt, mapHandleTargets, mapMeasureGizmoMoved, mapMeasureGizmoSpec, mapToolsAnchor, withPreview } from '../../../src/renderer/view/map-measure-edit.ts';
import { drawMapMeasure } from '../../../src/renderer/view/map-measure.ts';
import { MeasureController, type MeasureControllerEvents } from '../../../src/renderer/view/measure-controller.ts';
import type { DrawItem } from '../../../src/renderer/view/measure-draw.ts';
import { FrameScheduler } from '../../../src/renderer/view/view-engine.ts';
import { MeasureService } from '../../../src/renderer/services/measure.service.ts';

const T0: Affine2 = [40, 0, 0, -40, 100, 100];
const T90: Affine2 = [0, -40, -40, 0, 100, 100];
const meas = (id: string, kind: MeasureKind, points: MeasurePoint[], over: Partial<Measurement> = {}): Measurement => ({ id, kind, name: id, visible: true, points, createdAt: 0, ...over });
const close = (a: readonly number[], b: readonly number[], d = 9): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, d));

describe('UT-9151 計測の地図のギズモは点の重心の x・y を原点に、サイトの +X・+Y の矢印と円弧を出す', () => {
  it('置き方', () => {
    const spec = mapMeasureGizmoSpec(meas('a', 'areaHorizontal', [[0, 0, 1], [4, 0, 1], [2, 3, 1]]));
    expect(spec.origin[0]).toBeCloseTo(2, 12);
    expect(spec.origin[1]).toBeCloseTo(1, 12);
    expect(spec.axes).toEqual({ x: [1, 0], y: [0, 1] });
    expect([spec.translate, spec.rotate]).toEqual([true, true]);
  });
});

describe('UT-9152 矢印のドラッグは押した位置からの移動をその軸へ射影した分だけ全部の点を動かし、高さは変えない', () => {
  const m = meas('a', 'distanceHorizontal', [[0, 0, 2], [2, 0, 2]]);
  it('X と Y', () => {
    expect(mapMeasureGizmoMoved(m, 'x', [1, 0], [2.5, 0.5])!.points).toEqual([[1.5, 0, 2], [3.5, 0, 2]]);
    expect(mapMeasureGizmoMoved(m, 'y', [1, 0], [3, 1.5])!.points).toEqual([[0, 1.5, 2], [2, 1.5, 2]]);
  });
});

describe('UT-9153 円弧のドラッグは重心から見た角の差だけ重心を通る鉛直の軸のまわりに回し、高さは変えない', () => {
  it('+90°', () => {
    const m = meas('a', 'distanceHorizontal', [[0, 0, 2], [2, 0, 2]]);
    const r = mapMeasureGizmoMoved(m, 'rz', [2, 0], [1, 1])!;
    close(r.points[0]!, [1, -1, 2]);
    close(r.points[1]!, [1, 1, 2]);
  });
});

describe('UT-9154 角が決まらない(重心に重なる)・座標の上限を超えるときは null', () => {
  it('null', () => {
    const m = meas('a', 'distanceHorizontal', [[0, 0, 2], [2, 0, 2]]);
    expect(mapMeasureGizmoMoved(m, 'rz', [1, 0], [2, 1])).toBeNull();
    expect(mapMeasureGizmoMoved(m, 'x', [1, 0], [1e9, 0])).toBeNull();
  });
});

describe('UT-9155 地図で動かせる点は地図に描いた選んだ計測と置いている途中の計測の点で、8 px の中で最も近いもの', () => {
  const a = meas('a', 'distanceFree', [[0, 0, 1], [1, 0, 1]]);
  const b = meas('b', 'distanceFree', [[0, 1, 0], [1, 1, 0]]);
  const p = meas('p', 'polyline', [[0.1, 0, 0]]);
  const toScreen = (x: number, y: number) => applyAffine(T0, x, y);
  it('a. 対象の並び', () => {
    expect(mapHandleTargets([a, b], 'b', null).map((m) => m.id)).toEqual(['b']);
    expect(mapHandleTargets([a, b], 'x', p).map((m) => m.id)).toEqual(['p']);
    expect(mapHandleTargets([a, b], 'a', p).map((m) => m.id)).toEqual(['a', 'p']);
    expect(mapHandleTargets([b], 'a', null)).toEqual([]);
    expect(mapHandleTargets([a], null, null)).toEqual([]);
  });
  it('b. 当たりは最も近い点で、8 px ちょうどを含み、外は null', () => {
    expect(mapHandleAt([a, p], toScreen, 100, 100)).toEqual({ measurement: a, index: 0 });
    expect(mapHandleAt([a, p], toScreen, 104.5, 100)).toEqual({ measurement: p, index: 0 });
    expect(mapHandleAt([a], toScreen, 148, 100)).toEqual({ measurement: a, index: 1 });
    expect(mapHandleAt([a], toScreen, 100, 108.01)).toBeNull();
    expect(mapHandleAt([], toScreen, 100, 100)).toBeNull();
  });
});

describe('UT-9156 拾う点はカーソルの x・y と押した時の高さ。ギズモを出すのは選んだ計測が地図に在り、道具も動かし中も無いときだけ', () => {
  it('a. mapDragPoint', () => {
    expect(mapDragPoint([1, 2, 3.5], [7, 8])).toEqual([7, 8, 3.5]);
  });
  it('b. mapGizmoTarget', () => {
    const a = meas('a', 'distanceFree', [[0, 0, 0], [1, 0, 0]]);
    expect(mapGizmoTarget([a], 'a', false, false)).toBe(a);
    expect(mapGizmoTarget([a], 'a', true, false)).toBeNull();
    expect(mapGizmoTarget([a], 'a', false, true)).toBeNull();
    expect(mapGizmoTarget([a], 'b', false, false)).toBeNull();
    expect(mapGizmoTarget([a], null, false, false)).toBeNull();
  });
});

describe('UT-9157 計測の置き方を共有の地図のギズモに渡すと、地図を回しても円弧が +X から +Y の第一象限に出て、当たりが部品を返す', () => {
  const spec = mapMeasureGizmoSpec(meas('a', 'distanceHorizontal', [[0, 0, 0], [2, 0, 0]]));
  it('a. 回転 0: X は右・Y は上、円弧の真ん中は右上', () => {
    const l = layoutMapGizmo(spec, (x, y) => applyAffine(T0, x, y))!;
    close(l.origin, [140, 100]);
    const tip = (part: string) => l.arrows.find((x) => x.part === part)!.tip;
    expect(tip('x')[0]).toBeGreaterThan(140);
    expect(tip('y')[1]).toBeLessThan(100);
    expect(l.arc!.mid[0]).toBeGreaterThan(140);
    expect(l.arc!.mid[1]).toBeLessThan(100);
    expect(pickMapGizmo(l, l.arc!.mid[0], l.arc!.mid[1])).toBe('rz');
    expect(pickMapGizmo(l, 140 + 50, 100)).toBe('x');
  });
  it('b. 90° 回した地図: X は上・Y は左、円弧の真ん中は左上', () => {
    const l = layoutMapGizmo(spec, (x, y) => applyAffine(T90, x, y))!;
    const [ox, oy] = l.origin;
    const tip = (part: string) => l.arrows.find((x) => x.part === part)!.tip;
    expect(tip('x')[1]).toBeLessThan(oy - 10);
    expect(tip('y')[0]).toBeLessThan(ox - 10);
    expect(l.arc!.mid[0]).toBeLessThan(ox);
    expect(l.arc!.mid[1]).toBeLessThan(oy);
  });
});

describe('UT-9158 ホバーの道具は主な値のラベルの右端から 2 px 重ねてラベルの真ん中の高さ。動かしている写しは同じ id を差し替える', () => {
  it('a. mapToolsAnchor', () => {
    const rects = [
      { id: 'a', x0: 0, y0: 0, x1: 20, y1: 10, text: 's' },
      { id: 'a', x0: 30, y0: 40, x1: 70, y1: 62, text: 'M', main: true },
    ];
    expect(mapToolsAnchor(rects, 'a')).toEqual([68, 51]);
    expect(mapToolsAnchor(rects.slice(0, 1), 'a')).toBeNull();
    expect(mapToolsAnchor(rects, 'b')).toBeNull();
  });
  it('b. withPreview', () => {
    const a = meas('a', 'point', [[0, 0, 0]]);
    const b = meas('b', 'point', [[1, 0, 0]]);
    const b2 = meas('b', 'point', [[5, 0, 0]]);
    const list = [a, b];
    expect(withPreview(list, null)).toBe(list);
    expect(withPreview(list, b2)).toEqual([a, b2]);
  });
});

/** 呼ばれた命令と、そのときの描く値を控える偽の 2D の口。 */
function fakeCtx(textWidth = 30) {
  const calls: { op: string; args: unknown[]; fill: unknown; stroke: unknown; width: unknown }[] = [];
  const ctx = { fillStyle: '' as unknown, strokeStyle: '' as unknown, lineWidth: 0, lineJoin: '', lineCap: '', font: '', textAlign: '', textBaseline: '', setLineDash: () => undefined, measureText: () => ({ width: textWidth }) } as Record<string, unknown>;
  for (const op of ['beginPath', 'moveTo', 'lineTo', 'closePath', 'fill', 'stroke', 'arc', 'arcTo', 'fillText']) {
    ctx[op] = (...args: unknown[]) => void calls.push({ op, args, fill: ctx['fillStyle'], stroke: ctx['strokeStyle'], width: ctx['lineWidth'] });
  }
  return { ctx: ctx as never, calls };
}

describe('UT-9159 地図の計測は計測の色で線・塗り・印を描き、主な値のラベルの矩形に main を付ける', () => {
  it('色と main', () => {
    const items: DrawItem[] = [
      { type: 'fill', key: 'f', id: 'a', points: [[0, 0], [10, 0], [10, 10]], color: 'normal', tint: '#43a047' },
      { type: 'path', key: 'l', id: 'a', points: [[0, 0], [10, 0]], closed: false, color: 'normal', dash: false, thin: false, tint: '#43a047' },
      { type: 'path', key: 's', id: 'b', points: [[0, 0], [10, 0]], closed: false, color: 'selected', dash: false, thin: false, tint: '#43a047' },
      { type: 'marker', key: 'm', id: 'a', index: 0, x: 5, y: 6, color: 'normal', size: 10, tint: '#43a047' },
      { type: 'label', key: 't1', id: 'a', x: 50, y: 40, text: 'A', color: 'normal', anchor: 'center', main: true },
      { type: 'label', key: 't2', id: 'a', x: 50, y: 80, text: 'B', color: 'normal', anchor: 'center' },
    ];
    const { ctx, calls } = fakeCtx();
    const rects = drawMapMeasure(ctx, items);
    const fills = calls.filter((c) => c.op === 'fill').map((c) => c.fill);
    const strokes = calls.filter((c) => c.op === 'stroke').map((c) => c.stroke);
    expect(fills[0]).toBe('rgba(67, 160, 71, 0.15)');
    expect(strokes[0]).toBe('#43a047');
    expect(strokes[1]).toBe('#1a73e8');
    expect(fills[1]).toBe('#43a047');
    expect(rects.map((r) => r.main ?? false)).toEqual([true, false]);
  });
});

function controller() {
  const frames = new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined);
  const log: [string, unknown][] = [];
  const events: MeasureControllerEvents = {
    add: (m) => void log.push(['add', m]),
    update: (m) => void log.push(['update', m]),
    select: (id) => void log.push(['select', id]),
    confirmRemove: () => undefined,
    tool: () => undefined,
    section: () => undefined,
    cursor: () => undefined,
    placing: (m) => void log.push(['placing', m]),
    preview: (m) => void log.push(['preview', m]),
  };
  let id = 0;
  const c = new MeasureController({ frames, camera: () => null, pickables: () => [], drawnNodes: () => [], drawnVersion: () => 0, moving: () => false, writer: { render: () => undefined, labelAt: () => null }, events, nameFor: (k) => `${k} n`, newId: () => `id${++id}` });
  const of = (type: string) => log.filter(([t]) => t === type).map(([, v]) => v);
  return { c, of, log };
}

describe('UT-9160 MeasureController の地図の口は状態機械の点のドラッグを使い、動かしている写しを preview で知らせる', () => {
  const saved = meas('s', 'distanceHorizontal', [[0, 0, 2], [3, 0, 2]]);
  it('a. 待機で保存済みの点を動かすと写しが知らされ、面(1 点目の高さ)へ寄せ、離すと update と null', () => {
    const h = controller();
    h.c.setMeasurements([saved], 's');
    expect(h.c.mapDown(saved, 1, 100, 100)).toBe(true);
    expect(h.c.dragging).toBe(true);
    // 押した時は元の形の写し、3 px までは変えない。
    expect(h.of('preview')).toEqual([saved]);
    h.c.mapMove(101, 101, [9, 9, 7]);
    expect(h.of('preview')).toEqual([saved]);
    h.c.mapMove(120, 100, [4, 1, 7]);
    expect((h.of('preview').at(-1) as Measurement).points).toEqual([[0, 0, 2], [4, 1, 2]]);
    h.c.mapUp(null);
    expect((h.of('update')[0] as Measurement).points).toEqual([[0, 0, 2], [4, 1, 2]]);
    expect(h.of('preview').at(-1)).toBeNull();
    expect(h.c.dragging).toBe(false);
    expect(h.of('placing')).toEqual([]);
  });
  it('b. ドラッグ中の押下は受けず、Escape で押した時へ戻して保存しない', () => {
    const h = controller();
    h.c.setMeasurements([saved], 's');
    h.c.mapDown(saved, 0, 0, 0);
    expect(h.c.mapDown(saved, 1, 0, 0)).toBe(false);
    expect(h.c.mapDown(meas('x', 'point', []), 0, 0, 0)).toBe(false);
    h.c.mapMove(50, 0, [1, 1, 2]);
    h.c.cancel();
    expect(h.of('update')).toEqual([]);
    expect(h.of('preview').at(-1)).toBeNull();
    expect(h.c.snapshot().mode).toBe('idle');
  });
  it('c. 置いている途中の点を動かさずに離すと click の点を置き、置いている途中のドラッグは placing で知らせる(preview は出さない)', () => {
    const h = controller();
    h.c.setTool('polyline');
    h.c.placeAt([0, 0, 0], 0, 0, 0, false);
    const placing = h.c.snapshot().placing!;
    h.c.mapDown(placing, 0, 0, 0);
    h.c.mapUp({ point: [5, 5, 0], x: 200, y: 200, time: 1000, onFirst: false });
    expect(h.c.snapshot().placing?.points).toEqual([[0, 0, 0], [5, 5, 0]]);
    const now = h.c.snapshot().placing!;
    h.c.mapDown(now, 1, 200, 200);
    h.c.mapMove(240, 200, [6, 5, 0]);
    expect((h.of('placing').at(-1) as Measurement).points).toEqual([[0, 0, 0], [6, 5, 0]]);
    h.c.mapUp(null);
    expect(h.c.snapshot().placing?.points).toEqual([[0, 0, 0], [6, 5, 0]]);
    expect(h.of('preview')).toEqual([]);
  });
  it('d. 待機で動かさずに離すと保存も点の置きもせず(写しは元の形 → null)、ドラッグでない間の mapMove・mapUp は何もしない', () => {
    const h = controller();
    h.c.setMeasurements([saved], 's');
    h.c.mapMove(1, 1, [1, 1, 1]);
    h.c.mapUp({ point: [1, 1, 1], x: 1, y: 1, time: 0, onFirst: false });
    expect(h.log).toEqual([]);
    h.c.mapDown(saved, 0, 0, 0);
    h.c.mapUp({ point: [1, 1, 1], x: 1, y: 1, time: 0, onFirst: false });
    expect(h.log).toEqual([['preview', saved], ['preview', null]]);
    expect(h.c.snapshot().mode).toBe('idle');
  });
});

describe('UT-9161 MeasureService.preview は previewChanged で置き、サイトを替えると消す', () => {
  it('置く・消す', async () => {
    const api = { measureList: async () => ({ ok: true as const, value: { measurements: [], loadFailed: false } }), measurePut: async () => ({ ok: true as const, value: undefined }), measureRemove: async () => ({ ok: true as const, value: undefined }) } as unknown as Pick<SiteVantageBridge, 'measureList' | 'measurePut' | 'measureRemove'>;
    const s = new MeasureService({ bridge: api, notices: { report: () => undefined, clear: () => undefined }, kindName: (k) => k });
    const m = meas('a', 'point', [[0, 0, 0]]);
    expect(s.preview()).toBeNull();
    s.previewChanged(m);
    expect(s.preview()).toBe(m);
    await s.siteChanged(1);
    expect(s.preview()).toBeNull();
  });
});
