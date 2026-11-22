// 地図のギズモ(map-gizmo.ts)と地図での計測の編集(map-measure-edit.ts・map-measure.ts の色と主な値の矩形・MeasureController の地図の口・MeasureService.preview)
// (詳細設計 §13.21。単体試験仕様 test-unit/measure-map-edit.yml の UT-9151〜UT-9161)。
// 地図の換算は 1 m = 40 px で y を反し、サイトの (0, 0) を px (100, 100) に置く affine(回転 0)と、反時計回りに 90° 回した affine を使う。
import { describe, expect, it } from 'vitest';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { MeasurePoint, Measurement, MeasureKind } from '../../../src/shared/measure.ts';
import { type Affine2, applyAffine } from '../../../src/renderer/view/floor-map-geom.ts';
import { MAP_GIZMO_STYLE, drawMapGizmo, layoutMapGizmo, lighten, mapGizmoDelta, pickMapGizmo } from '../../../src/renderer/view/map-gizmo.ts';
import { beginMapGizmoDrag, mapDragPoint, mapGizmoTarget, mapHandleAt, mapHandleTargets, mapToolsAnchor, moveMapGizmoDrag, withPreview } from '../../../src/renderer/view/map-measure-edit.ts';
import { drawMapMeasure } from '../../../src/renderer/view/map-measure.ts';
import { MeasureController, type MeasureControllerEvents } from '../../../src/renderer/view/measure-controller.ts';
import type { DrawItem } from '../../../src/renderer/view/measure-draw.ts';
import { FrameScheduler } from '../../../src/renderer/view/view-engine.ts';
import { MeasureService } from '../../../src/renderer/services/measure.service.ts';

const T0: Affine2 = [40, 0, 0, -40, 100, 100];
const T90: Affine2 = [0, -40, -40, 0, 100, 100];
const meas = (id: string, kind: MeasureKind, points: MeasurePoint[], over: Partial<Measurement> = {}): Measurement => ({ id, kind, name: id, visible: true, points, createdAt: 0, ...over });
const close = (a: readonly number[], b: readonly number[], d = 9): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, d));

describe('UT-9151 地図のギズモの置き方は原点の px とサイトの +X・+Y の画面の単位の向き', () => {
  it('a. 回転 0 は +X が右・+Y が上、90° は +X が上・+Y が左', () => {
    const l0 = layoutMapGizmo([1, 2], T0)!;
    close(l0.center, [140, 20]);
    close(l0.ax, [1, 0]);
    close(l0.ay, [0, -1]);
    const l90 = layoutMapGizmo([1, 2], T90)!;
    close(l90.center, applyAffine(T90, 1, 2));
    close(l90.ax, [0, -1]);
    close(l90.ay, [-1, 0]);
  });
  it('b. 向きが決まらない換算・有限でない原点は null', () => {
    expect(layoutMapGizmo([0, 0], [0, 0, 0, -40, 0, 0])).toBeNull();
    expect(layoutMapGizmo([Number.NaN, 0], T0)).toBeNull();
  });
});

describe('UT-9152 ハンドルの当たりは X・Y の矢印と第一象限の円弧で、最も近いもの。原点のまわりと外は null', () => {
  const l = layoutMapGizmo([0, 0], T0)!;
  const st = MAP_GIZMO_STYLE;
  it('a. 矢印は両向きで、線から 6 px まで', () => {
    expect(pickMapGizmo(l, 100 + 30, 100)).toBe('x');
    expect(pickMapGizmo(l, 100 - 50, 100 + 5)).toBe('x');
    expect(pickMapGizmo(l, 100, 100 - 30)).toBe('y');
    expect(pickMapGizmo(l, 100 + 5, 100 + 50)).toBe('y');
    expect(pickMapGizmo(l, 100 + 30, 100 + st.hitPx + 0.5)).toBeNull();
  });
  it('b. 円弧は第一象限(右上)だけ。他の象限の同じ半径は外れ', () => {
    const r = st.arcPx;
    const c = Math.SQRT1_2 * r;
    expect(pickMapGizmo(l, 100 + c, 100 - c)).toBe('rz');
    expect(pickMapGizmo(l, 100 + c + 4, 100 - c - 4)).toBe('rz');
    expect(pickMapGizmo(l, 100 - c, 100 + c)).toBeNull();
    expect(pickMapGizmo(l, 100 - c, 100 - c)).toBeNull();
  });
  it('c. 原点の 9 px の中・矢印の先 + 6 px より外は null、重なりは近い方', () => {
    expect(pickMapGizmo(l, 100 + 5, 100)).toBeNull();
    expect(pickMapGizmo(l, 100 + st.armPx + st.hitPx + 1, 100)).toBeNull();
    // 円弧の端(+X の上)は X の線の上なので X。
    expect(pickMapGizmo(l, 100 + st.arcPx, 100)).toBe('x');
    expect(pickMapGizmo(l, 100 + st.arcPx, 100 - 4)).toBe('rz');
  });
  it('d. 90° 回した地図では画面の上が +X、左が +Y で、円弧は左上', () => {
    const l90 = layoutMapGizmo([0, 0], T90)!;
    expect(pickMapGizmo(l90, 100, 100 - 30)).toBe('x');
    expect(pickMapGizmo(l90, 100 - 30, 100)).toBe('y');
    const c = Math.SQRT1_2 * st.arcPx;
    expect(pickMapGizmo(l90, 100 - c, 100 - c)).toBe('rz');
    expect(pickMapGizmo(l90, 100 + c, 100 - c)).toBeNull();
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

describe('UT-9153 ギズモは円弧 → Y → X の順に赤・緑・青で描き、載せているハンドルを白へ寄せる', () => {
  it('a. lighten は白へ比で寄せる', () => {
    expect(lighten('#ff0000', 0)).toBe('#ff0000');
    expect(lighten('#ff0000', 1)).toBe('#ffffff');
    expect(lighten('#0000ff', 0.45)).toBe('#7373ff');
  });
  it('b. 円弧は第一象限の 90°(回転 0 は 0 から −π/2 へ反時計回り)で半径 38 px、矢じりは両向き', () => {
    const { ctx, calls } = fakeCtx();
    drawMapGizmo(ctx, layoutMapGizmo([0, 0], T0)!, null);
    const arcs = calls.filter((c) => c.op === 'arc');
    expect(arcs).toHaveLength(2);
    expect(arcs[0]!.args[2]).toBe(MAP_GIZMO_STYLE.arcPx);
    expect(arcs[0]!.args[3]).toBeCloseTo(0, 9);
    expect(arcs[0]!.args[4]).toBeCloseTo(-Math.PI / 2, 9);
    expect(arcs[0]!.args[5]).toBe(true);
    const strokes = calls.filter((c) => c.op === 'stroke').map((c) => c.stroke);
    const fills = calls.filter((c) => c.op === 'fill').map((c) => c.fill);
    // 矢じりは円弧 1・Y 2・X 2 の順。
    expect(fills).toEqual(['#0000ff', '#00ff00', '#00ff00', '#ff0000', '#ff0000']);
    expect(strokes.filter((s) => s === '#ff0000')).toHaveLength(1);
    expect(strokes.indexOf('#0000ff')).toBeLessThan(strokes.indexOf('#00ff00'));
    expect(strokes.indexOf('#00ff00')).toBeLessThan(strokes.indexOf('#ff0000'));
  });
  it('c. active のハンドルだけ明るい色', () => {
    const { ctx, calls } = fakeCtx();
    drawMapGizmo(ctx, layoutMapGizmo([0, 0], T0)!, 'y');
    const fills = calls.filter((c) => c.op === 'fill').map((c) => c.fill);
    expect(fills).toEqual(['#0000ff', lighten('#00ff00', 0.45), lighten('#00ff00', 0.45), '#ff0000', '#ff0000']);
  });
});

describe('UT-9154 ドラッグの量は X・Y がその軸の成分、円弧が原点から見た角の差((−π, π])', () => {
  it('a. 移動', () => {
    expect(mapGizmoDelta('x', [0, 0], [1, 1], [3, 5])).toEqual({ kind: 'translate', dx: 2, dy: 0 });
    expect(mapGizmoDelta('y', [0, 0], [1, 1], [3, 5])).toEqual({ kind: 'translate', dx: 0, dy: 4 });
  });
  it('b. 回転と折り返し・原点に重なる位置は 0', () => {
    const r = mapGizmoDelta('rz', [0, 0], [1, 0], [0, 1]);
    expect(r.kind === 'rotate' && r.rad).toBeCloseTo(Math.PI / 2, 12);
    const w = mapGizmoDelta('rz', [0, 0], [-1, 0.01], [-1, -0.01]);
    expect(w.kind === 'rotate' && w.rad).toBeCloseTo(0.02, 3);
    expect(mapGizmoDelta('rz', [0, 0], [0, 0], [1, 1])).toEqual({ kind: 'rotate', rad: 0 });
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

describe('UT-9157 ギズモのドラッグは 3 px を超えてから形を変え、移動は押した位置から、回転は角を積み、上限の外へ動かさない', () => {
  const m = meas('a', 'distanceHorizontal', [[0, 0, 2], [2, 0, 2]]);
  it('a. 3 px までは変えず、X は x だけ', () => {
    const d = beginMapGizmoDrag('x', m, [1.5, 0], [160, 100]);
    expect(d.origin).toEqual([1, 0]);
    expect(moveMapGizmoDrag(d, [1.55, 0.5], [162, 100], 3)).toBeNull();
    expect(d.moved).toBe(false);
    const n = moveMapGizmoDrag(d, [2.5, 0.5], [200, 80], 3)!;
    expect(n.points).toEqual([[1, 0, 2], [3, 0, 2]]);
    expect(d.current).toBe(n);
    expect(d.moved).toBe(true);
  });
  it('b. Y は y だけ', () => {
    const d = beginMapGizmoDrag('y', m, [1, 0.5], [140, 80]);
    expect(moveMapGizmoDrag(d, [3, 1.5], [220, 40], 3)!.points).toEqual([[0, 1, 2], [2, 1, 2]]);
  });
  it('c. 回転は重心のまわりに積み、半周を超えても飛ばない。高さは変えない', () => {
    const d = beginMapGizmoDrag('rz', m, [2, 0], [180, 100]);
    let last: Measurement | null = null;
    for (let deg = 10; deg <= 270; deg += 10) {
      const r = (deg * Math.PI) / 180;
      last = moveMapGizmoDrag(d, [1 + Math.cos(r), Math.sin(r)], [180, 100 - deg], 3) ?? last;
    }
    expect(d.rad).toBeCloseTo((3 * Math.PI) / 2, 9);
    close(last!.points[0]!, [1, 1, 2]);
    close(last!.points[1]!, [1, -1, 2]);
  });
  it('d. 上限を超える移動は写しを変えない', () => {
    const d = beginMapGizmoDrag('x', m, [1, 0], [140, 100]);
    expect(moveMapGizmoDrag(d, [1e9, 0], [400, 100], 3)).toBeNull();
    expect(d.current).toBe(m);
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
