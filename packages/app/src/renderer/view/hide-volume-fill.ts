// スペースクリアの立体の縞の塗り(詳細設計 §62.24、機能設計 §62.14.11・§62.14.12)。移植元は mmview2 の pc-hide-volume-scene.ts(drawFillStripes・stripeTexture)と
// pc-hide-volume-geometry.ts(prismSideFaces)。縞の色・幅・不透明度・テクスチャの描き方・側面の UV の決め方は移植元と同じ。
// 純関数だけを置き、WebGL とオブジェクトに触らない(三角形分割と向きの判定に three の ShapeUtils だけを使う)。
import { ShapeUtils, Vector2 } from 'three';
import type { HideFillMode } from '../../shared/bridge-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { Vec2 } from '../volume/polygon.ts';
import { hideOrientationMatrix } from '../../shared/hide-volume-pose.ts';
import { HIDE_MAX_VERTICES, hideOutlineHasTop, hideSitePoints, type HideClipPlane, type HideOutlineItem } from './hide-volume.ts';

/** 縞の 2 色(黄・黒。mmview2 PC_HIDE_FILL_STRIPE_COLORS)。 */
export const HIDE_FILL_STRIPE_COLORS = [0xffd600, 0x000000] as const;
/** 1 本の帯の幅(現場の m)。 */
export const HIDE_FILL_STRIPE_WIDTH_M = 0.1;
export const HIDE_FILL_OPACITY = 0.3;
/** テクスチャの 1 辺の px。 */
export const HIDE_FILL_TEXTURE_PX = 128;
/** 1 枚に入る黄黒の組の数。 */
export const HIDE_FILL_PAIRS_PER_TILE = 2;
/** 1 枚の長さ(m)。帯は x + y が一定の向きなので、x 方向の帯の長さは幅の √2 倍。 */
export const HIDE_FILL_TILE_M = HIDE_FILL_STRIPE_WIDTH_M * Math.SQRT2 * 2 * HIDE_FILL_PAIRS_PER_TILE;

/** 縞を描くのに使う 2D の口(偽の口で呼んだ順を試せるよう、使う口だけを受ける)。 */
export type HideStripeContext = Pick<CanvasRenderingContext2D, 'fillStyle' | 'fillRect' | 'beginPath' | 'moveTo' | 'lineTo' | 'closePath' | 'fill'>;

/**
 * 1 辺 size px の正方形に、黄と黒を交互にした斜め 45 度の縞を描く。帯の境は x + y が帯の長さの倍数の線で、
 * 1 枚の x + y の範囲が 1 組の長さの倍数なので、縦横に並べても継ぎ目で色が食い違わない(移植元の drawFillStripes と同じ手順)。
 * light は黄の帯の代わりの色(客の層が渡す。詳細設計 §62.28.5)。
 */
export function drawHideStripes(ctx: HideStripeContext, size: number, light: number = HIDE_FILL_STRIPE_COLORS[0]): void {
  const [yellow, black] = [light, HIDE_FILL_STRIPE_COLORS[1]].map((c) => `#${c.toString(16).padStart(6, '0')}`);
  const band = size / (2 * HIDE_FILL_PAIRS_PER_TILE);
  ctx.fillStyle = black!;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = yellow!;
  // 黄の帯(x + y が [k × band, (k + 1) × band] の偶数番目)を正方形からはみ出す平行四辺形で塗る(はみ出しは canvas が切る)。
  for (let k = 0; k * band < 2 * size; k += 2) {
    ctx.beginPath();
    ctx.moveTo(k * band, 0);
    ctx.lineTo((k + 1) * band, 0);
    ctx.lineTo((k + 1) * band - size, size);
    ctx.lineTo(k * band - size, size);
    ctx.closePath();
    ctx.fill();
  }
}

/** 縞の位相の原点: 点の X・Y を 1 枚の長さの倍数へ切り下げた点(縞をサイト座標の格子に乗せる。§62.24.3 は立体の基準の点に当てる)。 */
export function hideStripeAnchor(origin: Vec3): Vec2 {
  return [Math.floor(origin[0] / HIDE_FILL_TILE_M) * HIDE_FILL_TILE_M, Math.floor(origin[1] / HIDE_FILL_TILE_M) * HIDE_FILL_TILE_M];
}

/** 三角形の頂点(xyz)と UV の配列(添字なし)。 */
export interface HideFillArrays {
  readonly positions: Float32Array;
  readonly uvs: Float32Array;
}

/** 1 項目の面。null の面は作らない。sideCount は側面の枚数。 */
export interface HideFillFaces {
  readonly bottom: HideFillArrays | null;
  readonly top: HideFillArrays | null;
  readonly sides: HideFillArrays | null;
  readonly sideCount: number;
}

/** 側面の長方形(辺ごとに三角形 2 枚)。xyz は局所の値、u は周に沿った長さ、v は底面からの局所 Z の高さ(m)。count は面を立てた辺の数。 */
export interface HideSideFaces {
  readonly positions: number[];
  readonly uvs: number[];
  readonly count: number;
}

const SIDE_EPSILON = 1e-9;

/** 閉じた多角形の辺ごとに縦の長方形を立てる。局所 Z の正の側から見て時計回りなら u の符号を反転する(外から見て u がいつも右へ増える)。長さ 0 の辺は面を作らない。 */
export function hideSideFaces(vertices: readonly Vec2[], bottom: number, top: number): HideSideFaces {
  const n = vertices.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  if (n < 3) return { positions, uvs, count: 0 };
  const sign = ShapeUtils.isClockWise(vertices.map(([x, y]) => new Vector2(x, y))) ? -1 : 1;
  const height = top - bottom;
  let along = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const a = vertices[i]!;
    const b = vertices[(i + 1) % n]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length <= SIDE_EPSILON) continue;
    const u0 = sign * along;
    const u1 = sign * (along + length);
    along += length;
    count++;
    // 4 隅: 始点の底・終点の底・終点の上・始点の上。三角形は (始底, 終底, 終上) と (始底, 終上, 始上)。
    const corners = [
      [a[0], a[1], bottom, u0, 0],
      [b[0], b[1], bottom, u1, 0],
      [b[0], b[1], top, u1, height],
      [a[0], a[1], top, u0, height],
    ] as const;
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z, u, v] = corners[k]!;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }
  return { positions, uvs, count };
}

/** 多角形の三角形分割の頂点の添字(三角形ごとに 3 つ)。 */
function triangulate(vertices: readonly Vec2[]): number[] {
  const contour = vertices.map(([x, y]) => new Vector2(x, y));
  const out: number[] = [];
  for (const tri of ShapeUtils.triangulateShape(contour, [])) out.push(tri[0]!, tri[1]!, tri[2]!);
  return out;
}

/** 局所の点 (x, y, z) を写してから原点を引く写像(倍精度で写して原点を引き、呼び手が単精度へ入れる。§62.25.6)。 */
type LocalToRelative = (x: number, y: number, z: number) => Vec3;

function localToRelative(item: Pick<HideOutlineItem, 'origin' | 'orientationDeg'>, origin: Vec3): LocalToRelative {
  const r = hideOrientationMatrix(item.orientationDeg);
  const o = item.origin;
  return (x, y, z) => [o[0] + r[0] * x + r[1] * y + r[2] * z - origin[0], o[1] + r[3] * x + r[4] * y + r[5] * z - origin[1], o[2] + r[6] * x + r[7] * y + r[8] * z - origin[2]];
}

/** 局所の平らな面(三角形の添字の列を局所の高さ z に置く)。UV は局所の x・y に、基準の点と縞の原点の差を足した m(倍精度で求めてから単精度へ)。 */
function flatFace(vertices: readonly Vec2[], indices: readonly number[], z: number, map: LocalToRelative, phase: Vec2): HideFillArrays {
  const positions = new Float32Array(indices.length * 3);
  const uvs = new Float32Array(indices.length * 2);
  indices.forEach((idx, k) => {
    const [x, y] = vertices[idx]!;
    positions.set(map(x, y, z), k * 3);
    uvs[k * 2] = x + phase[0];
    uvs[k * 2 + 1] = y + phase[1];
  });
  return { positions, uvs };
}

/** 描く項目 1 つの底面・上面・側面の三角形(局所の値で作って写し、原点からの相対 m)と UV(詳細設計 §62.24.3)。 */
export function hideFillFaces(item: Pick<HideOutlineItem, 'origin' | 'orientationDeg' | 'vertices' | 'bottom' | 'top'>, mode: HideFillMode, origin: Vec3): HideFillFaces {
  const verts = item.vertices.slice(0, HIDE_MAX_VERTICES);
  if (verts.length < 3) return { bottom: null, top: null, sides: null, sideCount: 0 };
  // 縞の位相は立体の姿勢と形だけで決める(群の原点によらない。回していない立体はサイトの格子にそろう)。
  const anchor = hideStripeAnchor(item.origin);
  const phase: Vec2 = [item.origin[0] - anchor[0], item.origin[1] - anchor[1]];
  const map = localToRelative(item, origin);
  const indices = triangulate(verts);
  const bottom = indices.length === 0 ? null : flatFace(verts, indices, item.bottom, map, phase);
  const all = mode === 'all' && hideOutlineHasTop(item);
  const top = all && indices.length > 0 ? flatFace(verts, indices, item.top, map, phase) : null;
  let sides: HideFillArrays | null = null;
  let sideCount = 0;
  if (all) {
    const s = hideSideFaces(verts, item.bottom, item.top);
    sideCount = s.count;
    if (s.count > 0) {
      const positions = new Float32Array(s.positions.length);
      for (let i = 0; i < s.positions.length; i += 3) positions.set(map(s.positions[i]!, s.positions[i + 1]!, s.positions[i + 2]!), i);
      sides = { positions, uvs: new Float32Array(s.uvs) };
    }
  }
  return { bottom, top, sides, sideCount };
}

/** 項目の底面と上面の頂点(写したサイト座標)が、どれか 1 枚の平面の残さない側(n·p + c < 0)に全部入るか(試験の口で描かない立体を数えない。詳細設計 §62.24.9)。 */
export function hideFillClipped(item: Pick<HideOutlineItem, 'origin' | 'orientationDeg' | 'vertices' | 'bottom' | 'top'>, planes: readonly HideClipPlane[]): boolean {
  const points = [...hideSitePoints(item, item.bottom), ...hideSitePoints(item, item.top)];
  if (points.length === 0) return false;
  return planes.some(([nx, ny, nz, c]) => points.every(([x, y, z]) => nx * x + ny * y + nz * z + c < 0));
}
