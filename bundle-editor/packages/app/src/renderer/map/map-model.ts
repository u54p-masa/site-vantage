// 2D 地図の純粋な部分(詳細設計 §4.24・機能設計 §2.13)。階ごとの範囲・画面とサイト座標の変換・マーカーの当たり・扇。
// 画面の向きはサイト座標の +y を上にする。
import { isMarkerPoint } from '../../shared/floors.ts';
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
  /** 選んだ階のものか。 */
  readonly onFloor: boolean;
}

/** 押した位置から 8 px 以内で最も近い、選んだ階の hidden でない地点(無ければ null)。 */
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

export interface FloorTab {
  readonly index: number;
  readonly name: string;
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

/** 階の選び方・表示の範囲・画面との変換を持つ。 */
export class MapModel {
  #summary: BundleSummary | null = null;
  #floor: number | null = null;
  #currentFloorSeen: number | null | undefined = undefined;
  readonly #images: MapImageInfo[] = [];
  /** サイト → 画面の変換(scale・中心)。 */
  scale = 1;
  centerX = 0;
  centerY = 0;
  width = 1;
  height = 1;

  setSummary(summary: BundleSummary | null): void {
    this.#summary = summary;
    this.#images.length = 0;
    this.#floor = summary !== null && summary.floors.length > 0 ? 0 : null;
    this.#currentFloorSeen = undefined;
  }

  addImage(image: MapImageInfo): void {
    this.#images.push(image);
  }

  get images(): readonly MapImageInfo[] {
    return this.#images;
  }

  /** 階のタブ(階が無ければ空)。要約の floors は scs_z_min の昇順。 */
  tabs(): FloorTab[] {
    return (this.#summary?.floors ?? []).map((f, index) => ({ index, name: f.name }));
  }

  get floor(): number | null {
    return this.#floor;
  }

  /** タブで選ぶ。 */
  selectFloor(index: number): void {
    this.#floor = index;
  }

  /** 今の地点が変わった。地点の階が前と変わったときだけ、選んだ階をその階へ移す。戻り値は階を移したか。 */
  onCurrent(pano: SummaryPanorama | null): boolean {
    if (pano === null || this.#summary === null || this.#summary.floors.length === 0) return false;
    const changed = this.#currentFloorSeen !== pano.floor;
    this.#currentFloorSeen = pano.floor;
    if (changed && pano.floor !== null && pano.floor !== this.#floor) {
      this.#floor = pano.floor;
      return true;
    }
    return false;
  }

  /** その地点を選んだ階で出すか(階が無ければ全地点)。 */
  isOnFloor(pano: SummaryPanorama): boolean {
    return this.#floor === null || pano.floor === this.#floor;
  }

  /** 選んだ階の地図とマーカー(hidden でなく nvr のある地点)の範囲。 */
  floorBounds(): MapBounds | null {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const p of this.#summary?.panoramas ?? []) {
      if (!isMarkerPoint(p) || !this.isOnFloor(p)) continue;
      xs.push(p.footprint[0]);
      ys.push(p.footprint[1]);
    }
    for (const img of this.#images) {
      if (this.#floor !== null && img.floor !== this.#floor) continue;
      for (const [i, j] of [[0, 0], [img.width, 0], [0, img.height], [img.width, img.height]] as const) {
        const [x, y] = applyAffine(img.placement, i, j);
        xs.push(x);
        ys.push(y);
      }
    }
    if (xs.length === 0) return null;
    return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  }

  setViewport(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
  }

  /** 選んだ階が全部入る大きさにする。 */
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
