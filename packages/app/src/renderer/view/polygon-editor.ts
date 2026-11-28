// ポリゴンの操作の状態機械(詳細設計 §11.7・機能設計 §10.4.4)。操作は新しい状態か拒否の理由を返す。頂点はサイト座標の x・y。
// 判定は最初の頂点を原点にした相対で行う(サイト座標は大きく、外積の桁が落ちるため)。
import { translate, validatePolygon, type PolygonIssue, type Vec2 } from '../volume/polygon.ts';
import { vertexHeight } from '../volume/base-surface.ts';
import { MAX_VERTICES, MIN_VERTICES, VERTEX_RADIUS_M } from '../volume/volume-constants.ts';
import type { VolumeDrawnNode } from './cloud-view.ts';

export interface EditorState {
  readonly vertices: readonly Vec2[];
  readonly closed: boolean;
  /** 選んだ頂点(閉じた後だけ)。 */
  readonly selected: number | null;
}

export const EMPTY_EDITOR: EditorState = { vertices: [], closed: false, selected: null };

export type EditResult = { readonly ok: true; readonly state: EditorState } | { readonly ok: false; readonly reason: PolygonIssue };

/** ドラッグの間の仮の形と判定(issue が null なら受け付けられる形)。 */
export interface DragPreview {
  readonly state: EditorState;
  readonly issue: PolygonIssue | null;
}

function check(vertices: readonly Vec2[], closed: boolean): PolygonIssue | null {
  if (vertices.length === 0) return null;
  const [ox, oy] = vertices[0]!;
  return validatePolygon(translate(vertices, ox, oy), closed);
}

const accept = (state: EditorState): EditResult => {
  const issue = check(state.vertices, state.closed);
  return issue === null ? { ok: true, state } : { ok: false, reason: issue };
};

/** 置いている間: その位置に頂点を足す。 */
export function addVertex(s: EditorState, p: Vec2): EditResult {
  if (s.closed) return { ok: true, state: s };
  if (s.vertices.length >= MAX_VERTICES) return { ok: false, reason: 'tooMany' };
  return accept({ ...s, vertices: [...s.vertices, p] });
}

/** 閉じる(頂点が 3 つ以上)。閉じ方が交差する・面積が小さいなら受け付けない。 */
export function closePolygon(s: EditorState): EditResult {
  if (s.closed) return { ok: true, state: s };
  if (s.vertices.length < MIN_VERTICES) return { ok: false, reason: 'tooSmall' };
  return accept({ ...s, closed: true, selected: null });
}

/** 最後の頂点を取り消す(閉じる前だけ)。 */
export function undoVertex(s: EditorState): EditorState {
  if (s.closed || s.vertices.length === 0) return s;
  return { ...s, vertices: s.vertices.slice(0, -1) };
}

export function selectVertex(s: EditorState, index: number | null): EditorState {
  if (!s.closed) return s;
  return { ...s, selected: index !== null && index >= 0 && index < s.vertices.length ? index : null };
}

/** 頂点を動かした仮の形。 */
export function previewMove(s: EditorState, index: number, p: Vec2): DragPreview {
  const vertices = s.vertices.map((v, i) => (i === index ? p : v));
  const state = { ...s, vertices, selected: index };
  return { state, issue: check(vertices, true) };
}

/** 辺 edge(頂点 edge と edge + 1 の間)に頂点を足して動かした仮の形。足した頂点は edge + 1 番。 */
export function previewInsert(s: EditorState, edge: number, p: Vec2): DragPreview {
  if (s.vertices.length >= MAX_VERTICES) return { state: s, issue: 'tooMany' };
  const vertices = [...s.vertices.slice(0, edge + 1), p, ...s.vertices.slice(edge + 1)];
  const state = { ...s, vertices, selected: edge + 1 };
  return { state, issue: check(vertices, true) };
}

/** ドラッグを離した: 受け付けられる形ならそれを、拒否なら理由を返す(呼び手は操作の前の状態を保つ)。 */
export function commitDrag(preview: DragPreview): EditResult {
  return preview.issue === null ? { ok: true, state: preview.state } : { ok: false, reason: preview.issue };
}

/** 選んだ頂点を消す(閉じた後で、頂点が 4 つ以上)。 */
export function removeVertex(s: EditorState, index: number): EditResult {
  if (!s.closed || index < 0 || index >= s.vertices.length) return { ok: true, state: s };
  if (s.vertices.length <= MIN_VERTICES) return { ok: false, reason: 'tooSmall' };
  return accept({ ...s, vertices: s.vertices.filter((_, i) => i !== index), selected: null });
}

/** 辺の中点(サイト座標)。 */
export function edgeMidpoints(s: EditorState): Vec2[] {
  if (!s.closed) return [];
  const n = s.vertices.length;
  return s.vertices.map((a, i) => {
    const b = s.vertices[(i + 1) % n]!;
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  });
}

/** 仮の高さを求める描いているノード(CloudView.volumeDrawnNodes の形)。 */
export type ProvisionalNode = Pick<VolumeDrawnNode, 'box' | 'offset' | 'matrix' | 'positions'>;

/**
 * 仮の高さ(§11.7): 描いている点のうち頂点から水平距離 0.3 m 以内の z の下位 10% の値(§11.3.2 と同じ関数)。点が無ければ null。
 * 点は positions + offset をデータセット座標とし、matrix でサイト座標へ移す。
 */
export function provisionalHeight(nodes: readonly ProvisionalNode[], x: number, y: number): number | null {
  const r = VERTEX_RADIUS_M;
  const zs: number[] = [];
  for (const n of nodes) {
    if (x < n.box.min[0] - r || x > n.box.max[0] + r || y < n.box.min[1] - r || y > n.box.max[1] + r) continue;
    const e = n.matrix.elements;
    const [ox, oy, oz] = n.offset;
    const p = n.positions;
    for (let i = 0; i + 2 < p.length; i += 3) {
      const dx = p[i]! + ox;
      const dy = p[i + 1]! + oy;
      const dz = p[i + 2]! + oz;
      // three の Matrix4 は列優先。
      const sx = e[0]! * dx + e[4]! * dy + e[8]! * dz + e[12]!;
      const sy = e[1]! * dx + e[5]! * dy + e[9]! * dz + e[13]!;
      if ((sx - x) ** 2 + (sy - y) ** 2 > r * r) continue;
      zs.push(e[2]! * dx + e[6]! * dy + e[10]! * dz + e[14]!);
    }
  }
  return vertexHeight(Float32Array.from(zs));
}
