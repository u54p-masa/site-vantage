// パノラマの 2D マスクの形の操作(詳細設計 §73.19)。純粋(画面にも main にも依らない)。値は [緯度, 経度](度)。
// 式は bundle-editor の placement.ts・handles.ts・mask-ops.ts・pano-mask-raster.ts・mask-list.ts から写し、次の 3 点だけ変える:
// 経度はドラッグの間ずっと連続の値で読む(継ぎ目で 360° 飛ばない)、矩形の隅・辺は幅 0.2° で止める(反転しない)、
// 中点の追加は 64 点を守る。形の確かめは maskPanoProblem(§73.18.2)に揃える。
import { unwrapLongitudes, type Mask2dShape, type Point2 } from './be-core.ts';
import { MASK_PANO_MAX_POINTS, MASK_PANO_MIN_POINTS, MASK_PANO_MIN_SPAN_DEG, maskPanoProblem, type MaskPanoProblem } from './mask-pano.ts';

type RectShape = Extract<Mask2dShape, { type: 'rect' }>;
type PolygonShape = Extract<Mask2dShape, { type: 'polygon' }>;

/** 比較の余裕(浮動小数の誤差で 0.2° ちょうど・180° ちょうどを取り違えない)。 */
const EPS = 1e-9;
/** 輪郭の分割の目安(度)。 */
export const MASK_PANO_OUTLINE_STEP_DEG = 1;

export type MaskPanoHandle = { kind: 'corner' | 'edge'; index: number } | { kind: 'vertex' | 'midpoint'; index: number } | { kind: 'body' };

/** 経度を (−180, 180] にそろえる(継ぎ目は +180)。 */
export function wrapLonHigh(lon: number): number {
  return lon - 360 * Math.ceil((lon - 180) / 360);
}

/** 2 つの経度の差(短い方の弧。(−180, 180])。ちょうど反対の向きは core の wrapDelta と同じく東(+180)に取る(§73.19.1)。 */
export function lonDelta(from: number, to: number): number {
  return 180 - ((((from - to + 180) % 360) + 360) % 360);
}

const clampLat = (lat: number): number => Math.max(-90, Math.min(90, lat));

/** 矩形の経度の幅(度)。lonMin > lonMax は ±180° を跨ぐ。 */
const rectLonSpan = (s: RectShape): number => (s.lonMin <= s.lonMax ? s.lonMax - s.lonMin : s.lonMax - s.lonMin + 360);

/** 対角の 2 点から矩形を作る(経度は短い方の弧。±180° を跨げば lonMin > lonMax)。緯度か経度の幅が 0.2° 未満なら null(§73.19.1)。 */
export function rectFromCorners(a: Point2, b: Point2): Mask2dShape | null {
  const dLon = lonDelta(a[1], b[1]);
  if (Math.abs(b[0] - a[0]) < MASK_PANO_MIN_SPAN_DEG - EPS || Math.abs(dLon) < MASK_PANO_MIN_SPAN_DEG - EPS) return null;
  const west = dLon >= 0 ? a[1] : a[1] + dLon;
  return {
    type: 'rect',
    latMin: Math.min(a[0], b[0]),
    latMax: Math.max(a[0], b[0]),
    lonMin: wrapLonHigh(west),
    lonMax: wrapLonHigh(west + Math.abs(dLon)),
  };
}

/** 矩形の 4 隅([緯度, 経度]。経度は lonMin から東へ続けた値)。隅 0..3 = (latMin,lonMin)・(latMin,lonMax)・(latMax,lonMax)・(latMax,lonMin)。 */
function rectCornersContinuous(s: RectShape): Point2[] {
  const lonMax = s.lonMin + rectLonSpan(s);
  return [
    [s.latMin, s.lonMin],
    [s.latMin, lonMax],
    [s.latMax, lonMax],
    [s.latMax, s.lonMin],
  ];
}

const mid = (a: Point2, b: Point2): Point2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** ハンドルとその位置(経度は (−180, 180] に畳む)。矩形は隅 0..3・辺 0..3(辺 i は隅 i と i+1 の間)、多角形は頂点と、閉じる辺を含む辺の中点。 */
export function maskPanoHandles(shape: Mask2dShape): readonly { handle: MaskPanoHandle; at: Point2 }[] {
  const out: { handle: MaskPanoHandle; at: Point2 }[] = [];
  const fold = (p: Point2): Point2 => [p[0], wrapLonHigh(p[1])];
  if (shape.type === 'rect') {
    const corners = rectCornersContinuous(shape);
    corners.forEach((c, index) => out.push({ handle: { kind: 'corner', index }, at: fold(c) }));
    corners.forEach((c, index) => out.push({ handle: { kind: 'edge', index }, at: fold(mid(c, corners[(index + 1) % 4] as Point2)) }));
    return out;
  }
  const pts = shape.points;
  pts.forEach((p, index) => out.push({ handle: { kind: 'vertex', index }, at: fold(p) }));
  pts.forEach((p, index) => {
    const q = pts[(index + 1) % pts.length] as Point2;
    out.push({ handle: { kind: 'midpoint', index }, at: fold([(p[0] + q[0]) / 2, p[1] + lonDelta(p[1], q[1]) / 2]) });
  });
  return out;
}

/** 形の確かめ(maskPanoProblem)を通れば形を、外れれば rejected を返す。 */
function checked(shape: Mask2dShape): { shape: Mask2dShape } | { rejected: MaskPanoProblem } {
  const problem = maskPanoProblem(shape);
  return problem === null ? { shape } : { rejected: problem };
}

/**
 * ハンドルのドラッグ(§73.19.2)。start は押した時点の形、from は押した位置、to は今の位置。to の経度は from から連続の値(呼ぶ側が短い弧の差を足し続ける)。
 * 結果の経度は (−180, 180] に畳む。矩形の隅・辺は反対側から 0.2° で止まり、緯度は ±90° で止まる。矩形の経度の幅が 360° に届く、
 * または多角形の隣り合う頂点の連続の経度の差が 180° に届くときは lonSpan。中点は頂点を足して inserted(足した頂点の番号)を返す。
 * 形が問題になるとき(自己交差・極・64 点を超える・矩形の幅)は rejected。
 */
export function dragMaskPano(start: Mask2dShape, handle: MaskPanoHandle, from: Point2, to: Point2): { shape: Mask2dShape; inserted?: number } | { rejected: MaskPanoProblem } {
  const dLat = to[0] - from[0];
  const dLon = to[1] - from[1];
  if (start.type === 'rect') return dragRect(start, handle, dLat, dLon);
  return dragPolygon(start, handle, dLat, dLon);
}

function dragRect(s: RectShape, handle: MaskPanoHandle, dLat: number, dLon: number): { shape: Mask2dShape } | { rejected: MaskPanoProblem } {
  const span = rectLonSpan(s);
  if (handle.kind === 'body') {
    const shift = Math.max(-90 - s.latMin, Math.min(90 - s.latMax, dLat));
    return checked({ type: 'rect', latMin: s.latMin + shift, latMax: s.latMax + shift, lonMin: wrapLonHigh(s.lonMin + dLon), lonMax: wrapLonHigh(s.lonMin + span + dLon) });
  }
  if (handle.kind !== 'corner' && handle.kind !== 'edge') return { shape: s };
  // 隅 0: (latMin, lonMin)・1: (latMin, lonMax)・2: (latMax, lonMax)・3: (latMax, lonMin)。辺 i は隅 i と i+1 の間(0: latMin、1: lonMax、2: latMax、3: lonMin)。
  const i = handle.index;
  const movesLatMin = handle.kind === 'corner' ? i === 0 || i === 1 : i === 0;
  const movesLatMax = handle.kind === 'corner' ? i === 2 || i === 3 : i === 2;
  const movesLonMin = handle.kind === 'corner' ? i === 0 || i === 3 : i === 3;
  const movesLonMax = handle.kind === 'corner' ? i === 1 || i === 2 : i === 1;
  let { latMin, latMax } = s;
  let lonMin = s.lonMin;
  let lonMax = s.lonMin + span; // 連続の値(lonMin から東へ)
  if (movesLatMin) latMin = Math.min(clampLat(latMin + dLat), latMax - MASK_PANO_MIN_SPAN_DEG);
  if (movesLatMax) latMax = Math.max(clampLat(latMax + dLat), latMin + MASK_PANO_MIN_SPAN_DEG);
  if (movesLonMin) lonMin = Math.min(lonMin + dLon, lonMax - MASK_PANO_MIN_SPAN_DEG);
  if (movesLonMax) lonMax = Math.max(lonMax + dLon, lonMin + MASK_PANO_MIN_SPAN_DEG);
  if (lonMax - lonMin >= 360 - EPS) return { rejected: 'lonSpan' };
  return checked({ type: 'rect', latMin, latMax, lonMin: wrapLonHigh(lonMin), lonMax: wrapLonHigh(lonMax) });
}

function dragPolygon(s: PolygonShape, handle: MaskPanoHandle, dLat: number, dLon: number): { shape: Mask2dShape; inserted?: number } | { rejected: MaskPanoProblem } {
  const pts = s.points;
  const n = pts.length;
  if (handle.kind === 'body') {
    const lats = pts.map((p) => p[0]);
    const shift = Math.max(-90 - Math.min(...lats), Math.min(90 - Math.max(...lats), dLat));
    return checked({ type: 'polygon', points: pts.map((p): Point2 => [p[0] + shift, wrapLonHigh(p[1] + dLon)]) });
  }
  if (handle.kind !== 'vertex' && handle.kind !== 'midpoint') return { shape: s };
  // 動かす点の押した時点の位置(連続の経度)と、その点に繋がる辺の相手。
  let origin: Point2;
  let neighbours: Point2[];
  if (handle.kind === 'vertex') {
    origin = pts[handle.index] as Point2;
    neighbours = [pts[(handle.index - 1 + n) % n] as Point2, pts[(handle.index + 1) % n] as Point2];
  } else {
    if (n >= MASK_PANO_MAX_POINTS) return { rejected: 'limit' };
    const p = pts[handle.index] as Point2;
    const q = pts[(handle.index + 1) % n] as Point2;
    origin = [(p[0] + q[0]) / 2, p[1] + lonDelta(p[1], q[1]) / 2];
    neighbours = [p, q];
  }
  const moved: Point2 = [clampLat(origin[0] + dLat), origin[1] + dLon];
  // 隣は押した位置に最も近い 360° の倍数の写しで見る(続けて動かした経度との差が 180° に届けば断る)。
  const near = (lon: number): number => lon + 360 * Math.round((origin[1] - lon) / 360);
  if (neighbours.some((p) => Math.abs(moved[1] - near(p[1])) >= 180 - EPS)) return { rejected: 'lonSpan' };
  const folded: Point2 = [moved[0], wrapLonHigh(moved[1])];
  if (handle.kind === 'vertex') {
    const result = checked({ type: 'polygon', points: pts.map((p, i): Point2 => (i === handle.index ? folded : p)) });
    return result;
  }
  const points: Point2[] = [...pts];
  points.splice(handle.index + 1, 0, folded);
  const result = checked({ type: 'polygon', points });
  return 'rejected' in result ? result : { ...result, inserted: handle.index + 1 };
}

/** 多角形の頂点を除く。3 点なら除けない(tooFew)。矩形と、頂点の番号に無い index(範囲の外・整数でない)は形をそのまま返す。 */
export function removeVertex(shape: Mask2dShape, index: number): Mask2dShape | { rejected: 'tooFew' } {
  if (shape.type !== 'polygon' || !Number.isInteger(index) || index < 0 || index >= shape.points.length) return shape;
  if (shape.points.length <= MASK_PANO_MIN_POINTS) return { rejected: 'tooFew' };
  return { type: 'polygon', points: shape.points.filter((_, i) => i !== index) };
}

/**
 * 矩形を多角形にする(隅 0 を始めに、隅の並びは 0..3。経度は (−180, 180] に畳む)。core は多角形の辺を短い弧で読むので、
 * 経度の辺は幅 ÷ 90° を切り上げた数に等分して途中の点を足し、どの辺も経度の差が 180° 未満になるようにする(狭い矩形は 4 点のまま。§73.19.3)。
 */
export function rectToPolygon(shape: Mask2dShape): Mask2dShape {
  if (shape.type !== 'rect') return shape;
  const [c0, c1, c2, c3] = rectCornersContinuous(shape) as [Point2, Point2, Point2, Point2];
  const segs = Math.max(1, Math.ceil(rectLonSpan(shape) / 90 - EPS));
  const along = (a: Point2, b: Point2): Point2[] => Array.from({ length: segs - 1 }, (_, i): Point2 => [a[0], a[1] + ((b[1] - a[1]) * (i + 1)) / segs]);
  const all: Point2[] = [c0, ...along(c0, c1), c1, c2, ...along(c2, c3), c3];
  return { type: 'polygon', points: all.map((c): Point2 => [c[0], wrapLonHigh(c[1])]) };
}

/** 辺 p → q(緯度経度の直線。経度は短い方の弧)を分けた点の列(端の 2 点を含み、3 点以上)。 */
export function splitEdge(p: Point2, q: Point2): Point2[] {
  const dLon = lonDelta(p[1], q[1]);
  const dLat = q[0] - p[0];
  const n = Math.max(2, Math.ceil(Math.max(Math.abs(dLon), Math.abs(dLat)) / MASK_PANO_OUTLINE_STEP_DEG));
  const out: Point2[] = [];
  for (let i = 0; i <= n; i++) out.push(i === n ? [q[0], wrapLonHigh(q[1])] : [p[0] + (dLat * i) / n, wrapLonHigh(p[1] + (dLon * i) / n)]);
  return out;
}

/** 輪郭(閉じた線。始めの点で終わる。1° ごとに折る。矩形の経度の辺は lonMin から東へ)。 */
export function outlineOf(shape: Mask2dShape): readonly Point2[] {
  let corners: Point2[];
  let lonEdges: boolean;
  if (shape.type === 'rect') {
    // 連続の隅の間を、緯度の辺・経度の辺とも真っ直ぐ分ける(経度の辺は東向き・西向きに連続で進む)。
    corners = rectCornersContinuous(shape);
    lonEdges = true;
  } else {
    corners = shape.points.map((p): Point2 => [p[0], p[1]]);
    lonEdges = false;
  }
  const first = corners[0] as Point2;
  const out: Point2[] = [[first[0], wrapLonHigh(first[1])]];
  corners.forEach((p, i) => {
    const q = corners[(i + 1) % corners.length] as Point2;
    // 矩形は連続の経度なので短い弧に頼らず、そのまま補間する。
    const seg = lonEdges ? splitContinuous(p, q) : splitEdge(p, q);
    out.push(...seg.slice(1));
  });
  return out;
}

/** 連続の経度のまま辺を分ける(矩形用)。 */
function splitContinuous(p: Point2, q: Point2): Point2[] {
  const dLon = q[1] - p[1];
  const dLat = q[0] - p[0];
  const n = Math.max(2, Math.ceil(Math.max(Math.abs(dLon), Math.abs(dLat)) / MASK_PANO_OUTLINE_STEP_DEG));
  const out: Point2[] = [];
  for (let i = 0; i <= n; i++) out.push([p[0] + (dLat * i) / n, wrapLonHigh(p[1] + (dLon * i) / n)]);
  return out;
}

/** マスクの中心([緯度, 経度])。±180° を跨ぐ矩形は継ぎ目の側の中心。多角形は経度を core の unwrapLongitudes でほどいてから平均する。 */
export function centerOf(shape: Mask2dShape): Point2 {
  if (shape.type === 'rect') return [(shape.latMin + shape.latMax) / 2, wrapLonHigh(shape.lonMin + rectLonSpan(shape) / 2)];
  const pts = unwrapLongitudes(shape.points);
  const n = pts.length;
  return [pts.reduce((a, p) => a + p[0], 0) / n, wrapLonHigh(pts.reduce((a, p) => a + p[1], 0) / n)];
}

/** 一覧・名前欄の表示名: 名前があればそれ、無ければ「パノラマのマスク N」(N = 並びの番号 + 1)。 */
export function maskPanoDisplayName(index: number, name: string | undefined, t: (key: string, params?: Record<string, string | number>) => string): string {
  return name !== undefined && name !== '' ? name : t('mask.pano.defaultName', { n: index + 1 });
}

/** 前後の空白を除いた名前のどれとも `prefix + N` が重ならない最小の正の整数 N(スペースクリアの nextHideName と同じ規則。shared から renderer を読まないよう、ここに持つ)。 */
export function nextMaskPanoNumber(names: readonly string[], prefix: string): number {
  const used = new Set(names.map((n) => n.trim()));
  for (let n = 1; ; n++) if (!used.has(`${prefix}${n}`.trim())) return n;
}
