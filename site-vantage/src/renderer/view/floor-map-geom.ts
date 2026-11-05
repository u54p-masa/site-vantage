// フロアマップの置き方・階・扇・当たりの純関数(詳細設計 §21.4.6、機能設計 §20.5)。canvas を知らない。
// 置き方は bundle-editor の占有図(map-model.ts の mapPlacement)を写したもの: 画素の角 (i, j)(左上が原点)をデータセット座標
// (ox + i × res, oy + (H − j) × res) に置き、θ が 0 でなければ (ox, oy) の周りに回し、データセットの座標変換の x・y でサイトへ移す。
// 画面との換算は体積の計測の平面図と同じ plan-camera.ts の PlanView を使う(北 = +y が上)。
import type { AffineMatrix12, FloorView } from '../../shared/bridge-api.ts';
import type { FloorMapImage, ViewPano } from '../../shared/viewer-api.ts';
import type { CloudCamera } from './cloud-camera.ts';
import { type PlanView, planMetersPerPx } from './plan-camera.ts';

/** x' = a x + c y + e、y' = b x + d y + f(canvas の setTransform の並び)。 */
export type Affine2 = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

/** 地図の縦の長さの範囲(m)。 */
export const MAP_MIN_HEIGHT_M = 2;
export const MAP_MAX_HEIGHT_M = 5000;
/** ホイールの拡大の率。 */
export const MAP_WHEEL_RATE = 0.0015;
/** 印の当たりの半径(px)。 */
export const MAP_HIT_PX = 8;

/** 画像の画素(左上が原点の i, j)→ サイト座標の x・y。 */
export function mapPixelToSite(map: Pick<FloorMapImage, 'resolution' | 'origin'>, imageHeight: number, matrix: AffineMatrix12): Affine2 {
  const [ox, oy, theta] = map.origin;
  const r = map.resolution;
  // 画素 → データセット(回す前): x = ox + r i、y = oy + r (H − j)。
  const local: Affine2 = [r, 0, 0, -r, ox, oy + r * imageHeight];
  // (ox, oy) の周りに θ 回す。
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const rotate: Affine2 = [c, s, -s, c, ox - c * ox + s * oy, oy - s * ox - c * oy];
  // データセット → サイト(行優先の r11, r12, r13, tx, r21, r22, r23, ty, …。z は 0 とする)。
  const site: Affine2 = [matrix[0], matrix[4], matrix[1], matrix[5], matrix[3], matrix[7]];
  return composeAffine(site, composeAffine(rotate, local));
}

/** outer ∘ inner(先に inner を当てる)。 */
export function composeAffine(outer: Affine2, inner: Affine2): Affine2 {
  const [a1, b1, c1, d1, e1, f1] = outer;
  const [a2, b2, c2, d2, e2, f2] = inner;
  return [a1 * a2 + c1 * b2, b1 * a2 + d1 * b2, a1 * c2 + c1 * d2, b1 * c2 + d1 * d2, a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1];
}

/** サイト座標の x・y → 画面の px(planToScreen と同じ値)。 */
export function siteToScreenAffine(v: PlanView, width: number, height: number): Affine2 {
  const k = 1 / planMetersPerPx(v, height);
  const w = Math.max(1, width) / 2;
  const h = Math.max(1, height) / 2;
  return [k, 0, 0, -k, w - v.cx * k, h + v.cy * k];
}

export function applyAffine(t: Affine2, x: number, y: number): readonly [number, number] {
  return [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
}

/** 高さ z を床 ≤ z < 上端 に含む階(どれにも入らなければ null)。 */
/**
 * 地図に出す階(機能設計 §20.5.2)。カラーの地図を持たない階のうち、高さの範囲がカラーの地図を持つ階と重なるものを除く
 * (IVION の Web のビューワの階の選びに合わせる。サイトのモデルにだけ在る建物が、データの在る階と同じ高さに重なっていたため)。
 * カラーの地図を持たず重なりも無い階(グリッドマップで描く階)は残す。planFloorIds が空(カラーの地図の無いサイト)なら floors のまま。並びは floors の順。
 */
export function floorsWithPlans(floors: readonly FloorView[], planFloorIds: ReadonlySet<string>): readonly FloorView[] {
  if (planFloorIds.size === 0) return floors;
  const hasPlan = (f: FloorView): boolean => f.id !== null && planFloorIds.has(f.id);
  const overlaps = (a: FloorView, b: FloorView): boolean => a.floor < (b.top ?? Number.POSITIVE_INFINITY) && b.floor < (a.top ?? Number.POSITIVE_INFINITY);
  const kept = floors.filter((f) => hasPlan(f) || !floors.some((g) => g !== f && hasPlan(g) && overlaps(f, g)));
  return kept.length === 0 || kept.length === floors.length ? floors : kept;
}

export function floorContaining(floors: readonly FloorView[], z: number): number | null {
  let best: number | null = null;
  floors.forEach((f, i) => {
    if (f.floor <= z && (f.top === null || z < f.top) && (best === null || f.floor > (floors[best] as FloorView).floor)) best = i;
  });
  return best;
}

/** 高さ z の階: 床 ≤ z < 上端(上端が無ければ上は無限)。どれにも入らなければ床か上端までの距離が最も近い階(並べば床の低いほう)。階が無ければ null。 */
export function floorIndexOf(floors: readonly FloorView[], z: number): number | null {
  if (floors.length === 0) return null;
  const order = floors.map((f, i) => ({ f, i })).sort((a, b) => a.f.floor - b.f.floor);
  for (const { f, i } of order) if (f.floor <= z && (f.top === null || z < f.top)) return i;
  let best: number | null = null;
  let bestD = Infinity;
  for (const { f, i } of order) {
    const d = z < f.floor ? f.floor - z : f.top === null ? 0 : z - f.top;
    if (d < bestD) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

/** データセット → そのパノラマの撮影位置が最も多く入る階(並べば床の低いほう)。階が無ければ空。 */
export function datasetFloors(panos: readonly Pick<ViewPano, 'datasetId' | 'position'>[], floors: readonly FloorView[]): ReadonlyMap<number, number> {
  const counts = new Map<number, Map<number, number>>();
  for (const p of panos) {
    const i = floorIndexOf(floors, p.position[2]);
    if (i === null) continue;
    const c = counts.get(p.datasetId) ?? new Map<number, number>();
    c.set(i, (c.get(i) ?? 0) + 1);
    counts.set(p.datasetId, c);
  }
  const out = new Map<number, number>();
  for (const [datasetId, c] of counts) {
    let best = -1;
    let bestN = -1;
    for (const [i, n] of c) {
      if (n > bestN || (n === bestN && (floors[i] as FloorView).floor < (floors[best] as FloorView).floor)) {
        best = i;
        bestN = n;
      }
    }
    out.set(datasetId, best);
  }
  return out;
}

/** 点の列を囲む矩形(空なら null)。 */
export function mapBounds(points: readonly (readonly [number, number])[]): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null {
  if (points.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}

/** 収める範囲でパノラマの周りに足す余白(m)。 */
export const MAP_FIT_PAD_M = 3;
/** 収める範囲の最小の辺(m)。 */
export const MAP_FIT_MIN_M = 10;
/** 地図の外の視点の扇を寄せる縁の内側(px)。 */
export const MAP_CAMERA_INSET_PX = 8;

/**
 * 収める範囲(機能設計 §20.5.3): パノラマがあればその範囲の周りに MAP_FIT_PAD_M を足した範囲(地図の画像の角は見ない。画像は余白と回転で撮影の範囲より広い)、
 * 無ければ地図の画像の角の範囲。MAP_FIT_MIN_M 四方より狭い辺は中心を保って広げる。どちらも無ければ null。
 */
export function mapFitRect(panos: readonly (readonly [number, number])[], mapCorners: readonly (readonly [number, number])[]): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null {
  const fromPanos = mapBounds(panos);
  const rect = fromPanos === null ? mapBounds(mapCorners) : { x0: fromPanos.x0 - MAP_FIT_PAD_M, y0: fromPanos.y0 - MAP_FIT_PAD_M, x1: fromPanos.x1 + MAP_FIT_PAD_M, y1: fromPanos.y1 + MAP_FIT_PAD_M };
  if (rect === null) return null;
  const widen = (a: number, b: number): [number, number] => (b - a < MAP_FIT_MIN_M ? [(a + b) / 2 - MAP_FIT_MIN_M / 2, (a + b) / 2 + MAP_FIT_MIN_M / 2] : [a, b]);
  const [x0, x1] = widen(rect.x0, rect.x1);
  const [y0, y1] = widen(rect.y0, rect.y1);
  return { x0, y0, x1, y1 };
}

/** 印を canvas(幅 w・高さ h)の縁の内側 inset px に寄せる。中にあればそのまま、外なら寄せて outside: true。 */
export function clampMarker(x: number, y: number, w: number, h: number, inset: number = MAP_CAMERA_INSET_PX): { readonly x: number; readonly y: number; readonly outside: boolean } {
  const outside = x < 0 || y < 0 || x > w || y > h;
  if (!outside) return { x, y, outside };
  return { x: Math.min(Math.max(x, inset), w - inset), y: Math.min(Math.max(y, inset), h - inset), outside };
}

/** 視点の扇: 向き(yaw の度)と水平の画角(度。2 atan(縦横比 × tan(縦の画角 / 2)))。 */
export function fanOf(cam: Pick<CloudCamera, 'yaw' | 'fov'>, aspect: number): { readonly heading: number; readonly spread: number } {
  const half = (cam.fov * Math.PI) / 360;
  return { heading: cam.yaw, spread: (2 * Math.atan(Math.max(aspect, 1e-6) * Math.tan(half)) * 180) / Math.PI };
}

/** radius px 以内で最も近い印(並べば先のもの)。無ければ null。 */
export function hitPano(points: readonly { readonly imageId: number; readonly x: number; readonly y: number }[], x: number, y: number, radius: number = MAP_HIT_PX): number | null {
  let best: number | null = null;
  let bestD = radius;
  for (const p of points) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d <= bestD && (best === null || d < bestD)) {
      best = p.imageId;
      bestD = d;
    }
  }
  return best;
}

/** ホイールの拡大(カーソルの点を動かさない。縦の長さは 2 m〜5 km)。 */
export function zoomMap(v: PlanView, x: number, y: number, deltaY: number, width: number, height: number): PlanView {
  const heightM = Math.max(MAP_MIN_HEIGHT_M, Math.min(MAP_MAX_HEIGHT_M, v.height * Math.exp(deltaY * MAP_WHEEL_RATE)));
  const m0 = planMetersPerPx(v, height);
  const m1 = heightM / Math.max(1, height);
  const dx = x - Math.max(1, width) / 2;
  const dy = y - Math.max(1, height) / 2;
  // カーソルの下のサイトの点 (cx + dx m, cy − dy m) を保つ。
  return { cx: v.cx + dx * (m0 - m1), cy: v.cy - dy * (m0 - m1), height: heightM };
}
