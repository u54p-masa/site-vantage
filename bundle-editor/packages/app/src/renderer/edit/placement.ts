// 置く道具の状態(詳細設計 §4.26・§5.19・機能設計 §2.17・§2.18・§2.20)。矩形・多角形の頂点を受け、受け付けないときは理由を返す。
// 自己交差・極の判定は core の幾何の入口を使う(書き出しと同じ判定にするため。詳細設計 §1.8)。画面の距離は呼ぶ側(ビュー)が求めて渡す。
import { enclosesPole, isSelfIntersecting, normalizeMask2dShape, unwrapLongitudes, type Mask2dShape, type Point2, type VolumeShape } from '@bundle-editor/core/geometry';
import { MIN_RECT_SIDE, round3 } from './mask-ops.ts';
import type { FreeDraft } from './free-volume.ts';
import type { VerticalDraft } from './vertical-volume.ts';

/** クリックとドラッグの見分け(画面の px)。押してから離すまでの移動がこれ未満ならクリック。全道具で共有する(詳細設計 §2.11)。 */
export const CLICK_PX = 5;
/** 多角形の頂点の上限。 */
export const MAX_POLYGON_POINTS = 64;
/** 最初の頂点で閉じる距離(画面の px)。 */
export const CLOSE_DISTANCE_PX = 10;
/** 2D 矩形の緯度・経度の幅の下限(度)。 */
export const MIN_MASK2D_SPAN_DEG = 0.2;
/** 比較の余裕(浮動小数の誤差で下限ちょうどを落とさない)。 */
const EPS = 1e-9;

/**
 * 受け付けなかった理由(知らせの行に出す)。lonSpan は正距円筒の表示で隣り合う頂点の経度の差が 180° 以上(詳細設計 §4.40)。
 * verticalStacked・verticalFlat は垂直のボリュームの 2 点の水平の距離・高さの差が下限未満(詳細設計 §4.56)。freeCollinear・freeSmall は自由のボリュームの面が決まらない・小さすぎる(詳細設計 §4.71)。
 */
export type RejectReason = 'selfIntersect' | 'pole' | 'limit' | 'noPoint' | 'lonSpan' | 'verticalStacked' | 'verticalFlat' | 'freeCollinear' | 'freeSmall';

/**
 * 2D の経度の持ち方(詳細設計 §2.18): 'short' は短い方の弧で読む(通常の表示)、'continuous' は与えた値のまま続けて読む(正距円筒の表示)。
 * 続けて読む下書きは経度を続けた値で持ち、置き終えるときに [−180, 180) へ畳む。
 */
export type LonMode = 'short' | 'continuous';

/** 置いている途中の多角形(3D は床の xy、2D は [緯度, 経度])。 */
export interface PolygonDraft {
  readonly kind: 'volume' | 'mask2d';
  readonly points: readonly Point2[];
  /** 3D の床の点の高さ(2D は 0)。 */
  readonly floorZ: number;
  /** 2D の経度の持ち方(無ければ 'short')。 */
  readonly lonMode?: LonMode;
}

export type PolygonStep =
  | { readonly kind: 'added'; readonly draft: PolygonDraft }
  | { readonly kind: 'closed'; readonly points: readonly Point2[] }
  | { readonly kind: 'rejected'; readonly reason: RejectReason; readonly draft: PolygonDraft };

/**
 * 置いている途中の矩形(3D は床の xy、2D は [緯度, 経度])。段階は pressed(押している)と armed(1 つ目の角を置き 2 回目を待つ)。
 * current は対角(最後に平面の座標へ直せたカーソルの位置)。
 */
export interface RectDraft {
  readonly kind: 'rect';
  readonly target: 'volume' | 'mask2d';
  readonly phase: 'pressed' | 'armed';
  readonly start: Point2;
  readonly current: Point2;
  /** 3D の床の点の高さ(2D は 0)。 */
  readonly floorZ: number;
  /** 2D の経度の持ち方(無ければ 'short')。 */
  readonly lonMode?: LonMode;
}

/** 置いている途中のもの(EditStore.placing。詳細設計 §2.11。垂直の矩形は §4.56)。 */
export type PlacingDraft = RectDraft | { readonly kind: 'polygon'; readonly draft: PolygonDraft } | VerticalDraft | FreeDraft;

/** 平面の座標で置いているもの(矩形・多角形。垂直の矩形の図形は vertical-volume.ts の verticalDraftFigure)。 */
export type PlanarDraft = Exclude<PlacingDraft, VerticalDraft | FreeDraft>;

/** 矩形の離した時の結果: 置いた(形)か、1 つ目の角を置いて 2 回目を待つ(armed の下書き)。 */
export type RectStep =
  | { readonly kind: 'placed'; readonly shape: Extract<VolumeShape, { type: 'rect' }> | Extract<Mask2dShape, { type: 'rect' }> }
  | { readonly kind: 'armed'; readonly draft: RectDraft };

/** 矩形を始める(押した)。 */
export function startRect(target: RectDraft['target'], start: Point2, floorZ = 0, lonMode: LonMode = 'short'): RectDraft {
  return lonMode === 'short' ? { kind: 'rect', target, phase: 'pressed', start, current: start, floorZ } : { kind: 'rect', target, phase: 'pressed', start, current: start, floorZ, lonMode };
}

/**
 * 矩形の離した時の遷移(詳細設計 §2.11 の図)。current は離した位置の平面の座標(直せなければ null)、click は押してから離すまでの
 * 移動が CLICK_PX 未満だったか。pressed はクリックか小さすぎれば armed へ、armed は小さすぎる・交わらない位置なら armed のまま。
 * 小さすぎるかは置き終えた形の下限(rectVolumeShape・rectMask2dShape が null)で見る。
 */
export function releaseRect(draft: RectDraft, current: Point2 | null, click: boolean): RectStep {
  const armed: RectDraft = { ...draft, phase: 'armed', current: current ?? draft.current };
  if (current === null || (draft.phase === 'pressed' && click)) return { kind: 'armed', draft: armed };
  const shape = draft.target === 'volume' ? rectVolumeShape(draft.start, current) : rectMask2dShape(draft.start, current, draft.lonMode ?? 'short');
  return shape === null ? { kind: 'armed', draft: armed } : { kind: 'placed', shape };
}

/** 平面の座標の線分(3D は床の xy、2D は [緯度, 経度]。2D の辺は経度の短い方の弧で、ビューが splitEdge で細分する)。 */
export type Segment2 = readonly [Point2, Point2];

/**
 * 置いている途中の図形(機能設計 §2.17 の見え方の表の行。平面の座標)。3D への持ち上げと 2D の辺の細分はビューが行う。
 */
export interface DraftFigure {
  /** 押した頂点(矩形は 1 つ目の角)。 */
  readonly points: readonly Point2[];
  /** 閉じられるときの最初の頂点(強調して描く)。閉じられなければ null。 */
  readonly closable: Point2 | null;
  /** 置いた辺(太い実線)。 */
  readonly solid: readonly Segment2[];
  /** 仮の辺・戻る辺・矩形の下書きの 4 辺(破線)。 */
  readonly dashed: readonly Segment2[];
  /** 受け付けない位置(仮の辺・戻る辺を赤で描く)。 */
  readonly invalid: boolean;
}

/**
 * 置いている途中の図形を作る(詳細設計 §4.26)。cursor はカーソルの平面の座標(直せなければ null)、pxToFirst は多角形の最初の頂点から
 * カーソルまでの画面の距離。矩形は下書きの対角(current)で 4 辺を描き、cursor は見ない(動きで current が追う)。
 * 多角形は cursor が null なら仮の辺・戻る辺を描かない。受け付けない位置は頂点を足す・閉じる時と同じ polygonProblem で見る。
 */
export function draftFigure(placing: PlanarDraft, cursor: Point2 | null, pxToFirst: number): DraftFigure {
  if (placing.kind === 'rect') {
    const a = placing.start;
    const b = placing.current;
    const corners: Point2[] = [a, [a[0], b[1]], b, [b[0], a[1]]];
    const dashed = corners.map((p, i): Segment2 => [p, corners[(i + 1) % 4] as Point2]);
    return { points: [a], closable: null, solid: [], dashed, invalid: false };
  }
  const { kind, points } = placing.draft;
  const lonMode = placing.draft.lonMode ?? 'short';
  const solid: Segment2[] = [];
  for (let i = 0; i + 1 < points.length; i++) solid.push([points[i] as Point2, points[i + 1] as Point2]);
  const closable = points.length >= 3 && pxToFirst <= CLOSE_DISTANCE_PX ? (points[0] as Point2) : null;
  if (cursor === null) return { points, closable, solid, dashed: [], invalid: false };
  const last = points[points.length - 1] as Point2;
  const first = points[0] as Point2;
  const dashed: Segment2[] = [[last, cursor]];
  if (points.length >= 3) dashed.push([cursor, first]);
  const problem = closable !== null ? polygonProblem(kind, points, true, lonMode) : polygonProblem(kind, [...points, cursor], false, lonMode);
  // 続けて読む 2D の多角形で隣り合う頂点の経度の差が 180° 以上になる位置も受け付けない位置として赤で描く(頂点を足す・閉じる時と同じ判定)。
  const span = closable !== null ? lonSpanTooWide(placing.draft, last, first) : lonSpanTooWide(placing.draft, last, cursor);
  return { points, closable, solid, dashed, invalid: problem === 'selfIntersect' || problem === 'pole' || span };
}

/**
 * 多角形の頂点の並びが受け付けられない理由(無ければ null)。closing は閉じる時点(極を見る)。
 * 続けて読む並びは畳んでから今の判定に渡す(隣り合う差が 180° 未満なら、短い方の弧で unwrap した並びと続けた並びが一致するため)。
 */
function polygonProblem(kind: PolygonDraft['kind'], raw: readonly Point2[], closing: boolean, lonMode: LonMode = 'short'): RejectReason | null {
  if (raw.length < 3) return null;
  const points = kind === 'mask2d' && lonMode === 'continuous' ? raw.map((p): Point2 => [p[0], wrapLon(p[1])]) : raw;
  if (kind === 'volume') return isSelfIntersecting(points) ? 'selfIntersect' : null;
  if (closing) {
    try {
      normalizeMask2dShape({ id: '', shape: { type: 'polygon', points } });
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
export function startPolygon(kind: PolygonDraft['kind'], first: Point2, floorZ = 0, lonMode: LonMode = 'short'): PolygonDraft {
  return lonMode === 'short' ? { kind, points: [first], floorZ } : { kind, points: [first], floorZ, lonMode };
}

/** 続けて読む 2D の多角形で、2 つの頂点の経度の差の絶対値が 180° 以上か(詳細設計 §4.40)。 */
function lonSpanTooWide(draft: PolygonDraft, a: Point2, b: Point2): boolean {
  return draft.kind === 'mask2d' && draft.lonMode === 'continuous' && Math.abs(b[1] - a[1]) >= 180 - EPS;
}

/**
 * クリック 1 回。最初の頂点から pxToFirst 以内(3 点以上)なら閉じ、そうでなければ頂点を足す。
 * 頂点の上限・自己交差・(閉じるときの)極を拒む。
 */
export function clickPolygon(draft: PolygonDraft, point: Point2, pxToFirst: number): PolygonStep {
  if (draft.points.length >= 3 && pxToFirst <= CLOSE_DISTANCE_PX) return closePolygon(draft);
  // ダブルクリックの 2 回目は同じ位置に来る。頂点を重ねない。
  const last = draft.points[draft.points.length - 1] as Point2;
  if (Math.abs(point[0] - last[0]) < EPS && Math.abs(point[1] - last[1]) < EPS) return { kind: 'added', draft };
  if (draft.points.length >= MAX_POLYGON_POINTS) return { kind: 'rejected', reason: 'limit', draft };
  if (lonSpanTooWide(draft, draft.points[draft.points.length - 1] as Point2, point)) return { kind: 'rejected', reason: 'lonSpan', draft };
  const points = [...draft.points, point];
  const problem = polygonProblem(draft.kind, points, false, draft.lonMode);
  if (problem !== null) return { kind: 'rejected', reason: problem, draft };
  return { kind: 'added', draft: { ...draft, points } };
}

/** 閉じる(Enter・ダブルクリック・最初の頂点)。3 点に満たなければ何もしない(added のまま返す)。 */
export function closePolygon(draft: PolygonDraft): PolygonStep {
  if (draft.points.length < 3) return { kind: 'added', draft };
  if (lonSpanTooWide(draft, draft.points[draft.points.length - 1] as Point2, draft.points[0] as Point2)) return { kind: 'rejected', reason: 'lonSpan', draft };
  const problem = polygonProblem(draft.kind, draft.points, true, draft.lonMode);
  if (problem !== null) return { kind: 'rejected', reason: problem, draft };
  const fold = draft.kind === 'mask2d' && draft.lonMode === 'continuous';
  return { kind: 'closed', points: draft.points.map((p): Point2 => (draft.kind === 'volume' ? [round3(p[0]), round3(p[1])] : [p[0], fold ? wrapLon(p[1]) : p[1]])) };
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
  if (lon >= -180 && lon < 180) return lon === 0 ? 0 : lon;
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return w === 0 ? 0 : w;
}

/** 2 つの経度の差(短い方の弧。−180〜180)。 */
export function lonDelta(from: number, to: number): number {
  return ((((to - from + 540) % 360) + 360) % 360) - 180;
}

/**
 * 2D の矩形: 押した方向と今の方向([緯度, 経度])を対角とする範囲。経度は短い方の弧(lonMode 'continuous' は今の経度 − 始めの経度)を取り、
 * ±180° をまたぐ範囲は lonMin > lonMax。緯度か経度の幅が 0.2° 未満(続けて読むときは 360° 以上も)なら null。
 */
export function rectMask2dShape(start: Point2, current: Point2, lonMode: LonMode = 'short'): Extract<Mask2dShape, { type: 'rect' }> | null {
  const dLat = Math.abs(current[0] - start[0]);
  const dLon = lonMode === 'continuous' ? current[1] - start[1] : lonDelta(start[1], current[1]);
  if (dLat < MIN_MASK2D_SPAN_DEG - EPS || Math.abs(dLon) < MIN_MASK2D_SPAN_DEG - EPS || Math.abs(dLon) >= 360) return null;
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
