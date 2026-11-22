// 計測の描画の列(詳細設計 §13.8、形の種類は機能設計 §12.8)。計測の列とカメラから、画面の px の線・面・印・ラベルを作る純関数。
// 写像はピックと同じ視線の行列で倍精度に行い、線分は同次座標で近平面に切ってから写し、多角形は近平面で切る(Sutherland–Hodgman の 1 面)。
import { type MeasurePoint, type Measurement, pointCountRange, shapeOf } from '../../shared/measure.ts';
import { type MeasureValues, measureValues } from './measure-math.ts';
import { discAxes, rectCorners } from './measure-plane.ts';
import type { Matrix16 } from './pick.ts';

/** 円の折れ線の分割数と、円弧の分割数(詳細設計 §13.8)。 */
export const CIRCLE_SEGMENTS = 128;
export const ARC_SEGMENTS = 32;
/** 点の印の直径(px)。選んだ計測は 10、中心の印は 6。 */
export const MARKER_PX = 8;
export const SELECTED_MARKER_PX = 10;
export const CENTER_MARKER_PX = 6;

export interface DrawCamera {
  /** 射影 × ビュー(列優先、倍精度)。 */
  readonly viewProjection: Matrix16;
  /** 描く面の大きさ(CSS の px)。 */
  readonly width: number;
  readonly height: number;
  /** 近平面(m)。 */
  readonly near: number;
}

/** guide は水平・鉛直の種類で拾った点から面へ寄せた点への青の点線(機能設計 §12.8)。 */
export type DrawColor = 'normal' | 'selected' | 'guide';
export type Px = readonly [number, number];

export type DrawItem =
  | { readonly type: 'path'; readonly key: string; readonly id: string; readonly points: readonly Px[]; readonly closed: boolean; readonly color: DrawColor; readonly dash: boolean; readonly thin: boolean }
  | { readonly type: 'fill'; readonly key: string; readonly id: string; readonly points: readonly Px[]; readonly color: DrawColor }
  | { readonly type: 'marker'; readonly key: string; readonly id: string; readonly index: number; readonly x: number; readonly y: number; readonly color: DrawColor; readonly size: number }
  | { readonly type: 'candidate'; readonly key: string; readonly x: number; readonly y: number }
  | { readonly type: 'label'; readonly key: string; readonly id: string; readonly x: number; readonly y: number; readonly text: string; readonly color: DrawColor; readonly anchor: 'center' | 'above' };

/** ラベルの文字列(言語と桁は呼び手が決める)。 */
export interface LabelFormatter {
  /** 主な値(求められなければ理由)。 */
  main(m: Measurement, values: MeasureValues): string;
  /** 区間の長さ。 */
  segment(length: number): string;
  /** 距離の合計(最後の点)。 */
  total(length: number): string;
  /** 直交の鉛直の辺(height)と水平の辺(horizontal)の長さ。無ければ segment で書く。 */
  leg?(leg: 'height' | 'horizontal', length: number): string;
}

export interface DrawInput {
  readonly measurements: readonly Measurement[];
  readonly selectedId: string | null;
  /** 置いている途中の計測。 */
  readonly placing: Measurement | null;
  /** ホバーの候補の点(水平・鉛直の種類では面へ寄せた点)。 */
  readonly candidate: MeasurePoint | null;
  /** 寄せる前に拾った点(寄せた点と違うときだけ。候補への青の点線を描く)。 */
  readonly guide?: MeasurePoint | null;
  readonly camera: DrawCamera;
  readonly labels: LabelFormatter;
}

type V = readonly [number, number, number];
/** 同次座標の x・y・w。 */
type Clip = readonly [number, number, number];

function clip(m: Matrix16, p: V): Clip {
  return [m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!, m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!, m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!];
}

function toPx(c: Clip, cam: DrawCamera): Px {
  return [((c[0] / c[2] + 1) * cam.width) / 2, ((1 - c[1] / c[2]) * cam.height) / 2];
}

/** 点を画面の px へ。近平面より手前なら null。 */
export function projectPoint(cam: DrawCamera, p: V): { readonly x: number; readonly y: number; readonly depth: number } | null {
  const c = clip(cam.viewProjection, p);
  if (c[2] < cam.near) return null;
  const [x, y] = toPx(c, cam);
  return { x, y, depth: c[2] };
}

const lerpClip = (a: Clip, b: Clip, t: number): Clip => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** 線分を近平面で切る。全部が手前なら null。 */
export function clipSegment(a: Clip, b: Clip, near: number): readonly [Clip, Clip, boolean, boolean] | null {
  const ina = a[2] >= near;
  const inb = b[2] >= near;
  if (!ina && !inb) return null;
  if (ina && inb) return [a, b, false, false];
  const t = (near - a[2]) / (b[2] - a[2]);
  const m = lerpClip(a, b, t);
  return ina ? [a, m, false, true] : [m, b, true, false];
}

/** 折れ線を近平面で切り、続いている部分ごとの px の列にする。 */
export function polylinePx(cam: DrawCamera, points: readonly V[], closed: boolean): { readonly runs: readonly Px[][]; readonly whole: boolean } {
  const c = points.map((p) => clip(cam.viewProjection, p));
  const n = c.length;
  const segments = closed ? n : n - 1;
  const runs: Px[][] = [];
  let current: Px[] | null = null;
  let whole = true;
  for (let i = 0; i < segments; i++) {
    const r = clipSegment(c[i]!, c[(i + 1) % n]!, cam.near);
    if (r === null) {
      whole = false;
      current = null;
      continue;
    }
    const [a, b, cutA, cutB] = r;
    if (cutA || cutB) whole = false;
    if (current === null || cutA) {
      current = [toPx(a, cam)];
      runs.push(current);
    }
    current.push(toPx(b, cam));
    if (cutB) current = null;
  }
  if (closed && whole && runs.length === 1) runs[0]!.pop();
  return { runs, whole: closed && whole && runs.length === 1 };
}

/** 多角形を近平面で切る(Sutherland–Hodgman の 1 面)。 */
export function clipPolygon(cam: DrawCamera, points: readonly V[]): Px[] {
  const input = points.map((p) => clip(cam.viewProjection, p));
  const out: Clip[] = [];
  for (let i = 0; i < input.length; i++) {
    const a = input[i]!;
    const b = input[(i + 1) % input.length]!;
    const ina = a[2] >= cam.near;
    const inb = b[2] >= cam.near;
    if (ina) out.push(a);
    if (ina !== inb) out.push(lerpClip(a, b, (cam.near - a[2]) / (b[2] - a[2])));
  }
  return out.map((c) => toPx(c, cam));
}

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: V): number => Math.hypot(a[0], a[1], a[2]);
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mid = (a: V, b: V): V => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const centroid = (ps: readonly V[]): V => scale(ps.reduce((s, p) => add(s, p), [0, 0, 0] as V), 1 / ps.length);

/** 中心 c・半径 r で、向き u から v への円弧(短い方)の 3D の折れ線。向きが揃う・反対なら null。 */
export function arcPoints(c: V, u: V, v: V, r: number, segments = ARC_SEGMENTS): V[] | null {
  const lu = len(u);
  const lv = len(v);
  if (lu === 0 || lv === 0) return null;
  const e1 = scale(u, 1 / lu);
  const perp = sub(v, scale(e1, dot(v, e1)));
  const lp = len(perp);
  if (lp <= lv * 1e-9) return null;
  const e2 = scale(perp, 1 / lp);
  const theta = Math.atan2(len(cross(u, v)), dot(u, v));
  const out: V[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = (theta * i) / segments;
    out.push(add(c, add(scale(e1, r * Math.cos(t)), scale(e2, r * Math.sin(t)))));
  }
  return out;
}

/** 中心 c と面の 2 軸(単位)で、半径 r の円の 3D の折れ線。 */
export function ringPoints(c: V, e1: V, e2: V, r: number, segments = CIRCLE_SEGMENTS): V[] {
  const out: V[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    out.push(add(c, add(scale(e1, r * Math.cos(t)), scale(e2, r * Math.sin(t)))));
  }
  return out;
}

/** 3 点を通る円の 3D の折れ線。 */
export function circlePoints(center: V, p1: V, p2: V, p3: V, segments = CIRCLE_SEGMENTS): V[] {
  const n = cross(sub(p1, p3), sub(p2, p3));
  const r0 = sub(p1, center);
  const r = len(r0);
  const e1 = scale(r0, 1 / r);
  const e2u = cross(n, e1);
  const e2 = scale(e2u, 1 / len(e2u));
  const out: V[] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    out.push(add(center, add(scale(e1, r * Math.cos(t)), scale(e2, r * Math.sin(t)))));
  }
  return out;
}

interface Shapes {
  readonly lines: { readonly points: readonly V[]; readonly closed: boolean; readonly dash: boolean; readonly thin: boolean }[];
  readonly fill: readonly V[] | null;
  readonly labels: { readonly at: V; readonly text: string; readonly anchor: 'center' | 'above' }[];
  readonly center: V | null;
}

/** 種類ごとの 3D の形とラベル(機能設計 §12.8)。complete が偽なら主な値のラベルを出さない。 */
function shapes(m: Measurement, f: LabelFormatter, complete: boolean): Shapes {
  const p = m.points as readonly V[];
  const lines: Shapes['lines'] = [];
  const labels: Shapes['labels'] = [];
  let fill: V[] | null = null;
  let center: V | null = null;
  const values = complete ? measureValues(m) : null;
  const line = (points: readonly V[], o: { closed?: boolean; dash?: boolean; thin?: boolean } = {}): void => void lines.push({ points, closed: o.closed === true, dash: o.dash === true, thin: o.thin === true });
  switch (shapeOf(m.kind)) {
    case 'point':
      if (values !== null) labels.push({ at: p[0]!, text: f.main(m, values), anchor: 'above' });
      break;
    case 'distance':
      // 2 点の距離(自由・水平・鉛直): 線と中点の主な値。
      if (p.length >= 2) line(p.slice(0, 2));
      if (values !== null && p.length >= 2) labels.push({ at: mid(p[0]!, p[1]!), text: f.main(m, values), anchor: 'center' });
      break;
    case 'polyline':
      if (p.length >= 2) line(p);
      for (let i = 0; i + 1 < p.length; i++) labels.push({ at: mid(p[i]!, p[i + 1]!), text: f.segment(len(sub(p[i + 1]!, p[i]!))), anchor: 'center' });
      if (values !== null && values.kind === 'distance') labels.push({ at: p[p.length - 1]!, text: f.total(values.total), anchor: 'above' });
      break;
    case 'orthogonal': {
      // 直交: 低い点から高い点の高さまでの鉛直の辺と、そこから高い点への水平の辺、2 点を結ぶ細い破線。ラベルは 3 本の辺の中点。
      if (p.length < 2) break;
      const [lo, hi] = p[0]![2] <= p[1]![2] ? [p[0]!, p[1]!] : [p[1]!, p[0]!];
      const corner: V = [lo[0], lo[1], hi[2]];
      line([lo, corner]);
      line([corner, hi]);
      line([lo, hi], { dash: true, thin: true });
      if (values !== null && values.kind === 'orthogonal') {
        const leg = (k: 'height' | 'horizontal', v: number): string => (f.leg === undefined ? f.segment(v) : f.leg(k, v));
        labels.push({ at: mid(lo, corner), text: leg('height', Math.abs(values.dz)), anchor: 'center' });
        labels.push({ at: mid(corner, hi), text: leg('horizontal', values.horizontal), anchor: 'center' });
        labels.push({ at: mid(lo, hi), text: f.main(m, values), anchor: 'center' });
      }
      break;
    }
    case 'angle': {
      if (p.length >= 2) line(p.slice(0, 3));
      if (p.length === 3) {
        const u = sub(p[0]!, p[1]!);
        const v = sub(p[2]!, p[1]!);
        const arc = arcPoints(p[1]!, u, v, Math.min(len(u), len(v)) / 4);
        if (arc !== null) line(arc);
      }
      if (values !== null) labels.push({ at: p[1]!, text: f.main(m, values), anchor: 'above' });
      break;
    }
    case 'area':
      if (p.length >= 3) {
        line(p, { closed: true });
        fill = [...p];
      } else if (p.length === 2) {
        line(p);
      }
      if (values !== null) labels.push({ at: centroid(p), text: f.main(m, values), anchor: 'center' });
      break;
    case 'rectangle': {
      // 矩形: 1 辺(2 点)を置いた後、3 点目で向かいの辺を決める。辺の長さを 2 辺の中点に、面積を中心に出す。
      if (p.length === 2) line(p);
      if (p.length >= 3) {
        const c = rectCorners(p[0]!, p[1]!, p[2]!) as V[];
        line(c, { closed: true });
        fill = [...c];
        labels.push({ at: mid(c[0]!, c[1]!), text: f.segment(len(sub(c[1]!, c[0]!))), anchor: 'center' });
        labels.push({ at: mid(c[1]!, c[2]!), text: f.segment(len(sub(c[2]!, c[1]!))), anchor: 'center' });
        if (values !== null) labels.push({ at: centroid(c), text: f.main(m, values), anchor: 'center' });
      }
      break;
    }
    case 'disc': {
      // 中心と円周の 1 点の円: 半径の細い破線と円、中心(1 点目)に主な値。
      if (p.length < 2) break;
      line(p.slice(0, 2), { dash: true, thin: true });
      const axes = discAxes(m.kind, p[0]!, p[1]!);
      if (axes !== null) line(ringPoints(p[0]!, axes.e1, axes.e2, axes.radius), { closed: true });
      if (values !== null) labels.push({ at: p[0]!, text: f.main(m, values), anchor: 'center' });
      break;
    }
    case 'circle': {
      if (p.length >= 2) line(p.slice(0, 2), { dash: true, thin: true });
      if (values !== null && values.kind === 'circle' && values.center !== null) {
        center = values.center as V;
        line(circlePoints(center, p[0]!, p[1]!, p[2]!), { closed: true });
      }
      if (values !== null) labels.push({ at: center ?? centroid(p), text: f.main(m, values), anchor: 'center' });
      break;
    }
    case 'azimuth': {
      if (p.length < 2) break;
      const a = p[0]!;
      line([a, p[1]!]);
      const h: V = [p[1]![0] - a[0], p[1]![1] - a[1], 0];
      const hl = len(h);
      if (values !== null && values.kind === 'azimuth' && values.azimuth !== null) {
        line([a, [a[0], a[1] + hl, a[2]]], { thin: true });
        const r = hl / 4;
        const az = (values.azimuth * Math.PI) / 180;
        const arc: V[] = [];
        for (let i = 0; i <= ARC_SEGMENTS; i++) {
          const t = (az * i) / ARC_SEGMENTS;
          arc.push([a[0] + r * Math.sin(t), a[1] + r * Math.cos(t), a[2]]);
        }
        line(arc);
      }
      if (values !== null) labels.push({ at: a, text: f.main(m, values), anchor: 'above' });
      break;
    }
    case 'section': {
      if (p.length < 2) break;
      const [a, b] = [p[0]!, p[1]!];
      line([a, b]);
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const hl = Math.hypot(dx, dy);
      if (hl > 0) {
        const w = (m.width ?? 0) / 2;
        const n: V = [(-dy / hl) * w, (dx / hl) * w, 0];
        const z = (a[2] + b[2]) / 2;
        const az: V = [a[0], a[1], z];
        const bz: V = [b[0], b[1], z];
        line([add(az, n), add(bz, n), sub(bz, n), sub(az, n)], { closed: true, dash: true, thin: true });
      }
      if (values !== null) labels.push({ at: mid(a, b), text: f.main(m, values), anchor: 'center' });
      break;
    }
  }
  return { lines, fill, labels, center };
}

/**
 * 置いている途中の仮の線(機能設計 §12.8): 最後の点から候補への破線。多角形は 2 点目からは候補から始点への細い破線も、矩形は 2 点を置いた後に候補で決まる矩形、
 * 中心と円周の 1 点の円は中心を置いた後に候補を通る円を描く。
 */
function previewLines(placing: Measurement, candidate: MeasurePoint): { readonly points: readonly V[]; readonly closed: boolean; readonly thin: boolean }[] {
  const p = placing.points as readonly V[];
  const last = p[p.length - 1]!;
  const shape = shapeOf(placing.kind);
  if (shape === 'rectangle' && p.length === 2) return [{ points: rectCorners(p[0]!, p[1]!, candidate) as V[], closed: true, thin: false }];
  if (shape === 'disc' && p.length === 1) {
    const axes = discAxes(placing.kind, p[0]!, candidate);
    return axes === null ? [{ points: [last, candidate], closed: false, thin: false }] : [{ points: ringPoints(p[0]!, axes.e1, axes.e2, axes.radius), closed: true, thin: false }];
  }
  const out = [{ points: [last, candidate as V], closed: false, thin: false }];
  if (shape === 'area' && p.length >= 2) out.push({ points: [candidate as V, p[0]!], closed: false, thin: true });
  return out;
}

/** 計測ごとの描画の列(詳細設計 §13.8)。選んだ計測は最後に描いて上に出す。 */
export function drawList(input: DrawInput): DrawItem[] {
  const cam = input.camera;
  const items: DrawItem[] = [];
  const labels: DrawItem[] = [];
  const shown = input.measurements.filter((m) => m.visible && m.id !== input.placing?.id);
  const ordered = [...shown.filter((m) => m.id !== input.selectedId), ...shown.filter((m) => m.id === input.selectedId)];
  const all = input.placing === null ? ordered : [...ordered, input.placing];
  for (const m of all) {
    const placing = m === input.placing;
    const color: DrawColor = !placing && m.id === input.selectedId ? 'selected' : 'normal';
    const complete = m.points.length >= pointCountRange(m.kind).min;
    const s = shapes(m, input.labels, complete);
    if (s.fill !== null) {
      const poly = clipPolygon(cam, s.fill);
      if (poly.length >= 3) items.push({ type: 'fill', key: `${m.id}:fill`, id: m.id, points: poly, color });
    }
    s.lines.forEach((l, li) => {
      const { runs, whole } = polylinePx(cam, l.points, l.closed);
      runs.forEach((run, ri) => {
        if (run.length >= 2) items.push({ type: 'path', key: `${m.id}:l${li}:${ri}`, id: m.id, points: run, closed: whole, color, dash: l.dash, thin: l.thin });
      });
    });
    if (s.center !== null) {
      const c = projectPoint(cam, s.center);
      if (c !== null) items.push({ type: 'marker', key: `${m.id}:c`, id: m.id, index: -1, x: c.x, y: c.y, color, size: CENTER_MARKER_PX });
    }
    m.points.forEach((pt, i) => {
      const q = projectPoint(cam, pt);
      if (q !== null) items.push({ type: 'marker', key: `${m.id}:p${i}`, id: m.id, index: i, x: q.x, y: q.y, color, size: color === 'selected' ? SELECTED_MARKER_PX : MARKER_PX });
    });
    s.labels.forEach((l, i) => {
      const q = projectPoint(cam, l.at);
      if (q !== null) labels.push({ type: 'label', key: `${m.id}:t${i}`, id: m.id, x: q.x, y: q.y, text: l.text, color, anchor: l.anchor });
    });
  }
  const placing = input.placing;
  const candidate = input.candidate;
  if (placing !== null && candidate !== null && placing.points.length > 0) {
    let ri = 0;
    for (const l of previewLines(placing, candidate)) {
      const { runs, whole } = polylinePx(cam, l.points, l.closed);
      for (const run of runs) if (run.length >= 2) items.push({ type: 'path', key: `preview:${ri++}`, id: placing.id, points: run, closed: whole, color: 'normal', dash: true, thin: l.thin });
    }
  }
  if (candidate !== null && input.guide !== undefined && input.guide !== null) {
    const { runs } = polylinePx(cam, [input.guide, candidate], false);
    runs.forEach((run, ri) => items.push({ type: 'path', key: `guide:${ri}`, id: placing?.id ?? '', points: run, closed: false, color: 'guide', dash: true, thin: true }));
  }
  if (input.candidate !== null) {
    const c = projectPoint(cam, input.candidate);
    if (c !== null) items.push({ type: 'candidate', key: 'candidate', x: c.x, y: c.y });
  }
  return [...items, ...labels];
}
