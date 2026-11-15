// hide-volume-session.ts(詳細設計 §62.15〜§62.17・§62.25.5。単体試験仕様 test-unit/hide-volume-2.yml の UT-7200〜UT-7208・UT-7210〜UT-7218・UT-7220〜UT-7223、
// hide-volume-5.yml の UT-7295〜UT-7297・UT-7458、hide-volume-7.yml の UT-8642・UT-8643)。純関数を値で確かめる。
// 姿勢を書かない形は基準の点 (0, 0, 0)・向き 0(単体試験仕様の各パーツの先頭の注記)。
import { describe, expect, it } from 'vitest';
import { hideRectFrame, hideRectVertices, isHideLocalRect, isHideRect, parseHideVolume, type HideVertex, type HideVolume } from '../../../src/shared/hide-volume.ts';
import { hideAxisAngleMatrix, hideOrientationMatrix } from '../../../src/shared/hide-volume-pose.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { DEFAULT_RELOCATION } from '../../../src/renderer/app/model3d/model3d-ui.ts';
import {
  HIDE_SESSION,
  closestZOnVertical,
  defaultHideRect,
  dragCorner,
  hideLocalBox,
  hideMarkerPoints,
  hidePivotPlate,
  hideBoxCenter,
  hideModelOrigin,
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
  shapeSavable,
  shortcutBlock,
  spaceShown,
  startCreateSession,
  startEditSession,
  toPolygon,
  toSavedVolume,
  topFromDrag,
  translateHideShape,
  rotateHideAbout,
  rotateHideBy,
  tryMoveVertex,
  rejectWith,
  hideRelocationAxes,
  withShape,
  type HideSession,
  type HideSessionShape,
} from '../../../src/renderer/view/hide-volume-session.ts';

/** 姿勢 0(基準の点 (0, 0, 0)・向き 0)。 */
const P0 = { origin: [0, 0, 0] as Vec3, orientationDeg: [0, 0, 0] as Vec3 };
const close = (a: readonly HideVertex[], b: readonly HideVertex[], d = 9): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((p, i) => {
    expect(p[0]).toBeCloseTo(b[i]![0], d);
    expect(p[1]).toBeCloseTo(b[i]![1], d);
  });
};
const rect = (cx = 0, cy = 0): HideSessionShape => defaultHideRect([cx, cy, 0]);
const poly = (vertices: HideVertex[], bottom = 0, top = 1): HideSessionShape => ({ kind: 'polygon', ...P0, vertices, bottom, top });
const SQUARE: HideVertex[] = [
  [0, 0],
  [2, 0],
  [2, 2],
  [0, 2],
];
const placed = (shape: HideSessionShape, extra: Partial<HideSession> = {}): HideSession => ({ ...startCreateSession('N', null), shape, ...extra });
/** 中心 (cx, cy)・幅 w・奥行 d・角 deg の矩形を回して作る。 */
const rotatedRect = (deg: number, w = 2, d = 1, cx = 5, cy = 7): HideSessionShape => ({ kind: 'rect', ...P0, vertices: hideRectVertices([cx, cy], w, d, deg), bottom: 0, top: 1 });
/** 矩形 R0(局所の中心 (0, 0)・幅 2・奥行 2・角 0・底面 0・上面 1・姿勢 0)と L 字 L(重心 (1.5, 1))。 */
const R0 = (): HideSessionShape => ({ kind: 'rect', ...P0, vertices: hideRectVertices([0, 0], 2, 2, 0), bottom: 0, top: 1 });
/** 姿勢を替えた形。 */
const posed = (shape: HideSessionShape, origin: Vec3, orientationDeg: Vec3): HideSessionShape => ({ ...shape, origin, orientationDeg });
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
const vol = (over: Partial<HideVolume> = {}): HideVolume => ({ id: 'v', name: 'V', version: 2, ...P0, shape: 'polygon', vertices: SQUARE, bottom: 1, top: 3, enabled: false, ...over });
const near = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(eps));
};

describe('UT-7200 HIDE_SESSION と placeRect', () => {
  it('a. 定数は mmview2 と同じ値', () => {
    expect(HIDE_SESSION).toMatchObject({ rectSide: 2, rectHeight: 1, minRectSide: 0.05, minHeight: 0.01, minArea: 0.01, coordStep: 0.001, angleStep: 0.1, moveStepMm: 10, rotateStepDeg: 15, pickMaxM: 1000, maxVertices: 64, minVertices: 3 });
  });
  it('b〜d. 置く前のときだけ点を基準の点・向き 0 にし、局所の中心 (0, 0) の 2 m × 2 m・高さ 1 m を (−,−) の隅から反時計回りで置く', () => {
    const s = startCreateSession('スペースクリア 1', null);
    const p = placeRect(s, [10, 20, 3]);
    expect(p.shape).toEqual({
      kind: 'rect',
      origin: [10, 20, 3],
      orientationDeg: [0, 0, 0],
      vertices: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      bottom: 0,
      top: 1,
    });
    expect(isHideLocalRect(p.shape!.vertices)).toBe(true);
    expect(p).toMatchObject({ mode: 'shape', selected: null, notice: null });
    expect(placeRect(p, [0, 0, 0])).toBe(p);
    const d = placeRect(s, [10.0004, 20.0006, 3.0004]);
    expect(d.shape!.origin).toEqual([10.0004, 20.0006, 3.0004]);
    expect([d.shape!.vertices, d.shape!.bottom, d.shape!.top]).toEqual([p.shape!.vertices, 0, 1]);
  });
});
describe('UT-7201 startCreateSession・startEditSession', () => {
  it('a〜d', () => {
    const a = startCreateSession('A', null);
    expect(a).toMatchObject({ kind: 'create', targetId: null, shape: null, mode: 'shape', space: 'object', name: 'A', selected: null, notice: null, moveStepMm: 10, rotateStepDeg: 15, before: null });
    expect(a.relocation).toEqual(DEFAULT_RELOCATION);
    const b = startCreateSession('A', [1, 2, 0.5]);
    expect(b.shape).toEqual({ kind: 'rect', origin: [1, 2, 0.5], orientationDeg: [0, 0, 0], vertices: R0().vertices, bottom: 0, top: 1 });
    const R = vol({ id: 'r', name: '足場', shape: 'rect', origin: [5, 6, 1], orientationDeg: [10, 0, 30], vertices: R0().vertices, bottom: 0, top: 2 });
    const c = startEditSession(R);
    expect(c).toMatchObject({ kind: 'edit', targetId: 'r', name: '足場', mode: 'shape', before: R });
    expect(c.shape).toEqual({ kind: 'rect', origin: [5, 6, 1], orientationDeg: [10, 0, 30], vertices: R0().vertices, bottom: 0, top: 2 });
    const five: HideVertex[] = [
      [0, 0],
      [4, 0],
      [4, 4],
      [2, 5],
      [0, 4],
    ];
    const P = vol({ origin: [1, 2, 3], orientationDeg: [0, 5, 0], vertices: five });
    const d = startEditSession(P);
    expect(d.shape).toMatchObject({ kind: 'polygon', origin: [1, 2, 3], orientationDeg: [0, 5, 0], vertices: five });
  });
});

describe('UT-7202 setMode・setSpace・setName・setMoveStep・setRotateStep・setRelocation', () => {
  it('a〜e', () => {
    const before = startCreateSession('N', null);
    expect(setMode(before, 'move')).toBe(before);
    const s = { ...placed(poly(SQUARE)), selected: 2, notice: 'intersect' as const };
    // e のための控え: 遷移の前の中身と、持っている物の参照。
    const snapshot = structuredClone(s);
    const refs = { shape: s.shape, relocation: s.relocation };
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
    // 「水平にする」の入切も受ける(§62.15.2)
    expect(setRelocation(r, { toggle: 'level' }).relocation.levelHorizontal).toBe(true);
    // e. 遷移の後も元の s は変わらない(中身と、持っている物の参照)。setRelocation の前後の r も同じ。
    const rSnapshot = structuredClone(r);
    const rRelocation = r.relocation;
    setRelocation(r, { pivot: 'pos-x' });
    setRelocation(r, { toggle: 'align' });
    expect(r).toEqual(rSnapshot);
    expect(r.relocation).toBe(rRelocation);
    expect(s).toEqual(snapshot);
    expect(s.shape).toBe(refs.shape);
    expect(s.relocation).toBe(refs.relocation);
  });
});

describe('UT-7203 shortcutBlock・spaceShown', () => {
  it('a〜c. spaceShown は置いた後の移動と回転のときだけ、矩形・多角形とも真', () => {
    const before = startCreateSession('N', null);
    expect(shortcutBlock(before)).toBe('notPlaced');
    expect(spaceShown(before)).toBe(false);
    for (const shape of [rect(), poly(SQUARE)]) {
      const s = placed(shape);
      expect(shortcutBlock(s)).toBeNull();
      expect((['move', 'rotate', 'relocate', 'shape', 'attributes'] as const).map((m) => spaceShown(setMode(s, m)))).toEqual([true, true, false, false, false]);
    }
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
  it('a〜c. 版 2 の立体(姿勢と局所の形)', () => {
    expect(toSavedVolume(startCreateSession('N', null), 'id', true)).toBeNull();
    expect(toSavedVolume(placed(rect(), { name: ' ' }), 'id', true)).toBeNull();
    const s = setName(placeRect(startCreateSession('N', null), [10, 20, 3]), '  足場 ');
    const a = toSavedVolume(s, 'n1', true)!;
    expect(a).toEqual({ id: 'n1', name: '足場', version: 2, origin: [10, 20, 3], orientationDeg: [0, 0, 0], shape: 'rect', vertices: R0().vertices, bottom: 0, top: 1, enabled: true });
    const b = toSavedVolume(toPolygon(s), 'n1', false)!;
    expect(b).toEqual({ ...a, shape: 'polygon', enabled: false });
    expect(parseHideVolume(a)).toEqual(a);
    expect(parseHideVolume(b)).toEqual(b);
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
  it('a〜d. 矩形で形状編集のときだけ姿勢と局所の頂点を変えずに多角形にする', () => {
    const r = placed(posed(R0(), [3, 4, 5], [0, 20, 30]), { name: 'A' });
    const p = toPolygon(r);
    expect(p.shape).toEqual({ kind: 'polygon', origin: [3, 4, 5], orientationDeg: [0, 20, 30], vertices: R0().vertices, bottom: 0, top: 1 });
    expect(p).toMatchObject({ name: 'A', mode: 'shape', selected: null });
    const moving = setMode(r, 'move');
    expect(toPolygon(moving)).toBe(moving);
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
    expect(nudgeRotate(before, 'z', 1)).toBe(before);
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
    const r90: HideSessionShape = { kind: 'rect', ...P0, vertices: hideRectVertices([0, 0], 2, 2, 90), bottom: 0, top: 1 };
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
    expect(shapeCenter({ kind: 'rect', vertices: [] })).toEqual([0, 0]);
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

describe('UT-7220 translateHideShape・rotateHideAbout(矩形)', () => {
  it('a〜d. 姿勢だけを変え、局所の形を変えない', () => {
    const r = R0();
    const a = translateHideShape(r, [10.0004, 0, 2.0006], 'site');
    expect(a.origin).toEqual([10, 0, 2.001]);
    expect([a.orientationDeg, a.vertices, a.bottom, a.top]).toEqual([r.orientationDeg, r.vertices, r.bottom, r.top]);
    expect(isHideLocalRect(a.vertices)).toBe(true);
    const b = rotateHideAbout(r, [0, 0, 1], 90);
    expect(b.orientationDeg).toEqual([0, 0, 90]);
    expect(b.origin).toEqual([0, 0, 0]);
    expect(b.vertices).toBe(r.vertices);
    const c = rotateHideAbout(r, [0, 0, 1], 30.04);
    expect(c.orientationDeg).toEqual([0, 0, 30]);
    expect(isHideLocalRect(c.vertices)).toBe(true);
    expect(rotateHideAbout(r, [0, 0, 1], 0)).toBe(r);
  });
});

describe('UT-7221 nudgeMove', () => {
  const s0 = (shape: HideSessionShape, space: 'site' | 'object', mm = 10): HideSession => placed(shape, { space, moveStepMm: mm, mode: 'move' });
  const r90 = posed(R0(), [0, 0, 0], [0, 0, 90]);
  const unchanged = (a: HideSession, b: HideSessionShape): void => expect([a.shape!.vertices, a.shape!.bottom, a.shape!.top]).toEqual([b.vertices, b.bottom, b.top]);
  it('a. OBJECT 座標は局所の軸', () => {
    const s = s0(r90, 'object');
    near(nudgeMove(s, 'x', 1).shape!.origin, [0, 0.01, 0]);
    near(nudgeMove(s, 'y', 1).shape!.origin, [-0.01, 0, 0]);
    near(nudgeMove(s, 'z', -1).shape!.origin, [0, 0, -0.01]);
    unchanged(nudgeMove(s, 'x', 1), r90);
  });
  it('b. サイト座標はサイトの軸', () => {
    near(nudgeMove(s0(r90, 'site'), 'x', 1).shape!.origin, [0.01, 0, 0]);
  });
  it('c. 多角形も OBJECT 座標は局所の軸', () => {
    near(nudgeMove(s0(posed(poly(SQUARE), [0, 0, 0], [0, 0, 90]), 'object'), 'x', 1).shape!.origin, [0, 0.01, 0]);
  });
  it('d. 移動量を 0.001 m に丸める', () => {
    expect(nudgeMove(s0(r90, 'object', 0.4), 'x', 1).shape!.origin).toEqual([0, 0, 0]);
    near(nudgeMove(s0(r90, 'object', 1.6), 'x', 1).shape!.origin, [0, 0.002, 0]);
    unchanged(nudgeMove(s0(r90, 'object', 1.6), 'x', 1), r90);
  });
});

describe('UT-7222 nudgeRotate', () => {
  it('a〜d. 向きだけを回し、局所の頂点と箱の中心を変えず、多角形も拒まない', () => {
    const s = (shape: HideSessionShape, deg: number): HideSession => placed(shape, { space: 'site', rotateStepDeg: deg, mode: 'rotate' });
    const a = s(R0(), 15);
    expect(nudgeRotate(a, 'z', 1).shape!.orientationDeg).toEqual([0, 0, 15]);
    expect(nudgeRotate(a, 'z', -1).shape!.orientationDeg).toEqual([0, 0, -15]);
    const turned = nudgeRotate(a, 'z', 1).shape!;
    expect([turned.vertices, turned.bottom, turned.top]).toEqual([a.shape!.vertices, a.shape!.bottom, a.shape!.top]);
    const b = s(R0(), 0.04);
    expect(nudgeRotate(b, 'z', 1)).toBe(b);
    const l = poly(L, 0, 2);
    const c = nudgeRotate(s(l, 90), 'z', 1).shape!;
    expect(c.orientationDeg).toEqual([0, 0, 90]);
    expect(c.vertices).toBe(l.vertices);
    near(hideBoxCenter(c).site, hideBoxCenter(l).site, 1e-6);
    expect(nudgeRotate(s(poly(TINY), 15), 'z', 1).shape!.orientationDeg).toEqual([0, 0, 15]);
  });
});

describe('UT-7223 hidePivotPlate・hideLocalBox', () => {
  const base: HideSessionShape = { kind: 'rect', origin: [0, 0, 1], orientationDeg: [0, 0, 0], vertices: hideRectVertices([0, 0], 4, 2, 0), bottom: 0, top: 2 };
  const sorted = (ps: readonly Vec3[]): number[][] => ps.map((p) => p.map((v) => Math.round(v * 1e6) / 1e6 + 0)).sort((x, y) => x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!);
  const box = (xs: number[], ys: number[], zs: number[]): number[][] => sorted(xs.flatMap((x) => ys.flatMap((y) => zs.map((z): Vec3 => [x, y, z]))));
  it('a〜e. 矩形の各面', () => {
    expect(hidePivotPlate(base, 'origin')).toBeNull();
    expect(sorted(hidePivotPlate(base, 'top')!)).toEqual(box([-2, 2], [-1, 1], [3]));
    expect(sorted(hidePivotPlate(base, 'bottom')!)).toEqual(box([-2, 2], [-1, 1], [1]));
    expect(sorted(hidePivotPlate(base, 'pos-x')!)).toEqual(box([2], [-1, 1], [1, 3]));
    expect(sorted(hidePivotPlate(base, 'neg-y')!)).toEqual(box([-2, 2], [-1], [1, 3]));
    expect(sorted(hidePivotPlate(base, 'neg-x')!)).toEqual(box([-2], [-1, 1], [1, 3]));
    expect(sorted(hidePivotPlate(base, 'pos-y')!)).toEqual(box([-2, 2], [1], [1, 3]));
  });
  it('f. 向き [0, 0, 90] の pos-x', () => {
    expect(sorted(hidePivotPlate({ ...base, orientationDeg: [0, 0, 90] }, 'pos-x')!)).toEqual(box([-1, 1], [2], [1, 3]));
  });
  it('g. L 字の多角形の pos-x と局所の箱', () => {
    const l = poly(L, 0, 2);
    expect(sorted(hidePivotPlate(l, 'pos-x')!)).toEqual(box([4], [0, 3], [0, 2]));
    const b = hideLocalBox(l);
    near(b.min, [-1.5, -1, 0]);
    near(b.max, [2.5, 2, 2]);
  });
});

describe('UT-7295 rotateHideAbout(多角形)', () => {
  it('a〜d. 箱の中心のまわりに向きと基準の点だけを回し、拒まない', () => {
    const q = poly(Q, 0, 1);
    const a = rotateHideAbout(q, [0, 0, 1], 45.04);
    expect(a.orientationDeg).toEqual([0, 0, 45]);
    near(a.origin, [2, -0.828427, 0], 1e-12);
    expect([a.vertices, a.bottom, a.top, a.kind]).toEqual([q.vertices, 0, 1, 'polygon']);
    expect(rotateHideAbout(poly(TINY), [0, 0, 1], 10).orientationDeg).toEqual([0, 0, 10]);
    expect(rotateHideAbout(poly(CLOSE), [0, 0, 1], 10).orientationDeg).toEqual([0, 0, 10]);
    const l = poly(L);
    expect(rotateHideAbout(l, [0, 0, 1], 0)).toBe(l);
  });
});

describe('UT-7296 hideProxyPose・hideModelOrigin・hideBoxCenter', () => {
  it('a. R0', () => {
    expect(hideProxyPose(R0(), 'move')).toEqual({ position: [0, 0, 0], orientationDeg: [0, 0, 0] });
    expect(hideProxyPose(R0(), 'rotate')).toEqual({ position: [0, 0, 0.5], orientationDeg: [0, 0, 0] });
  });
  it('b. L', () => {
    const l = poly(L, 0, 2);
    near(hideProxyPose(l, 'move').position, [1.5, 1, 0]);
    near(hideProxyPose(l, 'rotate').position, [1.5, 1, 1]);
  });
  it('c・d. 向き [90, 0, 0]', () => {
    const c = posed({ ...R0(), top: 2 }, [5, 5, 1], [90, 0, 0]);
    expect(hideProxyPose(c, 'move').orientationDeg).toEqual([90, 0, 0]);
    near(hideProxyPose(c, 'move').position, [5, 5, 1]);
    near(hideProxyPose(c, 'rotate').position, [5, 4, 1]);
    const m = hideModelOrigin(c);
    const b = hideBoxCenter(c);
    near(m.local, [0, 0, 0]);
    near(m.site, [5, 5, 1]);
    near(b.local, [0, 0, 1]);
    near(b.site, [5, 4, 1]);
  });
});

describe('UT-7297 移動・回転の分岐', () => {
  it('a〜e', () => {
    const l = poly(L);
    const a = translateHideShape(l, [0.0004, 0.0006, 0], 'site');
    expect(a.origin).toEqual([0, 0.001, 0]);
    expect([a.kind, a.vertices]).toEqual(['polygon', l.vertices]);
    const b = translateHideShape(posed(l, [0, 0, 0], [0, 0, 90]), [0.0004, 0.0006, 0], 'object');
    near(b.origin, [-0.001, 0, 0]);
    const r170 = posed(R0(), [0, 0, 0], [0, 0, 170]);
    const c = rotateHideAbout(r170, [0, 0, 1], 20);
    expect(c.orientationDeg).toEqual([0, 0, -170]);
    expect(isHideLocalRect(c.vertices)).toBe(true);
    expect(rotateHideAbout(r170, [0, 0, 1], 0.04)).toBe(r170);
    // 仕様の d の後者の期待 [0.1, 0, 170] は、サイトの X 軸まわりを向き [0, 0, 170] に前から掛けると成り立たない(局所の X 軸まわりなら成り立つ)。
    // 向き 0 の形で 0.05 → 0.1° に丸めることと、局所の X 軸(R の列)まわりで [0.1, 0, 170] になることを確かめる(設計へのフィードバックに挙げた)。
    expect(rotateHideAbout(R0(), [1, 0, 0], 0.05).orientationDeg).toEqual([0.1, 0, 0]);
    const r = hideOrientationMatrix([0, 0, 170]);
    expect(rotateHideAbout(r170, [r[0], r[3], r[6]], 0.05).orientationDeg).toEqual([0.1, 0, 170]);
    expect(rotateHideBy(r170, hideAxisAngleMatrix([0, 0, 1], 10)).orientationDeg).toEqual([0, 0, 180]);
    expect(rotateHideBy(poly(TINY), hideAxisAngleMatrix([0, 0, 1], 10)).orientationDeg).toEqual([0, 0, 10]);
  });
});

describe('UT-7458 hideRelocationAxes', () => {
  it('a〜d', () => {
    const r: HideSessionShape = { kind: 'rect', origin: [5, 5, 1], orientationDeg: [0, 0, 30], vertices: hideRectVertices([0, 0], 4, 2, 0), bottom: 0, top: 2 };
    const a = hideRelocationAxes(setMode(placed(r), 'relocate'))!;
    near(a.origin, [5, 5, 1]);
    expect(a.orientationDeg).toEqual([0, 0, 30]);
    near(a.size, [4, 2, 2]);
    const b = hideRelocationAxes(setMode(placed(poly(L, 0, 2)), 'relocate'))!;
    near(b.origin, [1.5, 1, 0]);
    expect(b.orientationDeg).toEqual([0, 0, 0]);
    near(b.size, [4, 3, 2]);
    expect(hideRelocationAxes(setMode(placed(r), 'move'))).toBeNull();
    expect(hideRelocationAxes(placed(r))).toBeNull();
    expect(hideRelocationAxes(startCreateSession('N', null))).toBeNull();
    // 多角形で形状編集以外のモードの頂点の印は、局所の底面の頂点を写したサイト座標
    const m = hideMarkerPoints(setMode(placed(posed(poly(SQUARE, 1, 2), [10, 0, 0], [0, 0, 90])), 'move'));
    near(m[1]!, [10, 2, 1]);
  });
});

// ---- 立体の向きの変形(詳細設計 §62.25.5。hide-volume-7.yml) ----

describe('UT-8642 translateHideShape は d を 0.001 m に丸め、OBJECT 座標なら R を掛けて基準の点に足して 1e-6 m に丸め、nudgeMove は Z も選んだ座標系の軸', () => {
  it('a. 向き [0, 0, 90] の object と site', () => {
    const r = posed(R0(), [0, 0, 0], [0, 0, 90]);
    const o = translateHideShape(r, [0.0104, 0, 0], 'object');
    near(o.origin, [0, 0.01, 0], 1e-12);
    near(translateHideShape(r, [0.0104, 0, 0], 'site').origin, [0.01, 0, 0], 1e-12);
    expect([o.orientationDeg, o.vertices, o.bottom, o.top]).toEqual([r.orientationDeg, r.vertices, r.bottom, r.top]);
  });
  it('b. 向き [90, 0, 0] の Z', () => {
    const r = posed(R0(), [0, 0, 0], [90, 0, 0]);
    near(translateHideShape(r, [0, 0, 0.01], 'object').origin, [0, -0.01, 0], 1e-12);
    near(translateHideShape(r, [0, 0, 0.01], 'site').origin, [0, 0, 0.01], 1e-12);
  });
  it('c. 向き [0, 0, 30] で 3 回続ける', () => {
    let shape = posed(R0(), [0, 0, 0], [0, 0, 30]);
    for (let i = 0; i < 3; i++) {
      shape = translateHideShape(shape, [0.01, 0, 0], 'object');
      for (const v of shape.origin) expect(Math.abs(v * 1e6 - Math.round(v * 1e6))).toBeLessThan(1e-6);
    }
    near(shape.origin, [0.025981, 0.015, 0], 2e-6);
  });
  it('d. 多角形の nudgeMove の Z', () => {
    const s = (space: 'site' | 'object'): HideSession => placed(posed(poly(SQUARE), [0, 0, 0], [90, 0, 0]), { space, moveStepMm: 10, mode: 'move' });
    near(nudgeMove(s('object'), 'z', 1).shape!.origin, [0, -0.01, 0], 1e-12);
    near(nudgeMove(s('site'), 'z', 1).shape!.origin, [0, 0, 0.01], 1e-12);
  });
});

describe('UT-8643 rotateHideAbout・rotateHideBy・hideBoxCenter・hideModelOrigin・nudgeRotate', () => {
  const Qs: HideSessionShape = { ...R0(), top: 2, origin: [10, 20, 3] };
  it('a・b. X 軸まわり 90°', () => {
    const a = rotateHideAbout(Qs, [1, 0, 0], 90);
    near(a.origin, [10, 21, 4], 1e-12);
    expect(a.orientationDeg).toEqual([90, 0, 0]);
    expect([a.vertices, a.bottom, a.top]).toEqual([Qs.vertices, Qs.bottom, Qs.top]);
    near(hideBoxCenter(a).site, [10, 20, 4]);
    near(hideBoxCenter(Qs).site, [10, 20, 4]);
    near(hideModelOrigin(a).site, [10, 21, 4]);
    near(hideModelOrigin(Qs).site, [10, 20, 3]);
  });
  it('c. 0.1° に丸め、0 は同じ物', () => {
    expect(rotateHideAbout(Qs, [0, 0, 1], 30.04).orientationDeg).toEqual([0, 0, 30]);
    expect(rotateHideAbout(Qs, [0, 0, 1], 0.04)).toBe(Qs);
  });
  it('d. 三角形と L 字も拒まず、箱の中心を動かさない', () => {
    for (const v of [TINY, L]) {
      const shape = poly(v);
      const r = rotateHideAbout(shape, [0, 0, 1], 45);
      expect(r.orientationDeg).toEqual([0, 0, 45]);
      expect(r.vertices).toBe(shape.vertices);
      near(hideBoxCenter(r).site, hideBoxCenter(shape).site, 1e-6);
    }
  });
  it('e. rotateHideBy は S を丸めない', () => {
    expect(rotateHideBy(Qs, hideAxisAngleMatrix([0, 0, 1], 12.345678)).orientationDeg).toEqual([0, 0, 12.3457]);
  });
  it('f. nudgeRotate の軸は OBJECT 座標で R の列', () => {
    const s = (space: 'site' | 'object'): HideSession => placed(posed(R0(), [0, 0, 0], [0, 0, 90]), { space, rotateStepDeg: 90, mode: 'rotate' });
    expect(nudgeRotate(s('object'), 'x', 1).shape!.orientationDeg).toEqual([90, 0, 90]);
    expect(nudgeRotate(s('site'), 'x', 1).shape!.orientationDeg).toEqual([0, -90, 90]);
    // サイトの Y 軸まわり 90°: Ry(90)・Rz(90) の行列 [[0, 0, 1], [1, 0, 0], [0, 1, 0]] の角
    expect(nudgeRotate(s('site'), 'y', 1).shape!.orientationDeg).toEqual([90, 0, 90]);
    const r = hideOrientationMatrix([0, 0, 90]);
    near([r[0], r[3], r[6]], [0, 1, 0], 1e-12);
  });
});
