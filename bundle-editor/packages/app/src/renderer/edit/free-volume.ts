// 自由のボリュームの置き方(詳細設計 §4.71・機能設計 §2.30.2)。3 点からの面と矩形、受け付けない形、段階の遷移と下書きの図形を持つ純関数。
// 点はサイト座標の点群の点で、局所座標との行き来は core の frame.ts の値を使う。
import { frameOf, fromLocal, toLocal, type Vec3, type VolumeShape } from '@bundle-editor/core/geometry';
import { NEW_VOLUME_ABOVE, NEW_VOLUME_BELOW, type FreePlaneInput } from './mask-ops.ts';
import type { RejectReason } from './placement.ts';
import { MIN_VERTICAL_RISE, type VerticalFigure } from './vertical-volume.ts';

/** P3 と直線 P1P2 の距離の下限(m。これ未満は面が決まらない。仮の値で実物レビューで直す)。 */
export const MIN_FREE_OFFSET = 0.05;
/** 法線の水平成分の長さがこれ未満なら面をほぼ水平とみなす(仮の値で実物レビューで直す)。 */
export const FLAT_NORMAL = 0.01;
/** 比較の余裕(vertical-volume.ts の EPS と同じ値)。 */
const EPS = 1e-9;

/** 置いている途中の自由の矩形(EditStore.placing)。 */
export interface FreeDraft {
  readonly kind: 'free';
  /** 置いた点(P1 か P1・P2)。 */
  readonly points: readonly [Vec3] | readonly [Vec3, Vec3];
  /** 最後にカーソルの下にあった点(無ければ null)。 */
  readonly current: Vec3 | null;
}

/** 3 点から決めた面と矩形と厚み(丸める前)。 */
export interface FreePlacement {
  readonly plane: FreePlaneInput;
  readonly shape: Extract<VolumeShape, { type: 'rect' }>;
  readonly zBottom: number;
  readonly zTop: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => {
  const n = Math.hypot(a[0], a[1], a[2]);
  // + 0 で −0 を出さない。
  return [a[0] / n + 0, a[1] / n + 0, a[2] / n + 0];
};

/**
 * 3 点 p1・p2・p3 の面と、p1・p2 を対角とする矩形(機能設計 §2.30.2)。法線はカメラの位置 camera が手前(w > 0)になる向きで、w = u × v の右手系。
 * 面の点は p1・p2 の中点。判定の順は 対角の長さ → p3 の距離 → 矩形の幅・奥行き。
 */
export function freePlaneOf(p1: Vec3, p2: Vec3, p3: Vec3, camera: Vec3): FreePlacement | 'freeCollinear' | 'freeSmall' {
  const a = sub(p2, p1);
  const diagonal = Math.hypot(a[0], a[1], a[2]);
  if (diagonal < MIN_VERTICAL_RISE - EPS) return 'freeSmall';
  const c = cross(a, sub(p3, p1));
  const area = Math.hypot(c[0], c[1], c[2]);
  if (area / diagonal < MIN_FREE_OFFSET - EPS) return 'freeCollinear';
  const origin: Vec3 = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2, (p1[2] + p2[2]) / 2];
  let w = unit(c);
  if (dot(sub(camera, origin), w) < 0) w = unit([-w[0], -w[1], -w[2]]);
  // z × n = (−n.y, n.x, 0)。ほぼ水平の面は X 軸を面へ射影する(X − (X·n) n)。
  const u = Math.hypot(w[0], w[1]) < FLAT_NORMAL ? unit([1 - w[0] * w[0], -w[0] * w[1], -w[0] * w[2]]) : unit([-w[1], w[0], 0]);
  const v = cross(w, u);
  const d1 = sub(p1, origin);
  const d2 = sub(p2, origin);
  const [u1, u2, v1, v2] = [dot(d1, u), dot(d2, u), dot(d1, v), dot(d2, v)];
  const width = Math.abs(u2 - u1);
  const depth = Math.abs(v2 - v1);
  if (width < MIN_VERTICAL_RISE - EPS || depth < MIN_VERTICAL_RISE - EPS) return 'freeSmall';
  return {
    plane: { origin, u, w },
    shape: { type: 'rect', center: [(u1 + u2) / 2, (v1 + v2) / 2], width, depth, rotationDeg: 0 },
    zBottom: -NEW_VOLUME_BELOW,
    zTop: NEW_VOLUME_ABOVE,
  };
}

/** 点を 1 つ受けた結果: 段階を進めた・留まった(draft は null を含む。理由つきなら知らせの行に出す)か、置いた。 */
export type FreeStep =
  | { readonly kind: 'draft'; readonly draft: FreeDraft | null; readonly reason: Extract<RejectReason, 'noPoint' | 'freeCollinear' | 'freeSmall'> | null }
  | { readonly kind: 'placed'; readonly placement: FreePlacement };

/** 点を 1 つ受ける遷移(詳細設計 §4.71)。point は離した位置の点(無ければ null)。 */
export function clickFreeStep(draft: FreeDraft | null, point: Vec3 | null, camera: Vec3): FreeStep {
  if (point === null) return { kind: 'draft', draft, reason: 'noPoint' };
  if (draft === null) return { kind: 'draft', draft: { kind: 'free', points: [point], current: point }, reason: null };
  const [p1, p2] = draft.points;
  if (p2 === undefined) {
    const d = sub(point, p1);
    if (Math.hypot(d[0], d[1], d[2]) < MIN_VERTICAL_RISE - EPS) return { kind: 'draft', draft, reason: 'freeSmall' };
    return { kind: 'draft', draft: { kind: 'free', points: [p1, point], current: point }, reason: null };
  }
  const placement = freePlaneOf(p1, p2, point, camera);
  if (typeof placement === 'string') return { kind: 'draft', draft, reason: placement };
  return { kind: 'placed', placement };
}

/**
 * 置いている途中の図形(機能設計 §2.30.2)。P1 の後は P1 からカーソルの点までの破線、P2 の後はカーソルの点で決まる面の上の矩形を先頭で閉じた破線。
 * 受け付けない位置は invalid で、P2 の後は P1・P2 と カーソルの点を結ぶ破線にする。
 */
export function freeDraftFigure(draft: FreeDraft, cursor: Vec3 | null, camera: Vec3): VerticalFigure {
  const [p1, p2] = draft.points;
  const base = { points: draft.points, closable: null, solid: [] } as const;
  if (p2 === undefined) return { ...base, dashed: cursor === null ? [] : [[p1, cursor]], invalid: false };
  if (cursor === null) return { ...base, dashed: [[p1, p2]], invalid: false };
  const placement = freePlaneOf(p1, p2, cursor, camera);
  if (typeof placement === 'string') return { ...base, dashed: [[p1, p2, cursor]], invalid: true };
  const frame = frameOf({ id: '', orientation: 'free', plane: placement.plane });
  const a = toLocal(frame, p1);
  const b = toLocal(frame, p2);
  const corner = (u: number, v: number): Vec3 => fromLocal(frame, [u, v, 0]);
  const ring = [corner(a[0], a[1]), corner(b[0], a[1]), corner(b[0], b[1]), corner(a[0], b[1])];
  return { ...base, dashed: [[...ring, ring[0] as Vec3]], invalid: false };
}
