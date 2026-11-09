// hide-volume-session.ts(詳細設計 §62.15〜§62.17。単体試験仕様 test-unit/hide-volume-2.yml の UT-7200〜UT-7208・UT-7210〜UT-7218・UT-7220〜UT-7223)。純関数を値で確かめる。
import { describe, expect, it } from 'vitest';
import { hideRectFrame, hideRectVertices, isHideRect, parseHideVolume, type HideVertex, type HideVolume } from '../../../src/shared/hide-volume.ts';
import { DEFAULT_RELOCATION } from '../../../src/renderer/app/model3d/model3d-ui.ts';
import {
  HIDE_SESSION,
  closestZOnVertical,
  defaultHideRect,
  dragCorner,
  hideLocalBox,
  hideMarkerPoints,
  hidePivotPlate,
  hideProxyPose,
  hideSessionGuideKey,
  hideShapeIssue,
  insertVertex,
  metersPerPx,
  nameIssue,
  nudgeMove,
  nudgeRotate,
  placeRect,
  rayToFloor,
  removeVertex,
  saveBlock,
  selectVertex,
  setMode,
  setMoveStep,
  setName,
  setRelocation,
  setRotateStep,
  setSpace,
  shapeCenter,
  shapeFromProxy,
  shapeSavable,
  shortcutBlock,
  spaceShown,
  startCreateSession,
  startEditSession,
  toPolygon,
  toSavedVolume,
  topFromDrag,
  translateHideShape,
  rotateHideShape,
  tryMoveVertex,
  rejectWith,
  hideRelocationAxes,
  withShape,
  type HideSession,
  type HideSessionShape,
} from '../../../src/renderer/view/hide-volume-session.ts';

const close = (a: readonly HideVertex[], b: readonly HideVertex[], d = 9): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((p, i) => {
    expect(p[0]).toBeCloseTo(b[i]![0], d);
    expect(p[1]).toBeCloseTo(b[i]![1], d);
  });
};
const rect = (cx = 0, cy = 0): HideSessionShape => defaultHideRect([cx, cy, 0]);
const poly = (vertices: HideVertex[], bottom = 0, top = 1): HideSessionShape => ({ kind: 'polygon', vertices, bottom, top });
const SQUARE: HideVertex[] = [
  [0, 0],
  [2, 0],
  [2, 2],
  [0, 2],
];
const placed = (shape: HideSessionShape, extra: Partial<HideSession> = {}): HideSession => ({ ...startCreateSession('N', null), shape, ...extra });
/** 中心 (cx, cy)・幅 w・奥行 d・角 deg の矩形を回して作る。 */
const rotatedRect = (deg: number, w = 2, d = 1, cx = 5, cy = 7): HideSessionShape => ({ kind: 'rect', vertices: hideRectVertices([cx, cy], w, d, deg), bottom: 0, top: 1 });
/** 矩形 R0(中心 (0, 0)・幅 2・奥行 2・角 0・底面 0・上面 1)と L 字 L(重心 (1.5, 1))。 */
const R0 = (): HideSessionShape => ({ kind: 'rect', vertices: hideRectVertices([0, 0], 2, 2, 0), bottom: 0, top: 1 });
const L: HideVertex[] = [
  [0, 0],
  [4, 0],
  [4, 1],
  [1, 1],
  [1, 3],
  [0, 3],
];
const Q: HideVertex[] = [
  [0, 0],
  [4, 0],
  [4, 4],
  [0, 4],
];
/** 面積 0.005 の三角形と、2 頂点が 0.005 m 離れた 4 頂点。 */
const TINY: HideVertex[] = [
  [0, 0],
  [0.1, 0],
  [0, 0.1],
];
const CLOSE: HideVertex[] = [
  [0, 0],
  [2, 0],
  [2.005, 0],
  [0, 2],
];
const ring = (n: number, r = 10): HideVertex[] => Array.from({ length: n }, (_, i) => [Math.cos((i / n) * 2 * Math.PI) * r, Math.sin((i / n) * 2 * Math.PI) * r] as const);
const vol = (over: Partial<HideVolume> = {}): HideVolume => ({ id: 'v', name: 'V', shape: 'polygon', vertices: SQUARE, bottom: 1, top: 3, enabled: false, ...over });

describe('UT-7200 HIDE_SESSION と placeRect', () => {
  it('a. 定数は mmview2 と同じ値', () => {
    expect(HIDE_SESSION).toMatchObject({ rectSide: 2, rectHeight: 1, minRectSide: 0.05, minHeight: 0.01, minArea: 0.01, coordStep: 0.001, angleStep: 0.1, moveStepMm: 10, rotateStepDeg: 15, pickMaxM: 1000, maxVertices: 64, minVertices: 3 });
  });
  it('b〜d. 置く前のときだけ点を丸めずに中心にして 2 m × 2 m・高さ 1 m を (−,−) の隅から反時計回りで置く', () => {
    const s = startCreateSession('スペースクリア 1', null);
    const p = placeRect(s, [10, 20, 3]);
    expect(p.shape!.kind).toBe('rect');
    close(p.shape!.vertices, [
      [9, 19],
      [11, 19],
      [11, 21],
      [9, 21],
    ]);
    expect([p.shape!.bottom, p.shape!.top]).toEqual([3, 4]);
    expect(isHideRect(p.shape!.vertices)).toBe(true);
    expect(p).toMatchObject({ mode: 'shape', selected: null, notice: null });
    expect(placeRect(p, [0, 0, 0])).toBe(p);
    const d = placeRect(s, [10.0004, 20.0006, 3.0004]);
    close([d.shape!.vertices[0]!], [[9.0004, 19.0006]]);
    expect(d.shape!.bottom).toBeCloseTo(3.0004, 9);
    expect(d.shape!.top).toBeCloseTo(4.0004, 9);
  });
});
describe('UT-7201 startCreateSession・startEditSession', () => {
  it('a〜c', () => {
    const a = startCreateSession('スペースクリア 3', null);
    expect(a).toMatchObject({ kind: 'create', targetId: null, shape: null, mode: 'shape', space: 'object', name: 'スペースクリア 3', selected: null, notice: null, moveStepMm: 10, rotateStepDeg: 15, before: null });
    expect(a.relocation).toBe(DEFAULT_RELOCATION);
    const b = startCreateSession('N', [0, 0, 0]);
    expect(b.shape!.kind).toBe('rect');
    const v = vol();
    const c = startEditSession(v);
    expect(c).toMatchObject({ kind: 'edit', targetId: 'v', name: 'V', mode: 'shape', before: v });
    expect(c.shape).toEqual({ kind: 'polygon', vertices: SQUARE, bottom: 1, top: 3 });
  });
});

describe('UT-7202 setMode・setSpace・setName・setMoveStep・setRotateStep・setRelocation', () => {
  it('a〜e', () => {
    const before = startCreateSession('N', null);
    expect(setMode(before, 'move')).toBe(before);
    const s = { ...placed(poly(SQUARE)), selected: 2, notice: 'intersect' as const };
    const m = setMode(s, 'move');
    expect(m.mode).toBe('move');
    expect(m.selected).toBe(2);
    expect(m.notice).toBeNull();
    expect(setMode(m, 'move')).toBe(m);
    expect(setSpace(s, 'site').space).toBe('site');
    expect(setSpace(s, 'site').notice).toBeNull();
    expect(setName(s, ' x ').name).toBe(' x ');
    expect(setMoveStep(s, 100).moveStepMm).toBe(100);
    expect(setMoveStep(s, 0)).toBe(s);
    expect(setMoveStep(s, Number.NaN)).toBe(s);
    expect(setRotateStep(s, 1).rotateStepDeg).toBe(1);
    expect(setRotateStep(s, -1)).toBe(s);
    const r = setRelocation(s, { limit: 'horizontal' });
    expect(r.relocation).toEqual({ ...DEFAULT_RELOCATION, limit: 'horizontal' });
    expect(setRelocation(r, { toggle: 'align' }).relocation.alignToFace).toBe(true);
    expect(setRelocation(r, { pivot: 'pos-x' }).relocation.pivot).toBe('pos-x');
    // 「水平にする」は受けない(いつも水平)
    expect(setRelocation(r, { toggle: 'level' })).toBe(r);
  });
});

describe('UT-7203 shortcutBlock・spaceShown', () => {
  it('a〜c', () => {
    expect(shortcutBlock(startCreateSession('N', null))).toBe('notPlaced');
    const r = placed(rect());
    expect(shortcutBlock(r)).toBeNull();
    expect(spaceShown(startCreateSession('N', null))).toBe(false);
    expect(spaceShown(setMode(r, 'move'))).toBe(true);
    expect(spaceShown(setMode(r, 'rotate'))).toBe(true);
    expect(spaceShown(r)).toBe(false);
    expect(spaceShown(setMode(r, 'relocate'))).toBe(false);
    const p = setMode(placed(poly(SQUARE), { space: 'object' }), 'move');
    expect(spaceShown(p)).toBe(false);
    expect(p.space).toBe('object');
  });
});

describe('UT-7204 saveBlock・nameIssue', () => {
  it('a〜f', () => {
    expect(saveBlock(startCreateSession('', null))).toBe('notPlaced');
    expect(saveBlock(placed(poly([[0, 0], [0.05, 0], [0.05, 0.05]]), { name: '' }))).toBe('invalidShape');
    expect(saveBlock(placed({ ...rect(), top: 0.005 }, { name: '' }))).toBe('invalidShape');
    expect(saveBlock(placed(rect(), { name: '  ' }))).toBe('nameEmpty');
    expect(saveBlock(placed(rect(), { name: '字'.repeat(101) }))).toBe('nameTooLong');
    expect(saveBlock(placed(rect(), { name: '𠮷'.repeat(100) }))).toBeNull();
    expect(nameIssue('')).toBe('nameEmpty');
    expect(nameIssue('a'.repeat(101))).toBe('nameTooLong');
    expect(nameIssue(' a ')).toBeNull();
    // 面積 0.01 ㎡ちょうど・高さ 0.01 m ちょうどは保存できる
    expect(shapeSavable(poly([[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1]], 0, 0.01))).toBe(true);
  });
});

describe('UT-7205 toSavedVolume', () => {
  it('a〜c', () => {
    expect(toSavedVolume(startCreateSession('N', null), 'id', true)).toBeNull();
    expect(toSavedVolume(placed(rect(), { name: ' ' }), 'id', true)).toBeNull();
    const v = toSavedVolume(placed(rect(3, 4), { name: '  名前 ' }), 'id1', false)!;
    expect(v).toMatchObject({ id: 'id1', name: '名前', shape: 'rect', enabled: false, bottom: 0, top: 1 });
    expect(parseHideVolume(v)).toEqual(v);
  });
});

describe('UT-7206 hideSessionGuideKey', () => {
  it('a〜c. 置く前は beforePlace、置いた後はモードと形の種類によらず placed', () => {
    const k = (s: HideSession): string => hideSessionGuideKey(s);
    expect(k(startCreateSession('N', null))).toBe('hideVolume.editor.guide.beforePlace');
    const r = placed(rect());
    for (const mode of ['move', 'rotate', 'relocate', 'shape', 'attributes'] as const) expect(k(setMode(r, mode))).toBe('hideVolume.editor.guide.placed');
    const p = placed(poly(SQUARE));
    for (const mode of ['shape', 'attributes'] as const) expect(k(setMode(p, mode))).toBe('hideVolume.editor.guide.placed');
  });
});
describe('UT-7207 toPolygon', () => {
  it('矩形で形状編集のときだけ頂点を変えずに多角形にする', () => {
    const r = placed(rect());
    const p = toPolygon(r);
    expect(p.shape!.kind).toBe('polygon');
    expect(p.shape!.vertices).toBe(r.shape!.vertices);
    expect(toPolygon(setMode(r, 'move')).shape!.kind).toBe('rect');
    expect(toPolygon(p)).toBe(p);
    const b = startCreateSession('N', null);
    expect(toPolygon(b)).toBe(b);
  });
});

describe('UT-7208 遷移の分岐', () => {
  it('a〜e. withShape・知らせの消し方・置く前の値の遷移・二度目の toPolygon・rejectWith', () => {
    const s = placed(R0());
    const S = poly(SQUARE);
    // a
    const a = withShape(s, S);
    expect(a.shape).toBe(S);
    expect(a.notice).toBeNull();
    // b. 知らせを置き、次に受け付けた遷移(同じモードの setMode)で消す
    const b = withShape(s, S, 'intersect');
    expect(b.notice).toBe('intersect');
    expect(setMode(b, 'shape').notice).toBeNull();
    // c
    const before = startCreateSession('N', null);
    const c = setSpace(setName(before, 'B'), 'site');
    expect(c).toMatchObject({ name: 'B', space: 'site', shape: null });
    // d
    const once = toPolygon(s);
    expect(toPolygon(once)).toBe(once);
    // e
    const e = rejectWith(s, 'vertexLimit');
    expect(e.shape).toBe(s.shape);
    expect(e.notice).toBe('vertexLimit');
    // 選んだ頂点の扱い(既存の分岐)
    const sel = placed(poly(SQUARE), { selected: 3 });
    expect(withShape(sel, poly(SQUARE), 'intersect').selected).toBe(3);
    expect(withShape(sel, poly(SQUARE.slice(0, 3))).selected).toBeNull();
    expect(withShape(sel, rect()).selected).toBeNull();
    expect(selectVertex(sel, 1).selected).toBe(1);
    expect(selectVertex(sel, 9).selected).toBeNull();
    expect(selectVertex(sel, null).selected).toBeNull();
    expect(selectVertex(sel, 1.5).selected).toBeNull();
    const r = placed(rect());
    expect(selectVertex(r, 0)).toBe(r);
    expect(selectVertex(before, 0)).toBe(before);
    expect(hideMarkerPoints(before)).toEqual([]);
    expect(nudgeMove(before, 'x', 1)).toBe(before);
    expect(nudgeRotate(before, 1)).toBe(before);
  });
});
describe('UT-7210 dragCorner は対角を固定して辺を求め、辺を丸めず、回した矩形でも角の番号が同じ隅を指す', () => {
  it('a〜c', () => {
    const a = dragCorner(R0(), 2, [2, 3]);
    close(a.vertices, [
      [-1, -1],
      [2, -1],
      [2, 3],
      [-1, 3],
    ]);
    expect(isHideRect(a.vertices)).toBe(true);
    // b. 丸めない
    expect(dragCorner(R0(), 2, [2.0004, 3]).vertices[2]![0]).toBeCloseTo(2.0004, 9);
    expect(dragCorner(R0(), 2, [2.0006, 3]).vertices[2]![0]).toBeCloseTo(2.0006, 9);
    // c. 角 90° の矩形の角 1 を [2, 3] へ
    const r90: HideSessionShape = { kind: 'rect', vertices: hideRectVertices([0, 0], 2, 2, 90), bottom: 0, top: 1 };
    close(r90.vertices, [
      [1, -1],
      [1, 1],
      [-1, 1],
      [-1, -1],
    ]);
    const c = dragCorner(r90, 1, [2, 3]);
    close(c.vertices, [
      [2, -1],
      [2, 3],
      [-1, 3],
      [-1, -1],
    ]);
    const f = hideRectFrame(c.vertices)!;
    expect(f.width).toBeCloseTo(4, 9);
    expect(f.depth).toBeCloseTo(3, 9);
    expect(f.deg).toBeCloseTo(90, 9);
  });
});
describe('UT-7211 dragCorner は辺を 0.05 m で止め、反対の側へ越えても裏返さない', () => {
  it('a〜b', () => {
    const r = rect();
    const a = dragCorner(r, 2, [-1.01, -1.01]);
    close(a.vertices, [
      [-1, -1],
      [-0.95, -1],
      [-0.95, -0.95],
      [-1, -0.95],
    ]);
    const b = dragCorner(r, 2, [-5, -5]);
    close(b.vertices, a.vertices);
    // 矩形でない形・範囲の外の角は形のまま
    const p = poly(SQUARE);
    expect(dragCorner(p, 0, [9, 9])).toBe(p);
    expect(dragCorner(r, 4, [9, 9])).toBe(r);
  });
});

describe('UT-7212 tryMoveVertex・insertVertex', () => {
  it('a〜f', () => {
    const q = poly(Q);
    // a. 丸めない
    const a = tryMoveVertex(q, 1, [5.0004, 0.0006]);
    if (typeof a === 'string') throw new Error(a);
    expect(a.vertices).toEqual([[0, 0], [5.0004, 0.0006], [4, 4], [0, 4]]);
    expect(tryMoveVertex(q, 9, [0, 0])).toBe(q);
    // b
    expect(tryMoveVertex(q, 1, [-1, 2])).toBe('intersect');
    // c
    const c = insertVertex(q, 1, [5.0004, 2]);
    if (typeof c === 'string') throw new Error(c);
    expect(c.index).toBe(2);
    expect(c.shape.vertices).toEqual([[0, 0], [4, 0], [5.0004, 2], [4, 4], [0, 4]]);
    // d
    const d = insertVertex(q, 3, [-1, 2]);
    if (typeof d === 'string') throw new Error(d);
    expect(d.index).toBe(4);
    expect(d.shape.vertices[4]).toEqual([-1, 2]);
    // e. 63 頂点は足せ、64 頂点は上限
    const r63 = ring(63);
    const m = [(r63[0]![0] + r63[1]![0]) / 2 * 1.01, (r63[0]![1] + r63[1]![1]) / 2 * 1.01] as const;
    const e = insertVertex(poly(r63), 0, m);
    if (typeof e === 'string') throw new Error(e);
    expect(e.shape.vertices).toHaveLength(64);
    expect(insertVertex(poly(ring(64)), 0, [0, 0])).toBe('vertexLimit');
    // f
    expect(insertVertex(q, 0, [2, 8])).toBe('intersect');
  });
});
describe('UT-7213 removeVertex', () => {
  it('a〜d', () => {
    expect(removeVertex(poly(SQUARE.slice(0, 3)), 0)).toBe('minVertices');
    // 消すと自己交差する形: 切り欠きのある 5 頂点から (4, 0) を消す
    const bow = poly([
      [0, 0],
      [4, 0],
      [4, 4],
      [2, 1],
      [0, 4],
    ]);
    expect(hideShapeIssue(bow.vertices)).toBeNull();
    const removed = removeVertex(bow, 1);
    expect(removed).toBe('intersect');
    const ok = removeVertex(poly(SQUARE), 2);
    if (typeof ok === 'string') throw new Error(ok);
    expect(ok.shape.vertices).toEqual([SQUARE[0], SQUARE[1], SQUARE[3]]);
    expect(ok.selected).toBe(1);
    const first = removeVertex(poly(SQUARE), 0);
    if (typeof first === 'string') throw new Error(first);
    expect(first.selected).toBe(0);
  });
});

describe('UT-7214 hideShapeIssue', () => {
  it('a〜f', () => {
    expect(hideShapeIssue(Q)).toBeNull();
    expect(hideShapeIssue([[0, 0], [2, 2], [2, 0], [0, 2]])).toBe('intersect');
    // c. 近すぎる頂点も intersect にまとめる
    expect(hideShapeIssue(CLOSE)).toBe('intersect');
    // d. 小さすぎる形は咎めない(保存の条件で見る)
    expect(hideShapeIssue(TINY)).toBeNull();
    // e. 上限を先に見る
    const many = ring(65);
    many[1] = many[0]!;
    expect(hideShapeIssue(many)).toBe('vertexLimit');
    // f. 大きな座標でも相対で判定する。仕様の「間隔 0.011 m の三角形」は頂点と対辺の距離が 0.01 m を割って近すぎる側に入るため、
    //    頂点と対辺の距離が 0.013 m の正三角形(辺 0.015 m)で確かめる。
    const tri: HideVertex[] = [[0, 0], [0.015, 0], [0.0075, 0.015 * Math.sqrt(3) / 2]];
    expect(hideShapeIssue(tri)).toBeNull();
    expect(hideShapeIssue(tri.map(([x, y]) => [x + 100000, y + 200000] as const))).toBeNull();
    expect(hideShapeIssue([])).toBeNull();
  });
});
describe('UT-7215 ポリゴン化の頂点の順と shapeCenter', () => {
  it('a〜d', () => {
    const rr = rotatedRect(40);
    const p = toPolygon(placed(rr)).shape!;
    // (−幅/2, −奥行/2) の隅から反時計回り
    const local = p.vertices.map(([x, y]) => {
      const dx = x - 5;
      const dy = y - 7;
      const c = Math.cos((-40 * Math.PI) / 180);
      const s = Math.sin((-40 * Math.PI) / 180);
      return [dx * c - dy * s, dx * s + dy * c] as const;
    });
    close(local, [
      [-1, -0.5],
      [1, -0.5],
      [1, 0.5],
      [-1, 0.5],
    ]);
    close([shapeCenter(rr)], [[5, 7]]);
    // 多角形は面積の重心(L 字)
    const l = poly([
      [0, 0],
      [2, 0],
      [2, 1],
      [1, 1],
      [1, 2],
      [0, 2],
    ]);
    close([shapeCenter(l)], [[5 / 6, 5 / 6]]);
    // 面積 0 は平均
    close(
      [
        shapeCenter(
          poly([
            [0, 0],
            [1, 0],
            [2, 0],
          ]),
        ),
      ],
      [[1, 0]],
    );
    expect(shapeCenter({ kind: 'polygon', vertices: [] })).toEqual([0, 0]);
  });
});

describe('UT-7216 closestZOnVertical・metersPerPx', () => {
  it('a〜d', () => {
    // 斜め下を見る視線: (0, 0, 10) から (1, 0, −1) 方向 → x = 5 の鉛直線の最近接点は z = 5
    expect(closestZOnVertical([5, 0], [0, 0, 10], [1, 0, -1])!).toBeCloseTo(5, 9);
    // 真下に近い(水平の成分 < sin 15°)は null
    expect(closestZOnVertical([0, 0], [0, 0, 10], [0.2, 0, -1])).toBeNull();
    expect(closestZOnVertical([0, 0], [0, 0, 10], [0, 0, 0])).toBeNull();
    // 最近接点がカメラの後ろ
    expect(closestZOnVertical([-5, 0], [0, 0, 10], [1, 0, -1])).toBeNull();
    expect(metersPerPx({ fov: 90 }, 100, 10)).toBeCloseTo(0.2, 9);
    expect(metersPerPx({ fov: 60, orthoHeight: 50 }, 100, 999)).toBe(0.5);
    expect(metersPerPx({ fov: 60, orthoHeight: null }, 100, 10)).toBeCloseTo((2 * 10 * Math.tan(Math.PI / 6)) / 100, 9);
    expect(metersPerPx({ fov: 60 }, 0, 10)).toBe(0);
  });
});

describe('UT-7217 topFromDrag・rayToFloor', () => {
  it('a〜d', () => {
    const r = { ...rect(), bottom: 2, top: 3 };
    expect(topFromDrag(r, 3, 0.12345).top).toBeCloseTo(3.123, 9);
    expect(topFromDrag(r, 3, -5).top).toBeCloseTo(2.01, 9);
    expect(rayToFloor([0, 0, 10], [1, 0, -1], 0)).toEqual([10, 0]);
    expect(rayToFloor([0, 0, 10], [1, 0, 0], 0)).toBeNull();
    expect(rayToFloor([0, 0, 10], [1, 0, 1], 0)).toBeNull();
    expect(rayToFloor([0, 0, 10], [1000, 0, -1], 0)).toBeNull();
  });
});

describe('UT-7218 幾何の分岐', () => {
  it('a. dragCorner の 4 つの角(回した矩形)', () => {
    const rr = rotatedRect(-70, 3, 1.5);
    for (let k = 0; k < 4; k++) {
      const opp = rr.vertices[(k + 2) % 4]!;
      const cur = rr.vertices[k]!;
      const out = dragCorner(rr, k, [cur[0] + (cur[0] - opp[0]) * 0.5, cur[1] + (cur[1] - opp[1]) * 0.5]);
      close([out.vertices[(k + 2) % 4]!], [opp], 6);
      expect(isHideRect(out.vertices)).toBe(true);
    }
  });
  it('b. closestZOnVertical の水平の成分の境界の両側', () => {
    const s15 = Math.sin((15 * Math.PI) / 180);
    const dir = (h: number): [number, number, number] => [h, 0, -Math.sqrt(1 - h * h)];
    expect(closestZOnVertical([1, 0], [0, 0, 10], dir(s15 - 1e-6))).toBeNull();
    expect(closestZOnVertical([1, 0], [0, 0, 10], dir(s15 + 1e-6))).not.toBeNull();
  });
  it('c. topFromDrag の高さの下限ちょうど・hideShapeIssue の 64 頂点ちょうど', () => {
    const r = { ...rect(), bottom: 0, top: 1 };
    expect(topFromDrag(r, 1, -0.99).top).toBeCloseTo(0.01, 9);
    const ring = Array.from({ length: 64 }, (_, i) => [Math.cos((i / 64) * 2 * Math.PI) * 10, Math.sin((i / 64) * 2 * Math.PI) * 10] as const);
    expect(hideShapeIssue(ring)).toBeNull();
  });
});

describe('UT-7220 translateHideShape・rotateHideShape(矩形)', () => {
  it('a〜d', () => {
    const r: HideSessionShape = { kind: 'rect', vertices: [[0, 0], [2, 0], [2, 2], [0, 2]], bottom: 0, top: 1 };
    const a = translateHideShape(r, [10.0004, 0, 2.0006]);
    close(a.vertices, [
      [10, 0],
      [12, 0],
      [12, 2],
      [10, 2],
    ]);
    expect(a.bottom).toBeCloseTo(2.001, 9);
    expect(a.top).toBeCloseTo(3.001, 9);
    expect(isHideRect(a.vertices)).toBe(true);
    const b = rotateHideShape(r, 90)!;
    close(b.vertices, [
      [2, 0],
      [2, 2],
      [0, 2],
      [0, 0],
    ]);
    expect(hideRectFrame(b.vertices)!.deg).toBeCloseTo(90, 9);
    const c = rotateHideShape(r, 30.04)!;
    expect(isHideRect(c.vertices)).toBe(true);
    const fc = hideRectFrame(c.vertices)!;
    expect(fc.deg).toBeCloseTo(30, 9);
    close([fc.center], [[1, 1]]);
    expect(fc.width).toBeCloseTo(2, 9);
    expect(fc.depth).toBeCloseTo(2, 9);
    close(rotateHideShape(r, 0)!.vertices, r.vertices);
    expect(b.kind).toBe('rect');
  });
});
describe('UT-7221 nudgeMove', () => {
  it('a〜d', () => {
    const r90: HideSessionShape = { kind: 'rect', vertices: hideRectVertices([0, 0], 2, 2, 90), bottom: 0, top: 1 };
    const s = setMode(placed(r90, { moveStepMm: 10 }), 'move');
    const diff = (a: HideSessionShape, b: HideSessionShape): [number, number][] => a.vertices.map(([x, y], i) => [x - b.vertices[i]![0], y - b.vertices[i]![1]]);
    // a. OBJECT 座標の X は u = (0, 1)、Y は v = (−1, 0)、Z はサイトの Z
    for (const [dx, dy] of diff(nudgeMove(s, 'x', 1).shape!, r90)) {
      expect(dx).toBeCloseTo(0, 9);
      expect(dy).toBeCloseTo(0.01, 9);
    }
    for (const [dx, dy] of diff(nudgeMove(s, 'y', 1).shape!, r90)) {
      expect(dx).toBeCloseTo(-0.01, 9);
      expect(dy).toBeCloseTo(0, 9);
    }
    const z = nudgeMove(s, 'z', -1).shape!;
    expect(z.bottom).toBeCloseTo(-0.01, 9);
    expect(z.top).toBeCloseTo(0.99, 9);
    // b. サイトの座標
    for (const [dx, dy] of diff(nudgeMove(setSpace(s, 'site'), 'x', 1).shape!, r90)) {
      expect(dx).toBeCloseTo(0.01, 9);
      expect(dy).toBeCloseTo(0, 9);
    }
    // c. 多角形は space によらずサイトの軸
    const p = poly(SQUARE);
    for (const [dx, dy] of diff(nudgeMove(setMode(placed(p, { space: 'object' }), 'move'), 'x', 1).shape!, p)) {
      expect(dx).toBeCloseTo(0.01, 9);
      expect(dy).toBeCloseTo(0, 9);
    }
    // d. 結果の座標を 0.001 m に丸める
    close(nudgeMove(setSpace({ ...s, moveStepMm: 0.4 }, 'site'), 'x', 1).shape!.vertices, r90.vertices);
    for (const [dx] of diff(nudgeMove(setSpace({ ...s, moveStepMm: 1.6 }, 'site'), 'x', 1).shape!, r90)) expect(dx).toBeCloseTo(0.002, 9);
  });
});
describe('UT-7222 nudgeRotate', () => {
  it('a〜d', () => {
    const s = placed(R0(), { rotateStepDeg: 15 });
    for (const [sign, deg] of [[1, 15], [-1, -15]] as const) {
      const out = nudgeRotate(s, sign).shape!;
      const f = hideRectFrame(out.vertices)!;
      expect(f.deg).toBeCloseTo(deg, 9);
      close([f.center], [[0, 0]]);
      expect([f.width, f.depth, out.top - out.bottom].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([2, 2, 1]);
    }
    // b. 0.04° は 0.1° に丸めて 0
    close(nudgeRotate({ ...s, rotateStepDeg: 0.04 }, 1).shape!.vertices, R0().vertices);
    // c. L 字の多角形を重心 (1.5, 1) のまわりに 90°
    const l = nudgeRotate(placed(poly(L), { rotateStepDeg: 90 }), 1).shape!;
    close([l.vertices[0]!], [[2.5, -0.5]]);
    close([shapeCenter(l)], [[1.5, 1]]);
    // d. 拒まれたら同じ物
    const t = placed(poly(TINY), { rotateStepDeg: 10 });
    expect(nudgeRotate(t, 1)).toBe(t);
  });
});
describe('UT-7223 hidePivotPlate・hideLocalBox', () => {
  it('a〜d', () => {
    const r = { ...rect(10, 20), bottom: 1, top: 3 };
    expect(hidePivotPlate(r, 'origin')).toBeNull();
    expect(hideLocalBox(r)).toEqual({ min: [-1, -1, 0], max: [1, 1, 2] });
    const top = hidePivotPlate(r, 'top')!;
    expect(top.map((p) => p[2])).toEqual([3, 3, 3, 3]);
    close(
      top.map(([x, y]) => [x, y] as const),
      [
        [9, 19],
        [11, 19],
        [11, 21],
        [9, 21],
      ],
    );
    expect(hidePivotPlate(r, 'bottom')!.every((p) => p[2] === 1)).toBe(true);
    for (const [pivot, axis, value] of [
      ['pos-x', 0, 11],
      ['neg-x', 0, 9],
      ['pos-y', 1, 21],
      ['neg-y', 1, 19],
    ] as const) {
      const plate = hidePivotPlate(r, pivot)!;
      expect(plate).toHaveLength(4);
      for (const p of plate) expect(p[axis]).toBeCloseTo(value, 9);
    }
    // 回した矩形は矩形の軸で、多角形は重心からのサイトの軸の外接箱
    const rr = rotatedRect(90, 2, 1, 0, 0);
    const px = hidePivotPlate(rr, 'pos-x')!;
    for (const p of px) expect(p[1]).toBeCloseTo(1, 9);
    const l = poly([
      [0, 0],
      [3, 0],
      [0, 3],
    ]);
    const box = hideLocalBox(l);
    expect(box.min[0]).toBeCloseTo(-1, 9);
    expect(box.max[0]).toBeCloseTo(2, 9);
    expect(hidePivotPlate(l, 'neg-x')!.every((p) => Math.abs(p[0]) < 1e-9)).toBe(true);
  });
  it('e. 代理の姿勢と形の往復(shapeFromProxy)・頂点の印', () => {
    const rr = rotatedRect(30);
    const pose = hideProxyPose(rr);
    close([[pose.position[0], pose.position[1]]], [[5, 7]]);
    expect(pose.deg).toBeCloseTo(30, 9);
    const moved = shapeFromProxy(rr, pose, { position: [pose.position[0] + 1.00049, pose.position[1], pose.position[2] + 2], deg: pose.deg }, 'move')!;
    expect(hideProxyPose(moved.shape).position[0]).toBeCloseTo(6, 9);
    expect(moved.shape.bottom).toBe(2);
    expect(moved.pose.position[0]).toBeCloseTo(6, 9);
    const turned = shapeFromProxy(rr, pose, { ...pose, deg: pose.deg + 360 + 10.04 }, 'rotate')!;
    expect(hideProxyPose(turned.shape).deg).toBeCloseTo(40, 9);
    expect(turned.pose.deg).toBeCloseTo(40, 9);
    expect(hideProxyPose(poly(SQUARE)).deg).toBe(0);
    const p = setMode(placed(poly(SQUARE, 1, 2)), 'move');
    expect(hideMarkerPoints(p)).toEqual(SQUARE.map(([x, y]) => [x, y, 1]));
    expect(hideMarkerPoints(placed(poly(SQUARE)))).toEqual([]);
    expect(hideMarkerPoints(setMode(placed(rect()), 'move'))).toEqual([]);
  });
});

describe('UT-7295 rotateHideShape(多角形)', () => {
  it('a〜d', () => {
    const a = rotateHideShape(poly(Q, 0, 1), 45.04)!;
    expect(a.kind).toBe('polygon');
    close(a.vertices, [
      [2, -0.828],
      [4.828, 2],
      [2, 4.828],
      [-0.828, 2],
    ]);
    expect([a.bottom, a.top]).toEqual([0, 1]);
    expect(rotateHideShape(poly(TINY), 10)).toBeNull();
    expect(rotateHideShape(poly(CLOSE), 10)).toBeNull();
    close(rotateHideShape(poly(L), 0)!.vertices, L);
  });
});

describe('UT-7296 shapeFromProxy', () => {
  it('a〜e', () => {
    const r0 = R0();
    const p0 = hideProxyPose(r0);
    const a = shapeFromProxy(r0, p0, { position: [p0.position[0] + 1.23456, p0.position[1], p0.position[2] + 0.5], deg: p0.deg }, 'move')!;
    close([hideRectFrame(a.shape.vertices)!.center], [[1.235, 0]]);
    expect(a.shape.bottom).toBeCloseTo(0.5, 9);
    expect(a.shape.top).toBeCloseTo(1.5, 9);
    expect(a.pose.position[0]).toBeCloseTo(1.235, 9);
    expect(a.pose.position[1]).toBeCloseTo(0, 9);
    expect(a.pose.position[2]).toBeCloseTo(0.5, 9);
    expect(a.pose.deg).toBe(0);
    const b = shapeFromProxy(r0, p0, { ...p0, deg: 190 }, 'rotate')!;
    expect(hideRectFrame(b.shape.vertices)!.deg).toBeCloseTo(-170, 9);
    expect(b.pose.deg).toBeCloseTo(-170, 9);
    const l = poly(L, 0, 1);
    const pl = hideProxyPose(l);
    const c = shapeFromProxy(l, pl, { ...pl, deg: 12.34 }, 'rotate')!;
    expect(c.shape.vertices).toEqual(rotateHideShape(l, 12.3)!.vertices);
    expect(c.pose.deg).toBeCloseTo(12.3, 9);
    const t = poly(TINY);
    const pt = hideProxyPose(t);
    expect(shapeFromProxy(t, pt, { ...pt, deg: 10 }, 'rotate')).toBeNull();
    // e
    expect(pl.position[0]).toBeCloseTo(1.5, 9);
    expect(pl.position[1]).toBeCloseTo(1, 9);
    expect(pl.position[2]).toBe(0);
    expect(pl.deg).toBe(0);
    const r30: HideSessionShape = { kind: 'rect', vertices: hideRectVertices([5, 5], 4, 2, 30), bottom: 1, top: 3 };
    const p30 = hideProxyPose(r30);
    close([[p30.position[0], p30.position[1]]], [[5, 5]]);
    expect(p30.position[2]).toBe(1);
    expect(p30.deg).toBeCloseTo(30, 9);
  });
});

describe('UT-7297 移動・回転の分岐', () => {
  it('a〜d', () => {
    const a = translateHideShape(poly(L), [0.0004, 0.0006, 0]);
    expect(a.kind).toBe('polygon');
    close(a.vertices, L.map(([x, y]) => [x, y + 0.001] as const));
    const r170: HideSessionShape = { kind: 'rect', vertices: hideRectVertices([0, 0], 2, 1, 170), bottom: 0, top: 1 };
    const b = rotateHideShape(r170, 20)!;
    expect(hideRectFrame(b.vertices)!.deg).toBeCloseTo(-170, 9);
    expect(isHideRect(b.vertices)).toBe(true);
    // c. ±180° に収める
    const r0 = R0();
    const p0 = hideProxyPose(r0);
    const at = (deg: number) => shapeFromProxy(r0, p0, { ...p0, deg }, 'rotate')!.shape;
    close(at(-190).vertices, rotateHideShape(r0, 170)!.vertices);
    close(at(180).vertices, at(-180).vertices);
    // d
    for (const v of [TINY, CLOSE]) {
      const sh = poly(v);
      const pp = hideProxyPose(sh);
      expect(shapeFromProxy(sh, pp, { ...pp, deg: 10 }, 'rotate')).toBeNull();
    }
  });
});

describe('UT-7458 hideRelocationAxes', () => {
  it('a〜d', () => {
    const r: HideSessionShape = { kind: 'rect', vertices: hideRectVertices([5, 5], 4, 2, 30), bottom: 1, top: 3 };
    const a = hideRelocationAxes(setMode(placed(r), 'relocate'))!;
    close([[a.origin[0], a.origin[1]]], [[5, 5]]);
    expect(a.origin[2]).toBe(1);
    expect(a.deg).toBeCloseTo(30, 9);
    a.size.forEach((v, i) => expect(v).toBeCloseTo([4, 2, 2][i]!, 9));
    const b = hideRelocationAxes(setMode(placed(poly(L, 0, 2)), 'relocate'))!;
    b.origin.forEach((v, i) => expect(v).toBeCloseTo([1.5, 1, 0][i]!, 9));
    expect(b.deg).toBe(0);
    b.size.forEach((v, i) => expect(v).toBeCloseTo([4, 3, 2][i]!, 9));
    expect(hideRelocationAxes(setMode(placed(r), 'move'))).toBeNull();
    expect(hideRelocationAxes(placed(r))).toBeNull();
    expect(hideRelocationAxes(setMode(startCreateSession('N', null), 'relocate'))).toBeNull();
    expect(hideRelocationAxes({ ...startCreateSession('N', null), mode: 'relocate' })).toBeNull();
  });
});
