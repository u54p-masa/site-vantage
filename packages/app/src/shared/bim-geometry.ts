// 範囲と部材の幾何(詳細設計 §18.1.2・§18.5.2・§18.5.6)。範囲の箱(鉛直の軸の周りに回した直方体)の点の内外、ノードの箱との交わりの体積の割合、
// 部材の回転の中心と平行移動・回転。main・renderer・worker が使う純関数。three を import しない(倍精度で当てる)。
import type { BimParams, BimShape, Vec2Tuple, Vec3Tuple, WallParams } from './bim-api.ts';
import { signedArea } from './bim-api.ts';
import { boxCenter, inRotatedBox, memberBox } from './bim-match.ts';
import type { AffineMatrix12 } from './bridge-api.ts';
import type { CropBox } from './crop.ts';
import type { Box3 } from './node-box.ts';

/** 点が範囲の箱の中にあるか(境を含む)。 */
export const pointInRange = (p: Vec3Tuple, range: CropBox): boolean => inRotatedBox(p, range);

/** データセット座標の箱を行列(行優先の 12 項)でサイト座標へ移した外接箱。 */
export function transformBox(box: Box3, m: AffineMatrix12): Box3 {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c++) {
    const x = c & 4 ? box.max[0] : box.min[0];
    const y = c & 2 ? box.max[1] : box.min[1];
    const z = c & 1 ? box.max[2] : box.min[2];
    for (let i = 0; i < 3; i++) {
      const v = m[i * 4]! * x + m[i * 4 + 1]! * y + m[i * 4 + 2]! * z + m[i * 4 + 3]!;
      min[i] = Math.min(min[i]!, v);
      max[i] = Math.max(max[i]!, v);
    }
  }
  return { min: min as unknown as Box3['min'], max: max as unknown as Box3['max'] };
}

/**
 * ノードの箱と範囲の箱の交わりの割合(0〜1)。box はサイト座標の外接箱(matrix を渡せばデータセット座標の箱を移してから)。
 * 範囲の局所の座標(−yaw で回す)へ移した外接箱と範囲の直方体の共通部分の体積 ÷ その外接箱の体積。yaw 0 では体積の割合そのもの。
 */
export function boxFraction(box: Box3, range: CropBox, matrix?: AffineMatrix12): number {
  const site = matrix === undefined ? box : transformBox(box, matrix);
  const c = Math.cos(-range.yaw);
  const s = Math.sin(-range.yaw);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < 4; k++) {
    const dx = (k & 1 ? site.max[0] : site.min[0]) - range.center[0];
    const dy = (k & 2 ? site.max[1] : site.min[1]) - range.center[1];
    const lx = dx * c - dy * s;
    const ly = dx * s + dy * c;
    lo[0] = Math.min(lo[0]!, lx);
    hi[0] = Math.max(hi[0]!, lx);
    lo[1] = Math.min(lo[1]!, ly);
    hi[1] = Math.max(hi[1]!, ly);
  }
  lo[2] = site.min[2] - range.center[2];
  hi[2] = site.max[2] - range.center[2];
  let inter = 1;
  let whole = 1;
  for (let i = 0; i < 3; i++) {
    const half = range.size[i]! / 2;
    const ext = hi[i]! - lo[i]!;
    const common = Math.min(hi[i]!, half) - Math.max(lo[i]!, -half);
    if (common < 0 || (common === 0 && ext > 0)) return 0;
    // 厚みの無い向き(平らな箱)は、その向きで中にあれば割合 1 として数える。
    inter *= ext > 0 ? common : 1;
    whole *= ext > 0 ? ext : 1;
  }
  return Math.min(1, Math.max(0, inter / whole));
}

/** 輪郭の面積の重心。 */
function centroid(outline: readonly Vec2Tuple[]): Vec2Tuple {
  const a = signedArea(outline);
  const [ox, oy] = outline[0]!;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i]!;
    const q = outline[(i + 1) % outline.length]!;
    const px = p[0] - ox;
    const py = p[1] - oy;
    const qx = q[0] - ox;
    const qy = q[1] - oy;
    const cross = px * qy - qx * py;
    cx += (px + qx) * cross;
    cy += (py + qy) * cross;
  }
  return [ox + cx / (6 * a), oy + cy / (6 * a)];
}

/** 回転の中心(壁は基準線の中点、床と天井は輪郭の重心、柱は位置、配管は折れ線の外接箱の中心)。z は部材の箱の中心。 */
export function pivotOf(shape: BimShape): Vec3Tuple {
  const z = boxCenter(memberBox(shape))[2];
  switch (shape.kind) {
    case 'wall': {
      const p = shape.params;
      return [(p.start[0] + p.end[0]) / 2, (p.start[1] + p.end[1]) / 2, z];
    }
    case 'floor':
    case 'ceiling': {
      const c = centroid(shape.params.outline);
      return [c[0], c[1], z];
    }
    case 'column':
      return [shape.params.position[0], shape.params.position[1], z];
    case 'pipe': {
      const xs = shape.params.axis.map((a) => a[0]);
      const ys = shape.params.axis.map((a) => a[1]);
      const zs = shape.params.axis.map((a) => a[2]);
      return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
    }
  }
}

const move2 = (p: Vec2Tuple, d: Vec3Tuple): Vec2Tuple => [p[0] + d[0], p[1] + d[1]];

/** 平行移動した新しい params(入力を変えない)。開口の u・v は壁に対する相対なので変えない。 */
export function translateMember(shape: BimShape, d: Vec3Tuple): BimParams {
  switch (shape.kind) {
    case 'wall': {
      const p = shape.params;
      return { ...p, start: move2(p.start, d), end: move2(p.end, d), bottom: p.bottom + d[2], top: p.top + d[2], openings: p.openings.map((o) => ({ ...o })) } satisfies WallParams;
    }
    case 'floor':
    case 'ceiling': {
      const p = shape.params;
      return { ...p, outline: p.outline.map((q) => move2(q, d)), height: p.height + d[2] };
    }
    case 'column': {
      const p = shape.params;
      return { ...p, position: move2(p.position, d), section: { ...p.section }, bottom: p.bottom + d[2], top: p.top + d[2] };
    }
    case 'pipe': {
      const p = shape.params;
      return { axis: p.axis.map((a) => [a[0] + d[0], a[1] + d[1], a[2] + d[2]] as const), diameters: [...p.diameters] };
    }
  }
}

/** 角を (−π, π] へ。 */
const wrapAngle = (a: number): number => {
  const t = Math.atan2(Math.sin(a), Math.cos(a));
  return t === -Math.PI ? Math.PI : t;
};

/** 回転の中心(pivotOf)の周りに鉛直の軸で angle(ラジアン、反時計回り)だけ回した新しい params(入力を変えない)。 */
export function rotateMember(shape: BimShape, angle: number): BimParams {
  const [px, py] = pivotOf(shape);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const rot = (p: Vec2Tuple): Vec2Tuple => {
    const x = p[0] - px;
    const y = p[1] - py;
    return [px + x * c - y * s, py + x * s + y * c];
  };
  switch (shape.kind) {
    case 'wall': {
      const p = shape.params;
      return { ...p, start: rot(p.start), end: rot(p.end), openings: p.openings.map((o) => ({ ...o })) };
    }
    case 'floor':
    case 'ceiling':
      return { ...shape.params, outline: shape.params.outline.map(rot) };
    case 'column': {
      const p = shape.params;
      return { ...p, position: rot(p.position), section: p.section.shape === 'rect' ? { ...p.section, angle: wrapAngle(p.section.angle + angle) } : { ...p.section } };
    }
    case 'pipe': {
      const p = shape.params;
      return {
        axis: p.axis.map((a) => {
          const q = rot([a[0], a[1]]);
          return [q[0], q[1], a[2]] as const;
        }),
        diameters: [...p.diameters],
      };
    }
  }
}
