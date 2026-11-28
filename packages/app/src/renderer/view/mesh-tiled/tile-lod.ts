// タイル化したモデルの粗さの段の選び方(詳細設計 §19.5.3・§19.9、機能設計 §18.6.2)。距離の比・ヒステリシス・視野・予算・面の選択の間の固定を
// 持つ純関数。three を知らない(カメラの位置は R へ移したものを、視野の内外はタイルごとの真偽を呼び手が渡す)。入力が同じなら同じ出力を返す。
import type { Vec3 } from '../../../shared/node-box.ts';
import type { TileBox } from '../../../shared/tile-grid.ts';

export type TileLevel = 0 | 1 | 2;

/** 段の境(r)。 */
export const LOD_BOUNDS = [1.0, 3.0] as const;
/** 細かい側から粗い側へ移る r(境 × 1.1)。 */
export const LOD_BOUNDS_UP = [1.1, 3.3] as const;
/** 描く面の数と GPU の量の予算の既定(§19.9)。 */
export const LOD_FACE_BUDGET = 20_000_000;
export const LOD_GPU_BUDGET_BYTES = 1024 ** 3;
/** GPU の量の数え方(頂点 × 28 バイト + 面 × 12 バイト)。 */
export const GPU_BYTES_PER_VERTEX = 28;
export const GPU_BYTES_PER_FACE = 12;

export interface LodLevelSize {
  readonly faces: number;
  readonly vertices: number;
}

export interface LodTile {
  readonly name: string;
  /** 芯(R)。r の分母は底面の長い辺。 */
  readonly core: TileBox;
  /** 細かい段の外接の箱(R)。 */
  readonly bbox: TileBox;
  /** 今描いている段(初めて選ぶなら null)。 */
  readonly current: TileLevel | null;
  /** 読める(取り寄せ・解析に失敗していない、済んだタイル)。 */
  readonly readable: boolean;
  /** 視野の錐台の中か。 */
  readonly inView: boolean;
  /** 段ごとの面と頂点の数(無い段は null)。 */
  readonly levels: readonly (LodLevelSize | null)[];
}

export interface LodInput {
  readonly tiles: readonly LodTile[];
  /** カメラの位置(R)。 */
  readonly camera: Vec3;
  readonly budget: { readonly faces: number; readonly bytes: number };
  /** 面の選択のモードでカーソルが当たったタイル(段 0 に固定)。 */
  readonly pinned?: string | null;
}

export interface LodChoice {
  /** 描く段か、描かない(null)。 */
  readonly level: TileLevel | null;
  /** 距離の比(読めないタイルは Infinity)。 */
  readonly r: number;
}

/** 箱までの最も近い距離(中なら 0)。 */
export function boxDistance(p: Vec3, b: TileBox): number {
  let d2 = 0;
  for (let a = 0; a < 3; a++) {
    const g = Math.max(b.min[a]! - p[a]!, 0, p[a]! - b.max[a]!);
    d2 += g * g;
  }
  return Math.sqrt(d2);
}

/** 距離の比 r = 細かい段の外接の箱までの最も近い距離 ÷ 芯の底面の長い辺。 */
export function distanceRatio(camera: Vec3, tile: Pick<LodTile, 'core' | 'bbox'>): number {
  const long = Math.max(tile.core.max[0] - tile.core.min[0], tile.core.max[1] - tile.core.min[1]);
  const d = boxDistance(camera, tile.bbox);
  return long > 0 ? d / long : d > 0 ? Infinity : 0;
}

/** r と今の段からの段(ヒステリシス)。今の段を知らなければ境だけで決める。 */
export function levelFor(r: number, current: TileLevel | null): TileLevel {
  if (current === null) return r < LOD_BOUNDS[0] ? 0 : r < LOD_BOUNDS[1] ? 1 : 2;
  let level: number = current;
  while (level < 2 && r >= LOD_BOUNDS_UP[level]!) level++;
  while (level > 0 && r < LOD_BOUNDS[level - 1]!) level--;
  return level as TileLevel;
}

/** 段 k が無ければ粗い側、それも無ければ細かい側の持つ段。どれも無ければ null。 */
function available(t: LodTile, k: TileLevel): TileLevel | null {
  for (let i = k; i <= 2; i++) if (t.levels[i] != null) return i as TileLevel;
  for (let i = k - 1; i >= 0; i--) if (t.levels[i] != null) return i as TileLevel;
  return null;
}

const gpuBytes = (s: LodLevelSize): number => s.vertices * GPU_BYTES_PER_VERTEX + s.faces * GPU_BYTES_PER_FACE;

/** タイルごとの段を選ぶ。 */
export function selectLevels(input: LodInput): Map<string, LodChoice> {
  // 名前の順に並べ、入力の並びに依らない出力にする。
  const tiles = [...input.tiles].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const level = new Map<string, TileLevel | null>();
  const ratio = new Map<string, number>();
  for (const t of tiles) {
    if (!t.readable) {
      level.set(t.name, null);
      ratio.set(t.name, Infinity);
      continue;
    }
    const r = distanceRatio(input.camera, t);
    ratio.set(t.name, r);
    const pinned = input.pinned === t.name;
    const want: TileLevel = pinned ? 0 : t.inView ? levelFor(r, t.current) : 2;
    level.set(t.name, available(t, want));
  }
  const sizeOf = (t: LodTile): LodLevelSize | null => {
    const l = level.get(t.name);
    return l === null || l === undefined ? null : (t.levels[l] ?? null);
  };
  const total = (): { faces: number; bytes: number } => {
    let faces = 0;
    let bytes = 0;
    for (const t of tiles) {
      const s = sizeOf(t);
      if (s === null) continue;
      faces += s.faces;
      bytes += gpuBytes(s);
    }
    return { faces, bytes };
  };
  const over = (): boolean => {
    const s = total();
    return s.faces > input.budget.faces || s.bytes > input.budget.bytes;
  };
  // r の大きい順(同じ r は名前の順)。
  const byFar = [...tiles].filter((t) => t.readable).sort((a, b) => ratio.get(b.name)! - ratio.get(a.name)! || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  // 1 段ずつ粗くする走査を、収まるか動かせるものが無くなるまで繰り返す。
  for (let moved = true; moved && over(); ) {
    moved = false;
    for (const t of byFar) {
      if (!over()) break;
      if (input.pinned === t.name) continue;
      const l = level.get(t.name);
      if (l === null || l === undefined || l >= 2) continue;
      const next = available(t, (l + 1) as TileLevel);
      if (next === null || next <= l) continue;
      level.set(t.name, next);
      moved = true;
    }
  }
  // 段 2 だけでも超えるなら、r の大きい順に視野の外のタイルを描かない。
  for (const t of byFar) {
    if (!over()) break;
    if (t.inView || input.pinned === t.name) continue;
    level.set(t.name, null);
  }
  const out = new Map<string, LodChoice>();
  for (const t of tiles) out.set(t.name, { level: level.get(t.name) ?? null, r: ratio.get(t.name)! });
  return out;
}
