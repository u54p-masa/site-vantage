// オブジェクトの外接箱の幾何(詳細設計 §20.4.3・§20.5.2、機能設計 §19.6.1・§19.9.3)。体積の重なり boxOverlapVolume、範囲の中の判定
// objectInRange、つなぐ・分けるの読み取りの箱 objectReadBox。純関数。遠い座標の丸めを避けるため、どれも一方の中心からの相対で計算する。
import type { Vec3Tuple } from './bim-api.ts';
import type { BimObjectBox } from './bim-object-api.ts';
import type { CropBox } from './crop.ts';

type P2 = readonly [number, number];

/** つなぐ・分けるの読み取りの箱の各辺の広げ(m。BIM_OBJECTS_CONSTANTS.boxMargin と同じ値)。 */
export const OBJECT_READ_MARGIN = 0.1;

/** 鉛直の軸の周りに回した矩形の 4 頂点(中心 (cx, cy) からの相対の座標系で、反時計回り)。 */
function rectCorners(cx: number, cy: number, sx: number, sy: number, yaw: number): P2[] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const hx = sx / 2;
  const hy = sy / 2;
  const local: P2[] = [
    [-hx, -hy],
    [hx, -hy],
    [hx, hy],
    [-hx, hy],
  ];
  return local.map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c] as const);
}

/** 凸多角形 subject を凸多角形 clip(反時計回り)の内側で切る(Sutherland–Hodgman)。 */
function clipConvex(subject: readonly P2[], clip: readonly P2[]): P2[] {
  let out: P2[] = [...subject];
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const side = (p: P2): number => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j]!;
      const q = input[(j + 1) % input.length]!;
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
  }
  return out;
}

function polygonArea(poly: readonly P2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

const bounds = (pts: readonly P2[]): [number, number, number, number] => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
};

/** 2 つの外接箱の体積の重なり: 水平に写した回した矩形どうしの共通部分の面積 × 高さの重なり(§20.4.3)。 */
export function boxOverlapVolume(a: BimObjectBox, b: BimObjectBox): number {
  const h = Math.min(a.center[2] + a.size[2] / 2, b.center[2] + b.size[2] / 2) - Math.max(a.center[2] - a.size[2] / 2, b.center[2] - b.size[2] / 2);
  if (!(h > 0)) return 0;
  // a の中心からの相対(遠い座標の丸めを避ける)。
  const ra = rectCorners(0, 0, a.size[0], a.size[1], a.yaw);
  const rb = rectCorners(b.center[0] - a.center[0], b.center[1] - a.center[1], b.size[0], b.size[1], b.yaw);
  const [ax0, ay0, ax1, ay1] = bounds(ra);
  const [bx0, by0, bx1, by1] = bounds(rb);
  if (ax1 <= bx0 || bx1 <= ax0 || ay1 <= by0 || by1 <= ay0) return 0;
  const area = polygonArea(clipConvex(ra, rb));
  return area > 0 ? area * h : 0;
}

/** box.center が範囲の箱(回した直方体)の中にあるか(境を含む。§20.4.3)。オブジェクトの大きさは判定に効かない。 */
export function objectInRange(object: { readonly box: BimObjectBox }, range: CropBox): boolean {
  const dx = object.box.center[0] - range.center[0];
  const dy = object.box.center[1] - range.center[1];
  const dz = object.box.center[2] - range.center[2];
  const c = Math.cos(range.yaw);
  const s = Math.sin(range.yaw);
  const lx = dx * c + dy * s;
  const ly = -dx * s + dy * c;
  const eps = 1e-9;
  return Math.abs(lx) <= range.size[0] / 2 + eps && Math.abs(ly) <= range.size[1] / 2 + eps && Math.abs(dz) <= range.size[2] / 2 + eps;
}

/** 対象の外接箱を各辺 0.1 m 広げた箱の全部を囲むサイトの軸の直方体(yaw 0。§20.4.3・§20.5.2)。対象は 1 つ以上。 */
export function objectReadBox(objects: readonly { readonly box: BimObjectBox }[]): CropBox {
  const ref = objects[0]!.box.center;
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (const { box } of objects) {
    const m = 2 * OBJECT_READ_MARGIN;
    const corners = rectCorners(box.center[0] - ref[0], box.center[1] - ref[1], box.size[0] + m, box.size[1] + m, box.yaw);
    const [bx0, by0, bx1, by1] = bounds(corners);
    x0 = Math.min(x0, bx0);
    y0 = Math.min(y0, by0);
    x1 = Math.max(x1, bx1);
    y1 = Math.max(y1, by1);
    z0 = Math.min(z0, box.center[2] - ref[2] - (box.size[2] + m) / 2);
    z1 = Math.max(z1, box.center[2] - ref[2] + (box.size[2] + m) / 2);
  }
  const center: Vec3Tuple = [ref[0] + (x0 + x1) / 2, ref[1] + (y0 + y1) / 2, ref[2] + (z0 + z1) / 2];
  return { center, size: [x1 - x0, y1 - y0, z1 - z0], yaw: 0 };
}

/** 外接箱を合わせた最も長い辺(つなぐの大きさの判定。§20.4.1)。 */
export function joinedLongestEdge(objects: readonly { readonly box: BimObjectBox }[]): number {
  const ref = objects[0]!.box.center;
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (const { box } of objects) {
    const [bx0, by0, bx1, by1] = bounds(rectCorners(box.center[0] - ref[0], box.center[1] - ref[1], box.size[0], box.size[1], box.yaw));
    x0 = Math.min(x0, bx0);
    y0 = Math.min(y0, by0);
    x1 = Math.max(x1, bx1);
    y1 = Math.max(y1, by1);
    z0 = Math.min(z0, box.center[2] - ref[2] - box.size[2] / 2);
    z1 = Math.max(z1, box.center[2] - ref[2] + box.size[2] / 2);
  }
  return Math.max(x1 - x0, y1 - y0, z1 - z0);
}
