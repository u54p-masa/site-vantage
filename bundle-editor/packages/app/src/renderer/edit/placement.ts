// 置く道具の状態(詳細設計 §4.26・§5.19・機能設計 §2.17・§2.18・§2.20)。矩形・多角形の頂点を受け、受け付けないときは理由を返す。
// 自己交差・極の判定は core の幾何の入口を使う(書き出しと同じ判定にするため。詳細設計 §1.8)。画面の距離は呼ぶ側(ビュー)が求めて渡す。
import { enclosesPole, isSelfIntersecting, normalizeMask2d, unwrapLongitudes, type Mask2dShape, type Point2, type VolumeShape } from '@bundle-editor/core/geometry';
import { MIN_RECT_SIDE, round3 } from './mask-ops.ts';

/** 多角形の頂点の上限。 */
export const MAX_POLYGON_POINTS = 64;
/** 最初の頂点で閉じる距離(画面の px)。 */
export const CLOSE_DISTANCE_PX = 10;
/** 2D 矩形の緯度・経度の幅の下限(度)。 */
export const MIN_MASK2D_SPAN_DEG = 0.2;
/** 比較の余裕(浮動小数の誤差で下限ちょうどを落とさない)。 */
const EPS = 1e-9;

/** 受け付けなかった理由(知らせの行に出す)。 */
export type RejectReason = 'selfIntersect' | 'pole' | 'limit' | 'noPoint';

/** 置いている途中の多角形(3D は床の xy、2D は [緯度, 経度])。 */
export interface PolygonDraft {
  readonly kind: 'volume' | 'mask2d';
  readonly points: readonly Point2[];
  /** 3D の床の点の高さ(2D は 0)。 */
  readonly floorZ: number;
}

export type PolygonStep =
  | { readonly kind: 'added'; readonly draft: PolygonDraft }
  | { readonly kind: 'closed'; readonly points: readonly Point2[] }
  | { readonly kind: 'rejected'; readonly reason: RejectReason; readonly draft: PolygonDraft };

/** 多角形の頂点の並びが受け付けられない理由(無ければ null)。closing は閉じる時点(極を見る)。 */
function polygonProblem(kind: PolygonDraft['kind'], points: readonly Point2[], closing: boolean): RejectReason | null {
  if (points.length < 3) return null;
  if (kind === 'volume') return isSelfIntersecting(points) ? 'selfIntersect' : null;
  if (closing) {
    try {
      normalizeMask2d({ id: '', shape: { type: 'polygon', points } });
      return null;
    } catch (error) {
      return (error as { code?: string }).code === 'MASK2D_ENCLOSES_POLE' ? 'pole' : 'selfIntersect';
    }
  }
  // 足す途中は自己交差だけを見る。極を囲む並びは閉じる時点で拒む(core の checkMask2dPolygon と同じく極を先に見るので、
  // 極を囲む並びの自己交差はここでは問わない)。
  const unwrapped = unwrapLongitudes(points);
  if (enclosesPole(unwrapped)) return null;
  return isSelfIntersecting(unwrapped) ? 'selfIntersect' : null;
}

/** 多角形を始める(最初の頂点)。 */
export function startPolygon(kind: PolygonDraft['kind'], first: Point2, floorZ = 0): PolygonDraft {
  return { kind, points: [first], floorZ };
}

/**
 * クリック 1 回。最初の頂点から pxToFirst 以内(3 点以上)なら閉じ、そうでなければ頂点を足す。
 * 頂点の上限・自己交差・(閉じるときの)極を拒む。
 */
export function clickPolygon(draft: PolygonDraft, point: Point2, pxToFirst: number): PolygonStep {
  if (draft.points.length >= 3 && pxToFirst <= CLOSE_DISTANCE_PX) return closePolygon(draft);
  if (draft.points.length >= MAX_POLYGON_POINTS) return { kind: 'rejected', reason: 'limit', draft };
  const points = [...draft.points, point];
  const problem = polygonProblem(draft.kind, points, false);
  if (problem !== null) return { kind: 'rejected', reason: problem, draft };
  return { kind: 'added', draft: { ...draft, points } };
}

/** 閉じる(Enter・ダブルクリック・最初の頂点)。3 点に満たなければ何もしない(added のまま返す)。 */
export function closePolygon(draft: PolygonDraft): PolygonStep {
  if (draft.points.length < 3) return { kind: 'added', draft };
  const problem = polygonProblem(draft.kind, draft.points, true);
  if (problem !== null) return { kind: 'rejected', reason: problem, draft };
  return { kind: 'closed', points: draft.points.map((p): Point2 => (draft.kind === 'volume' ? [round3(p[0]), round3(p[1])] : [p[0], p[1]])) };
}

/** Backspace: 置いている途中の最後の頂点を消す(最初の頂点だけなら null = 取りやめ)。 */
export function popPolygon(draft: PolygonDraft): PolygonDraft | null {
  return draft.points.length <= 1 ? null : { ...draft, points: draft.points.slice(0, -1) };
}

/** 3D の矩形: 押した点と今の点を対角とする、サイトの X・Y 軸に沿った長方形。幅か奥行きが 0.05 m 未満なら null。 */
export function rectVolumeShape(start: Point2, current: Point2): Extract<VolumeShape, { type: 'rect' }> | null {
  const width = Math.abs(current[0] - start[0]);
  const depth = Math.abs(current[1] - start[1]);
  if (width < MIN_RECT_SIDE - EPS || depth < MIN_RECT_SIDE - EPS) return null;
  return {
    type: 'rect',
    center: [round3((start[0] + current[0]) / 2), round3((start[1] + current[1]) / 2)],
    width: round3(width),
    depth: round3(depth),
    rotationDeg: 0,
  };
}

/** 経度を [−180, 180) にそろえる。 */
export function wrapLon(lon: number): number {
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return w === 0 ? 0 : w;
}

/** 2 つの経度の差(短い方の弧。−180〜180)。 */
export function lonDelta(from: number, to: number): number {
  return ((((to - from + 540) % 360) + 360) % 360) - 180;
}

/**
 * 2D の矩形: 押した方向と今の方向([緯度, 経度])を対角とする範囲。経度は短い方の弧を取り、±180° をまたぐ範囲は lonMin > lonMax。
 * 緯度か経度の幅が 0.2° 未満なら null。
 */
export function rectMask2dShape(start: Point2, current: Point2): Extract<Mask2dShape, { type: 'rect' }> | null {
  const dLat = Math.abs(current[0] - start[0]);
  const dLon = lonDelta(start[1], current[1]);
  if (dLat < MIN_MASK2D_SPAN_DEG - EPS || Math.abs(dLon) < MIN_MASK2D_SPAN_DEG - EPS) return null;
  const a = start[1];
  const b = start[1] + dLon;
  return {
    type: 'rect',
    latMin: Math.min(start[0], current[0]),
    latMax: Math.max(start[0], current[0]),
    lonMin: wrapLon(Math.min(a, b)),
    lonMax: wrapLon(Math.max(a, b)) === -180 ? 180 : wrapLon(Math.max(a, b)),
  };
}
