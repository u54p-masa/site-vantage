// クロップのモードの純関数(詳細設計 §10.15.2、機能設計 §9.14.4・§9.14.5)。フロアの箱・階の選び方・高さの既定、奥行きのスラブ・内外・ノードの係数・切り取りの平面・値の丸め。
// DOM・three・WebGL を持たない。高さ・距離は m、座標はサイト座標。
import type { AffineMatrix12, FloorView } from '../../shared/bridge-api.ts';
import { CROP_MAX_SIZE, CROP_MIN_SIZE } from '../../shared/crop.ts';
import { CROP_DEPTH_LIMITS, CROP_FLOOR_HEIGHT_LIMITS, type CropDepthSetting } from '../../shared/crop-mode.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { viewDirection, type CloudCamera } from './cloud-camera.ts';
import { FLOOR_MATCH_TOLERANCE_M, floorCeiling } from './ceiling.ts';
import type { CropBox } from './crop-box.ts';

/** 奥行きのスラブ: 視点(origin)から視線(dir。長さ 1)の向きの距離が near〜far の範囲。 */
export interface DepthSlab {
  readonly origin: Vec3;
  readonly dir: Vec3;
  readonly near: number;
  readonly far: number;
}

/** 切り取りの平面 [a, b, c, d](a x + b y + c z + d ≥ 0 の側を残す。hide-volume.ts の HideClipPlane と同じ形)。 */
export type ClipPlane = readonly [number, number, number, number];

const clampSize = (n: number): number => Math.min(CROP_MAX_SIZE, Math.max(CROP_MIN_SIZE, n));

/**
 * フロアの箱: xy はサイトの箱いっぱい、z は [bottom, bottom + height](角 0)。bottom が null ならサイトの箱の下面。
 * 辺は 0.1〜100,000 m へ丸める(丸めても下面は bottom のまま)。
 */
export function floorCropBox(site: Box3, bottom: number | null, height: number): CropBox {
  const z0 = bottom ?? site.min[2];
  const sz = clampSize(height);
  return {
    center: [(site.min[0] + site.max[0]) / 2, (site.min[1] + site.max[1]) / 2, z0 + sz / 2],
    size: [clampSize(site.max[0] - site.min[0]), clampSize(site.max[1] - site.min[1]), sz],
    yaw: 0,
  };
}

/** 選んだ階: 床の z が floor と 1 cm 未満で合う階(最も近いもの)。合う階が無い・floor が null なら床の最も低い階。階が無ければ null。 */
export function pickCropFloor(floors: readonly FloorView[] | null, floor: number | null): FloorView | null {
  if (floors === null || floors.length === 0) return null;
  if (floor !== null) {
    let best: FloorView | null = null;
    let bestDiff = FLOOR_MATCH_TOLERANCE_M;
    for (const f of floors) {
      const d = Math.abs(f.floor - floor);
      if (d < bestDiff) {
        best = f;
        bestDiff = d;
      }
    }
    if (best !== null) return best;
  }
  let low = floors[0]!;
  for (const f of floors) if (f.floor < low.floor) low = f;
  return low;
}

/** 高さの既定: 同じ建物の 1 つ上の階の床までの差。無ければ階の高さ(床 + 2.5 m か上端)− 床。0.1〜1,000 m へ丸める。 */
export function defaultFloorHeight(floor: FloorView, floors: readonly FloorView[]): number {
  let next: number | null = null;
  for (const f of floors) {
    if (f === floor || f.building !== floor.building || f.floor <= floor.floor + FLOOR_MATCH_TOLERANCE_M) continue;
    if (next === null || f.floor < next) next = f.floor;
  }
  return clampFloorHeight((next ?? floorCeiling(floor)) - floor.floor);
}

/** 高さを 0.1〜1,000 m の 0.1 m 刻みへ丸める。 */
export function clampFloorHeight(h: number): number {
  const r = Math.round(h * 10) / 10;
  return Math.min(CROP_FLOOR_HEIGHT_LIMITS.max, Math.max(CROP_FLOOR_HEIGHT_LIMITS.min, r));
}

/**
 * 奥行きの値を丸める: 0〜10,000 m の 0.1 m 刻みにし、far − near ≥ 0.1 を保つ。moved は利用者が動かした側で、越えたら他方を押し出す
 * (押し出した側が端を越えるなら動かした側を戻す)。
 */
export function clampDepth(d: CropDepthSetting, moved: 'near' | 'far'): CropDepthSetting {
  const { min, max, minGap } = CROP_DEPTH_LIMITS;
  const round = (n: number): number => Math.round(Math.min(max, Math.max(min, n)) * 10) / 10;
  let near = round(d.near);
  let far = round(d.far);
  if (far - near >= minGap - 1e-9) return { near, far };
  if (moved === 'near') {
    far = round(near + minGap);
    if (far - near < minGap - 1e-9) near = round(far - minGap);
  } else {
    near = round(far - minGap);
    if (far - near < minGap - 1e-9) far = round(near + minGap);
  }
  return { near, far };
}

/** カメラからのスラブ(視点の CloudCamera の位置と視線。平行投影でも視点から測る)。 */
export function depthSlab(cam: CloudCamera, depth: CropDepthSetting): DepthSlab {
  return { origin: [cam.position[0], cam.position[1], cam.position[2]], dir: viewDirection(cam), near: depth.near, far: depth.far };
}

/** 視線方向の距離。 */
export function slabDistance(slab: DepthSlab, p: Vec3): number {
  return slab.dir[0] * (p[0] - slab.origin[0]) + slab.dir[1] * (p[1] - slab.origin[1]) + slab.dir[2] * (p[2] - slab.origin[2]);
}

/** 内側か(near ≤ 距離 ≤ far。境界を含む。シェーダと同じ)。 */
export function slabContains(slab: DepthSlab, p: Vec3): boolean {
  const d = slabDistance(slab, p);
  return d >= slab.near && d <= slab.far;
}

/**
 * ノードの奥行きの係数 P(詳細設計 §10.15.4): ノード基準の座標 l から dot(P.xyz, l) + P.w = 視線 · (サイト座標の点 − 視点)。
 * P.xyz = 視線 × S の 3 × 3、P.w = 視線 · (S × ノードの最小の角 + S の平行移動 − 視点)。差で求め、サイト座標の大きさを P に出さない。
 */
export function depthNodePlane(slab: DepthSlab, m: AffineMatrix12, nodeMin: Vec3): [number, number, number, number] {
  const [dx, dy, dz] = slab.dir;
  const corner: Vec3 = [
    m[0] * nodeMin[0] + m[1] * nodeMin[1] + m[2] * nodeMin[2] + m[3],
    m[4] * nodeMin[0] + m[5] * nodeMin[1] + m[6] * nodeMin[2] + m[7],
    m[8] * nodeMin[0] + m[9] * nodeMin[1] + m[10] * nodeMin[2] + m[11],
  ];
  return [dx * m[0] + dy * m[4] + dz * m[8], dx * m[1] + dy * m[5] + dz * m[9], dx * m[2] + dy * m[6] + dz * m[10], slabDistance(slab, corner)];
}

/** スラブの切り取りの平面 2 枚(ニアの手前とファーの奥を捨てる)。 */
export function depthClipPlanes(slab: DepthSlab): ClipPlane[] {
  const [dx, dy, dz] = slab.dir;
  const o = dx * slab.origin[0] + dy * slab.origin[1] + dz * slab.origin[2];
  return [
    [dx, dy, dz, -o - slab.near],
    [-dx, -dy, -dz, o + slab.far],
  ];
}

/** 高さのスライダーの右端(m): サイトの箱の高さ(0.1〜1,000 m)。サイトの箱が無ければ 10 m。 */
export function floorHeightMax(site: Box3 | null): number {
  return site === null ? 10 : clampFloorHeight(Math.max(CROP_FLOOR_HEIGHT_LIMITS.min, site.max[2] - site.min[2]));
}

/** 奥行きのスライダーの右端(m): サイトの箱の対角線の長さを 0.1 m 刻みで切り上げ(1〜10,000 m)。サイトの箱が無ければ 100 m。 */
export function depthMax(site: Box3 | null): number {
  if (site === null) return 100;
  const d = Math.hypot(site.max[0] - site.min[0], site.max[1] - site.min[1], site.max[2] - site.min[2]);
  return Math.min(CROP_DEPTH_LIMITS.max, Math.max(1, Math.ceil(d * 10 - 1e-9) / 10));
}

/** スラブを作り直すか(視点か視線か範囲が変わった)。 */
export function sameSlab(a: DepthSlab | null, b: DepthSlab | null): boolean {
  if (a === null || b === null) return a === b;
  return a.near === b.near && a.far === b.far && a.origin.every((v, i) => v === b.origin[i]) && a.dir.every((v, i) => v === b.dir[i]);
}
