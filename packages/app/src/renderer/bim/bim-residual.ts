// 残差の色分け(詳細設計 §18.5.5、機能設計 §17.9.5)。選んだ部材の帯(面からの距離の絶対値が 5 cm 以下で、面に沿った外形の中。
// 壁の開口の矩形の中は外形から除く)に入る点の、部材の面からの符号付きの距離(面の外向きの法線の側が正)と色を求める純関数。
// 面: 壁は 2 つの面(基準線 ± 厚み/2)のうち近いほう、床は上面、天井は下面、角柱は 4 つの側面のうち近いほう、丸柱と配管は円柱の面。
import type { BimShape, Vec2Tuple, Vec3Tuple } from '../../shared/bim-api.ts';
import { memberBox } from '../../shared/bim-match.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { DrawnNode } from '../view/pick.ts';

/** 帯の幅(面から m)と、色が飽和する距離(m)。 */
export const RESIDUAL_BAND = 0.05;
export const RESIDUAL_SATURATE = 0.02;

const BLUE = [0, 0, 255] as const;
const WHITE = [255, 255, 255] as const;
const RED = [255, 0, 0] as const;

/** 距離の色(−2 cm 以下が青、0 が白、+2 cm 以上が赤、間は線形)。 */
export function residualColor(distance: number): readonly [number, number, number] {
  const t = Math.max(-1, Math.min(1, distance / RESIDUAL_SATURATE));
  const to = t < 0 ? BLUE : RED;
  const a = Math.abs(t);
  return [Math.round(WHITE[0] + (to[0] - WHITE[0]) * a), Math.round(WHITE[1] + (to[1] - WHITE[1]) * a), Math.round(WHITE[2] + (to[2] - WHITE[2]) * a)];
}

function inPolygon(poly: readonly Vec2Tuple[], x: number, y: number): boolean {
  const [ox, oy] = poly[0]!;
  const px = x - ox;
  const py = y - oy;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]![0] - ox;
    const yi = poly[i]![1] - oy;
    const xj = poly[j]![0] - ox;
    const yj = poly[j]![1] - oy;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 点(サイト座標)の部材の面からの符号付きの距離。帯の外なら null。 */
export function signedDistance(member: BimShape, p: Vec3Tuple): number | null {
  const band = (d: number): number | null => (Math.abs(d) <= RESIDUAL_BAND + 1e-12 ? d : null);
  switch (member.kind) {
    case 'wall': {
      const w = member.params;
      const dx = w.end[0] - w.start[0];
      const dy = w.end[1] - w.start[1];
      const len = Math.hypot(dx, dy);
      const ux = dx / len;
      const uy = dy / len;
      const rx = p[0] - w.start[0];
      const ry = p[1] - w.start[1];
      const u = rx * ux + ry * uy;
      const n = -rx * uy + ry * ux;
      const v = p[2] - w.bottom;
      if (u < 0 || u > len || p[2] < w.bottom || p[2] > w.top) return null;
      if (w.openings.some((o) => u >= o.u && u <= o.u + o.width && v >= o.v && v <= o.v + o.height)) return null;
      // 近いほうの面(中間なら +側の面)。外向きは面の側。
      return band(n >= 0 ? n - w.thickness / 2 : -n - w.thickness / 2);
    }
    case 'floor':
      return inPolygon(member.params.outline, p[0], p[1]) ? band(p[2] - member.params.height) : null;
    case 'ceiling':
      return inPolygon(member.params.outline, p[0], p[1]) ? band(member.params.height - p[2]) : null;
    case 'column': {
      const c = member.params;
      if (p[2] < c.bottom || p[2] > c.top) return null;
      const rx = p[0] - c.position[0];
      const ry = p[1] - c.position[1];
      if (c.section.shape === 'circle') return band(Math.hypot(rx, ry) - c.section.diameter / 2);
      const { width, depth, angle } = c.section;
      const cs = Math.cos(-angle);
      const sn = Math.sin(-angle);
      const lx = rx * cs - ry * sn;
      const ly = rx * sn + ry * cs;
      const ex = Math.abs(lx) - width / 2;
      const ey = Math.abs(ly) - depth / 2;
      // 近いほうの側面(等しければ x の側面)。その面に沿った外形の中だけ。
      if (ex >= ey) return Math.abs(ly) <= depth / 2 ? band(ex) : null;
      return Math.abs(lx) <= width / 2 ? band(ey) : null;
    }
    case 'pipe': {
      const a = member.params.axis;
      let best: number | null = null;
      for (let i = 0; i + 1 < a.length; i++) {
        const s = a[i]!;
        const e = a[i + 1]!;
        const d: Vec3 = [e[0] - s[0], e[1] - s[1], e[2] - s[2]];
        const l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
        const v: Vec3 = [p[0] - s[0], p[1] - s[1], p[2] - s[2]];
        const t = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / l2;
        if (t < 0 || t > 1) continue;
        const r = Math.hypot(v[0] - d[0] * t, v[1] - d[1] * t, v[2] - d[2] * t) - member.params.diameters[i]! / 2;
        if (best === null || Math.abs(r) < Math.abs(best)) best = r;
      }
      return best === null ? null : band(best);
    }
  }
}

/** 描いているノードのうち残差に使う口。 */
export type ResidualNode = Pick<DrawnNode, 'transform' | 'min' | 'box' | 'count' | 'positions'>;

/** 1 ノードの帯の点(ノードの中の点の番号の昇順)と色(3 つずつ)。 */
export interface ResidualColors {
  readonly points: Uint32Array;
  readonly colors: Uint8Array;
}

/** 列優先の 4×4 を点に当てる。 */
const apply16 = (m: ArrayLike<number>, x: number, y: number, z: number): Vec3 => [
  m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
  m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
  m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
];

function siteAabb(node: ResidualNode): Box3 {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c++) {
    const q = apply16(node.transform, c & 4 ? node.box.max[0] : node.box.min[0], c & 2 ? node.box.max[1] : node.box.min[1], c & 1 ? node.box.max[2] : node.box.min[2]);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, q[i]!);
      max[i] = Math.max(max[i]!, q[i]!);
    }
  }
  return { min: min as unknown as Vec3, max: max as unknown as Vec3 };
}

/**
 * 帯の外接箱と交わるノードの点について、帯の点の色を返す(交わらない・帯の点が無いノードは返す表に無い)。
 * 返す表のキーは渡したノードのオブジェクト。点のサイト座標は transform × (min + 位置) を倍精度で求める。
 */
export function residualPaint<N extends ResidualNode>(member: BimShape, nodes: readonly N[]): Map<N, ResidualColors> {
  const mb = memberBox(member);
  const lo = [mb.min[0] - RESIDUAL_BAND, mb.min[1] - RESIDUAL_BAND, mb.min[2] - RESIDUAL_BAND];
  const hi = [mb.max[0] + RESIDUAL_BAND, mb.max[1] + RESIDUAL_BAND, mb.max[2] + RESIDUAL_BAND];
  const out = new Map<N, ResidualColors>();
  for (const node of nodes) {
    const nb = siteAabb(node);
    if ([0, 1, 2].some((i) => nb.max[i]! < lo[i]! || nb.min[i]! > hi[i]!)) continue;
    const points: number[] = [];
    const colors: number[] = [];
    const pos = node.positions;
    for (let i = 0; i < node.count; i++) {
      const s = apply16(node.transform, node.min[0] + pos[i * 3]!, node.min[1] + pos[i * 3 + 1]!, node.min[2] + pos[i * 3 + 2]!);
      const d = signedDistance(member, s);
      if (d === null) continue;
      points.push(i);
      colors.push(...residualColor(d));
    }
    if (points.length > 0) out.set(node, { points: Uint32Array.from(points), colors: Uint8Array.from(colors) });
  }
  return out;
}

/** 色の配列(3 つずつ)に帯の点の色だけを重ねた写しを返す(元を変えない)。 */
export function overlayResidual(base: Uint8Array, residual: ResidualColors): Uint8Array {
  const out = base.slice();
  for (let k = 0; k < residual.points.length; k++) {
    const i = residual.points[k]!;
    out[i * 3] = residual.colors[k * 3]!;
    out[i * 3 + 1] = residual.colors[k * 3 + 1]!;
    out[i * 3 + 2] = residual.colors[k * 3 + 2]!;
  }
  return out;
}
