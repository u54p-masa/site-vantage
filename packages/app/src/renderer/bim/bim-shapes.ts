// 部材の形(詳細設計 §18.5.4、機能設計 §17.9.5)。パラメータから三角形(位置 float32・番号)と縁の線分と開口の枠を作る純関数。
// bim-layer.ts(重ね)・bim-pick.ts(拾う)と、推論の部品の shapes.py(GLB の書き出し)が同じ作り方に従う。両者のずれは試験ベクトル bim-shapes.json で見つける。
// three からは輪郭の三角形分割(ShapeUtils と、その入力の Vector2)だけを使う。頂点は origin からの相対の float32(計算は倍精度で行い、最後に origin を引く)。
// 作り方: 箱は 8 頂点・12 三角形、円柱は 32 分割で上下の環の 64 頂点・側面 64 と端の面 30 × 2 の 124 三角形。三角形はどれも外向きの向き。
import { ShapeUtils, Vector2 } from 'three';
import type { BimShape, OpeningKind, Vec2Tuple, Vec3Tuple, WallParams } from '../../shared/bim-api.ts';
import { signedArea } from '../../shared/bim-api.ts';

/** 円柱の分割。 */
export const CYLINDER_SEGMENTS = 32;

export interface BimMesh {
  /** 三角形の頂点(origin からの相対、x・y・z の繰り返し)。 */
  readonly positions: Float32Array;
  /** 三角形の頂点の番号(3 つずつ、外向き)。 */
  readonly indices: Uint32Array;
  /** 縁の線分(端点の x・y・z を 2 つずつ)。 */
  readonly edges: Float32Array;
  /** 開口の枠(壁だけ。開口ごとに両面の 4 辺の 8 本)。 */
  readonly frames: readonly { readonly id: string; readonly kind: OpeningKind; readonly edges: Float32Array }[];
}

type P3 = readonly [number, number, number];

class Builder {
  readonly pos: number[] = [];
  readonly idx: number[] = [];
  readonly edges: number[] = [];

  vertex(p: P3): number {
    this.pos.push(p[0], p[1], p[2]);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  edge(a: P3, b: P3): void {
    this.edges.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  }

  /** 原点 o と 3 本の軸 u・w・z の張る平行六面体(z は鉛直)。withEdges で 12 本の稜線を足す。 */
  box(o: P3, u: P3, w: P3, z: P3, withEdges: boolean): void {
    const c = (i: number, j: number, k: number): P3 => [o[0] + i * u[0] + j * w[0] + k * z[0], o[1] + i * u[1] + j * w[1] + k * z[1], o[2] + i * u[2] + j * w[2] + k * z[2]];
    const corners: P3[] = [];
    for (let k = 0; k < 2; k++) for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) corners.push(c(i, j, k));
    const base = this.pos.length / 3;
    for (const p of corners) this.vertex(p);
    // 右手系(u × w が z の側)なら下の向き、左手系なら面の向きを反す。
    const cross: P3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const flip = cross[0] * z[0] + cross[1] * z[1] + cross[2] * z[2] < 0;
    // 番号は i + 2j + 4k。面ごとに外から見て反時計回りの 4 隅。
    const faces = [
      [0, 2, 3, 1], // k=0(下)
      [4, 5, 7, 6], // k=1(上)
      [0, 1, 5, 4], // j=0
      [2, 6, 7, 3], // j=1
      [0, 4, 6, 2], // i=0
      [1, 3, 7, 5], // i=1
    ];
    for (const [a, b, cc, d] of faces) {
      if (flip) {
        this.tri(base + a!, base + d!, base + cc!);
        this.tri(base + a!, base + cc!, base + b!);
      } else {
        this.tri(base + a!, base + b!, base + cc!);
        this.tri(base + a!, base + cc!, base + d!);
      }
    }
    if (withEdges) {
      const lines = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
      for (const [a, b] of lines) this.edge(corners[a!]!, corners[b!]!);
    }
  }

  /** 中心 a から b への軸の半径 r の円柱(32 分割、端の面あり)。縁は上下の円と 4 本の母線。 */
  cylinder(a: P3, b: P3, r: number): void {
    const axis: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(axis[0], axis[1], axis[2]);
    const d: P3 = [axis[0] / len, axis[1] / len, axis[2] / len];
    // 軸に直交する 2 本(e1 × e2 = d)。
    const ref: P3 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const e1raw: P3 = [ref[1] * d[2] - ref[2] * d[1], ref[2] * d[0] - ref[0] * d[2], ref[0] * d[1] - ref[1] * d[0]];
    const n1 = Math.hypot(e1raw[0], e1raw[1], e1raw[2]);
    const e1: P3 = [e1raw[0] / n1, e1raw[1] / n1, e1raw[2] / n1];
    const e2: P3 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
    const n = CYLINDER_SEGMENTS;
    const ring = (c: P3, i: number): P3 => {
      const t = (2 * Math.PI * i) / n;
      const x = Math.cos(t) * r;
      const y = Math.sin(t) * r;
      return [c[0] + e1[0] * x + e2[0] * y, c[1] + e1[1] * x + e2[1] * y, c[2] + e1[2] * x + e2[2] * y];
    };
    const bottom: P3[] = [];
    const top: P3[] = [];
    for (let i = 0; i < n; i++) {
      bottom.push(ring(a, i));
      top.push(ring(b, i));
    }
    const b0 = this.pos.length / 3;
    for (const p of bottom) this.vertex(p);
    for (const p of top) this.vertex(p);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.tri(b0 + i, b0 + j, b0 + n + j);
      this.tri(b0 + i, b0 + n + j, b0 + n + i);
    }
    // 端の面(扇)。下は −d、上は +d を向く。
    for (let i = 1; i + 1 < n; i++) {
      this.tri(b0, b0 + i + 1, b0 + i);
      this.tri(b0 + n, b0 + n + i, b0 + n + i + 1);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.edge(bottom[i]!, bottom[j]!);
      this.edge(top[i]!, top[j]!);
    }
    for (let q = 0; q < 4; q++) this.edge(bottom[(q * n) / 4]!, top[(q * n) / 4]!);
  }
}

const rel = (values: readonly number[], origin: Vec3Tuple): Float32Array => {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = values[i]! - origin[i % 3]!;
  return out;
};

/** 壁の局所の座標(u: 基準線の向き、w: 左の法線、z)。 */
function wallFrame(p: WallParams): { readonly s: Vec2Tuple; readonly u: Vec2Tuple; readonly w: Vec2Tuple; readonly length: number } {
  const dx = p.end[0] - p.start[0];
  const dy = p.end[1] - p.start[1];
  const length = Math.hypot(dx, dy);
  const u: Vec2Tuple = [dx / length, dy / length];
  return { s: p.start, u, w: [-u[1], u[0]], length };
}

function buildWall(b: Builder, p: WallParams): { id: string; kind: OpeningKind; edges: number[] }[] {
  const { s, u, w, length } = wallFrame(p);
  const height = p.top - p.bottom;
  const at = (uu: number, ww: number, vv: number): P3 => [s[0] + u[0] * uu + w[0] * ww, s[1] + u[1] * uu + w[1] * ww, p.bottom + vv];
  const half = p.thickness / 2;
  const us = [...new Set([0, length, ...p.openings.flatMap((o) => [o.u, o.u + o.width])])].filter((x) => x >= 0 && x <= length).sort((a, c) => a - c);
  const vs = [...new Set([0, height, ...p.openings.flatMap((o) => [o.v, o.v + o.height])])].filter((x) => x >= 0 && x <= height).sort((a, c) => a - c);
  for (let i = 0; i + 1 < us.length; i++) {
    for (let j = 0; j + 1 < vs.length; j++) {
      const u0 = us[i]!;
      const u1 = us[i + 1]!;
      const v0 = vs[j]!;
      const v1 = vs[j + 1]!;
      if (u1 - u0 <= 0 || v1 - v0 <= 0) continue;
      const cu = (u0 + u1) / 2;
      const cv = (v0 + v1) / 2;
      if (p.openings.some((o) => cu > o.u && cu < o.u + o.width && cv > o.v && cv < o.v + o.height)) continue;
      const o = at(u0, -half, v0);
      b.box(o, [u[0] * (u1 - u0), u[1] * (u1 - u0), 0], [w[0] * p.thickness, w[1] * p.thickness, 0], [0, 0, v1 - v0], false);
    }
  }
  // 縁は壁全体の箱の稜線。
  const c = (i: number, j: number, k: number): P3 => at(i * length, j === 0 ? -half : half, k * height);
  const lines: [P3, P3][] = [];
  for (const j of [0, 1]) for (const k of [0, 1]) lines.push([c(0, j, k), c(1, j, k)]);
  for (const i of [0, 1]) for (const k of [0, 1]) lines.push([c(i, 0, k), c(i, 1, k)]);
  for (const i of [0, 1]) for (const j of [0, 1]) lines.push([c(i, j, 0), c(i, j, 1)]);
  for (const [a, d] of lines) b.edge(a, d);
  return p.openings.map((o) => {
    const edges: number[] = [];
    for (const ww of [-half, half]) {
      const q = [at(o.u, ww, o.v), at(o.u + o.width, ww, o.v), at(o.u + o.width, ww, o.v + o.height), at(o.u, ww, o.v + o.height)];
      for (let i = 0; i < 4; i++) edges.push(...q[i]!, ...q[(i + 1) % 4]!);
    }
    return { id: o.id, kind: o.kind, edges };
  });
}

/** 輪郭を z0 から z1 まで押し出す(z0 < z1)。 */
function buildPrism(b: Builder, outline: readonly Vec2Tuple[], z0: number, z1: number): void {
  // 反時計回りにそろえる(外向きの面の向きのため。入力は変えない)。
  const ring = signedArea(outline) < 0 ? [...outline].reverse() : [...outline];
  const n = ring.length;
  const [ox, oy] = ring[0]!;
  const contour = ring.map((p) => new Vector2(p[0] - ox, p[1] - oy));
  const tris = ShapeUtils.triangulateShape(contour, []);
  const base = b.pos.length / 3;
  for (const p of ring) b.vertex([p[0], p[1], z0]);
  for (const p of ring) b.vertex([p[0], p[1], z1]);
  for (const t of tris) {
    let [i, j, k] = t as [number, number, number];
    const a = contour[i]!;
    const c = contour[j]!;
    const d = contour[k]!;
    if ((c.x - a.x) * (d.y - a.y) - (d.x - a.x) * (c.y - a.y) < 0) [j, k] = [k, j];
    b.tri(base + n + i, base + n + j, base + n + k);
    b.tri(base + i, base + k, base + j);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    b.tri(base + i, base + j, base + n + j);
    b.tri(base + i, base + n + j, base + n + i);
    b.edge([ring[i]![0], ring[i]![1], z0], [ring[j]![0], ring[j]![1], z0]);
    b.edge([ring[i]![0], ring[i]![1], z1], [ring[j]![0], ring[j]![1], z1]);
    b.edge([ring[i]![0], ring[i]![1], z0], [ring[i]![0], ring[i]![1], z1]);
  }
}

/** 部材の三角形・縁・開口の枠(origin からの相対の float32)。 */
export function memberMesh(member: BimShape, origin: Vec3Tuple): BimMesh {
  const b = new Builder();
  let frames: { id: string; kind: OpeningKind; edges: number[] }[] = [];
  switch (member.kind) {
    case 'wall':
      frames = buildWall(b, member.params);
      break;
    case 'floor':
      buildPrism(b, member.params.outline, member.params.height - member.params.thickness, member.params.height);
      break;
    case 'ceiling':
      buildPrism(b, member.params.outline, member.params.height, member.params.height + member.params.thickness);
      break;
    case 'column': {
      const p = member.params;
      if (p.section.shape === 'circle') {
        b.cylinder([p.position[0], p.position[1], p.bottom], [p.position[0], p.position[1], p.top], p.section.diameter / 2);
      } else {
        const { width, depth, angle } = p.section;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const u: P3 = [c * width, s * width, 0];
        const w: P3 = [-s * depth, c * depth, 0];
        b.box([p.position[0] - u[0] / 2 - w[0] / 2, p.position[1] - u[1] / 2 - w[1] / 2, p.bottom], u, w, [0, 0, p.top - p.bottom], true);
      }
      break;
    }
    case 'pipe': {
      const p = member.params;
      for (let i = 0; i + 1 < p.axis.length; i++) b.cylinder(p.axis[i]!, p.axis[i + 1]!, p.diameters[i]! / 2);
      break;
    }
  }
  return {
    positions: rel(b.pos, origin),
    indices: Uint32Array.from(b.idx),
    edges: rel(b.edges, origin),
    frames: frames.map((f) => ({ id: f.id, kind: f.kind, edges: rel(f.edges, origin) })),
  };
}
