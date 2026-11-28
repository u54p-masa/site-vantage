// 部材の当てはめの範囲の検証と原点の決定(詳細設計 §18.4.1、機能設計 §17.4.1)。クロップは保存の行と、階は site model の階の列と突き合わせる純関数。
// 原点は範囲の箱の中心(サイト座標、倍精度)。水平の範囲と、上端も次の階も無い階の z の上側は受けた値のまま使う(サイトの箱は renderer が持つ)。
import type { BimRange, BimRunRange, Vec3Tuple } from '../../shared/bim-api.ts';
import type { FloorView } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import { type Result, err, ok } from '../../shared/result.ts';

/** クロップの保存の行との一致の幅(各値)。 */
export const CROP_EPS = 1e-9;
/** 階の z の範囲の一致の幅(1 mm)。 */
export const FLOOR_EPS = 0.001;
/** 階の z の範囲の広げ(機能設計 §17.4.1)。 */
export const FLOOR_MARGIN = 0.05;

export interface CheckedRange {
  readonly box: CropBox;
  readonly origin: Vec3Tuple;
  /** 実行の記録の範囲(§18.2.3)。 */
  readonly record: BimRunRange;
}

const mismatch = (): Result<never> => err('bim', { reason: 'rangeMismatch' });

/** 保存の行の箱と受けた箱が各値 1e-9 以内で一致するか。 */
export function sameCropBox(a: CropBox, b: CropBox): boolean {
  const close = (x: number, y: number): boolean => Math.abs(x - y) <= CROP_EPS;
  return a.center.every((v, i) => close(v, b.center[i]!)) && a.size.every((v, i) => close(v, b.size[i]!)) && close(a.yaw, b.yaw);
}

/** 階の z の範囲の期待(下端、上端か null)。上端が無い階は次に高い床、それも無ければ null(受けた値のまま)。 */
export function floorZRange(floors: readonly FloorView[], index: number): { readonly zMin: number; readonly zMax: number | null } | null {
  const f = floors[index];
  if (f === undefined) return null;
  const zMin = f.floor - FLOOR_MARGIN;
  if (f.top !== null) return { zMin, zMax: f.top + FLOOR_MARGIN };
  const higher = floors.filter((g) => g.floor > f.floor).map((g) => g.floor);
  return { zMin, zMax: higher.length === 0 ? null : Math.min(...higher) + FLOOR_MARGIN };
}

/**
 * 範囲を確かめて原点を決める。crop は開いているサイトの保存したクロップの箱(無ければ null)、floors は site model の階の列(階の範囲のときだけ要る)。
 * 合わなければ rangeMismatch。
 */
export function checkRange(range: BimRange, ctx: { readonly crop: CropBox | null; readonly floors: readonly FloorView[] | null }): Result<CheckedRange> {
  const box = range.box;
  const origin: Vec3Tuple = [box.center[0], box.center[1], box.center[2]];
  if (range.kind === 'crop') {
    if (ctx.crop === null || !sameCropBox(ctx.crop, box)) return mismatch();
    return ok({ box, origin, record: { kind: 'crop', box } });
  }
  const floors = ctx.floors ?? [];
  const expect = floorZRange(floors, range.floorIndex);
  if (expect === null) return mismatch();
  const zMin = box.center[2] - box.size[2] / 2;
  const zMax = box.center[2] + box.size[2] / 2;
  if (Math.abs(zMin - expect.zMin) > FLOOR_EPS + 1e-9) return mismatch();
  if (expect.zMax !== null && Math.abs(zMax - expect.zMax) > FLOOR_EPS + 1e-9) return mismatch();
  const f = floors[range.floorIndex]!;
  return ok({ box, origin, record: { kind: 'floor', building: f.building ?? '', name: f.name, floor: range.floorIndex, zMin, zMax } });
}
