// 描画の状態の純関数の遷移と、取っ手の置き場・当たり・計測値(詳細設計 §69.4、機能設計 §69.3)。
// 多角形・矩形の置き方は bundle-editor の placement.ts(clickPolygon・closePolygon・popPolygon・releaseRect・draftFigure)に合わせる。
// 遷移は { state, reject } を返し、拒んだときは state を変えない。three を知らない。
import type { Vec3 } from '../../../shared/node-box.ts';
import { DEFAULT_HEIGHT, DRAW_LIMITS, DRAW_PX, centroid, clampHeight, pinHeight, polygonArea, polygonPerimeter, rectCorners, rectTooSmall, selfIntersects, toWorld, type DrawFrame, type DrawOrientation, type DrawShape, type Point2 } from './draw-geometry.ts';
import type { DrawSpec } from './draw-model.ts';

/** 受け付けなかった理由(操作パネルの知らせの行に出す)。 */
export type DrawReject = 'noPoint' | 'noPlane' | 'selfIntersect' | 'limit' | 'tooSmall' | 'minVertices';

/** 矩形の置いている途中: pressed は押している間、そうでなければ 1 つ目の角を置いて 2 回目を待つ。 */
export interface RectDraft {
  readonly start: Point2;
  readonly current: Point2;
  readonly pressed: boolean;
}

export interface DrawState {
  readonly shape: DrawShape;
  readonly orientation: DrawOrientation;
  /** 描く面(最初の頂点で決まる。決まる前は null)。 */
  readonly frame: DrawFrame | null;
  /** 多角形の頂点・矩形の 4 隅(面の座標 m)。 */
  readonly points: readonly Point2[];
  readonly rect: RectDraft | null;
  /** 形が決まった(多角形を閉じた・矩形を置いた・編集で始めた)。 */
  readonly closed: boolean;
  readonly height: number;
  /** 選んだ頂点。 */
  readonly selected: number | null;
  /** 編集している記録の ID(新しい描画は null)。 */
  readonly editId: string | null;
  /** 編集で始めた行のスケール(新しい描画は 1)。 */
  readonly scale: { readonly x: number; readonly y: number; readonly z: number };
}

export interface DrawStep {
  readonly state: DrawState;
  readonly reject: DrawReject | null;
}

export type DrawPhase = 'empty' | 'placing' | 'ready';

const UNIT = { x: 1, y: 1, z: 1 } as const;
const ok = (state: DrawState): DrawStep => ({ state, reject: null });
const no = (state: DrawState, reject: DrawReject): DrawStep => ({ state, reject });
const EPS = 1e-9;

/** 新しい描画(頂点 0 個・水平)。 */
export function startDraw(shape: DrawShape): DrawState {
  return { shape, orientation: 'horizontal', frame: null, points: [], rect: null, closed: false, height: DEFAULT_HEIGHT.horizontal, selected: null, editId: null, scale: UNIT };
}

/** 保存した描画の編集(形が決まった状態から)。局所の値にスケールを掛けた面の座標で持つ。 */
export function startEdit(id: string, spec: DrawSpec, frame: DrawFrame, scale: { readonly x: number; readonly y: number; readonly z: number }): DrawState {
  const sx = scale.x || 1;
  const sy = scale.y || 1;
  const sz = scale.z || 1;
  return {
    shape: spec.shape,
    orientation: spec.orientation,
    frame,
    points: spec.points.map(([x, y]): Point2 => [x * sx, y * sy]),
    rect: null,
    closed: true,
    height: pinHeight(spec.height * sz),
    selected: null,
    editId: id,
    scale: { x: sx, y: sy, z: sz },
  };
}

export function drawPhase(s: DrawState): DrawPhase {
  if (s.closed) return 'ready';
  return s.points.length > 0 || s.rect !== null ? 'placing' : 'empty';
}

/** 向き: 頂点 0 個のときだけ替え、高さをその向きの既定にする。 */
export function setOrientation(s: DrawState, orientation: DrawOrientation): DrawState {
  if (drawPhase(s) !== 'empty' || s.orientation === orientation) return s;
  return { ...s, orientation, height: DEFAULT_HEIGHT[orientation] };
}

/** 高さ(0.01〜100 m・0.001 m の丸め)。範囲の外・数でなければ拒む。 */
export function setHeight(s: DrawState, h: number): DrawState | null {
  const v = clampHeight(h);
  return v === null ? null : { ...s, height: v };
}

// ---- 多角形 ----

export function beginPolygon(s: DrawState, frame: DrawFrame, p: Point2): DrawState {
  return { ...s, frame, points: [p], rect: null, closed: false, selected: null };
}

/** 3 個以上で最初の頂点から 10 px 以内なら閉じ、そうでなければ足す。直前と同じ点は足さない。上限・自己交差は拒む。 */
export function addPoint(s: DrawState, p: Point2, pxToFirst: number): DrawStep {
  if (s.shape !== 'polygon' || s.closed || s.frame === null) return ok(s);
  if (s.points.length >= 3 && pxToFirst <= DRAW_PX.close) return closePolygon(s);
  const last = s.points[s.points.length - 1];
  if (last !== undefined && Math.abs(last[0] - p[0]) < EPS && Math.abs(last[1] - p[1]) < EPS) return ok(s);
  if (s.points.length >= DRAW_LIMITS.maxPoints) return no(s, 'limit');
  const points = [...s.points, p];
  if (selfIntersects(points, false)) return no(s, 'selfIntersect');
  return ok({ ...s, points });
}

/** 閉じる(Enter・ダブルクリック・最初の頂点・パネルのボタン)。3 個未満は何もしない。閉じた形が交われば拒む。 */
export function closePolygon(s: DrawState): DrawStep {
  if (s.shape !== 'polygon' || s.closed || s.points.length < 3) return ok(s);
  if (selfIntersects(s.points, true)) return no(s, 'selfIntersect');
  return ok({ ...s, closed: true, selected: null });
}

/** Backspace: 置いている途中の最後の頂点を消す(1 個なら頂点 0 個へ)。 */
export function popPoint(s: DrawState): DrawState {
  if (s.closed || s.points.length === 0) return s;
  return s.points.length <= 1 ? clearDraw(s) : { ...s, points: s.points.slice(0, -1) };
}

// ---- 矩形 ----

export function beginRect(s: DrawState, frame: DrawFrame, p: Point2): DrawState {
  return { ...s, frame, points: [], rect: { start: p, current: p, pressed: true }, closed: false, selected: null };
}

export function moveRect(s: DrawState, p: Point2): DrawState {
  return s.rect === null ? s : { ...s, rect: { ...s.rect, current: p } };
}

function placeRect(s: DrawState, start: Point2, end: Point2): DrawState {
  return { ...s, points: rectCorners(start, end), rect: null, closed: true, selected: null };
}

/** 離した: クリック(5 px 未満)・小さすぎる・面と交わらないなら 1 つ目の角を置いて待ち、そうでなければ置く。 */
export function releaseRect(s: DrawState, p: Point2 | null, click: boolean): DrawState {
  const r = s.rect;
  if (r === null || !r.pressed) return s;
  if (p === null || click || rectTooSmall(r.start, p)) return { ...s, rect: { start: r.start, current: p ?? r.current, pressed: false } };
  return placeRect(s, r.start, p);
}

/** 待ちの 2 回目のクリック: 小さすぎれば拒んで待つ。 */
export function clickRect(s: DrawState, p: Point2 | null): DrawStep {
  const r = s.rect;
  if (r === null || r.pressed) return ok(s);
  if (p === null) return no(s, 'noPlane');
  if (rectTooSmall(r.start, p)) return no({ ...s, rect: { ...r, current: p } }, 'tooSmall');
  return ok(placeRect(s, r.start, p));
}

// ---- 形を直す ----

/** 頂点を動かす(交わっても返す。離した時点で呼び手が selfIntersects を見る)。 */
export function moveVertex(s: DrawState, i: number, p: Point2): DrawState {
  if (i < 0 || i >= s.points.length) return s;
  return { ...s, points: s.points.map((q, k) => (k === i ? p : q)), selected: i };
}

/** 辺 edge(頂点 edge と次の頂点の間)に頂点を足し、その頂点を選ぶ。上限なら拒む。 */
export function insertVertex(s: DrawState, edge: number, p: Point2): DrawStep {
  if (s.shape !== 'polygon' || !s.closed) return ok(s);
  if (s.points.length >= DRAW_LIMITS.maxPoints) return no(s, 'limit');
  const points = [...s.points.slice(0, edge + 1), p, ...s.points.slice(edge + 1)];
  return ok({ ...s, points, selected: edge + 1 });
}

/** 矩形の角を動かす: 向かいの角 opposite(押した時の矩形の対角)を固定し、辺は下限(0.05 m)で止める。4 隅は反時計回りに並べ直す。 */
export function moveCorner(s: DrawState, opposite: Point2, p: Point2): DrawState {
  if (s.shape !== 'rect' || s.points.length !== 4) return s;
  const m = DRAW_LIMITS.minRectSide;
  const sx = p[0] >= opposite[0] ? 1 : -1;
  const sy = p[1] >= opposite[1] ? 1 : -1;
  const x = Math.abs(p[0] - opposite[0]) < m ? opposite[0] + sx * m : p[0];
  const y = Math.abs(p[1] - opposite[1]) < m ? opposite[1] + sy * m : p[1];
  return { ...s, points: rectCorners(opposite, [x, y]), selected: null };
}

/** 頂点を消す(閉じた多角形で 4 個以上のときだけ。結果が交われば拒む)。 */
export function removeVertex(s: DrawState, i: number): DrawStep {
  if (s.shape !== 'polygon' || !s.closed || i < 0 || i >= s.points.length) return ok(s);
  if (s.points.length <= 3) return no(s, 'minVertices');
  const points = s.points.filter((_, k) => k !== i);
  if (selfIntersects(points, true)) return no(s, 'selfIntersect');
  return ok({ ...s, points, selected: null });
}

export function selectVertex(s: DrawState, i: number | null): DrawState {
  return s.selected === i ? s : { ...s, selected: i };
}

/** Escape: 置いている途中なら頂点 0 個へ(形が決まった後は変えない)。 */
export function discardPlacing(s: DrawState): DrawState {
  return drawPhase(s) === 'placing' ? clearDraw(s) : s;
}

/** 描き直す: 頂点 0 個へ(形・向き・編集の ID・スケールは保つ)。 */
export function clearDraw(s: DrawState): DrawState {
  return { ...s, frame: null, points: [], rect: null, closed: false, selected: null };
}

// ---- 計測値と図形 ----

export interface DrawMeasures {
  /** 形が決まる前の置いた辺の和(m)。 */
  readonly length: number;
  readonly perimeter: number;
  readonly area: number;
  readonly volume: number;
}

/** 計測値(形が決まる前は全長だけ。矩形の置いている途中は今の対角の矩形)。 */
export function drawMeasures(s: DrawState): DrawMeasures {
  if (s.closed) {
    const area = polygonArea(s.points);
    return { length: 0, perimeter: polygonPerimeter(s.points, true), area, volume: area * s.height };
  }
  if (s.rect !== null) {
    const pts = rectCorners(s.rect.start, s.rect.current);
    return { length: polygonPerimeter(pts, true), perimeter: 0, area: 0, volume: 0 };
  }
  return { length: polygonPerimeter(s.points, false), perimeter: 0, area: 0, volume: 0 };
}

/** 置いている途中の図形(面の座標)。 */
export interface DrawFigure {
  /** 置いた辺(実線)。 */
  readonly solid: readonly (readonly [Point2, Point2])[];
  /** 仮の辺・戻る辺・矩形の下書きの 4 辺(破線)。 */
  readonly dashed: readonly (readonly [Point2, Point2])[];
  /** 閉じられるときの最初の頂点。 */
  readonly closable: Point2 | null;
  /** 受け付けない位置(破線を赤で描く)。 */
  readonly invalid: boolean;
}

const EMPTY_FIGURE: DrawFigure = { solid: [], dashed: [], closable: null, invalid: false };

/** 置いている途中の図形(bundle-editor draftFigure と同じ規則)。cursor はカーソルの面の座標、pxToFirst は最初の頂点までの画面の距離。 */
export function draftFigure(s: DrawState, cursor: Point2 | null, pxToFirst: number): DrawFigure {
  if (s.closed) return EMPTY_FIGURE;
  if (s.rect !== null) {
    const c = rectCorners(s.rect.start, s.rect.current);
    return { solid: [], dashed: c.map((p, i) => [p, c[(i + 1) % 4]!] as const), closable: null, invalid: false };
  }
  const pts = s.points;
  if (pts.length === 0) return EMPTY_FIGURE;
  const solid = pts.slice(1).map((p, i) => [pts[i]!, p] as const);
  const closable = pts.length >= 3 && pxToFirst <= DRAW_PX.close ? pts[0]! : null;
  if (cursor === null) return { solid, dashed: [], closable, invalid: false };
  const dashed: (readonly [Point2, Point2])[] = [[pts[pts.length - 1]!, cursor]];
  if (pts.length >= 3) dashed.push([cursor, pts[0]!]);
  const invalid = closable !== null ? selfIntersects(pts, true) : selfIntersects([...pts, cursor], false);
  return { solid, dashed, closable, invalid };
}

// ---- 取っ手 ----

export type DrawHandleKind = 'vertex' | 'mid' | 'corner' | 'height';

export interface DrawHandle {
  readonly kind: DrawHandleKind;
  /** 頂点・角の番号、中点はその辺の始まりの頂点の番号、高さは 0。 */
  readonly index: number;
  /** サイト座標。 */
  readonly at: Vec3;
  /** 画面の px と奥行き。 */
  readonly x: number;
  readonly y: number;
  readonly depth: number;
}

/** 点を画面へ写す口(奥行きが 0 以下なら null)。 */
export type DrawProject = (p: Vec3) => { readonly x: number; readonly y: number; readonly depth: number } | null;

/** 形が決まったときの取っ手(多角形は頂点と中点、矩形は角、両方に上面の重心の高さ)。画面へ写せないものは置かない。 */
export function placeDrawHandles(s: DrawState, project: DrawProject): DrawHandle[] {
  const f = s.frame;
  if (!s.closed || f === null) return [];
  const out: DrawHandle[] = [];
  const put = (kind: DrawHandleKind, index: number, p: Point2, h = 0): void => {
    const at = toWorld(f, p, h);
    const px = project(at);
    if (px !== null && px.depth > 0) out.push({ kind, index, at, x: px.x, y: px.y, depth: px.depth });
  };
  const n = s.points.length;
  s.points.forEach((p, i) => put(s.shape === 'rect' ? 'corner' : 'vertex', i, p));
  if (s.shape === 'polygon') {
    s.points.forEach((p, i) => {
      const q = s.points[(i + 1) % n]!;
      put('mid', i, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    });
  }
  put('height', 0, centroid(s.points), s.height);
  return out;
}

const HANDLE_RANK: Readonly<Record<DrawHandleKind, number>> = { height: 0, vertex: 1, corner: 1, mid: 2 };

/** 当たり(12 px 以内)。高さ → 頂点・角 → 中点の順で、同じ順位は近い方。 */
export function pickDrawHandle(handles: readonly DrawHandle[], x: number, y: number): DrawHandle | null {
  let best: DrawHandle | null = null;
  let bestKey = Infinity;
  for (const h of handles) {
    const d = Math.hypot(h.x - x, h.y - y);
    if (d > DRAW_PX.handle) continue;
    const key = HANDLE_RANK[h.kind] * 1000 + d;
    if (key < bestKey) {
      best = h;
      bestKey = key;
    }
  }
  return best;
}
