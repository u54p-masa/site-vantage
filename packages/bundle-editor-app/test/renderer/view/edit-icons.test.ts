// renderer/view/edit-icons.ts(詳細設計 §4.27。test-unit/app-edit-draft.yml の UT-1260・UT-1261)。
// node に canvas が無いので、描いた操作を記録する偽の 2D の文脈と Path2D で、色空間と形の外形(線の太さの半分を含む)を見る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoColorSpace } from 'three';
import { DRAFT_LOOK, HANDLE_LOOKS, iconSidePx, type PointLook } from '../../../src/renderer/edit/edit-look.ts';
import { iconTexture } from '../../../src/renderer/view/edit-icons.ts';

type Pt = readonly [number, number];
interface Mark {
  readonly op: 'fill' | 'stroke';
  readonly arc: boolean;
  readonly style: string;
  /** 外形(線は太さの半分を足した外側)。描画の座標(倍率をかけた画素)。 */
  readonly box: { x0: number; y0: number; x1: number; y1: number };
}

/** 2×3 の変換(a b c d e f)。 */
type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m: M, [x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

class FakePath {
  pts: Pt[] = [];
  arcs: { c: Pt; r: number; from: number; to: number }[] = [];
  moveTo(x: number, y: number): void {
    this.pts.push([x, y]);
  }
  lineTo(x: number, y: number): void {
    this.pts.push([x, y]);
  }
  closePath(): void {}
  arc(x: number, y: number, r: number, from: number, to: number): void {
    this.arcs.push({ c: [x, y], r, from, to });
  }
}

class FakeContext {
  readonly marks: Mark[] = [];
  m: M = [1, 0, 0, 1, 0, 0];
  fillStyle = '';
  strokeStyle = '';
  lineWidth = 1;
  lineJoin = '';
  lineCap = '';
  #path = new FakePath();
  scale(x: number, y: number): void {
    this.m = mul(this.m, [x, 0, 0, y, 0, 0]);
  }
  translate(x: number, y: number): void {
    this.m = mul(this.m, [1, 0, 0, 1, x, y]);
  }
  rotate(a: number): void {
    this.m = mul(this.m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]);
  }
  beginPath(): void {
    this.#path = new FakePath();
  }
  moveTo(x: number, y: number): void {
    this.#path.moveTo(x, y);
  }
  lineTo(x: number, y: number): void {
    this.#path.lineTo(x, y);
  }
  closePath(): void {}
  arc(x: number, y: number, r: number, from: number, to: number): void {
    this.#path.arc(x, y, r, from, to);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.#mark('fill', false, this.fillStyle, [[x, y], [x + w, y], [x, y + h], [x + w, y + h]], 0);
  }
  strokeRect(x: number, y: number, w: number, h: number): void {
    const p: Pt[] = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]];
    this.#mark('stroke', false, this.strokeStyle, p, this.lineWidth / 2);
  }
  fill(path?: FakePath): void {
    this.#markPath('fill', path ?? this.#path, this.fillStyle, 0);
  }
  stroke(path?: FakePath): void {
    this.#markPath('stroke', path ?? this.#path, this.strokeStyle, this.lineWidth / 2);
  }
  #markPath(op: Mark['op'], path: FakePath, style: string, pad: number): void {
    const pts: Pt[] = [...path.pts];
    for (const a of path.arcs) {
      for (let i = 0; i <= 720; i++) {
        const t = a.from + ((a.to - a.from) * i) / 720;
        for (const r of [a.r - pad, a.r + pad]) pts.push([a.c[0] + r * Math.cos(t), a.c[1] + r * Math.sin(t)]);
      }
    }
    // 弧は内外の半径で外形を取ったので、残りの線の点だけ太さの半分を足す(丸い継ぎ目・端の外形)。
    const padded: Pt[] = [];
    for (const p of path.pts) for (let i = 0; i < 16; i++) padded.push([p[0] + pad * Math.cos((i * Math.PI) / 8), p[1] + pad * Math.sin((i * Math.PI) / 8)]);
    this.#mark(op, path.arcs.length > 0, style, [...pts, ...padded], 0);
  }
  #mark(op: Mark['op'], arc: boolean, style: string, local: Pt[], pad: number): void {
    // pad は軸に沿った矩形(strokeRect)の外へ足す分。回していない文脈でだけ使う。
    const ps = local.map((p) => apply(this.m, p));
    const s = Math.hypot(this.m[0], this.m[1]);
    const xs = ps.map((p) => p[0]);
    const ys = ps.map((p) => p[1]);
    this.marks.push({ op, arc, style, box: { x0: Math.min(...xs) - pad * s, y0: Math.min(...ys) - pad * s, x1: Math.max(...xs) + pad * s, y1: Math.max(...ys) + pad * s } });
  }
}

let contexts: { canvas: { width: number; height: number }; ctx: FakeContext }[] = [];

beforeEach(() => {
  contexts = [];
  vi.stubGlobal('Path2D', FakePath);
  vi.stubGlobal('document', {
    createElement: () => {
      const ctx = new FakeContext();
      const canvas = { width: 0, height: 0, getContext: () => ctx };
      contexts.push({ canvas, ctx });
      return canvas;
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const LOOKS: readonly (readonly [string, PointLook])[] = [
  ...Object.entries(HANDLE_LOOKS).flatMap(([k, v]) => (v === null ? [] : [[k, v] as const])),
  ['closable', DRAFT_LOOK.closable],
];

/** 描いたもの全体の外形を画面の px(倍率で割る)で。 */
function extent(marks: readonly Mark[], scale: number): { x0: number; y0: number; x1: number; y1: number } {
  return {
    x0: Math.min(...marks.map((m) => m.box.x0)) / scale,
    y0: Math.min(...marks.map((m) => m.box.y0)) / scale,
    x1: Math.max(...marks.map((m) => m.box.x1)) / scale,
    y1: Math.max(...marks.map((m) => m.box.y1)) / scale,
  };
}

describe('UT-1260 ハンドル・置いている途中の点の texture は色空間の変換を受けない(NoColorSpace)。描画は線形のまま出すので、sRGB の印を付けると色が暗く出る', () => {
  it('UT-1260 全部の見た目と回した形', () => {
    const spaces = [...LOOKS.map(([, look]) => iconTexture(look).colorSpace), iconTexture(HANDLE_LOOKS.height as PointLook, Math.PI / 3).colorSpace];
    expect(new Set(spaces)).toEqual(new Set([NoColorSpace]));
  });
});

describe('UT-1261 形は縁取り・影の線を含めた外形が見た目の表の幅・高さちょうどで、iconSidePx の四角の中央に収まる(回転の円弧は輪の外径が幅、矢頭も四角の中)', () => {
  it('UT-1261 1. 四角・縁取りの四角・矢印は外形が幅 × 高さ', () => {
    for (const [name, look] of LOOKS) {
      if (look.shape === 'rotateArc') continue;
      contexts = [];
      iconTexture(look);
      const { canvas, ctx } = contexts[0]!;
      const side = iconSidePx(look);
      const scale = canvas.width / side;
      expect([canvas.width, canvas.height], name).toEqual([side * 2, side * 2]);
      const e = extent(ctx.marks, scale);
      const cx = side / 2;
      const cy = side / 2;
      expect(e.x0, name).toBeCloseTo(cx - look.width / 2, 2);
      expect(e.x1, name).toBeCloseTo(cx + look.width / 2, 2);
      expect(e.y0, name).toBeCloseTo(cy - look.height / 2, 2);
      expect(e.y1, name).toBeCloseTo(cy + look.height / 2, 2);
    }
  });

  it('UT-1261 2. 回転の円弧は輪(影の線を含む)の外径が幅で、矢頭を含めた全体が四角の中', () => {
    const look = HANDLE_LOOKS.rotate as PointLook;
    iconTexture(look);
    const { canvas, ctx } = contexts[0]!;
    const side = iconSidePx(look);
    const scale = canvas.width / side;
    const ring = extent(
      ctx.marks.filter((m) => m.arc),
      scale,
    );
    // 約 270° の弧は左右の端(0° と 180°)を含むので、横の外形が外径。
    expect(ring.x0).toBeCloseTo(side / 2 - look.width / 2, 2);
    expect(ring.x1).toBeCloseTo(side / 2 + look.width / 2, 2);
    const all = extent(ctx.marks, scale);
    expect(all.x0).toBeGreaterThanOrEqual(0);
    expect(all.y0).toBeGreaterThanOrEqual(0);
    expect(all.x1).toBeLessThanOrEqual(side);
    expect(all.y1).toBeLessThanOrEqual(side);
  });

  it('UT-1261 3. 回した矢印(垂直のボリュームの厚み)も全体が四角の中', () => {
    const look = HANDLE_LOOKS.height as PointLook;
    for (const deg of [0, 30, 45, 90, 135]) {
      contexts = [];
      iconTexture(look, (deg * Math.PI) / 180);
      const { canvas, ctx } = contexts[0]!;
      const side = iconSidePx(look);
      const e = extent(ctx.marks, canvas.width / side);
      expect([e.x0 >= -1e-9, e.y0 >= -1e-9, e.x1 <= side + 1e-9, e.y1 <= side + 1e-9], `${deg}°`).toEqual([true, true, true, true]);
    }
  });
});
