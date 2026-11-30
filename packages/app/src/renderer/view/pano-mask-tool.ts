// パノラマの 2D マスクの置き方の状態機械(詳細設計 §73.20)。計測の step(measure-tool.ts)と同じく、事象を受けて次の下書きと結果を返す純粋な関数。
// 時刻・座標・「最初の点の近さ」は事象が運び、内部で時計も画面も読まない。
import { enclosesPole, isSelfIntersecting, unwrapLongitudes, type Mask2dShape, type Point2 } from '../../shared/be-core.ts';
import { MASK_PANO_MAX_POINTS, MASK_PANO_MIN_POINTS, maskPanoProblem, type MaskPanoProblem } from '../../shared/mask-pano.ts';
import { rectFromCorners, wrapLonHigh } from '../../shared/mask-pano-shape.ts';
import { DOUBLE_CLICK_MS, DOUBLE_CLICK_PX } from './measure-tool.ts';

/** 多角形を最初の点で閉じる画面の距離(px)。onFirst の判定は呼び手が行う。 */
export const PANO_MASK_CLOSE_PX = 8;

export type PanoMaskDraft = { kind: 'rect'; phase: 'before' } | { kind: 'rect'; phase: 'corner'; first: Point2 } | { kind: 'polygon'; points: readonly Point2[] };

export type PanoMaskToolEvent =
  /** at は押した位置の緯度・経度。onFirst は最初の点の印の上(PANO_MASK_CLOSE_PX 以内)。time・x・y はダブルクリックの判定に使う。 */
  | { type: 'click'; at: Point2; onFirst: boolean; time: number; x: number; y: number }
  | { type: 'dblclick' }
  | { type: 'key'; code: 'Enter' | 'Backspace' | 'Escape' }
  /** 表示しているパノラマが変わった。 */
  | { type: 'panoChanged' };

export interface PanoMaskToolResult {
  draft: PanoMaskDraft;
  /** 置き終えた形(保存へ回す)。 */
  placed?: Mask2dShape;
  /** 受け付けなかった理由(下書きは変えない)。 */
  rejected?: MaskPanoProblem;
  /** 道具を外す(Esc)。 */
  quit?: true;
  /** 置く前に戻した(パノラマが変わった)。 */
  discarded?: true;
}

const EMPTY_RECT: PanoMaskDraft = { kind: 'rect', phase: 'before' };
const EMPTY_POLYGON: PanoMaskDraft = { kind: 'polygon', points: [] };
const EPS = 1e-9;

const reset = (d: PanoMaskDraft): PanoMaskDraft => (d.kind === 'rect' ? EMPTY_RECT : EMPTY_POLYGON);
const hasPoints = (d: PanoMaskDraft): boolean => (d.kind === 'rect' ? d.phase === 'corner' : d.points.length > 0);

/** 足す途中は自己交差だけを見る。極を囲む並びは閉じる時に断る(bundle-editor の polygonProblem と同じ)。 */
function addProblem(points: readonly Point2[]): MaskPanoProblem | null {
  if (points.length < MASK_PANO_MIN_POINTS) return null;
  const unwrapped = unwrapLongitudes(points);
  if (enclosesPole(unwrapped)) return null;
  return isSelfIntersecting(unwrapped) ? 'selfIntersect' : null;
}

/** 閉じる。3 点に満たなければ何も起きない。 */
function close(draft: Extract<PanoMaskDraft, { kind: 'polygon' }>): PanoMaskToolResult {
  if (draft.points.length < MASK_PANO_MIN_POINTS) return { draft };
  const shape: Mask2dShape = { type: 'polygon', points: draft.points.map((p): Point2 => [p[0], p[1]]) };
  const problem = maskPanoProblem(shape);
  if (problem !== null) return { draft, rejected: problem };
  return { draft: EMPTY_POLYGON, placed: shape };
}

function click(draft: PanoMaskDraft, e: Extract<PanoMaskToolEvent, { type: 'click' }>, last: { time: number; x: number; y: number } | null): PanoMaskToolResult {
  const at: Point2 = [e.at[0], wrapLonHigh(e.at[1])];
  if (draft.kind === 'rect') {
    if (draft.phase === 'before') return { draft: { kind: 'rect', phase: 'corner', first: at } };
    const shape = rectFromCorners(draft.first, at);
    if (shape === null) return { draft, rejected: 'tooSmall' };
    const problem = maskPanoProblem(shape);
    if (problem !== null) return { draft, rejected: problem };
    return { draft: EMPTY_RECT, placed: shape };
  }
  const { points } = draft;
  // ダブルクリックの 2 回目は点を足さずに閉じる(3 点未満なら何もしない)。
  const double = last !== null && points.length > 0 && e.time - last.time <= DOUBLE_CLICK_MS && Math.hypot(e.x - last.x, e.y - last.y) <= DOUBLE_CLICK_PX;
  if (double) return close(draft);
  if (e.onFirst && points.length >= MASK_PANO_MIN_POINTS) return close(draft);
  // 最後の点と同じ位置は点を重ねない。
  const tail = points[points.length - 1];
  if (tail !== undefined && Math.abs(at[0] - tail[0]) < EPS && Math.abs(at[1] - tail[1]) < EPS) return { draft };
  if (points.length >= MASK_PANO_MAX_POINTS) return { draft, rejected: 'limit' };
  const next = [...points, at];
  const problem = addProblem(next);
  if (problem !== null) return { draft, rejected: problem };
  return { draft: { kind: 'polygon', points: next } };
}

/** 状態機械の 1 歩(詳細設計 §73.20)。last は 1 つ前のクリック(無ければ null)。 */
export function stepPanoMaskTool(draft: PanoMaskDraft, e: PanoMaskToolEvent, last: { time: number; x: number; y: number } | null): PanoMaskToolResult {
  switch (e.type) {
    case 'click':
      return click(draft, e, last);
    case 'dblclick':
      return draft.kind === 'polygon' ? close(draft) : { draft };
    case 'panoChanged':
      return hasPoints(draft) ? { draft: reset(draft), discarded: true } : { draft };
    case 'key':
      switch (e.code) {
        case 'Enter':
          return draft.kind === 'polygon' ? close(draft) : { draft };
        case 'Backspace':
          if (draft.kind === 'rect') return { draft: draft.phase === 'corner' ? EMPTY_RECT : draft };
          return { draft: draft.points.length === 0 ? draft : draft.points.length === 1 ? EMPTY_POLYGON : { kind: 'polygon', points: draft.points.slice(0, -1) } };
        case 'Escape':
          return { draft: reset(draft), quit: true };
      }
  }
}
