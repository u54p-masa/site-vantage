// パノラマの向きの正距円筒 → サイトの軸にそろえた格子への写しと、マスクの膨らませ(詳細設計 §17.1.2・§17.4.2、機能設計 §16.4.3)。純関数。
// 出力の画素 (y, x) の中心の方向は shared/mesh-grid.ts の式(方位 (x + 0.5) ÷ W × 360° − 180°、仰角 90° − (y + 0.5) ÷ H × 180°)を
// 大きさ W × H に広げたもの(格子 2,048 × 1,024 と見比べの写真 4,096 × 2,048 が同じ約束)。その方向をパノラマの向き(四元数の逆)で
// パノラマの局所へ回し、equirectPosition(パノラマの正距円筒の約束)で元の画像の位置にする。色は双線形・マスクは最近傍・タイルの奥行きは最小。
import type { Quat } from '../../shared/pano-geometry.ts';
import { equirectPosition, wrapEquirectPixel } from '../../shared/pano-geometry.ts';
import { GRID_HEIGHT, GRID_WIDTH, wrapGridPixel } from '../../shared/mesh-grid.ts';
import { sampleEquirect } from './equirect.ts';

const DEG = Math.PI / 180;

/** R(q)(局所 → サイト)の 3 × 3 の行列(行優先)。サイト → 局所はその転置。 */
function rotationMatrix(q: Quat): readonly number[] {
  const [w, x, y, z] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
}

/** 出力の列ごと・行ごとの方向の成分(画素の中心、サイトの軸の約束)。 */
interface AxisTables {
  readonly cosAz: Float64Array;
  readonly sinAz: Float64Array;
  readonly cosEl: Float64Array;
  readonly sinEl: Float64Array;
}

const tableCache = new Map<string, AxisTables>();

function axisTables(width: number, height: number): AxisTables {
  const key = `${width}x${height}`;
  const hit = tableCache.get(key);
  if (hit !== undefined) return hit;
  const cosAz = new Float64Array(width);
  const sinAz = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const az = (((x + 0.5) / width) * 360 - 180) * DEG;
    cosAz[x] = Math.cos(az);
    sinAz[x] = Math.sin(az);
  }
  const cosEl = new Float64Array(height);
  const sinEl = new Float64Array(height);
  for (let y = 0; y < height; y++) {
    const el = (90 - ((y + 0.5) / height) * 180) * DEG;
    cosEl[y] = Math.cos(el);
    sinEl[y] = Math.sin(el);
  }
  const t = { cosAz, sinAz, cosEl, sinEl };
  tableCache.set(key, t);
  return t;
}

/** 出力の画素ごとに、元の画像(srcW × srcH、パノラマの向きの正距円筒)の位置を求めて visit を呼ぶ。 */
function forEachSource(q: Quat, outW: number, outH: number, srcW: number, srcH: number, visit: (out: number, px: number, py: number) => void): void {
  const m = rotationMatrix(q);
  const t = axisTables(outW, outH);
  const local: [number, number, number] = [0, 0, 0];
  for (let y = 0; y < outH; y++) {
    const ce = t.cosEl[y] as number;
    const se = t.sinEl[y] as number;
    for (let x = 0; x < outW; x++) {
      const dx = ce * (t.cosAz[x] as number);
      const dy = ce * (t.sinAz[x] as number);
      const dz = se;
      // サイト → 局所は R(q) の転置。
      local[0] = (m[0] as number) * dx + (m[3] as number) * dy + (m[6] as number) * dz;
      local[1] = (m[1] as number) * dx + (m[4] as number) * dy + (m[7] as number) * dz;
      local[2] = (m[2] as number) * dx + (m[5] as number) * dy + (m[8] as number) * dz;
      const [px, py] = equirectPosition(srcW, srcH, local);
      visit(y * outW + x, px, py);
    }
  }
}

/** RGB(srcW × srcH × 3)をサイトの軸の outW × outH × 3 へ双線形で写す。 */
export function remapRgbToSiteAxes(rgb: Uint8Array, srcW: number, srcH: number, q: Quat, outW: number, outH: number): Uint8Array {
  const out = new Uint8Array(outW * outH * 3);
  forEachSource(q, outW, outH, srcW, srcH, (i, px, py) => sampleEquirect(rgb, srcW, srcH, px, py, out, i * 3));
  return out;
}

/**
 * 奥行き(float32、srcW × srcH、m)をサイトの軸の outW × outH へ双線形で写す。0 の画素は補わない(4 つの近傍に 0 があれば 0 のまま)。
 */
export function remapDepthToSiteAxes(depth: Float32Array, srcW: number, srcH: number, q: Quat, outW = GRID_WIDTH, outH = GRID_HEIGHT): Float32Array {
  const out = new Float32Array(outW * outH);
  forEachSource(q, outW, outH, srcW, srcH, (i, px, py) => {
    const fx = px - 0.5;
    const fy = py - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const at = (xx: number, yy: number): number => {
      const [wx, wy] = wrapEquirectPixel(srcW, srcH, xx, yy);
      return depth[wy * srcW + wx] as number;
    };
    const d00 = at(x0, y0);
    const d10 = at(x0 + 1, y0);
    const d01 = at(x0, y0 + 1);
    const d11 = at(x0 + 1, y0 + 1);
    if (!(d00 > 0 && d10 > 0 && d01 > 0 && d11 > 0)) return;
    out[i] = d00 * (1 - tx) * (1 - ty) + d10 * tx * (1 - ty) + d01 * (1 - tx) * ty + d11 * tx * ty;
  });
  return out;
}

const getBitAt = (bits: Uint8Array, i: number): boolean => ((bits[i >> 3] as number) & (0x80 >> (i & 7))) !== 0;
const setBitAt = (bits: Uint8Array, i: number): void => {
  bits[i >> 3] = (bits[i >> 3] as number) | (0x80 >> (i & 7));
};

/** 1 ビットのマスク(srcW × srcH、行優先・上位ビットが先)をサイトの軸の格子(1 ビット)へ最近傍で写す。 */
export function remapMaskToSiteAxes(bits: Uint8Array, srcW: number, srcH: number, q: Quat, outW = GRID_WIDTH, outH = GRID_HEIGHT): Uint8Array {
  const out = new Uint8Array(Math.ceil((outW * outH) / 8));
  forEachSource(q, outW, outH, srcW, srcH, (i, px, py) => {
    const [wx, wy] = wrapEquirectPixel(srcW, srcH, Math.floor(px), Math.floor(py));
    if (getBitAt(bits, wy * srcW + wx)) setBitAt(out, i);
  });
  return out;
}

/**
 * 奥行きのタイル(float32、srcW × srcH、パノラマの向き)を格子へ写す。元の画素ごとに方向の格子の画素を求め、格子の中の最小の正の値を残す。
 * 戻りの count は格子の画素に落ちた正の元の画素の数(255 で頭打ち)。
 */
export function minDepthToSiteAxes(depth: Float32Array, srcW: number, srcH: number, q: Quat): { readonly depth: Float32Array; readonly count: Uint8Array } {
  const out = new Float32Array(GRID_WIDTH * GRID_HEIGHT);
  const count = new Uint8Array(GRID_WIDTH * GRID_HEIGHT);
  const m = rotationMatrix(q);
  for (let y = 0; y < srcH; y++) {
    const lat = (90 - ((y + 0.5) / srcH) * 180) * DEG;
    const cl = Math.cos(lat);
    const sl = Math.sin(lat);
    for (let x = 0; x < srcW; x++) {
      const d = depth[y * srcW + x] as number;
      if (!(d > 0)) continue;
      const lon = (180 - ((x + 0.5) / srcW) * 360) * DEG;
      const lx = cl * Math.cos(lon);
      const ly = cl * Math.sin(lon);
      const lz = sl;
      const sx = (m[0] as number) * lx + (m[1] as number) * ly + (m[2] as number) * lz;
      const sy = (m[3] as number) * lx + (m[4] as number) * ly + (m[5] as number) * lz;
      const sz = (m[6] as number) * lx + (m[7] as number) * ly + (m[8] as number) * lz;
      const az = Math.atan2(sy, sx) / DEG;
      const el = Math.atan2(sz, Math.hypot(sx, sy)) / DEG;
      const j = Math.floor(((az + 180) / 360) * GRID_WIDTH) % GRID_WIDTH;
      const i = Math.min(GRID_HEIGHT - 1, Math.max(0, Math.floor(((90 - el) / 180) * GRID_HEIGHT)));
      const k = i * GRID_WIDTH + j;
      const cur = out[k] as number;
      if (cur === 0 || d < cur) out[k] = d;
      if ((count[k] as number) < 255) count[k] = (count[k] as number) + 1;
    }
  }
  return { depth: out, count };
}

/** パノラマの向きのまま、正距円筒の RGB を outW × outH へ縮める(深度推定の入力。経度・緯度が横・縦に比例するので方向を経ない)。 */
export function resizeEquirect(rgb: Uint8Array, srcW: number, srcH: number, outW: number, outH: number): Uint8Array {
  const out = new Uint8Array(outW * outH * 3);
  const sx = srcW / outW;
  const sy = srcH / outH;
  for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) sampleEquirect(rgb, srcW, srcH, (x + 0.5) * sx, (y + 0.5) * sy, out, (y * outW + x) * 3);
  return out;
}

/** 格子(2,048 × 1,024、1 ビット)のマスクを外へ radius 画素広げる(正方の近傍。列は輪、上下の端の外は経度を半周ずらした画素)。 */
export function dilateGridMask(bits: Uint8Array, radius = 2): Uint8Array {
  const out = new Uint8Array(bits.byteLength);
  for (let i = 0; i < GRID_HEIGHT; i++) {
    for (let j = 0; j < GRID_WIDTH; j++) {
      if (!getBitAt(bits, i * GRID_WIDTH + j)) continue;
      for (let di = -radius; di <= radius; di++) {
        for (let dj = -radius; dj <= radius; dj++) {
          const [r, c] = wrapGridPixel(i + di, j + dj);
          setBitAt(out, r * GRID_WIDTH + c);
        }
      }
    }
  }
  return out;
}

/** 1 ビットの格子どうしの論理和(a を書き換える)。 */
export function orBits(a: Uint8Array, b: Uint8Array): void {
  for (let i = 0; i < a.length; i++) a[i] = (a[i] as number) | (b[i] as number);
}
