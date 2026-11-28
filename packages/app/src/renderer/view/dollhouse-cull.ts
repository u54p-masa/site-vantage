// ドールハウスの裏側の判定(詳細設計 §12.12.2、機能設計 §11.3)。シェーダ(cloud-material.ts)と同じ式の純関数と、試験の口が描いているノードの裏側の点を数える関数。閾値の定数はここだけに置く(拾う側の pick-hidden.ts も使う。詳細設計 §12.12.3)。
// 判定は IVION の Web のビューワの camera normal filtering と同じ dot(normalize(視点の座標の位置), normalize(法線)) > 閾値で、閾値だけを 0.1 にする。
import type { Vec3 } from '../../shared/node-box.ts';
import type { DrawnNode } from './pick.ts';

/** 裏側とみなす内積の閾値(IVION は 0。真横から見る点を残すため少し裏側へ寄せる)。 */
export const DOLLHOUSE_BACKFACE_DOT = 0.1;
/** これより短い法線は法線なしとみなす(Int8 × 127 の (0, 0, 0) と、長さ 1 の法線を分ける)。 */
export const MIN_NORMAL_LENGTH = 0.5;

/** 描いているノードと、その点の法線(Int8 × 127、無ければ null)。 */
export interface CullNode extends DrawnNode {
  readonly normals: Int8Array | null;
}

/** 点 p をカメラ eye から見て、法線 n(長さは問わない)の裏側から見ているか。法線の長さが 0 なら偽(法線なし)。 */
export function isBackfacing(n: Vec3, p: Vec3, eye: Vec3, threshold: number = DOLLHOUSE_BACKFACE_DOT): boolean {
  return isBackfacingDir(n, [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], threshold);
}

/** カメラから点への向き d(長さは問わない。平行投影は視線の向き)で、法線 n の裏側から見ているか。どちらかの長さが 0 なら偽。シェーダの dot(normalize(n), normalize(v)) > 閾値 と同じ式。 */
export function isBackfacingDir(n: Vec3, d: Vec3, threshold: number = DOLLHOUSE_BACKFACE_DOT): boolean {
  const nl = Math.hypot(n[0], n[1], n[2]);
  const dl = Math.hypot(d[0], d[1], d[2]);
  if (!(nl > 0) || !(dl > 0)) return false;
  return (n[0] * d[0] + n[1] * d[1] + n[2] * d[2]) / (nl * dl) > threshold;
}

/** 3 × 3 の逆転置(列優先の 16 項目の左上。行優先の 9 項目で返す)。法線をサイトへ回すのに使う。 */
export function normalMatrix(m: ArrayLike<number>): number[] {
  const a = m[0]!, b = m[4]!, c = m[8]!;
  const d = m[1]!, e = m[5]!, f = m[9]!;
  const g = m[2]!, h = m[6]!, i = m[10]!;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  // 行優先 [r0; r1; r2] の逆転置 = 余因子 / det。
  return [A / det, B / det, C / det, -(b * i - c * h) / det, (a * i - c * g) / det, -(a * h - b * g) / det, (b * f - c * e) / det, -(a * f - c * d) / det, (a * e - b * d) / det];
}

/** 描いているノードの点のうち、法線を持つ点と、eye(サイト座標)から裏側に見える点の数。 */
export function countBackfacing(nodes: readonly CullNode[], eye: Vec3, threshold: number = DOLLHOUSE_BACKFACE_DOT): { readonly withNormals: number; readonly backfacing: number } {
  let withNormals = 0;
  let backfacing = 0;
  for (const node of nodes) {
    const ns = node.normals;
    if (ns === null) continue;
    const m = node.transform;
    const r = normalMatrix(m);
    for (let k = 0; k < node.count; k++) {
      const nx = ns[k * 3]!, ny = ns[k * 3 + 1]!, nz = ns[k * 3 + 2]!;
      if (Math.hypot(nx, ny, nz) / 127 < MIN_NORMAL_LENGTH) continue;
      withNormals++;
      const lx = node.min[0] + node.positions[k * 3]!;
      const ly = node.min[1] + node.positions[k * 3 + 1]!;
      const lz = node.min[2] + node.positions[k * 3 + 2]!;
      const p: Vec3 = [m[0]! * lx + m[4]! * ly + m[8]! * lz + m[12]!, m[1]! * lx + m[5]! * ly + m[9]! * lz + m[13]!, m[2]! * lx + m[6]! * ly + m[10]! * lz + m[14]!];
      const n: Vec3 = [r[0]! * nx + r[1]! * ny + r[2]! * nz, r[3]! * nx + r[4]! * ny + r[5]! * nz, r[6]! * nx + r[7]! * ny + r[8]! * nz];
      if (isBackfacing(n, p, eye, threshold)) backfacing++;
    }
  }
  return { withNormals, backfacing };
}
