// 頂点の高さ・底面・高さの上限(詳細設計 §11.3.2・§11.3.3)。座標は計算の原点 O からの相対(倍精度)。
import { quantile } from './quantile.ts';
import { VERTEX_PERCENT } from './volume-constants.ts';

/** 底面 z = a x + b y + c(O からの相対)。 */
export interface Plane {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

/** 底面の条件。horizontal の height は O.z からの相対の数値、null は最も低い頂点。 */
export type BaseCondition = { readonly kind: 'surface' } | { readonly kind: 'horizontal'; readonly height: number | null };

/** 高さの上限。site の z は O.z からの相対。 */
export type Ceiling = null | { readonly ref: 'base'; readonly height: number } | { readonly ref: 'site'; readonly z: number };

export const planeAt = (p: Plane, x: number, y: number): number => p.a * x + p.b * y + p.c;

/** 頂点の高さ: 候補の z(上限 limit 以下だけ)の下位 10% の値。候補が無ければ null。values の並びを入れ替える。 */
export function vertexHeight(values: Float32Array, limit: number = Infinity): number | null {
  if (limit === Infinity) return quantile(values, VERTEX_PERCENT);
  let n = 0;
  for (let i = 0; i < values.length; i++) if (values[i]! <= limit) values[n++] = values[i]!;
  return quantile(values, VERTEX_PERCENT, 0, n);
}

/** 頂点の (x, y, z) に z = a x + b y + c を最小二乗で当てる。重心を引いてから正規方程式を作る。 */
export function fitPlane(xs: readonly number[], ys: readonly number[], zs: readonly number[]): Plane {
  const n = xs.length;
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i]!;
    my += ys[i]!;
    mz += zs[i]!;
  }
  mx /= n;
  my /= n;
  mz /= n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  let sxz = 0;
  let syz = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    const dz = zs[i]! - mz;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
    sxz += dx * dz;
    syz += dy * dz;
  }
  const det = sxx * syy - sxy * sxy;
  // 面積の小さいポリゴンは閉じさせないので行列は正則。念のため退化は水平面にする。
  if (!(Math.abs(det) > 1e-18)) return { a: 0, b: 0, c: mz };
  const a = (sxz * syy - syz * sxy) / det;
  const b = (syz * sxx - sxz * sxy) / det;
  return { a, b, c: mz - a * mx - b * my };
}

/** 振り分けの時点で決まる上限の高さ(site、または数値の水平面の base)。決まらなければ null、上限なしは Infinity。 */
export function fixedCeiling(base: BaseCondition, ceiling: Ceiling): number | null {
  if (ceiling === null) return Infinity;
  if (ceiling.ref === 'site') return ceiling.z;
  return base.kind === 'horizontal' && base.height !== null ? base.height + ceiling.height : null;
}

export type BaseResult =
  | { readonly ok: true; readonly plane: Plane; readonly vertexZ: readonly (number | null)[] }
  | { readonly ok: false; readonly reason: 'vertexNoPoints'; readonly vertex: number };

/** 頂点の候補(上限を当てる前)から頂点の高さと底面を求める。limits は頂点ごとの上限の高さ(無ければ Infinity)。 */
function solveOnce(xs: readonly number[], ys: readonly number[], candidates: readonly Float32Array[], base: BaseCondition, limits: (i: number) => number): BaseResult {
  const zs: (number | null)[] = [];
  for (let i = 0; i < candidates.length; i++) {
    // 求め直しで同じ候補を使うので写しで選ぶ。
    const z = vertexHeight(candidates[i]!.slice(), limits(i));
    zs.push(z);
  }
  if (base.kind === 'horizontal' && base.height !== null) return { ok: true, plane: { a: 0, b: 0, c: base.height }, vertexZ: zs };
  const missing = zs.findIndex((z) => z === null);
  if (missing >= 0) return { ok: false, reason: 'vertexNoPoints', vertex: missing };
  const found = zs as number[];
  if (base.kind === 'horizontal') return { ok: true, plane: { a: 0, b: 0, c: Math.min(...found) }, vertexZ: found };
  return { ok: true, plane: fitPlane(xs, ys, found), vertexZ: found };
}

/**
 * 頂点の高さと底面を決める(§11.3.3)。上限が振り分けの時点で決まる(site・数値の水平面の base)なら候補は落としてあり、上限を当て直さない。
 * 底面が頂点の高さで決まる base の上限は、上限なしで仮に求め、その底面の上限で候補を落として 1 回だけ求め直す。
 */
export function resolveBase(xs: readonly number[], ys: readonly number[], candidates: readonly Float32Array[], base: BaseCondition, ceiling: Ceiling): BaseResult {
  const fixed = fixedCeiling(base, ceiling);
  if (fixed !== null) return solveOnce(xs, ys, candidates, base, () => fixed);
  const first = solveOnce(xs, ys, candidates, base, () => Infinity);
  if (!first.ok) return first;
  const height = (ceiling as { readonly height: number }).height;
  const plane = first.plane;
  return solveOnce(xs, ys, candidates, base, (i) => planeAt(plane, xs[i]!, ys[i]!) + height);
}

/** 格子の点の上限の高さ(底面の高さ b の位置)。上限なしは Infinity。 */
export function ceilingFor(ceiling: Ceiling, b: number): number {
  if (ceiling === null) return Infinity;
  return ceiling.ref === 'site' ? ceiling.z : b + ceiling.height;
}
