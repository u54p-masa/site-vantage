// パノラマの画質調整の計算(詳細設計 §68.4、機能設計 §68.3)。写真ごとの統計・意図から実際の値への写像・プリセットの値・自動補正の階調曲線(CLHE)。
// DOM にも three にも依存しない純粋な関数だけを置く。式・定数は mmview2 の pano-adjust-math.ts(移植元 rvc-app2 の PanoAdjustService の
// ensureStats / adapt / applyPreset / buildCurve / measureNoise / measureCast)の写しで、数値を変えていない(要件 REQ-1044)。
import { NEUTRAL, type PanoAdjustValues, type PresetKind } from '../../shared/pano-adjust.ts';

/** 表示中のパノラマの統計(値は 0..1)。 */
export interface PanoStats {
  /** 中央の明るさ */
  readonly median: number;
  /** 暗い側の端(5%) */
  readonly p05: number;
  /** 明るい側の端(95%) */
  readonly p95: number;
  /** 明るい画素(0.8 以上)の割合 */
  readonly bright: number;
  /** 粒の大きさ(実測のノイズ量) */
  readonly noise: number;
  /** 色かぶりを打ち消す各色の倍率 */
  readonly wb: WbGain;
}

/** 色かぶりの倍率(r / g / b)。 */
export interface WbGain {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** 倍率 1(補正なし)。 */
export const NO_WB_GAIN: WbGain = Object.freeze({ x: 1, y: 1, z: 1 });

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** lo..1 に収める。 */
export function clamp01(x: number, lo = 0): number {
  return Math.min(1, Math.max(lo, x));
}

/** 256 段のヒストグラムから分位点(0..1)を求める。 */
export function histogramPercentile(hist: ArrayLike<number>, q: number): number {
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist[i]!;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i]!;
    if (acc >= total * q) return i / 255;
  }
  return 1;
}

/** ヒストグラム・ノイズ量・色かぶりの倍率から統計を作る。 */
export function statsFromHistogram(hist: ArrayLike<number>, noise: number, wb: WbGain): PanoStats {
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist[i]!;
  // 明るい画素(0.8 以上)の割合。屋外の日なたが多い写真は大きく、暗い部屋に窓が1つなら小さい
  let brightN = 0;
  for (let i = 204; i < 256; i++) brightN += hist[i]!;
  return {
    median: histogramPercentile(hist, 0.5),
    p05: histogramPercentile(hist, 0.05),
    p95: histogramPercentile(hist, 0.95),
    bright: total ? brightN / total : 0,
    noise,
    wb,
  };
}

/**
 * ノイズ量。暗い平坦な部分の隣り合う画素の明るさの差の中央値(模様の縁は上位に偏るので中央値ならノイズ側が取れる)。
 * 差が 200 個未満なら測れないとして `null`。0.004..0.08 に収める。
 */
export function noiseFromDiffs(diffs: number[]): number | null {
  if (diffs.length < 200) return null;
  const sorted = [...diffs].sort((a, b) => a - b);
  return Math.min(0.08, Math.max(0.004, sorted[Math.floor(sorted.length / 2)]!));
}

/**
 * 色かぶりの倍率。中間調の画素の各色の和と画素数から、平均が灰色になる倍率を返す(0.75〜1.35)。
 * 画素が 200 未満なら補正なし。
 */
export function castGain(r: number, g: number, b: number, n: number): WbGain {
  if (n < 200) return NO_WB_GAIN;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / n;
  const cl = (v: number): number => Math.min(1.35, Math.max(0.75, v));
  return { x: cl(lum / (r / n)), y: cl(lum / (g / n)), z: cl(lum / (b / n)) };
}

/**
 * 意図 → 実際の値。つまみを「この写真に合った範囲」で効かせる。同じ意図でも、暗い写真では大きな持ち上げに、
 * 明るい写真では小さな持ち上げになる。統計が無いときは意図をそのまま値として使う。
 *
 * - 明るさ(中間調)… 右端で「中央の明るさが 0.45 になる」ガンマ。左端は明るすぎる写真ほど強く。
 * - 露出            … 右端で「明るい側の端(p95)が 0.80 に届く」光の量の倍率。
 * - 明暗の差        … 中央が 0.5 から離れているほど、明暗の幅が広いほど強く。
 * - コントラスト    … 明暗の幅(p95−p05)が狭い写真ほど大きく広げられる。
 * - ノイズ除去      … 持ち上げた後に見える粒が大きい写真ほど強く。
 * - シャープネス    … 粒が大きい写真では控えめに。
 * - 彩度・色かぶり  … そのまま。
 */
export function adaptValues(v: PanoAdjustValues, st: PanoStats | null): PanoAdjustValues {
  if (!st) return v;
  const m = clamp(st.median, 0.02, 0.98);
  const out: PanoAdjustValues = { ...v };

  // 中間調: 意図 p は log(値)/log(基準 2.5) で -1..1(画面の対数目盛と同じ)
  const pGamma = clamp(Math.log(v.gamma) / Math.log(2.5), -1, 1);
  const gammaFull = clamp(Math.log(m) / Math.log(0.45), 1.15, 3.5); // 中央を 0.45 へ
  // 左側(暗くする)は明るすぎる写真ほど強く。左端で中央が 0.55 まで下がる
  const gammaDown = clamp(Math.log(0.55) / Math.log(clamp(m, 0.55, 0.98)), 1.8, 3.5);
  out.gamma = pGamma >= 0 ? Math.pow(gammaFull, pGamma) : Math.pow(gammaDown, pGamma);

  const pExp = clamp(Math.log(v.exposure) / Math.log(2.2), -1, 1);
  // 露出は光の量(リニア)に掛かるが統計は画面の値(sRGB)。画面の値で「上位5%を 0.80 へ」には (0.80/p95)^2.2 倍が要る
  const expFull = clamp(Math.pow(0.8 / clamp(st.p95, 0.05, 1), 2.2), 1.15, 8.0);
  // 左側(暗くする)も明るすぎる写真ほど強く。左端で中央が 0.5 まで下がる倍率
  const expDown = clamp(Math.pow(clamp(m, 0.5, 0.98) / 0.5, 2.2), 2.0, 4.0);
  out.exposure = pExp >= 0 ? Math.pow(expFull, pExp) : Math.pow(expDown, pExp);

  const pCon = clamp(Math.log(v.contrast) / Math.log(1.9), -1, 1);
  const spread = clamp(st.p95 - st.p05, 0.05, 1);
  const conFull = clamp(1.0 + 0.9 * (1 - spread), 1.15, 1.9);
  out.contrast = pCon >= 0 ? Math.pow(conFull, pCon) : Math.pow(1.6, pCon);

  // 中央が 0.5 から離れているほど・明暗の幅が広いほど効かせる。中央が 0.5 付近ならほとんど効かせない
  const off = clamp(Math.max(Math.abs(0.5 - m) / 0.35, (spread - 0.4) / 0.4), 0.12, 1.0);
  out.compress = clamp(v.compress * off, 0, 1);

  // 粒の大きさは「持ち上げた後に見える大きさ」で見る(暗い写真ほど持ち上げで粒も大きくなる)
  const lift = clamp(0.45 / m, 1, 8);
  const noisy = clamp((st.noise * lift) / 0.03, 0.4, 1.5);
  out.denoise = clamp(v.denoise * noisy, 0, 1);
  out.sharpen = clamp(v.sharpen * clamp(1.4 - noisy * 0.6, 0.4, 1.2), 0, 2);
  out.wb = v.wb;
  return out;
}

/**
 * プリセットの値(意図)。表示中のパノラマの統計を使う(固定値にしないのは、明るい写真にも暗い写真にも同じ値を
 * 当てても役に立たないため)。値は意図で、写真ごとの実際の量は `adaptValues` が決める。
 */
export function presetValues(kind: PresetKind, st: PanoStats): PanoAdjustValues {
  const v: PanoAdjustValues = { ...NEUTRAL };
  if (kind === 'brightness') {
    // 暗い所を見る: 一帯の明暗をならし、中間調を起こし、粒を落とし、色かぶりを直す
    v.compress = 0.7;
    v.gamma = Math.pow(2.5, 0.45); // 中間調の意図 +0.45
    v.denoise = 0.8;
    v.wb = 1;
  } else if (kind === 'overexposed') {
    // 屋外・明るすぎ: 露出と中間調を下げ、明るい一帯を下げる。量は明るい画素の割合と全体の明るさで決める
    const byBright = (st.bright - 0.03) / 0.12; // 3% で 0、15% で 1
    const byMedian = (st.median - 0.5) / 0.3;
    const over = clamp01(Math.max(byBright, byMedian), 0.1);
    v.exposure = Math.pow(2.2, -0.35 * over);
    v.gamma = Math.pow(2.5, -0.1 * over);
    v.compress = 1; // 日なたと日かげの差を縮めるのが主役。常に右端
    v.contrast = 1;
  } else if (kind === 'clean') {
    // 色・ノイズ補正: 明るさはそのまま。色かぶりを直し、粒を落とすだけ
    v.wb = 1;
    v.denoise = 0.6;
  } else {
    // 文字を読む: 粒を落としてから輪郭を立て、少しだけ起こし、色かぶりを直す
    v.denoise = 0.7;
    v.sharpen = 0.6;
    v.contrast = Math.pow(1.9, 0.35); // コントラストの意図 +0.35
    v.gamma = Math.pow(2.5, 0.25);
    v.compress = 0.3;
    v.wb = 1;
  }
  return v;
}

/**
 * 黒の締め直しの量。暗部を動かしたとき(シャドウ・自動補正・明暗の差)だけ効かせる。
 */
export function blackFloorFor(v: PanoAdjustValues): number {
  const lifting = v.shadows + v.autoTone + v.compress;
  return lifting > 0 ? Math.min(0.06, 0.05 * lifting) : 0;
}

/** 色かぶりの倍率を強さ `amount` のぶんだけ効かせる。 */
export function scaledWbGain(gain: WbGain | null, amount: number): WbGain {
  const g = amount > 0 && gain ? gain : NO_WB_GAIN;
  return { x: 1 + (g.x - 1) * amount, y: 1 + (g.y - 1) * amount, z: 1 + (g.z - 1) * amount };
}

/**
 * コントラスト制限付きの累積分布から階調曲線を作る(CLHE)。256 × RGBA のバイト列を返す。
 *
 * - 累積分布なので**単調**。明暗の順序が入れ替わらず、色が破綻しない。
 * - 事前にビンを上限で刈るので、平坦な暗部を無理に伸ばしてノイズを増幅しない。
 * - 端は 0 と 1 に固定するので、黒は黒、白は白のまま。
 */
export function buildCurve(hist: ArrayLike<number>, clipFactor = 2.5): Uint8Array {
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist[i]!;
  const limit = (clipFactor * total) / 256;

  let excess = 0;
  const clipped = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    if (hist[i]! > limit) {
      excess += hist[i]! - limit;
      clipped[i] = limit;
    } else {
      clipped[i] = hist[i]!;
    }
  }
  const share = excess / 256;
  for (let i = 0; i < 256; i++) clipped[i] = clipped[i]! + share;

  const cdf = new Float64Array(256);
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += clipped[i]!;
    cdf[i] = acc;
  }
  const lo = cdf[0]!;
  const hi = cdf[255]!;
  const span = Math.max(1e-6, hi - lo);

  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const v = Math.round(Math.min(1, Math.max(0, (cdf[i]! - lo) / span)) * 255);
    out[i * 4] = v;
    out[i * 4 + 1] = v;
    out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** 何もしない曲線のバイト列(uniform を必ず埋めるために使う)。 */
export function identityCurve(): Uint8Array {
  const d = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    d[i * 4] = i;
    d[i * 4 + 1] = i;
    d[i * 4 + 2] = i;
    d[i * 4 + 3] = 255;
  }
  return d;
}
