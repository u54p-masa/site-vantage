// クロップのモード(矩形 / フロア / 奥行き)の設定の形・既定・範囲と検証(詳細設計 §10.15.1、機能設計 §9.14)。
// main(settings-store.ts)と renderer(settings.service.ts)の両方が読む。shared は Node も electron も import しない。

/** クロップのモード: box = 矩形の箱、floor = 選んだ階の上下だけ、depth = カメラからの奥行きのニア〜ファー。 */
export type CropMode = 'box' | 'floor' | 'depth';
export const CROP_MODES: readonly CropMode[] = ['box', 'floor', 'depth'];
export const DEFAULT_CROP_MODE: CropMode = 'box';

/** フロアのモードの設定。floor は選んだ階の床の z(サイト座標 m。null は既定の階)、height は床から上の高さ(m。null は既定の高さ)。 */
export interface CropFloorSetting {
  readonly floor: number | null;
  readonly height: number | null;
}

/** 奥行きのモードの設定(カメラからの視線方向の距離 m)。 */
export interface CropDepthSetting {
  readonly near: number;
  readonly far: number;
}

/** 高さの範囲(m)。 */
export const CROP_FLOOR_HEIGHT_LIMITS = { min: 0.1, max: 1000 } as const;
/** 奥行きの範囲(m)と、ニアとファーの最小の差(m)。 */
export const CROP_DEPTH_LIMITS = { min: 0, max: 10_000, minGap: 0.1 } as const;
export const DEFAULT_CROP_FLOOR: CropFloorSetting = { floor: null, height: null };
export const DEFAULT_CROP_DEPTH: CropDepthSetting = { near: 0, far: 20 };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const exactKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).length === keys.length && keys.every((k) => k in o);

export const isCropMode = (v: unknown): v is CropMode => typeof v === 'string' && (CROP_MODES as readonly string[]).includes(v);

/** フロアの設定の形と範囲(2 項目そろえる。floor は null か有限の数、height は null か 0.1〜1,000)。合わなければ null。 */
export function parseCropFloor(v: unknown): CropFloorSetting | null {
  if (!isRecord(v) || !exactKeys(v, ['floor', 'height'])) return null;
  const floor = v['floor'];
  const height = v['height'];
  if (floor !== null && !finite(floor)) return null;
  if (height !== null && (!finite(height) || height < CROP_FLOOR_HEIGHT_LIMITS.min || height > CROP_FLOOR_HEIGHT_LIMITS.max)) return null;
  return { floor, height };
}

/** 奥行きの設定の形と範囲(2 項目そろえる。0〜10,000 m、far − near ≥ 0.1)。合わなければ null。 */
export function parseCropDepth(v: unknown): CropDepthSetting | null {
  if (!isRecord(v) || !exactKeys(v, ['near', 'far'])) return null;
  const near = v['near'];
  const far = v['far'];
  if (!finite(near) || !finite(far)) return null;
  if (near < CROP_DEPTH_LIMITS.min || far > CROP_DEPTH_LIMITS.max || far - near < CROP_DEPTH_LIMITS.minGap - 1e-9) return null;
  return { near, far };
}

/** 読んだ値を確かめる(合わなければ既定)。 */
export const readCropMode = (v: unknown): CropMode => (isCropMode(v) ? v : DEFAULT_CROP_MODE);
export const readCropFloor = (v: unknown): CropFloorSetting => parseCropFloor(v) ?? DEFAULT_CROP_FLOOR;
export const readCropDepth = (v: unknown): CropDepthSetting => parseCropDepth(v) ?? DEFAULT_CROP_DEPTH;
