// draw-session.ts(詳細設計 §69.4、機能設計 §69.3)。描画の状態の遷移・拒む理由・計測値・下書き・取っ手を純関数で試す。
import { describe, expect, it } from 'vitest';
import { DRAW_LIMITS, horizontalFrame, type Point2 } from '../../../../src/renderer/view/model3d/draw-geometry.ts';
import {
  addPoint,
  beginPolygon,
  beginRect,
  clearDraw,
  clickRect,
  closePolygon,
  discardPlacing,
  draftFigure,
  drawMeasures,
  drawPhase,
  insertVertex,
  moveCorner,
  moveRect,
  moveVertex,
  pickDrawHandle,
  placeDrawHandles,
  popPoint,
  releaseRect,
  removeVertex,
  selectVertex,
  setHeight,
  setOrientation,
  startDraw,
  startEdit,
  type DrawHandle,
  type DrawState,
} from '../../../../src/renderer/view/model3d/draw-session.ts';

const F = horizontalFrame([0, 0, 0]);
const FAR = 100;

/** 多角形の頂点を順に置く。 */
function polygon(points: readonly Point2[]): DrawState {
  let s = beginPolygon(startDraw('polygon'), F, points[0]!);
  for (const p of points.slice(1)) s = addPoint(s, p, FAR).state;
  return s;
}
const SQUARE: Point2[] = [[0, 0], [2, 0], [2, 2], [0, 2]];

describe('UT-7620 始め方・段階・向き(頂点 0 個のときだけ替わり、高さを既定へ)・高さの範囲', () => {
  it('値', () => {
    const s = startDraw('polygon');
    expect(drawPhase(s)).toBe('empty');
    expect(s).toMatchObject({ orientation: 'horizontal', height: 1, closed: false, editId: null, scale: { x: 1, y: 1, z: 1 } });
    const v = setOrientation(s, 'vertical');
    expect(v).toMatchObject({ orientation: 'vertical', height: 0.2 });
    const placing = beginPolygon(v, F, [0, 0]);
    expect(drawPhase(placing)).toBe('placing');
    expect(setOrientation(placing, 'horizontal')).toBe(placing);
    expect(setHeight(s, 2.0004)?.height).toBe(2);
    expect(setHeight(s, 0)).toBeNull();
    expect(setHeight(s, 101)).toBeNull();
  });
});

describe('UT-7621 多角形: 足す・同じ点は足さない・上限 64・交わる位置を拒む・3 個以上で最初の頂点から 10 px 以内か closePolygon で閉じる・Backspace', () => {
  it('足して閉じる', () => {
    let s = polygon(SQUARE);
    expect(s.points).toHaveLength(4);
    expect(addPoint(s, [0, 2], FAR).state).toBe(s);
    const closed = addPoint(s, [0.01, 0.01], 10);
    expect(closed.reject).toBeNull();
    expect(closed.state.closed).toBe(true);
    expect(drawPhase(closed.state)).toBe('ready');
    s = polygon([[0, 0], [1, 0]]);
    expect(closePolygon(s).state).toBe(s);
  });
  it('拒む', () => {
    const s = polygon([[0, 0], [2, 0], [2, 2]]);
    const crossing = addPoint(s, [1, -1], FAR);
    expect(crossing.reject).toBe('selfIntersect');
    expect(crossing.state).toBe(s);
    const bow = polygon([[0, 0], [2, 2], [2, 0], [0, 2]]);
    expect(bow.points).toHaveLength(3);
    const zig = polygon([[0, 0], [2, 2], [2, 0]]);
    const crossOnClose = polygon([[0, 0], [2, 0], [0, 1], [2, 1]]);
    expect(crossOnClose.points).toHaveLength(4);
    expect(closePolygon(crossOnClose).reject).toBe('selfIntersect');
    expect(zig.points).toHaveLength(3);
    const many: Point2[] = Array.from({ length: DRAW_LIMITS.maxPoints }, (_, i) => [Math.cos((2 * Math.PI * i) / 70) * 10, Math.sin((2 * Math.PI * i) / 70) * 10]);
    const full = polygon(many);
    expect(full.points).toHaveLength(64);
    expect(addPoint(full, [0, -20], FAR).reject).toBe('limit');
  });
  it('Backspace と Escape', () => {
    const s = polygon([[0, 0], [1, 0]]);
    expect(popPoint(s).points).toEqual([[0, 0]]);
    const one = popPoint(popPoint(s));
    expect(drawPhase(one)).toBe('empty');
    expect(one.frame).toBeNull();
    expect(drawPhase(discardPlacing(s))).toBe('empty');
    const closed = closePolygon(polygon(SQUARE)).state;
    expect(discardPlacing(closed)).toBe(closed);
    expect(popPoint(closed)).toBe(closed);
  });
});

describe('UT-7622 矩形: クリック・小さすぎる・面と交わらない離し方は 1 つ目の角で待ち、2 回目のクリックで置く(小さすぎれば tooSmall、面と交わらなければ noPlane)', () => {
  it('ドラッグで置く', () => {
    let s = beginRect(startDraw('rect'), F, [0, 0]);
    s = moveRect(s, [1, 0.5]);
    expect(s.rect?.current).toEqual([1, 0.5]);
    const placed = releaseRect(s, [1, 0.5], false);
    expect(placed.closed).toBe(true);
    expect(placed.points).toEqual([[0, 0], [1, 0], [1, 0.5], [0, 0.5]]);
  });
  it('待って 2 回目で置く', () => {
    const s = beginRect(startDraw('rect'), F, [0, 0]);
    for (const [p, click] of [[[1, 1], true], [[0.01, 1], false], [null, false]] as const) {
      const armed = releaseRect(s, p, click);
      expect(armed.closed).toBe(false);
      expect(armed.rect?.pressed).toBe(false);
    }
    const armed = releaseRect(s, [1, 1], true);
    expect(clickRect(armed, [0.02, 2]).reject).toBe('tooSmall');
    expect(clickRect(armed, null).reject).toBe('noPlane');
    const done = clickRect(armed, [-1, -2]);
    expect(done.reject).toBeNull();
    expect(done.state.points).toEqual([[-1, -2], [0, -2], [0, 0], [-1, 0]]);
  });
});

describe('UT-7623 形を直す: 頂点を動かす・中点から足す(上限)・矩形の角は向かいを固定し辺 0.05 m で止める・頂点を消す(3 個未満にしない・交われば拒む)', () => {
  const closed = closePolygon(polygon(SQUARE)).state;
  it('頂点と中点', () => {
    const moved = moveVertex(closed, 2, [3, 3]);
    expect(moved.points[2]).toEqual([3, 3]);
    expect(moved.selected).toBe(2);
    const ins = insertVertex(closed, 1, [3, 1]);
    expect(ins.state.points).toEqual([[0, 0], [2, 0], [3, 1], [2, 2], [0, 2]]);
    expect(ins.state.selected).toBe(2);
    const many: Point2[] = Array.from({ length: 64 }, (_, i) => [Math.cos((2 * Math.PI * i) / 64), Math.sin((2 * Math.PI * i) / 64)]);
    expect(insertVertex({ ...closed, points: many }, 0, [2, 0]).reject).toBe('limit');
  });
  it('矩形の角', () => {
    const rect = releaseRect(moveRect(beginRect(startDraw('rect'), F, [0, 0]), [2, 1]), [2, 1], false);
    expect(moveCorner(rect, [0, 0], [3, 2]).points).toEqual([[0, 0], [3, 0], [3, 2], [0, 2]]);
    expect(moveCorner(rect, [0, 0], [0.01, -0.01]).points).toEqual([[0, -0.05], [0.05, -0.05], [0.05, 0], [0, 0]]);
    expect(moveCorner(closed, [0, 0], [1, 1])).toBe(closed);
  });
  it('頂点を消す', () => {
    const tri = closePolygon(polygon([[0, 0], [2, 0], [0, 2]])).state;
    expect(removeVertex(tri, 0).reject).toBe('minVertices');
    const r = removeVertex(closed, 1);
    expect(r.state.points).toEqual([[0, 0], [2, 2], [0, 2]]);
    const arrow = { ...closed, points: [[0, 0], [4, 0], [4, 4], [2, 1], [0, 4]] as Point2[] };
    expect(removeVertex(arrow, 3).reject).toBeNull();
    const hook = { ...closed, points: [[0, 0], [4, 0], [4, 4], [3, 4], [3, 1], [1, 1], [1, 4], [0, 4]] as Point2[] };
    expect(removeVertex(hook, 1).reject).toBe('selfIntersect');
    expect(selectVertex(closed, 1).selected).toBe(1);
  });
});

describe('UT-7624 編集で始めると局所の値にスケールを掛けた形が決まった状態になり、描き直すと編集の ID とスケールを保って頂点 0 個に戻る', () => {
  it('値', () => {
    const s = startEdit('rec-1', { shape: 'rect', orientation: 'vertical', points: [[-1, -1], [1, -1], [1, 1], [-1, 1]], height: 0.5 }, F, { x: 2, y: 3, z: 4 });
    expect(s).toMatchObject({ shape: 'rect', orientation: 'vertical', closed: true, height: 2, editId: 'rec-1', scale: { x: 2, y: 3, z: 4 } });
    expect(s.points).toEqual([[-2, -3], [2, -3], [2, 3], [-2, 3]]);
    const c = clearDraw(s);
    expect(drawPhase(c)).toBe('empty');
    expect(c).toMatchObject({ editId: 'rec-1', shape: 'rect', orientation: 'vertical', frame: null, scale: { x: 2, y: 3, z: 4 } });
  });
});

describe('UT-7625 計測値(決まる前は全長、決まった後は全周・面積・体積)と下書き(実線・破線・閉じられる・赤)', () => {
  it('計測値', () => {
    expect(drawMeasures(polygon([[0, 0], [3, 0], [3, 4]])).length).toBeCloseTo(7);
    const closed = closePolygon(polygon(SQUARE)).state;
    expect(drawMeasures(closed)).toMatchObject({ perimeter: 8, area: 4, volume: 4 });
    expect(drawMeasures(moveRect(beginRect(startDraw('rect'), F, [0, 0]), [1, 2])).length).toBeCloseTo(6);
  });
  it('下書き', () => {
    const s = polygon([[0, 0], [2, 0], [2, 2]]);
    const fig = draftFigure(s, [0, 3], FAR);
    expect(fig.solid).toHaveLength(2);
    expect(fig.dashed).toEqual([[[2, 2], [0, 3]], [[0, 3], [0, 0]]]);
    expect(fig.closable).toBeNull();
    expect(fig.invalid).toBe(false);
    expect(draftFigure(s, [1, -1], FAR).invalid).toBe(true);
    expect(draftFigure(s, [0, 0], 5).closable).toEqual([0, 0]);
    expect(draftFigure(s, null, FAR).dashed).toEqual([]);
    expect(draftFigure(beginRect(startDraw('rect'), F, [0, 0]), null, FAR).dashed).toHaveLength(4);
    expect(draftFigure(closePolygon(polygon(SQUARE)).state, [5, 5], FAR).dashed).toEqual([]);
  });
});

describe('UT-7626 取っ手: 多角形は頂点・中点・高さ、矩形は角・高さで、写せない点は置かない。当たりは 12 px 以内で高さ → 頂点・角 → 中点の順', () => {
  const project = (p: readonly number[]): { x: number; y: number; depth: number } | null => (p[0]! < -50 ? null : { x: p[0]! * 100, y: p[1]! * 100 + p[2]! * 1000, depth: 5 });
  it('置き場', () => {
    const closed = closePolygon(polygon(SQUARE)).state;
    const hs = placeDrawHandles(closed, project);
    expect(hs.filter((h) => h.kind === 'vertex')).toHaveLength(4);
    expect(hs.filter((h) => h.kind === 'mid')).toHaveLength(4);
    const height = hs.find((h) => h.kind === 'height')!;
    expect(height.at).toEqual([1, 1, 1]);
    const rect = releaseRect(moveRect(beginRect(startDraw('rect'), F, [0, 0]), [1, 1]), [1, 1], false);
    expect(placeDrawHandles(rect, project).map((h) => h.kind)).toEqual(['corner', 'corner', 'corner', 'corner', 'height']);
    expect(placeDrawHandles(polygon(SQUARE), project)).toEqual([]);
    expect(placeDrawHandles({ ...closed, points: [[-100, 0], [2, 0], [2, 2]] }, project).some((h) => h.index === 0 && h.kind === 'vertex')).toBe(false);
  });
  it('当たり', () => {
    const h = (kind: DrawHandle['kind'], x: number, index = 0): DrawHandle => ({ kind, index, at: [0, 0, 0], x, y: 0, depth: 1 });
    expect(pickDrawHandle([h('mid', 0), h('vertex', 5), h('height', 11)], 0, 0)?.kind).toBe('height');
    expect(pickDrawHandle([h('mid', 0), h('vertex', 5)], 0, 0)?.kind).toBe('vertex');
    expect(pickDrawHandle([h('vertex', 8, 1), h('vertex', 3, 2)], 0, 0)?.index).toBe(2);
    expect(pickDrawHandle([h('vertex', 13)], 0, 0)).toBeNull();
  });
});
