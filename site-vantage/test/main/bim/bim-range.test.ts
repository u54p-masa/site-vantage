// bim-range.ts(詳細設計 §18.4.1、機能設計 §17.4.1)。範囲と階の列を直接渡す。
import { describe, expect, it } from 'vitest';
import { checkRange } from '../../../src/main/bim/bim-range.ts';
import type { BimRange } from '../../../src/shared/bim-api.ts';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';

const SAVED: CropBox = { center: [1000.25, 2000.5, 50], size: [4, 3, 3], yaw: 0.3 };
const floor = (name: string, z: number, top: number | null): FloorView => ({ name, building: 'A', floor: z, top, id: name, region: null });
const FLOORS = [floor('1F', 0, 3.0), floor('2F', 3.5, null), floor('3F', 7.0, null)];
/** z の範囲 [lo, hi] と任意の水平の範囲の階の箱。 */
const floorRange = (index: number, lo: number, hi: number, xy: readonly [number, number, number, number] = [5, 6, 30, 20]): BimRange => ({
  kind: 'floor',
  floorIndex: index,
  box: { center: [xy[0], xy[1], (lo + hi) / 2], size: [xy[2], xy[3], hi - lo], yaw: 0 },
});
const reason = (r: ReturnType<typeof checkRange>): unknown => (r.ok ? 'ok' : r.error.reason);

describe('UT-2231 クロップの範囲は保存の行と各値の差 1e-9 以内で一致するときだけ受け、原点は箱の中心', () => {
  const shifted = (dx: number, dyaw = 0): CropBox => ({ ...SAVED, center: [SAVED.center[0] + dx, SAVED.center[1], SAVED.center[2]], yaw: SAVED.yaw + dyaw });
  it('a. 同じ・b. 1e-9 のずれは受け、原点が受けた箱の中心(倍精度)', () => {
    for (const box of [SAVED, shifted(1e-9)]) {
      const r = checkRange({ kind: 'crop', box }, { crop: SAVED, floors: null });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value.origin).toEqual(box.center);
    }
  });
  it('c. 中心の 1.1e-9・d. yaw の 1.1e-9 のずれ・e. 保存の行が無いは rangeMismatch', () => {
    expect(reason(checkRange({ kind: 'crop', box: shifted(1.1e-9) }, { crop: SAVED, floors: null }))).toBe('rangeMismatch');
    expect(reason(checkRange({ kind: 'crop', box: shifted(0, 1.1e-9) }, { crop: SAVED, floors: null }))).toBe('rangeMismatch');
    expect(reason(checkRange({ kind: 'crop', box: SAVED }, { crop: null, floors: null }))).toBe('rangeMismatch');
  });
});

describe('UT-2232 階の範囲の z は床 − 0.05 から上端か次の床 + 0.05 で、1 mm 以内の一致を受ける', () => {
  const ctx = { crop: null, floors: FLOORS };
  it('a. 1F の z [−0.05, 3.05]・b. 下端の 0.001 のずれ・c. 2F の [3.45, 7.05]・d. 3F の上側 12.34 は受ける', () => {
    expect(reason(checkRange(floorRange(0, -0.05, 3.05), ctx))).toBe('ok');
    expect(reason(checkRange(floorRange(0, -0.05 + 0.001, 3.05), ctx))).toBe('ok');
    expect(reason(checkRange(floorRange(1, 3.45, 7.05), ctx))).toBe('ok');
    const d = checkRange(floorRange(2, 6.95, 12.34), ctx);
    expect(d.ok).toBe(true);
    if (d.ok && d.value.record.kind === 'floor') expect(d.value.record.zMax).toBeCloseTo(12.34, 12);
  });
  it('f. 水平の範囲は受けた値のまま', () => {
    const r = checkRange(floorRange(0, -0.05, 3.05, [123.4, -56.7, 77, 33]), ctx);
    expect(r.ok && r.value.box.center[0] === 123.4 && r.value.box.size[0] === 77 && r.value.origin[1] === -56.7).toBe(true);
  });
  it('b. 下端の 0.0011 のずれ・e. floorIndex 3 は rangeMismatch', () => {
    expect(reason(checkRange(floorRange(0, -0.05 + 0.0011, 3.05), ctx))).toBe('rangeMismatch');
    expect(reason(checkRange(floorRange(3, -0.05, 3.05), ctx))).toBe('rangeMismatch');
  });
});

describe('UT-W1212 bim-range の種類の分岐(crop・floor・上端の有無・次の階の有無)', () => {
  it('a. 階の列が空のサイトで floor は rangeMismatch', () => {
    expect(reason(checkRange(floorRange(0, -0.05, 3.05), { crop: null, floors: [] }))).toBe('rangeMismatch');
    expect(reason(checkRange(floorRange(0, -0.05, 3.05), { crop: null, floors: null }))).toBe('rangeMismatch');
  });
  it('b. 上端ありの最上階は上端 + 0.05 で照合する', () => {
    const floors = [floor('1F', 0, null), floor('2F', 3.5, 6.5)];
    expect(reason(checkRange(floorRange(1, 3.45, 6.55), { crop: null, floors }))).toBe('ok');
    expect(reason(checkRange(floorRange(1, 3.45, 6.6), { crop: null, floors }))).toBe('rangeMismatch');
  });
  it('c. 上端なしで次の階がある階は次の床 + 0.05 で照合する', () => {
    const floors = [floor('1F', 0, null), floor('2F', 3.5, null)];
    expect(reason(checkRange(floorRange(0, -0.05, 3.55), { crop: null, floors }))).toBe('ok');
    expect(reason(checkRange(floorRange(0, -0.05, 3.6), { crop: null, floors }))).toBe('rangeMismatch');
  });
});
