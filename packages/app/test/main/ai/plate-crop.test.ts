// プレートの正面向きの切り出し(詳細設計 §16.5.4、機能設計 §15.5.3。単体試験仕様 test-unit/plate-geometry.yml の UT-1839〜UT-1844・UT-W1013)。
// パノラマは試験の中で場面(壁の 2 枚のプレートと配管)を光線で描いた 4,096 × 2,048 の正距円筒を、段 3 のタイル(512、可逆の WebP)にして .nvr に組む。
// 切り出しの画素は偽の符号化器で受けて調べる(JPEG の崩れを期待に混ぜない)。期待の位置は場面の寸法から手で求め、本体の写しの式を通さない。
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { type JpegEncoder, type TileDecoder } from '../../../src/main/ai/image-decode.ts';
import { parseNvr, type NvrArchive } from '../../../src/main/ai/nvr.ts';
import {
  addNeededTiles,
  apparentOf,
  CONTEXT_HEIGHT,
  CONTEXT_WIDTH,
  contextCamera,
  cropGridSize,
  cropPlates,
  levelTilesOf,
  probeGrid,
  renderImage,
  shapeExtent,
  toLocalDirection,
  type PlateCropItem,
  type PlateCropResult,
} from '../../../src/main/ai/plate-crop.ts';
import { equirectDirection, rotateByQuat, type Vec3 } from '../../../src/shared/pano-geometry.ts';
import type { CylinderShape, PlaneShape, QuatTuple, Vec3Tuple } from '../../../src/shared/plate-api.ts';
import { encodeWebp, headerEntries, jpegHeader, makeNvr, realDecoder, solidRgb, spyDecoder } from './pano-fixtures.ts';

// 画素ごとの走査はカバレッジの計装の下で 10 倍ほど遅くなるので、このファイルの試験の時間の上限を延ばす。
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const DEG = Math.PI / 180;
const W = 4096;
const H = 2048;
const ALPHA = (2 * Math.PI) / W;

// ---- ベクトル ----
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => mul(a, 1 / Math.hypot(a[0], a[1], a[2]));
const rotZ = (a: Vec3, deg: number): Vec3 => [a[0] * Math.cos(deg * DEG) - a[1] * Math.sin(deg * DEG), a[0] * Math.sin(deg * DEG) + a[1] * Math.cos(deg * DEG), a[2]];

// ---- 場面 ----

/** パノラマの位置と向き(局所 → サイトに z 軸の周りの 30°)。 */
const P: Vec3Tuple = [1, 2, 1.5];
const Q: QuatTuple = [Math.cos(15 * DEG), 0, 0, Math.sin(15 * DEG)];

type Rgb = readonly [number, number, number];
const BACK: Rgb = [90, 90, 90];
const PALETTE = {
  red: [230, 20, 20],
  green: [20, 230, 20],
  blue: [20, 20, 230],
  yellow: [230, 230, 20],
  magenta: [230, 20, 230],
  cyan: [20, 230, 230],
  orange: [240, 140, 0],
  white: [250, 250, 250],
} as const satisfies Record<string, Rgb>;
type Mark = keyof typeof PALETTE;

/** 縦の壁の平らなプレート。中心への向きの方位 azDeg、距離 dist、見る角 viewDeg(法線をパノラマへの向きから z の周りに回す)。 */
function wallPlate(azDeg: number, dist: number, viewDeg: number, w: number, h: number): PlaneShape {
  const toC: Vec3 = [Math.cos(azDeg * DEG), Math.sin(azDeg * DEG), 0];
  const center = add(P, mul(toC, dist));
  const n = rotZ(mul(toC, -1), viewDeg);
  const e2: Vec3 = [0, 0, 1];
  return { kind: 'plane', center, n, e1: cross(e2, n), e2, w, h, fitted: true };
}

/** A: 見る角 50° の 30 × 20 cm。4 隅の内側に 4 cm の印(左上 赤・右上 緑・右下 青・左下 黄)と、右上寄りの印(マゼンタ)。 */
const PLATE_A = wallPlate(20, 1.5, 50, 0.3, 0.2);
const A_MARKS: readonly { readonly mark: Mark; readonly u: number; readonly v: number; readonly half: number }[] = [
  { mark: 'red', u: -0.13, v: 0.08, half: 0.02 },
  { mark: 'green', u: 0.13, v: 0.08, half: 0.02 },
  { mark: 'blue', u: 0.13, v: -0.08, half: 0.02 },
  { mark: 'yellow', u: -0.13, v: -0.08, half: 0.02 },
  { mark: 'magenta', u: 0.07, v: 0.05, half: 0.012 },
];
/** B: 正対の 40 × 24 cm。4 隅ちょうどに半径 1.5 cm の点(左上 シアン・右上 橙・右下 白・左下 マゼンタ)と中心の点(赤)。 */
const PLATE_B = wallPlate(110, 2.0, 0, 0.4, 0.24);
const B_DOTS: readonly { readonly mark: Mark; readonly u: number; readonly v: number }[] = [
  { mark: 'cyan', u: -0.2, v: 0.12 },
  { mark: 'orange', u: 0.2, v: 0.12 },
  { mark: 'white', u: 0.2, v: -0.12 },
  { mark: 'magenta', u: -0.2, v: -0.12 },
  { mark: 'red', u: 0, v: 0 },
];
/** 配管: 軸 +x、半径 0.1 m、パノラマの −y の側。範囲は t −0.2〜0.2・φ −0.6〜0.6。 */
const PIPE_POINT: Vec3 = add(P, [0, -1.8, 0.4]);
const PIPE_R0: Vec3 = unit([0, 1.8, -0.4]);
const PIPE: CylinderShape = {
  kind: 'cylinder',
  center: add(PIPE_POINT, mul(PIPE_R0, 0.1)),
  n: PIPE_R0,
  axis: [1, 0, 0],
  axisPoint: PIPE_POINT,
  radius: 0.1,
  tRange: [-0.2, 0.2],
  phiRange: [-0.6, 0.6],
  fitted: true,
};
const PIPE_SIDE = cross(PIPE_R0, [1, 0, 0]);
/** 配管の縞: 軸に沿う(φ = ±0.3、幅 ±0.05 rad)は赤、周に沿う(t = ±0.1、幅 ±6 mm)は青。範囲の 4 隅の点(半径 1 cm)は緑・黄・シアン・橙。 */
const PIPE_CORNERS: readonly { readonly mark: Mark; readonly t: number; readonly phi: number }[] = [
  { mark: 'green', t: -0.2, phi: 0.6 },
  { mark: 'yellow', t: 0.2, phi: 0.6 },
  { mark: 'cyan', t: 0.2, phi: -0.6 },
  { mark: 'orange', t: -0.2, phi: -0.6 },
];

/** 光線 p + λd と平らなプレートの交わり(λ と面の上の u・v)。 */
function hitPlane(shape: PlaneShape, d: Vec3): { readonly lambda: number; readonly u: number; readonly v: number } | null {
  const den = dot(d, shape.n);
  if (Math.abs(den) < 1e-12) return null;
  const lambda = dot(sub(shape.center, P), shape.n) / den;
  if (!(lambda > 0)) return null;
  const x = sub(add(P, mul(d, lambda)), shape.center);
  return { lambda, u: dot(x, shape.e1), v: dot(x, shape.e2) };
}

function plateColor(d: Vec3): { readonly lambda: number; readonly rgb: Rgb } | null {
  let best: { lambda: number; rgb: Rgb } | null = null;
  const a = hitPlane(PLATE_A, d);
  if (a !== null && Math.abs(a.u) <= 0.15 && Math.abs(a.v) <= 0.1) {
    const m = A_MARKS.find((k) => Math.abs(a.u - k.u) <= k.half && Math.abs(a.v - k.v) <= k.half);
    best = { lambda: a.lambda, rgb: m === undefined ? [200, 200, 200] : PALETTE[m.mark] };
  }
  const b = hitPlane(PLATE_B, d);
  if (b !== null && (best === null || b.lambda < best.lambda)) {
    const dotMark = B_DOTS.find((k) => Math.hypot(b.u - k.u, b.v - k.v) <= 0.015);
    if (dotMark !== undefined) best = { lambda: b.lambda, rgb: PALETTE[dotMark.mark] };
    else if (Math.abs(b.u) <= 0.2 && Math.abs(b.v) <= 0.12) best = { lambda: b.lambda, rgb: [40, 40, 40] };
  }
  // 配管(手前の面)。
  const o = sub(P, PIPE_POINT);
  const dp: Vec3 = [0, d[1], d[2]];
  const op: Vec3 = [0, o[1], o[2]];
  const qa = dot(dp, dp);
  const qb = 2 * dot(op, dp);
  const qc = dot(op, op) - 0.01;
  const disc = qb * qb - 4 * qa * qc;
  if (qa > 0 && disc >= 0) {
    const lambda = (-qb - Math.sqrt(disc)) / (2 * qa);
    const x = sub(add(P, mul(d, lambda)), PIPE_POINT);
    const t = x[0];
    const perp: Vec3 = [0, x[1], x[2]];
    const phi = Math.atan2(dot(perp, PIPE_SIDE), dot(perp, PIPE_R0));
    if (lambda > 0 && Math.abs(t) <= 0.35 && (best === null || lambda < best.lambda)) {
      const corner = PIPE_CORNERS.find((k) => Math.hypot(t - k.t, 0.1 * (phi - k.phi)) <= 0.01);
      let rgb: Rgb = [150, 150, 150];
      if (corner !== undefined) rgb = PALETTE[corner.mark];
      else if (Math.abs(Math.abs(t) - 0.1) <= 0.006) rgb = PALETTE.blue;
      else if (Math.abs(Math.abs(phi) - 0.3) <= 0.05) rgb = PALETTE.red;
      best = { lambda, rgb };
    }
  }
  return best;
}

/** 場面の正距円筒(局所の方向をサイトへ回して描く)。 */
function renderScene(): Uint8Array {
  const rgb = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = rotateByQuat(Q, equirectDirection(W, H, x + 0.5, y + 0.5));
      rgb.set(plateColor(d)?.rgb ?? BACK, (y * W + x) * 3);
    }
  }
  return rgb;
}

/** 段 0〜2 を見出しだけ、段 3 を 512 のタイル 32 枚にした正距円筒の .nvr。 */
async function sceneNvr(): Promise<Uint8Array> {
  const equirect = renderScene();
  const entries = headerEntries('equirect', [64, 128, 256, 64]).slice(0, 96);
  for (let m = 0; m < 32; m++) {
    const row = Math.floor(m / 8);
    const col = m % 8;
    const tile = new Uint8Array(512 * 512 * 3);
    for (let y = 0; y < 512; y++) tile.set(equirect.subarray(((row * 512 + y) * W + col * 512) * 3, ((row * 512 + y) * W + col * 512 + 512) * 3), y * 512 * 3);
    entries.push(await encodeWebp(tile, 512, 512, 'vp8l'));
  }
  while (entries.length < 160) entries.push(new Uint8Array([0]));
  return makeNvr(entries);
}

/** 受けた画像を控える偽の符号化器(JpegEncoder の口だけ)。 */
function captureEncoder(): JpegEncoder & { readonly images: { rgb: Uint8Array; width: number; height: number }[] } {
  const images: { rgb: Uint8Array; width: number; height: number }[] = [];
  return {
    images,
    async encode(rgb, width, height) {
      images.push({ rgb, width, height });
      return new Uint8Array([0xff, 0xd8, images.length]);
    },
  };
}

/** 画像の中の色 mark に近い画素の重心(画素の中心の座標)と数。 */
function centroid(img: { rgb: Uint8Array; width: number; height: number }, mark: Mark, tolerance = 50): { readonly x: number; readonly y: number; readonly n: number } {
  const c = PALETTE[mark];
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let j = 0; j < img.height; j++) {
    for (let i = 0; i < img.width; i++) {
      const o = (j * img.width + i) * 3;
      if (Math.abs((img.rgb[o] as number) - c[0]) + Math.abs((img.rgb[o + 1] as number) - c[1]) + Math.abs((img.rgb[o + 2] as number) - c[2]) <= tolerance) {
        sx += i + 0.5;
        sy += j + 0.5;
        n++;
      }
    }
  }
  return { x: sx / n, y: sy / n, n };
}

let archive: NvrArchive;
let decoder: TileDecoder;
beforeAll(async () => {
  archive = parseNvr(await sceneNvr())!;
  decoder = await realDecoder();
});

const item = (cropId: string, shape: PlaneShape | CylinderShape): PlateCropItem => ({ cropId, shape, panoPosition: P, q: Q });

describe('UT-1839 切り出しの画素の大きさは距離と最も細かい段の角で決め、長辺 1,600 と短辺 32 に収める', () => {
  const alpha = (2 * Math.PI) / 16_384;
  it('UT-1839 a. 距離 3 m・20 × 10 cm は 15% 広げた範囲を s = 3 × 2π/16,384 で割った大きさ', () => {
    const s = 3 * alpha;
    expect(cropGridSize(0.2, 0.1, s)).toEqual({ width: Math.ceil((1.15 * 0.2) / s), height: Math.ceil((1.15 * 0.1) / s), su: s, sv: s });
    expect(cropGridSize(0.2, 0.1, s).width).toBe(200);
  });

  it('UT-1839 b. 距離 0.6 m・60 × 40 cm は長辺 1,600(縦長も同じ)', () => {
    const g = cropGridSize(0.6, 0.4, 0.6 * alpha);
    expect(g.width).toBe(1600);
    expect(g.height).toBe(Math.ceil((1.15 * 0.4) / ((1.15 * 0.6) / 1600)));
    expect(g.su).toBeCloseTo((1.15 * 0.6) / 1600, 12);
    const tall = cropGridSize(0.4, 0.6, 0.6 * alpha);
    expect([tall.width, tall.height]).toEqual([g.height, 1600]);
  });

  it('UT-1839 c. 距離 8 m・2 × 0.5 cm は短辺 32', () => {
    const g = cropGridSize(0.02, 0.005, 8 * alpha);
    expect(g.height).toBe(32);
    expect(g.sv).toBeCloseTo((1.15 * 0.005) / 32, 12);
    expect(g.width).toBe(Math.ceil((1.15 * 0.02) / g.sv));
    expect(g.su).toBe(g.sv);
  });

  it('UT-1839 d. 距離 1 m・100 × 1 cm(細長い)は長辺 1,600・短辺 32', () => {
    const g = cropGridSize(1, 0.01, alpha);
    expect([g.width, g.height]).toEqual([1600, 32]);
    expect(g.su).toBeCloseTo(1.15 / 1600, 12);
    expect(g.sv).toBeCloseTo((1.15 * 0.01) / 32, 12);
    const tall = cropGridSize(0.01, 1, alpha);
    expect([tall.width, tall.height]).toEqual([32, 1600]);
  });
});

describe('UT-1840 正面向きの切り出しは斜めに写った模様を正対した位置へ直し、鏡にしない', () => {
  it('UT-1840 見る角 50° の壁の 30 × 20 cm の 4 隅の印が 15% の余白の内側の決まった位置に 1 px 以内で写り、右上の印が右上にある', async () => {
    const encoder = captureEncoder();
    const outcome = await cropPlates(archive, [item('a', PLATE_A)], decoder, encoder);
    expect(outcome?.ok).toBe(true);
    if (outcome?.ok !== true) return;
    const [result] = outcome.crops;
    expect(result!.unreadable).toBeNull();
    expect(Math.abs(result!.viewAngleDeg - 50)).toBeLessThanOrEqual(1e-6);
    const s = 1.5 * ALPHA;
    const width = Math.ceil((1.15 * 0.3) / s);
    const height = Math.ceil((1.15 * 0.2) / s);
    expect([result!.width, result!.height]).toEqual([width, height]);
    const crop = encoder.images[0]!;
    expect([crop.width, crop.height]).toEqual([width, height]);
    for (const m of A_MARKS) {
      const c = centroid(crop, m.mark);
      expect(c.n).toBeGreaterThan(10);
      const ex = m.u / s + width / 2;
      const ey = height / 2 - m.v / s;
      expect(Math.abs(c.x - ex)).toBeLessThanOrEqual(1);
      expect(Math.abs(c.y - ey)).toBeLessThanOrEqual(1);
      // プレートの範囲(15% の余白の内側)。
      expect(c.x).toBeGreaterThan(((1.15 - 1) / 2 / 1.15) * width);
      expect(c.x).toBeLessThan(width - ((1.15 - 1) / 2 / 1.15) * width);
    }
    const tr = centroid(crop, 'magenta');
    expect(tr.x).toBeGreaterThan(width / 2);
    expect(tr.y).toBeLessThan(height / 2);
  });
});

describe('UT-1841 配管の切り出しは円筒を開き、軸に沿う縞を横に、周の縞を縦に写す', () => {
  it('UT-1841 軸に沿う縞が切り出しの横の線、周の縞が縦の線になり、線の曲がりが 1 px 以内', async () => {
    const encoder = captureEncoder();
    const outcome = await cropPlates(archive, [item('p', PIPE)], decoder, encoder);
    expect(outcome?.ok).toBe(true);
    const img = encoder.images[0]!;
    const isColor = (i: number, j: number, mark: Mark): boolean => {
      const o = (j * img.width + i) * 3;
      const c = PALETTE[mark];
      return Math.abs((img.rgb[o] as number) - c[0]) + Math.abs((img.rgb[o + 1] as number) - c[1]) + Math.abs((img.rgb[o + 2] as number) - c[2]) <= 60;
    };
    // 周の縞(青)は縦の線: 行ごとの青の列の重心(左右の 2 本を分ける)が行によらず 1 px 以内。
    const blueCols: [number[], number[]] = [[], []];
    for (let j = 0; j < img.height; j++) {
      for (const side of [0, 1] as const) {
        let sum = 0;
        let n = 0;
        for (let i = side === 0 ? 0 : Math.floor(img.width / 2); i < (side === 0 ? Math.floor(img.width / 2) : img.width); i++) {
          if (isColor(i, j, 'blue')) {
            sum += i;
            n++;
          }
        }
        if (n > 0) blueCols[side].push(sum / n);
      }
    }
    for (const cols of blueCols) {
      expect(cols.length).toBeGreaterThan(img.height * 0.6);
      expect(Math.max(...cols) - Math.min(...cols)).toBeLessThanOrEqual(1);
    }
    // 軸に沿う縞(赤)は横の線: 列ごとの赤の行の重心(上下の 2 本)が列によらず 1 px 以内。
    const redRows: [number[], number[]] = [[], []];
    for (let i = 0; i < img.width; i++) {
      for (const side of [0, 1] as const) {
        let sum = 0;
        let n = 0;
        let blue = false;
        for (let j = side === 0 ? 0 : Math.floor(img.height / 2); j < (side === 0 ? Math.floor(img.height / 2) : img.height); j++) {
          if (isColor(i, j, 'blue')) blue = true;
          if (isColor(i, j, 'red')) {
            sum += j;
            n++;
          }
        }
        if (n > 0 && !blue) redRows[side].push(sum / n);
      }
    }
    for (const rows of redRows) {
      expect(rows.length).toBeGreaterThan(img.width * 0.5);
      expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(1);
    }
    // 縞の位置: 青は t = ±0.1(横の 1/4・3/4 付近)、赤は ρφ = ±0.03。
    const { su, sv } = cropGridSize(0.4, 0.12, (outcome as { readonly crops: readonly PlateCropResult[] }).crops[0]!.distance * ALPHA);
    expect(Math.abs((blueCols[1][0] as number) + 0.5 - (0.1 / su + img.width / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs((redRows[0][0] as number) + 0.5 - (img.height / 2 - 0.03 / sv))).toBeLessThanOrEqual(1);
  });
});

describe('UT-1842 切り出しは最も深い段の要るタイルと隣の 1 タイルだけを復号する', () => {
  /** 段 0〜3 のタイルが 64・128・256・512(段 3 が最も深い)の見出しだけの .nvr。 */
  const headerArchive = (): NvrArchive => parseNvr(makeNvr(headerEntries('equirect', [64, 128, 256, 512])))!;
  const tilesOf = (a: NvrArchive, decoded: readonly Uint8Array[]): number[] => decoded.map((v) => a.entries.findIndex((e) => e.byteOffset === v.byteOffset)).sort((x, y) => x - y);
  /** 方向 local(パノラマの局所)に 1.5 m の正対の 10 × 10 cm の面(q は単位)。 */
  const facing = (local: Vec3): PlateCropItem => {
    const d = unit(local);
    const center = add(P, mul(d, 1.5));
    const n = mul(d, -1);
    const e2 = unit(sub([0, 0, 1], mul(n, n[2])));
    return { cropId: 'x', shape: { kind: 'plane', center, n, e1: cross(e2, n), e2, w: 0.1, h: 0.1, fitted: true }, panoPosition: P, q: [1, 0, 0, 0] };
  };
  const cropTiles = (a: NvrArchive, it: PlateCropItem): number[] => {
    const t = levelTilesOf(a)!;
    const ext = shapeExtent(it.shape);
    const g = cropGridSize(ext.w, ext.h, apparentOf(it.shape, it.panoPosition, (2 * Math.PI) / t.equirectWidth).distance * ((2 * Math.PI) / t.equirectWidth));
    const need = new Set<number>();
    probeGrid(g.width, g.height, (i, j) => {
      const u = (i + 0.5 - g.width / 2) * g.su;
      const v = (g.height / 2 - j - 0.5) * g.sv;
      const s = it.shape as PlaneShape;
      addNeededTiles(t, toLocalDirection(it.q, it.panoPosition, add(s.center, add(mul(s.e1, u), mul(s.e2, v)))), need);
    });
    return [...need].sort((x, y) => x - y);
  };
  const tileIndex = (row: number, col: number): number => row * 8 + (((col % 8) + 8) % 8);

  it('UT-1842 1 タイルの内側のプレートはそのタイルと隣の 8 タイル', () => {
    // 行 1(緯度 0°〜45°)・列 3(経度 0°〜45° の中央 22.5°…x = 1,536〜2,048)の中心の方向(緯度 22.5°、経度 180 − 3.5 × 45 = 22.5°)。
    const d: Vec3 = [Math.cos(22.5 * DEG) * Math.cos(22.5 * DEG), Math.cos(22.5 * DEG) * Math.sin(22.5 * DEG), Math.sin(22.5 * DEG)];
    const expected = [0, 1, 2].flatMap((r) => [2, 3, 4].map((c) => tileIndex(r, c))).sort((x, y) => x - y);
    expect(cropTiles(headerArchive(), facing(d))).toEqual(expected);
  });

  it('UT-1842 タイルの境と継ぎ目(経度 180°)をまたぐプレートは当たる 4 タイルと隣(輪の向こうの隣を含む)', () => {
    const expected = [0, 1, 2, 3].flatMap((r) => [6, 7, 8, 9].map((c) => tileIndex(r, c))).sort((x, y) => x - y);
    expect(cropTiles(headerArchive(), facing([-1, 0, 0]))).toEqual(expected);
  });

  it('UT-1842 cropPlates が復号するのは最も深い段のタイルだけで、同じタイルを 2 度復号しない', async () => {
    const a = headerArchive();
    const spy = spyDecoder();
    const outcome = await cropPlates(a, [facing([-1, 0, 0]), { ...facing([1, 0.2, 0.1]), cropId: 'y' }], spy, captureEncoder());
    expect(outcome?.ok).toBe(true);
    const tiles = tilesOf(a, spy.decoded);
    expect(tiles.every((m) => m >= 96 && m < 128)).toBe(true);
    expect(new Set(tiles).size).toBe(tiles.length);
    // 継ぎ目のプレートの切り出しに要るタイルは全部復号した。
    for (const m of cropTiles(a, facing([-1, 0, 0]))) expect(tiles).toContain(96 + m);
  });
});

describe('UT-1843 見かけの画素 16 未満は far、見る角 70° 超は oblique として画像を作らない', () => {
  /** 見かけの画素が px になる距離に置いた正対の 10 × 5 cm と、見る角 deg の 1 m の 10 × 10 cm。 */
  const atApparent = (px: number): PlaneShape => wallPlate(-60, 0.05 / (px * ALPHA), 0, 0.1, 0.05);
  const atAngle = (deg: number): PlaneShape => wallPlate(-60, 1, deg, 0.1, 0.1);

  it('UT-1843 15.9 は far、70.1° は oblique で符号化を呼ばない。16.0 と 70.0° は JPEG 2 枚。apparentPx と見る角は手で求めた値と 1e-6 で一致', async () => {
    const encoder = captureEncoder();
    const encode = vi.spyOn(encoder, 'encode');
    const items = [item('far', atApparent(15.9)), item('near', atApparent(16)), item('oblique', atAngle(70.1)), item('ok', atAngle(70))];
    const outcome = await cropPlates(archive, items, decoder, encoder);
    expect(outcome?.ok).toBe(true);
    if (outcome?.ok !== true) return;
    const [far, near, oblique, ok] = outcome.crops;
    expect([far!.unreadable, near!.unreadable, oblique!.unreadable, ok!.unreadable]).toEqual(['far', null, 'oblique', null]);
    expect(Math.abs(far!.apparentPx - 15.9)).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(near!.apparentPx - 16)).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(oblique!.viewAngleDeg - 70.1)).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(ok!.viewAngleDeg - 70)).toBeLessThanOrEqual(1e-6);
    expect(Math.abs(ok!.apparentPx - 0.1 / ALPHA)).toBeLessThanOrEqual(1e-6);
    expect([far!.crop, far!.context, far!.outline, oblique!.crop, oblique!.context]).toEqual([null, null, null, null, null]);
    expect([far!.width, far!.height]).toEqual([0, 0]);
    expect(near!.crop).not.toBeNull();
    expect(ok!.context).not.toBeNull();
    // 読める 2 件 × 2 枚。
    expect(encode).toHaveBeenCalledTimes(4);
    expect(encoder.images.filter((i) => i.width === CONTEXT_WIDTH && i.height === CONTEXT_HEIGHT)).toHaveLength(2);
  });
});

describe('UT-1844 周りの見えは 640 × 480・横 60° のロールの無い透視で、プレートの輪郭の多角形を返す', () => {
  it('UT-1844 平らな面: 中心がプレートの中心の方向、上がサイトの上の写し、4 点の輪郭が隅の印と 1 px 以内', async () => {
    const encoder = captureEncoder();
    const outcome = await cropPlates(archive, [item('b', PLATE_B)], decoder, encoder);
    if (outcome?.ok !== true) throw new Error('切り出せない');
    const context = encoder.images[1]!;
    expect([context.width, context.height]).toEqual([640, 480]);
    const center = centroid(context, 'red');
    expect(Math.abs(center.x - 320)).toBeLessThanOrEqual(1);
    expect(Math.abs(center.y - 240)).toBeLessThanOrEqual(1);
    const outline = outcome.crops[0]!.outline!;
    expect(outline).toHaveLength(4);
    B_DOTS.slice(0, 4).forEach((dotMark, k) => {
      const c = centroid(context, dotMark.mark);
      expect(c.n).toBeGreaterThan(5);
      expect(Math.abs(outline[k]![0] + 0.5 - c.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(outline[k]![1] + 0.5 - c.y)).toBeLessThanOrEqual(1);
    });
    // 上が上: 左上の点は左下の点の上、左右は鏡にならない。
    expect(outline[0]![1]).toBeLessThan(outline[3]![1]);
    expect(outline[0]![0]).toBeLessThan(outline[1]![0]);
    // 縦の辺は縦(ロール 0)。
    expect(Math.abs(outline[0]![0] - outline[3]![0])).toBeLessThanOrEqual(1);
    // 軸はプレートの中心の方向。
    const cam = contextCamera(PLATE_B.center, P);
    expect(dot(cam.forward, unit(sub(PLATE_B.center, P)))).toBeCloseTo(1, 12);
    expect(cam.up[2]).toBeGreaterThan(0.99);
  });

  it('UT-1844 円筒: 16 点の輪郭の隅(0・4・8・12 番)が範囲の隅の印と 1 px 以内', async () => {
    const encoder = captureEncoder();
    const outcome = await cropPlates(archive, [item('p', PIPE)], decoder, encoder);
    if (outcome?.ok !== true) throw new Error('切り出せない');
    const outline = outcome.crops[0]!.outline!;
    expect(outline).toHaveLength(16);
    const context = encoder.images[1]!;
    PIPE_CORNERS.forEach((corner, k) => {
      const c = centroid(context, corner.mark);
      expect(c.n).toBeGreaterThan(3);
      expect(Math.abs(outline[k * 4]![0] + 0.5 - c.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(outline[k * 4]![1] + 0.5 - c.y)).toBeLessThanOrEqual(1);
    });
  });
});

describe('UT-W1013 plate-crop.ts の分岐', () => {
  /** 6 面を別の色にした、段 3 の面の一辺 128(タイル 64 × 32)のキューブの .nvr。 */
  const FACE_COLORS: readonly Rgb[] = [
    [200, 0, 0],
    [0, 200, 0],
    [0, 0, 200],
    [200, 200, 0],
    [0, 200, 200],
    [200, 0, 200],
  ];
  async function cubeArchive(): Promise<NvrArchive> {
    const entries: Uint8Array[] = [];
    for (const w of [16, 32, 48]) for (let m = 0; m < 48; m++) entries.push(jpegHeader(w, w / 2));
    for (let m = 0; m < 48; m++) {
      const c = FACE_COLORS[Math.floor(m / 8)]!;
      entries.push(await encodeWebp(solidRgb(64, 32, c), 64, 32, 'vp8l'));
    }
    while (entries.length < 240) entries.push(new Uint8Array([0]));
    return parseNvr(makeNvr(entries))!;
  }
  const facingLocal = (d: Vec3, dist = 1): PlateCropItem => {
    const c = add(P, mul(unit(d), dist));
    const n = mul(unit(d), -1);
    const e2 = Math.abs(n[2]) > 0.9 ? unit(sub([1, 0, 0], mul(n, n[0]))) : unit(sub([0, 0, 1], mul(n, n[2])));
    return { cropId: 'c', shape: { kind: 'plane', center: c, n, e1: cross(e2, n), e2, w: 0.3, h: 0.3, fitted: true }, panoPosition: P, q: [1, 0, 0, 0] };
  };

  it('UT-W1013 キューブの型は最も深い段の面から引く(前 +x は面 0 の色、上 +z は面 4 の色)', async () => {
    const a = await cubeArchive();
    const t = levelTilesOf(a)!;
    expect([t.format, t.level, t.tileWidth, t.tileHeight, t.faceSize, t.equirectWidth]).toEqual(['cubemap', 3, 64, 32, 128, 512]);
    const encoder = captureEncoder();
    const outcome = await cropPlates(a, [facingLocal([1, 0, 0], 0.2), facingLocal([0, 0, 1], 0.2)], await realDecoder(), encoder);
    expect(outcome?.ok).toBe(true);
    const mid = (img: { rgb: Uint8Array; width: number; height: number }): number[] => {
      const o = (Math.floor(img.height / 2) * img.width + Math.floor(img.width / 2)) * 3;
      return [...img.rgb.subarray(o, o + 3)];
    };
    expect(mid(encoder.images[0]!)).toEqual([...FACE_COLORS[0]!]);
    expect(mid(encoder.images[2]!)).toEqual([...FACE_COLORS[4]!]);
  });

  it('UT-W1013 極にかかるプレート(真上の天井)も切り出せ、周りの見えは真上でも上の向きを決める', async () => {
    const it0 = facingLocal([0, 0, 1], 1.2);
    const outcome = await cropPlates(archive, [it0], decoder, captureEncoder());
    expect(outcome?.ok).toBe(true);
    const cam = contextCamera(it0.shape.center, P);
    expect(Math.abs(dot(cam.right, cam.forward))).toBeLessThanOrEqual(1e-12);
    expect(Math.abs(dot(cam.up, cam.forward))).toBeLessThanOrEqual(1e-12);
    expect(Math.hypot(...cam.right)).toBeCloseTo(1, 12);
  });

  it('UT-W1013 符号化の失敗は workFile、タイルの復号の失敗・大きさの違い・段の見出しの不正は panoCorrupt、世代が変われば null', async () => {
    const failing: JpegEncoder = {
      encode: () => Promise.reject(new Error('enc')),
    };
    expect(await cropPlates(archive, [item('a', PLATE_A)], decoder, failing)).toEqual({ ok: false, reason: 'workFile' });
    const nullDecoder: TileDecoder = { decode: async () => null };
    expect(await cropPlates(archive, [item('a', PLATE_A)], nullDecoder, captureEncoder())).toEqual({ ok: false, reason: 'panoCorrupt' });
    const wrongSize: TileDecoder = { decode: async () => ({ width: 8, height: 8, rgb: new Uint8Array(192) }) };
    expect(await cropPlates(archive, [item('a', PLATE_A)], wrongSize, captureEncoder())).toEqual({ ok: false, reason: 'panoCorrupt' });
    const broken = parseNvr(makeNvr([...headerEntries('equirect', [64, 128, 256, 512]).slice(0, 96), ...Array.from({ length: 64 }, () => new Uint8Array([0]))]))!;
    expect(await cropPlates(broken, [item('a', PLATE_A)], spyDecoder(), captureEncoder())).toEqual({ ok: false, reason: 'panoCorrupt' });
    expect(await cropPlates(archive, [item('a', PLATE_A)], decoder, captureEncoder(), async () => false)).toBeNull();
    // 読めない写りだけなら復号も符号化もしない。
    const spy = spyDecoder();
    const enc = captureEncoder();
    const far = await cropPlates(archive, [item('f', wallPlate(0, 50, 0, 0.01, 0.01))], spy, enc);
    expect(far).toEqual({ ok: true, crops: [expect.objectContaining({ cropId: 'f', unreadable: 'far' })] });
    expect([spy.decoded.length, enc.images.length]).toEqual([0, 0]);
  });

  it('UT-W1013 縁と内側の点で求めたタイルの外に当たった画素は、そのタイルを復号して作り直す(復号できなければ null)', async () => {
    const a = parseNvr(makeNvr(headerEntries('equirect', [64, 128, 256, 512])))!;
    const t = levelTilesOf(a)!;
    // 調べる点(縁と 16 px ごと)に入らない画素 (20, 20) だけ反対の向き。
    const dirOf = (i: number, j: number): Vec3 => (i === 20 && j === 20 ? [-1, 0, 0] : [1, 0, 0]);
    const spy = spyDecoder([1, 2, 3]);
    const img = await renderImage(a, t, new Map(), spy, 40, 40, dirOf);
    expect(img?.byteLength).toBe(40 * 40 * 3);
    expect(spy.decoded.length).toBeGreaterThan(9);
    let calls = 0;
    const failingLater: TileDecoder = { decode: async (bytes) => (++calls > 9 ? null : spy.decode(bytes)) };
    expect(await renderImage(a, t, new Map(), failingLater, 40, 40, dirOf)).toBeNull();
  });

  it('UT-W1013 距離 0 の形は oblique、円筒の範囲の広さは tRange と ρ × phiRange', () => {
    const at: PlaneShape = { ...PLATE_A, center: P };
    expect(apparentOf(at, P, ALPHA).unreadable).toBe('oblique');
    expect(shapeExtent(PIPE)).toEqual({ w: 0.4, h: 0.1 * 1.2, u0: 0, v0: 0 });
    expect(shapeExtent({ ...PIPE, tRange: [0, 0.4], phiRange: [0, 0.6] })).toEqual({ w: 0.4, h: 0.1 * 0.6, u0: 0.2, v0: 0.03 });
  });
});
