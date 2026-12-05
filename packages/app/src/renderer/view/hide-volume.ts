// スペースクリアの描かない判定の純関数(詳細設計 §62.4・§62.25.4)。立体は姿勢と局所の形で受け、判定は点を局所へ戻してから見る。形の表の原点と詰め方、テクスチャ、ノードの行列、内外の判定、名前の既定、立体を見る視点。
// 3D 表示の枠線の描く項目・線分・見た目・切り取りの平面と定数(詳細設計 §62.14)。three に触らない。
// 判定の順と式は頂点シェーダ(cloud-material.ts の svHidden)と同じにする(移植元は mmview2 pointcloud-hide-volume 詳細設計 §3.3・§4.2)。
import { depthClipPlanes, type DepthSlab } from './crop-mode.ts';
import { DataTexture, FloatType, NearestFilter, RGBAFormat } from 'three';
import type { AffineMatrix12, HideFillMode } from '../../shared/bridge-api.ts';
import { HIDE_VOLUME_LIMITS } from '../../shared/hide-volume.ts';
import { applyHideLocalMap, hideLocalMap, hideOrientationMatrix, type HideLocalMap, type HidePose } from '../../shared/hide-volume-pose.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { Vec2 } from '../volume/polygon.ts';
import type { CloudCamera } from './cloud-camera.ts';
import type { HideSession } from './hide-volume-session.ts';
import { cropAxes, type CropBox } from './crop-box.ts';

export const HIDE_MAX_VOLUMES = HIDE_VOLUME_LIMITS.maxEnabled;
export const HIDE_MAX_VERTICES = HIDE_VOLUME_LIMITS.maxVertices;
/** 形の表の寸法(列 0〜上限−1 が局所の頂点、上限が局所の外接矩形、上限+1 が高さと頂点の数、上限+2〜+4 が写像の 3 行。詳細設計 §62.25.4)。 */
export const HIDE_TABLE_WIDTH = HIDE_MAX_VERTICES + 5;
/** 形の表の行の数: 除去の立体の上限の行と、作成・編集中の立体の 1 行(詳細設計 §62.26.2)。 */
export const HIDE_TABLE_HEIGHT = HIDE_MAX_VOLUMES + 1;
/** 作成・編集中の立体の行(除去の行の後。詳細設計 §62.26.2)。 */
export const HIDE_EDIT_ROW = HIDE_MAX_VOLUMES;
/** ハイライトの色(マゼンタ #ff00ff の各成分 0〜1。mmview2 と同じ。詳細設計 §62.26.2)。 */
export const HIDE_HIGHLIGHT_RGB: readonly [number, number, number] = [1, 0, 1];

/** 作成・編集中の点群の見せ方(機能設計 §62.4.11)。 */
export interface HidePointDisplay {
  /** 中の点だけを描く(外の点を描かない)。 */
  readonly insideOnly: boolean;
  /** 中の点をマゼンタで描く。 */
  readonly highlight: boolean;
}

/** 点の見せ方の結果: 除去で描かない・外なので描かない・マゼンタで描く・元の色で描く(詳細設計 §62.26.2。頂点シェーダと同じ順)。 */
export type HidePointOutcome = 'removed' | 'outside' | 'highlight' | 'normal';

/** 描かない判定に使う形: 姿勢と局所の形(頂点・下・上)。HideVolume は構造で当てはまる。 */
export interface HideShape extends HidePose {
  readonly vertices: readonly Vec2[];
  readonly bottom: number;
  readonly top: number;
}

/** 局所の頂点(先頭の上限まで)を局所の z に置いてサイト座標へ写した点(倍精度。§62.25.6)。 */
export function hideSitePoints(shape: HidePose & { readonly vertices: readonly Vec2[] }, z: number): Vec3[] {
  const r = hideOrientationMatrix(shape.orientationDeg);
  const o = shape.origin;
  return shape.vertices.slice(0, HIDE_MAX_VERTICES).map(([x, y]): Vec3 => [o[0] + r[0] * x + r[1] * y + r[2] * z, o[1] + r[3] * x + r[4] * y + r[5] * z, o[2] + r[6] * x + r[7] * y + r[8] * z]);
}

/** 底面と上面の頂点を写したサイト座標(底面、続いて上面)。 */
const cornerPoints = (s: HideShape): Vec3[] => [...hideSitePoints(s, s.bottom), ...hideSitePoints(s, s.top)];

/** 形の表の原点: 先頭の上限の立体と作成・編集中の立体(あれば)の底面と上面の頂点を写した点の x・y・z の最小を 1 m に切り下げた値。どちらも無ければ原点。 */
export function hideOrigin(shapes: readonly HideShape[], edit: HideShape | null = null): Vec3 {
  const all = edit === null ? shapes.slice(0, HIDE_MAX_VOLUMES) : [...shapes.slice(0, HIDE_MAX_VOLUMES), edit];
  if (all.length === 0) return [0, 0, 0];
  let x = Infinity;
  let y = Infinity;
  let z = Infinity;
  for (const s of all) {
    for (const p of cornerPoints(s)) {
      x = Math.min(x, p[0]);
      y = Math.min(y, p[1]);
      z = Math.min(z, p[2]);
    }
  }
  return [Math.floor(x), Math.floor(y), Math.floor(z)];
}

/** 局所の頂点の外接矩形 [minX, minY, maxX, maxY]。 */
function localBounds(verts: readonly Vec2[]): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of verts) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return [minX, minY, maxX, maxY];
}

/**
 * 形の表を詰める(RGBA × 幅 × 高さ。使わない画素は 0。詳細設計 §62.25.4)。行ごとに局所の頂点 (x, y, 0, 0)・局所の外接矩形・(下, 上, n, 0)・
 * 写像の 3 行(Rᵀ の i 行目, 基準の点の i 成分 − 表の原点の i 成分)。相対は倍精度で引いてから単精度に入れる。上限を超える立体と頂点は切る。
 * 作成・編集中の立体(edit)は除去の行の後の HIDE_EDIT_ROW に同じ形で詰める(詳細設計 §62.26.2)。
 */
export function packHideTable(shapes: readonly HideShape[], origin: Vec3, out: Float32Array = new Float32Array(HIDE_TABLE_WIDTH * HIDE_TABLE_HEIGHT * 4), edit: HideShape | null = null): Float32Array {
  out.fill(0);
  const rows: [HideShape, number][] = shapes.slice(0, HIDE_MAX_VOLUMES).map((s, row) => [s, row]);
  if (edit !== null) rows.push([edit, HIDE_EDIT_ROW]);
  rows.forEach(([s, row]) => {
    const verts = s.vertices.slice(0, HIDE_MAX_VERTICES);
    verts.forEach(([x, y], col) => {
      const i = (row * HIDE_TABLE_WIDTH + col) * 4;
      out[i] = x;
      out[i + 1] = y;
    });
    const b = (row * HIDE_TABLE_WIDTH + HIDE_MAX_VERTICES) * 4;
    out.set(localBounds(verts), b);
    out.set([s.bottom, s.top, verts.length, 0], b + 4);
    const m = hideLocalMap(s);
    for (let k = 0; k < 3; k++) out.set([m[k * 4]!, m[k * 4 + 1]!, m[k * 4 + 2]!, m[k * 4 + 3]! - origin[k]!], b + 8 + k * 4);
  });
  return out;
}
/** 寸法を固定した形の表のテクスチャ(作り直さない)。 */
export function createHideTexture(): DataTexture {
  const t = new DataTexture(new Float32Array(HIDE_TABLE_WIDTH * HIDE_TABLE_HEIGHT * 4), HIDE_TABLE_WIDTH, HIDE_TABLE_HEIGHT, RGBAFormat, FloatType);
  t.minFilter = NearestFilter;
  t.magFilter = NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** ノードの座標 l → (M · (l + nodeMin)) − origin の行優先 12 項目(倍精度で合成する)。 */
export function hideNodeMatrix(origin: Vec3, m: AffineMatrix12, nodeMin: Vec3): number[] {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) {
    const a = m[r * 4]!;
    const b = m[r * 4 + 1]!;
    const c = m[r * 4 + 2]!;
    out.push(a, b, c, a * nodeMin[0] + b * nodeMin[1] + c * nodeMin[2] + m[r * 4 + 3]! - origin[r]!);
  }
  return out;
}

/** 判定の前処理をした形(写像の 12 値・局所の外接矩形・頂点)。 */
interface PreparedShape {
  readonly map: HideLocalMap;
  readonly bounds: readonly [number, number, number, number];
  readonly verts: readonly Vec2[];
  readonly bottom: number;
  readonly top: number;
}

const prepare = (shape: HideShape): PreparedShape => {
  const verts = shape.vertices.slice(0, HIDE_MAX_VERTICES);
  return { map: hideLocalMap(shape), bounds: localBounds(verts), verts, bottom: shape.bottom, top: shape.top };
};

/** 局所へ戻した点で、頂点シェーダと同じ順(高さ → 外接矩形 → 偶奇)と同じ交差の式で中か。 */
function preparedContains(s: PreparedShape, p: Vec3): boolean {
  const [qx, qy, qz] = applyHideLocalMap(s.map, p);
  if (qz < s.bottom || qz > s.top) return false;
  const [minX, minY, maxX, maxY] = s.bounds;
  if (qx < minX || qy < minY || qx > maxX || qy > maxY) return false;
  const verts = s.verts;
  let inside = false;
  let a = verts[verts.length - 1]!;
  for (const c of verts) {
    if (c[1] > qy !== a[1] > qy && qx < ((a[0] - c[0]) * (qy - c[1])) / (a[1] - c[1]) + c[0]) inside = !inside;
    a = c;
  }
  return inside;
}

/** サイト座標の点 p が立体の中か: applyHideLocalMap で局所へ戻してから §62.5 のシェーダと同じ 3 段を倍精度で見る(§62.25.4)。 */
export function shapeContains(shape: HideShape, p: Vec3): boolean {
  return preparedContains(prepare(shape), p);
}

/** 立体の列(配列の同一性)ごとの前処理の控え。呼び手は列を作り直して渡し、同じ配列の中身を書き換えない。 */
const prepared = new WeakMap<readonly HideShape[], readonly PreparedShape[]>();

/** 先頭の上限の立体のどれかの中か(サイト座標)。点ごとには三角関数を求めない(§62.25.4)。 */
export function hiddenByShapes(shapes: readonly HideShape[], p: Vec3): boolean {
  if (shapes.length === 0) return false;
  let list = prepared.get(shapes);
  if (list === undefined) {
    list = shapes.slice(0, HIDE_MAX_VOLUMES).map(prepare);
    prepared.set(shapes, list);
  }
  return list.some((s) => preparedContains(s, p));
}

/**
 * 作成・編集中の点群の見せ方での点の結果(サイト座標。頂点シェーダの main と同じ順。詳細設計 §62.26.2): 除去の立体のどれかの中なら removed(見せ方によらない)、
 * 作成・編集中の立体が無いか見せ方が 2 つとも偽なら normal、外で insideOnly なら outside、中で highlight なら highlight、ほかは normal。
 */
export function hidePointOutcome(p: Vec3, shapes: readonly HideShape[], edit: HideShape | null, display: HidePointDisplay): HidePointOutcome {
  if (hiddenByShapes(shapes, p)) return 'removed';
  if (edit === null || (!display.insideOnly && !display.highlight)) return 'normal';
  const inside = shapeContains(edit, p);
  if (!inside && display.insideOnly) return 'outside';
  return inside && display.highlight ? 'highlight' : 'normal';
}

/** 前後の空白を除いた名前のどれとも一致しない format(N) の最小の正の整数 N の名前。 */
export function nextHideName(names: readonly string[], format: (n: number) => string): string {
  const used = new Set(names.map((n) => n.trim()));
  for (let n = 1; ; n++) {
    const name = format(n);
    if (!used.has(name.trim())) return name;
  }
}

/** 立体の箱: 底面と上面の頂点を写した点を包むサイトの軸の箱(詳細設計 §62.4・§62.25.4)。 */
export function hideVolumeBox(v: HideShape): { readonly min: Vec3; readonly max: Vec3 } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of cornerPoints(v)) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, p[k]!);
      max[k] = Math.max(max[k]!, p[k]!);
    }
  }
  return { min: [min[0]!, min[1]!, min[2]!], max: [max[0]!, max[1]!, max[2]!] };
}

/** 立体を見る視点の定数(mmview2 computePcHideViewpoint と同じ値)。 */
export const HIDE_VIEWPOINT = { elevationDeg: 45, minRadius: 0.25, minDistance: 1, overheadEps: 0.01 } as const;

const DEG = Math.PI / 180;

/** 実効の視野角(度): 縦と横(縦と縦横比から)の小さいほう。縦が有限の正でなければ 90、縦横比が有限の正でなければ 1 として求める。 */
export function effectiveFovDeg(fovV: number, aspect: number): number {
  const v = Number.isFinite(fovV) && fovV > 0 ? fovV : 90;
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const h = (2 * Math.atan(Math.tan((v * DEG) / 2) * a)) / DEG;
  return Math.min(v, h);
}

/** 立体を見る視点(mmview2 computePcHideViewpoint): 注視点は箱の中心、仰角 45°、方位は注視点から今の視点への水平の向き、
 * 距離は max(max(対角 ÷ 2, 0.25) ÷ sin(実効の視野角 ÷ 2), 1)。返すカメラは注視点を向き、fov は今の値(平行投影の見える高さは持たせない)。 */
export function hideViewpoint(box: { readonly min: Vec3; readonly max: Vec3 }, camera: CloudCamera, aspect: number): { readonly camera: CloudCamera; readonly target: Vec3 } {
  const { min, max } = box;
  const c: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const r = Math.max(Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2, HIDE_VIEWPOINT.minRadius);
  const theta = effectiveFovDeg(camera.fov, aspect);
  const d = Math.max(r / Math.sin((theta * DEG) / 2), HIDE_VIEWPOINT.minDistance);
  const dx = camera.position[0] - c[0];
  const dy = camera.position[1] - c[1];
  const horizontal = Math.hypot(dx, dy);
  const [ux, uy] = horizontal < HIDE_VIEWPOINT.overheadEps ? [-Math.cos(camera.yaw * DEG), -Math.sin(camera.yaw * DEG)] : [dx / horizontal, dy / horizontal];
  const e = HIDE_VIEWPOINT.elevationDeg * DEG;
  const along = d * Math.cos(e);
  const position: Vec3 = [c[0] + along * ux, c[1] + along * uy, c[2] + d * Math.sin(e)];
  const yaw = ((((Math.atan2(-uy, -ux) / DEG) % 360) + 360) % 360);
  return { camera: { position, yaw, pitch: -HIDE_VIEWPOINT.elevationDeg, fov: camera.fov }, target: c };
}

// ---- 3D 表示の枠線(詳細設計 §62.14)----

/** 枠線の色(水色。mmview2 PC_HIDE_VOLUME_LINE_COLOR。プレビューも同じ色)。 */
export const HIDE_OUTLINE_COLOR = 0x00e5ff;
/** 行のホバーの枠線の色(マゼンタ。mmview2 PC_HIDE_VOLUME_HOVER_LINE_COLOR)。 */
export const HIDE_OUTLINE_HOVER_COLOR = 0xff00ff;
/**
 * マスクの輪郭の色(スペースクリアの水色・マゼンタ・黄と見分けがつく橙。詳細設計 §73.6.1)。3D の区画の輪郭の層(viewport.ts)と
 * 写真の上のパノラマのマスクの層(pano-mask-layer.ts。§73.23.5)が同じ値を読む。
 */
export const MASK_OUTLINE_COLOR = 0xff8c1a;
/** 線の太さ(画面の CSS px。どの行も同じ)。 */
export const HIDE_OUTLINE_PX = 1.5;
/** プレビューの線の太さ(底面と、上面・縦の辺。画面の CSS px)。 */
export const HIDE_PREVIEW_PX = { bottom: 4, rest: 1.5 } as const;
/** 隠れた部分の点線の刻み(現場の m。mmview2 PC_HIDE_HIDDEN_DASH_SIZE・GAP_SIZE)。 */
export const HIDE_OUTLINE_DASH_M = { dash: 0.07, gap: 0.05 } as const;

/** 置いた後のセッションの形(id は直している立体の ID、追加は null。姿勢と局所の形)。 */
export interface HideOutlineSession extends HidePose {
  readonly id: string | null;
  readonly vertices: readonly Vec2[];
  readonly bottom: number;
  readonly top: number;
}

/** 輪郭の層が描く立体(HideVolume はこの形を含む。客の立体もこの形で渡す。詳細設計 §62.28.5)。 */
export type HideOutlineVolume = HidePose & { readonly id: string; readonly vertices: readonly Vec2[]; readonly bottom: number; readonly top: number };

/** 枠線の層へ渡す状態(詳細設計 §62.14.2)。 */
export interface HideVolumeLayerState {
  readonly volumes: readonly HideOutlineVolume[];
  /** 形状の表示が入っている立体の ID。 */
  readonly outlined: ReadonlySet<string>;
  readonly hoverId: string | null;
  readonly session: HideOutlineSession | null;
  /** 塗る範囲(無ければ底面だけ。詳細設計 §62.24.5)。hideOutlineItems は見ない。 */
  readonly fill?: HideFillMode;
}

/** 描く項目 1 つ(id は追加のセッションなら null。姿勢と局所の形)。 */
export interface HideOutlineItem extends HidePose {
  readonly id: string | null;
  readonly vertices: readonly Vec2[];
  readonly bottom: number;
  readonly top: number;
  readonly hover: boolean;
  readonly preview: boolean;
}

/** 線の見た目。 */
export interface HideOutlineStyle {
  readonly color: number;
  readonly widthPx: number;
}

/** three の Plane の形 [nx, ny, nz, constant](n · p + constant ≥ 0 を残す)。 */
export type HideClipPlane = readonly [number, number, number, number];

/** viewport の輪郭の effect が使う: セッションの形(置く前・セッション無し・客のセッションは null。客の形は客の層が描く。詳細設計 §62.28.5)。 */
export function hideOutlineSession(session: HideSession | null, guest: boolean): HideOutlineSession | null {
  const shape = session?.shape ?? null;
  if (session === null || shape === null || guest) return null;
  return { id: session.targetId, origin: shape.origin, orientationDeg: shape.orientationDeg, vertices: shape.vertices, bottom: shape.bottom, top: shape.top };
}

/** 描く項目: 一覧の順に、形状の表示が入っている立体とホバーの立体を並べ、ホバーの立体を最後へ回す(除去の入切は見ない)。
 * 直している立体は形状の表示によらずその位置でセッションの形(プレビュー)に置き換え、追加のセッションは末尾にプレビューで足す。 */
export function hideOutlineItems(state: HideVolumeLayerState): HideOutlineItem[] {
  const s = state.session;
  const fromSession = (x: HideOutlineSession): HideOutlineItem => ({ id: x.id, origin: x.origin, orientationDeg: x.orientationDeg, vertices: x.vertices, bottom: x.bottom, top: x.top, hover: false, preview: true });
  const out: HideOutlineItem[] = [];
  let hovered: HideOutlineItem | null = null;
  for (const v of state.volumes) {
    if (s !== null && s.id !== null && s.id === v.id) {
      out.push(fromSession(s));
      continue;
    }
    const hover = v.id === state.hoverId;
    if (!hover && !state.outlined.has(v.id)) continue;
    const item: HideOutlineItem = { id: v.id, origin: v.origin, orientationDeg: v.orientationDeg, vertices: v.vertices, bottom: v.bottom, top: v.top, hover, preview: false };
    if (hover) hovered = item;
    else out.push(item);
  }
  if (hovered !== null) out.push(hovered);
  if (s !== null && s.id === null) out.push(fromSession(s));
  return out;
}

/** 上面を描くか(上面が底面より高いときだけ)。 */
export function hideOutlineHasTop(item: Pick<HideOutlineItem, 'bottom' | 'top'>): boolean {
  return item.top > item.bottom;
}

/** 線分の数と、底面の多角形の頂点・続いて上面の多角形の頂点の写したサイト座標(上面を描かないときは底面だけ。試験の口の points)。 */
export function hideOutlinePoints(item: Pick<HideOutlineItem, 'origin' | 'orientationDeg' | 'vertices' | 'bottom' | 'top'>): { readonly segments: number; readonly points: Vec3[] } {
  const top = hideOutlineHasTop(item);
  const points = hideSitePoints(item, item.bottom);
  const n = points.length;
  if (top) points.push(...hideSitePoints(item, item.top));
  return { segments: n * (top ? 3 : 1), points };
}

/** 線分の端点(origin からの相対 m)。底面の閉じた多角形・上面の閉じた多角形・頂点ごとの縦の辺。上面が底面より高くなければ底面だけ。
 * part が 'bottom' なら底面だけ、'rest' なら上面と縦の辺だけ(プレビューは太さが 2 つあるため)。局所の頂点を倍精度で写してから原点を引く(§62.25.6)。 */
export function hideOutlineSegments(item: Pick<HideOutlineItem, 'origin' | 'orientationDeg' | 'vertices' | 'bottom' | 'top'>, origin: Vec3, part: 'all' | 'bottom' | 'rest' = 'all'): Float32Array {
  const top = hideOutlineHasTop(item);
  const withBottom = part !== 'rest';
  const withRest = part !== 'bottom' && top;
  const rel = (z: number): Vec3[] => hideSitePoints(item, z).map(([x, y, w]): Vec3 => [x - origin[0], y - origin[1], w - origin[2]]);
  const lower = rel(item.bottom);
  const upper = withRest ? rel(item.top) : [];
  const n = lower.length;
  const out = new Float32Array(n * ((withBottom ? 1 : 0) + (withRest ? 2 : 0)) * 6);
  let k = 0;
  const put = (p: Vec3): void => {
    out[k++] = p[0];
    out[k++] = p[1];
    out[k++] = p[2];
  };
  for (const ring of [...(withBottom ? [lower] : []), ...(withRest ? [upper] : [])]) {
    ring.forEach((p, i) => {
      put(p);
      put(ring[(i + 1) % n]!);
    });
  }
  if (withRest) {
    lower.forEach((p, i) => {
      put(p);
      put(upper[i]!);
    });
  }
  return out;
}

/** 線の見た目: プレビューは水色で太さは HIDE_PREVIEW_PX の底面の値。ほかはホバーならマゼンタ、でなければ水色で HIDE_OUTLINE_PX。 */
export function hideOutlineStyle(item: Pick<HideOutlineItem, 'hover' | 'preview'>): HideOutlineStyle {
  if (item.preview) return { color: HIDE_OUTLINE_COLOR, widthPx: HIDE_PREVIEW_PX.bottom };
  return { color: item.hover ? HIDE_OUTLINE_HOVER_COLOR : HIDE_OUTLINE_COLOR, widthPx: HIDE_OUTLINE_PX };
}

/** 切り取りの平面: クロップの箱があれば 6 枚、奥行きのスラブがあれば 2 枚(POI の印の出し方と同じ範囲を残す。詳細設計 §10.15.4)。 */
export function hideClipPlanes(box: CropBox | null, depth: DepthSlab | null): HideClipPlane[] {
  const out: HideClipPlane[] = [];
  if (box !== null) {
    const axes = cropAxes(box);
    axes.forEach((u, i) => {
      const h = box.size[i]! / 2;
      const uc = u[0] * box.center[0] + u[1] * box.center[1] + u[2] * box.center[2];
      out.push([u[0], u[1], u[2], h - uc], [-u[0], -u[1], -u[2], h + uc]);
    });
  }
  if (depth !== null) out.push(...depthClipPlanes(depth));
  return out;
}
