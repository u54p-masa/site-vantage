// パノラマの 2D マスクのデータの通り道の型と形の確かめ(詳細設計 §73.18)。main・preload・レンダラが共有する。純粋。
// フォルダ名を含む Mask2d.target は main の中だけで使い、レンダラへは imageId だけを渡す。
import { normalizeMask2dShape, STRENGTH_DEG_MAX, type Mask2dPanorama, type Mask2dShape, type Point2 } from './be-core.ts';

/**
 * レンダラへ渡すマスクの値(Mask2d から target を除く。知らない項目は残す)。
 * Omit<Mask2d, 'target'> は Mask2d の索引署名(知らない項目)のせいで既知の項目まで消えるので、既知の項目を書き下す。
 */
export interface MaskPanoValue {
  readonly id: string;
  readonly name?: string;
  readonly shape: Mask2dShape;
  readonly panorama: Mask2dPanorama;
  readonly [unknown: string]: unknown;
}

/** main → レンダラ。imageId は main が target から引いた値(引けなければ null)。 */
export interface MaskPanoView {
  readonly id: string;
  readonly mask: MaskPanoValue;
  readonly imageId: number | null;
}

/** レンダラ → main(保存)。main は id が読んだマスクにあればその target を使い(imageId は見ない)、無ければ imageId から作る。 */
export interface MaskPanoSave {
  readonly id: string;
  readonly mask: MaskPanoValue;
  readonly imageId: number | null;
}

/** プレビューへ添える 1 つ(今のパノラマのマスク。main が target を付けてヘルパーへ渡す)。 */
export interface MaskPanoPreview {
  readonly id: string;
  readonly shape: Mask2dShape;
  readonly panorama: Mask2dPanorama;
}

export type MaskPanoProblem = 'selfIntersect' | 'pole' | 'limit' | 'tooFew' | 'tooSmall' | 'lonSpan';

/** 保存の断りの符号(main が投げる。§73.18.3)。 */
export const MASK_PANO_TARGET = 'MASK_PANO_TARGET';
export const MASK_PANO_INVALID = 'MASK_PANO_INVALID';
export const MASK_PANO_DUPLICATE = 'MASK_PANO_DUPLICATE';

/** 多角形の頂点の数の上限・下限と、矩形の幅の下限(度)。bundle-editor の画面だけの決まりを main の確かめにも使う。 */
export const MASK_PANO_MAX_POINTS = 64;
export const MASK_PANO_MIN_POINTS = 3;
export const MASK_PANO_MIN_SPAN_DEG = 0.2;
/** 2D マスクの件数の上限(IPC の引数の守り)。 */
export const MASK_MAX_MASKS2D = 10_000;

/** core の誤りの符号 → 問題(core は 64 と 0.2° を見ない)。 */
function coreProblem(shape: Mask2dShape): 'selfIntersect' | 'pole' | null {
  try {
    normalizeMask2dShape({ id: '', shape });
    return null;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === 'MASK2D_ENCLOSES_POLE') return 'pole';
    if (code === 'MASK2D_SELF_INTERSECT') return 'selfIntersect';
    // 知らない誤りは形の誤りとして断る(通さない)。
    return 'selfIntersect';
  }
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/**
 * 形の問題(無ければ null)。core の確かめ(自己交差・極)に、頂点 3〜64・矩形の緯度と経度の幅 ≥ 0.2°・矩形の経度の幅 < 360° を足す(§73.18.2)。
 * 矩形の lonMin > lonMax は ±180° を跨ぐ(幅は lonMax - lonMin + 360)。
 */
export function maskPanoProblem(shape: Mask2dShape): MaskPanoProblem | null {
  if (shape.type === 'rect') {
    const { latMin, latMax, lonMin, lonMax } = shape;
    if (![latMin, latMax, lonMin, lonMax].every(finite)) return 'tooSmall';
    if (latMin < -90 || latMax > 90) return 'tooSmall';
    const latSpan = latMax - latMin;
    const lonSpan = lonMin <= lonMax ? lonMax - lonMin : lonMax - lonMin + 360;
    if (lonSpan >= 360) return 'lonSpan';
    // 浮動小数の丸めで 0.2° ちょうどを落とさない。
    if (latSpan < MASK_PANO_MIN_SPAN_DEG - 1e-9 || lonSpan < MASK_PANO_MIN_SPAN_DEG - 1e-9) return 'tooSmall';
    return null;
  }
  const points: readonly Point2[] = shape.points;
  if (!Array.isArray(points) || points.length < MASK_PANO_MIN_POINTS) return 'tooFew';
  if (points.length > MASK_PANO_MAX_POINTS) return 'limit';
  if (!points.every((p) => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]))) return 'tooFew';
  return coreProblem(shape);
}

const inRange = (x: unknown, limit: number): boolean => finite(x) && x >= -limit && x <= limit;

/**
 * 書き出しが当てる形か(詳細設計 §73.18.4)。ファイルの決まり(緯度 ±90°・経度 ±180°、矩形は latMin < latMax、多角形は 3 点以上)と
 * core の確かめ(自己交差・極)だけを見て、画面で描くときの決まり(64 点・幅 0.2°・経度の幅 < 360°)は見ない。
 * bundle-editor の古いマスクも書き出しと同じくプレビューに当てるため、プレビューに添えるマスクはこれで選ぶ(main も同じ確かめで受ける)。
 */
export function maskPanoReadable(shape: Mask2dShape): boolean {
  if (typeof shape !== 'object' || shape === null) return false;
  if (shape.type === 'rect') {
    const { latMin, latMax, lonMin, lonMax } = shape;
    return inRange(latMin, 90) && inRange(latMax, 90) && inRange(lonMin, 180) && inRange(lonMax, 180) && latMin < latMax;
  }
  if (shape.type !== 'polygon') return false;
  const points: unknown = shape.points;
  if (!Array.isArray(points) || points.length < MASK_PANO_MIN_POINTS) return false;
  if (!points.every((p: unknown) => Array.isArray(p) && p.length === 2 && inRange(p[0], 90) && inRange(p[1], 180))) return false;
  return coreProblem(shape) === null;
}

/** パノラマへの処理の値を確かめる(方式・強さ 0 < s ≤ 5・色 #rrggbb・average・secret。core の panoFillColor と同じ)。core の書き出しがそのまま使う値なので、main が preview の前に見る。 */
export function isMaskPanoPanorama(v: unknown): v is Mask2dPanorama {
  if (typeof v !== 'object' || v === null) return false;
  const { method, strengthDeg, fillColor } = v as { method?: unknown; strengthDeg?: unknown; fillColor?: unknown };
  if (method !== 'gaussian' && method !== 'mosaic' && method !== 'fill') return false;
  if (strengthDeg !== undefined && !(finite(strengthDeg) && strengthDeg > 0 && strengthDeg <= STRENGTH_DEG_MAX)) return false;
  if (fillColor !== undefined && !(typeof fillColor === 'string' && /^(#[0-9a-fA-F]{6}|average|secret)$/.test(fillColor))) return false;
  return true;
}
