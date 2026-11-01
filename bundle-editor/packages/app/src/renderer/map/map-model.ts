// 2D 地図の純粋な部分(詳細設計 §4.24・§4.62・機能設計 §2.13)。表示中の階すべての範囲・画面とサイト座標の変換・マーカーの当たり・扇。
// 表示中の階は FloorService の displayFloors を受け取る(階を選ばず、タブも持たない)。画面の向きはサイト座標の +y を上にする。
import { floorIndexOf, isMarkerPoint } from '../../shared/floors.ts';
import type { BundleSummary, SummaryPanorama } from '../../shared/summary.ts';

/** canvas の setTransform と同じ 6 つの数(x' = a x + c y + e、y' = b x + d y + f)。 */
export interface Affine {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export function applyAffine(m: Affine, x: number, y: number): [number, number] {
  return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
}

export function multiplyAffine(l: Affine, r: Affine): Affine {
  return {
    a: l.a * r.a + l.c * r.b,
    b: l.b * r.a + l.d * r.b,
    c: l.a * r.c + l.c * r.d,
    d: l.b * r.c + l.d * r.d,
    e: l.a * r.e + l.c * r.f + l.e,
    f: l.b * r.e + l.d * r.f + l.f,
  };
}

/**
 * 地図の画素の座標(左上の角が (0, 0))→ サイト座標の xy。
 * 画素の角 (i, j) をデータセット座標 (ox + i·res, oy + (H − j)·res) に置き、origin の回転 θ を origin の点のまわりに当て、
 * site_transform の回転の xy の 2 × 2 と並進の xy を当てる(z の成分は使わない)。
 */
export function mapPlacement(
  height: number,
  resolution: number,
  origin: readonly [number, number, number],
  rotation: readonly number[],
  translation: readonly number[],
): Affine {
  const [ox, oy, theta] = origin;
  // 画素 → データセット座標(回転前)
  const toDataset: Affine = { a: resolution, b: 0, c: 0, d: -resolution, e: ox, f: oy + height * resolution };
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  // origin のまわりの回転: p' = o + R(p − o)
  const rot: Affine = { a: cos, b: sin, c: -sin, d: cos, e: ox - cos * ox + sin * oy, f: oy - sin * ox - cos * oy };
  const site: Affine = {
    a: rotation[0] ?? 1,
    b: rotation[3] ?? 0,
    c: rotation[1] ?? 0,
    d: rotation[4] ?? 1,
    e: translation[0] ?? 0,
    f: translation[1] ?? 0,
  };
  return multiplyAffine(site, multiplyAffine(rot, toDataset));
}

/** 水平の画角(度)= 2 atan(縦横比 × tan(縦の画角 / 2))。 */
export function horizontalFov(fovYDeg: number, aspect: number): number {
  return (2 * Math.atan(aspect * Math.tan((fovYDeg * Math.PI) / 360)) * 180) / Math.PI;
}

/** 扇の半径(画面上の px)。 */
export const FAN_RADIUS_PX = 40;
/** マーカーの当たりの距離(px)。 */
export const HIT_RADIUS_PX = 8;

export interface Fan {
  /** 中心の向き(度。+x から反時計回り)。 */
  readonly heading: number;
  /** 開き(度)。 */
  readonly spread: number;
  readonly radius: number;
}

export function fanOf(yawDeg: number, fovYDeg: number, aspect: number): Fan {
  return { heading: yawDeg, spread: horizontalFov(fovYDeg, aspect), radius: FAN_RADIUS_PX };
}

export interface ScreenMarker {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly hidden: boolean;
  /** 表示中の階のものか。 */
  readonly onFloor: boolean;
}

/** 押した位置から 8 px 以内で最も近い、表示中の階の hidden でない地点(無ければ null)。 */
export function hitMarker(markers: readonly ScreenMarker[], x: number, y: number): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const m of markers) {
    if (m.hidden || !m.onFloor) continue;
    const d = Math.hypot(m.x - x, m.y - y);
    if (d <= HIT_RADIUS_PX && d < bestD) {
      best = m.key;
      bestD = d;
    }
  }
  return best;
}

export interface MapBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** 範囲に収めるときの余白(各辺に 5%)。 */
export const FIT_MARGIN = 0.05;

/** 地図の画像の範囲(サイト座標)。 */
export interface MapImageInfo {
  readonly dataset: number;
  readonly floor: number | null;
  readonly width: number;
  readonly height: number;
  readonly placement: Affine;
}

/** 表示中の階・表示の範囲・画面との変換を持つ。 */
export class MapModel {
  #summary: BundleSummary | null = null;
  #floors: readonly number[] | null = null;
  readonly #images: MapImageInfo[] = [];
  /** 階の位置 → サイト地図の範囲(四分木の子を持たないタイルの範囲)。サイト地図を出す階だけを持つ。 */
  #siteMapBounds: ReadonlyMap<number, MapBounds> = new Map();
  /** サイト → 画面の変換(scale・中心)。 */
  scale = 1;
  centerX = 0;
  centerY = 0;
  width = 1;
  height = 1;

  setSummary(summary: BundleSummary | null): void {
    this.#summary = summary;
    this.#images.length = 0;
    this.#floors = null;
    this.#siteMapBounds = new Map();
  }

  addImage(image: MapImageInfo): void {
    this.#images.push(image);
  }

  get images(): readonly MapImageInfo[] {
    return this.#images;
  }

  /** 表示中の階(FloorService の displayFloors。配列の同一性を保つ。null は階の無い bundle)。 */
  get displayFloors(): readonly number[] | null {
    return this.#floors;
  }

  setDisplayFloors(floors: readonly number[] | null): void {
    this.#floors = floors;
  }

  /** サイト地図の範囲(階の位置 → 範囲。サイト地図を出す階だけ。§4.62)。 */
  setSiteMapBounds(bounds: ReadonlyMap<number, MapBounds>): void {
    this.#siteMapBounds = bounds;
  }

  /** その階にサイト地図を出しているか。 */
  usesSiteMap(floor: number): boolean {
    return this.#siteMapBounds.has(floor);
  }

  #displays(floor: number | null): boolean {
    return this.#floors === null || (floor !== null && this.#floors.includes(floor));
  }

  /** その地点を表示中の階で出すか(表示中の階が null なら全地点)。 */
  isOnFloor(pano: SummaryPanorama): boolean {
    return this.#displays(pano.floor);
  }

  /** 占有図の画像を出すか: 階が表示中で、その階がサイト地図を出していない(表示中の階が null なら全部)。 */
  isImageShown(image: MapImageInfo): boolean {
    return this.#displays(image.floor) && (image.floor === null || !this.usesSiteMap(image.floor));
  }

  /** 扇を出すか: 扇の位置の高さの階が表示中の階のどれかであるとき(表示中の階が null なら出す。§4.24)。 */
  fanVisible(z: number): boolean {
    return this.#displays(floorIndexOf(this.#summary?.floors ?? [], z));
  }

  /** 表示中の階すべての地図(サイト地図か占有図)とマーカー(hidden でなく nvr のある地点)の範囲。 */
  floorBounds(): MapBounds | null {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const p of this.#summary?.panoramas ?? []) {
      if (!isMarkerPoint(p) || !this.isOnFloor(p)) continue;
      xs.push(p.footprint[0]);
      ys.push(p.footprint[1]);
    }
    for (const site of this.#siteMapBounds.values()) {
      xs.push(site.minX, site.maxX);
      ys.push(site.minY, site.maxY);
    }
    for (const img of this.#images) {
      if (!this.isImageShown(img)) continue;
      for (const [i, j] of [[0, 0], [img.width, 0], [0, img.height], [img.width, img.height]] as const) {
        const [x, y] = applyAffine(img.placement, i, j);
        xs.push(x);
        ys.push(y);
      }
    }
    if (xs.length === 0) return null;
    return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  }

  /** 画面の四隅のサイト座標(左上・右上・左下・右下)。 */
  screenCorners(): [number, number][] {
    return [this.toSite(0, 0), this.toSite(this.width, 0), this.toSite(0, this.height), this.toSite(this.width, this.height)];
  }

  setViewport(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
  }

  /** 表示中の階が全部入る大きさにする。 */
  fit(): void {
    const b = this.floorBounds();
    if (b === null) return;
    const w = Math.max(b.maxX - b.minX, 1);
    const h = Math.max(b.maxY - b.minY, 1);
    const usable = 1 - 2 * FIT_MARGIN;
    this.scale = Math.min((this.width * usable) / w, (this.height * usable) / h);
    this.centerX = (b.minX + b.maxX) / 2;
    this.centerY = (b.minY + b.maxY) / 2;
  }

  /** サイト → 画面。 */
  toScreen(x: number, y: number): [number, number] {
    return [this.width / 2 + (x - this.centerX) * this.scale, this.height / 2 - (y - this.centerY) * this.scale];
  }

  /** 画面 → サイト。 */
  toSite(sx: number, sy: number): [number, number] {
    return [this.centerX + (sx - this.width / 2) / this.scale, this.centerY - (sy - this.height / 2) / this.scale];
  }

  /** サイト → 画面の Affine(canvas の setTransform 用)。 */
  viewTransform(): Affine {
    return { a: this.scale, b: 0, c: 0, d: -this.scale, e: this.width / 2 - this.centerX * this.scale, f: this.height / 2 + this.centerY * this.scale };
  }

  /** 点が画面の外なら中央へ動かす。動かしたら真。 */
  ensureVisible(x: number, y: number): boolean {
    // 画面の大きさがまだ決まっていなければ動かさない(最初の fit に任せる)。
    if (this.width <= 1 || this.height <= 1) return false;
    const [sx, sy] = this.toScreen(x, y);
    if (sx >= 0 && sx <= this.width && sy >= 0 && sy <= this.height) return false;
    this.centerX = x;
    this.centerY = y;
    return true;
  }

  pan(dx: number, dy: number): void {
    this.centerX -= dx / this.scale;
    this.centerY += dy / this.scale;
  }

  /** カーソルの指す方へ拡大・縮小する。 */
  zoomAt(sx: number, sy: number, factor: number): void {
    const [x, y] = this.toSite(sx, sy);
    this.scale = Math.max(0.01, Math.min(10_000, this.scale * factor));
    const [nx, ny] = this.toSite(sx, sy);
    this.centerX += x - nx;
    this.centerY += y - ny;
  }

  /** 画面上のマーカー(hidden の地点と nvr の無い地点は含めない。機能設計 §2.13)。 */
  screenMarkers(): ScreenMarker[] {
    return (this.#summary?.panoramas ?? []).filter(isMarkerPoint).map((p) => {
      const [x, y] = this.toScreen(p.footprint[0], p.footprint[1]);
      return { key: p.key, x, y, hidden: p.hidden, onFloor: this.isOnFloor(p) };
    });
  }
}

/** 表示中の階の地図の素材(§4.24・§5.16)。サイト地図と占有図は重ねない。 */
export type MapSource = { readonly kind: 'site' } | { readonly kind: 'occupancy'; readonly datasets: readonly number[] } | { readonly kind: 'none' };

/**
 * 素材の選び方: 表示中の階が siteMap を持ち、その階のサイト地図を諦めていなければサイト地図、そうでなければその階に置く占有図
 * (表示中の階が null なら地図を持つ全データセット)、どちらも無ければマーカーと階の輪郭だけ。
 */
export function mapSource(summary: BundleSummary, floor: number | null, gaveUp: (floor: number) => boolean): MapSource {
  if (floor !== null && summary.floors[floor]?.siteMap != null && !gaveUp(floor)) return { kind: 'site' };
  const datasets = summary.datasets.filter((d) => d.hasMap && (floor === null || d.mapFloor === floor)).map((d) => d.position);
  return datasets.length > 0 ? { kind: 'occupancy', datasets } : { kind: 'none' };
}

/** 最初に占有図を求めるデータセット: 地図を持ち、地図の階がサイト地図を使える階でないもの。 */
export function initialOccupancy(summary: BundleSummary): number[] {
  return summary.datasets.filter((d) => d.hasMap && (d.mapFloor === null || summary.floors[d.mapFloor]?.siteMap == null)).map((d) => d.position);
}

/** ある階のサイト地図を諦めたときに足して求めるデータセット: 地図を持ち、その階に置くもの。 */
export function occupancyOnGiveUp(summary: BundleSummary, floor: number): number[] {
  return summary.datasets.filter((d) => d.hasMap && d.mapFloor === floor).map((d) => d.position);
}
