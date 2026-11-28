// 水平・鉛直の種類の点を面へ寄せる純関数と、矩形の角・中心と円周の 1 点で決める円の面(詳細設計 §13.16.2、規則の正は機能設計 §12.16.1)。
// 面を決めた後の点は、拾った点をその面(か鉛直の線)へ垂直に投影した点にする。投影できない(面が決まらない)ときは null を返し、点を置かない。
import { type MeasureKind, type MeasurePoint, planeOf, shapeOf } from '../../shared/measure.ts';

/** 鉛直の面を決める 2 点の水平の距離・矩形の辺の長さの下限(m)。measure-math.ts の MIN_ARM_M と同じ値。 */
export const MIN_PLANE_M = 0.001;

type V = readonly [number, number, number];

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V): number => Math.hypot(a[0], a[1], a[2]);
const hlen = (a: V): number => Math.hypot(a[0], a[1]);

/** 2 点を通る鉛直の面の単位の法線(水平)。2 点が水平に離れていなければ null。 */
export function verticalNormal(a: MeasurePoint, b: MeasurePoint): V | null {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const h = Math.hypot(dx, dy);
  return h < MIN_PLANE_M ? null : [-dy / h, dx / h, 0];
}

/** 点 p を、o を通り法線 n(単位)の面へ垂直に投影する。 */
const ontoPlane = (p: V, o: V, n: V): V => sub(p, scale(n, dot(sub(p, o), n)));

/**
 * 種類の面の規則で点を寄せる(機能設計 §12.16.1)。points はその計測の今の点、index は寄せる点の番号(points.length なら新しい点、それより小さければドラッグで動かす点)。
 * 面の無い種類と、面を決める点がまだ無いときは hit をそのまま返す。面が決まらない・矩形の辺が短すぎるときは null。
 */
export function constrainPoint(kind: MeasureKind, points: readonly MeasurePoint[], index: number, hit: MeasurePoint): MeasurePoint | null {
  const plane = planeOf(kind);
  if (plane === 'free') return hit;
  const adding = index >= points.length;
  // 面を決めるのは自分以外の点。1 点だけの計測のその点を動かすときは寄せない。
  const others = points.filter((_, i) => i !== index);
  if (others.length === 0) return hit;
  const shape = shapeOf(kind);
  if (plane === 'horizontal') {
    const q: MeasurePoint = [hit[0], hit[1], others[0]![2]];
    // 矩形の 2 点目は辺の長さを持つ(下限に満たなければ置かない)。
    if (shape === 'rectangle' && (adding ? index === 1 : index <= 1) && hlen(sub(q, others[0]!)) < MIN_PLANE_M) return null;
    return q;
  }
  if (shape === 'distance') {
    // 鉛直の距離: もう一方の点を通る鉛直の線の上。
    const o = others[0]!;
    return [o[0], o[1], hit[2]];
  }
  // 鉛直の多角形・矩形・円: 1・2 点目が面を決める。
  if (adding && index === 1) return verticalNormal(points[0]!, hit) === null ? null : hit;
  const n = verticalNormal(points[0]!, points[1]!);
  if (n === null) return null;
  const q = ontoPlane(hit, points[0]!, n) as MeasurePoint;
  // 面を決める点を動かしたときも、2 点が水平に離れているままにする。
  if (!adding && index <= 1 && verticalNormal(index === 0 ? q : points[0]!, index === 1 ? q : points[1]!) === null) return null;
  return q;
}

/** 矩形の 4 隅: a・b が 1 辺、c が向かいの辺の上の点(a–b に垂直な成分だけを使う)。 */
export function rectCorners(a: MeasurePoint, b: MeasurePoint, c: MeasurePoint): [MeasurePoint, MeasurePoint, MeasurePoint, MeasurePoint] {
  const e = sub(b, a);
  const ee = dot(e, e);
  const ac = sub(c, a);
  const o = ee === 0 ? ac : sub(ac, scale(e, dot(ac, e) / ee));
  return [a, b, add(b, o) as MeasurePoint, add(a, o) as MeasurePoint];
}

/** 中心と円周の 1 点で決める円の面の 2 軸(e1 は中心から円周の点へ、e2 は面の中のもう 1 軸)。半径が 0 か、鉛直の円の面が決まらなければ null。 */
export function discAxes(kind: MeasureKind, center: MeasurePoint, rim: MeasurePoint): { readonly e1: V; readonly e2: V; readonly radius: number } | null {
  const r0 = sub(rim, center);
  const radius = len(r0);
  if (radius === 0) return null;
  const e1 = scale(r0, 1 / radius);
  if (planeOf(kind) === 'vertical') {
    if (hlen(r0) < MIN_PLANE_M) return null;
    // 面の中で e1 に直交する向き: 鉛直の単位ベクトルから e1 の成分を引く。
    const up = sub([0, 0, 1], scale(e1, e1[2]));
    return { e1, e2: scale(up, 1 / len(up)), radius };
  }
  // 水平の円(と面の無い円): 水平面の中で e1 に直交する向き。
  const h = hlen(r0);
  if (h === 0) return null;
  return { e1, e2: [-r0[1] / h, r0[0] / h, 0], radius };
}
