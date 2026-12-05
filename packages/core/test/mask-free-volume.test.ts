// 自由のボリュームの写像・判定・検査(詳細設計 §2.31・§4.71・機能設計 §3.10。単体試験仕様 test-unit/core-free-volume.yml の UT-1800〜UT-1808)。
// 期待は frame.ts を通さず、機能設計 §3.10 の式を試験の中で書いた値で持つ。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { dirToLocal, frameOf, fromLocal, toLocal, volumeCorners, volumeOrientation } from '../src/mask/frame.ts';
import { pointInPrism, rayEntry } from '../src/mask/geometry.ts';
import { normalizeVolume } from '../src/mask/normalize.ts';
import { validateProject, type Volume } from '../src/project/schema.ts';
import type { Vec3 } from '../src/bundle/transform.ts';
import { H1, V1 } from './synth/vertical.ts';

const near = (a: readonly number[], b: readonly number[], eps = 1e-12): void => {
  expect(a.length).toBe(b.length);
  a.forEach((x, i) => expect(Math.abs(x - (b[i] as number)), `${a.join(',')} ≠ ${b.join(',')}`).toBeLessThanOrEqual(eps));
};

/** 法線 (0, −0.6, 0.8)・u = X 軸・v = (0, 0.8, 0.6)・面の点 (1, 2, 3)。局所座標 u ∈ [−1, 1]・v ∈ [−0.5, 0.5]・w ∈ [−0.1, 0.1]。 */
const PLANE = { origin: [1, 2, 3], u: [1, 0, 0], w: [0, -0.6, 0.8] } as const;
const F1: Volume = { ...V1, id: 'F1', name: 'F1', orientation: 'free', plane: PLANE, shape: { type: 'rect', center: [0, 0], width: 2, depth: 1, rotationDeg: 0 }, zBottom: -0.1, zTop: 0.1 };
/** 局所座標 → サイト座標(試験の中で書いた式)。 */
const site = (u: number, v: number, w: number): Vec3 => [1 + u, 2 + 0.8 * v - 0.6 * w, 3 + 0.6 * v + 0.8 * w];

describe('UT-1800 frameOf は自由で面の軸と v = w × u を返し、volumeOrientation は 3 つの向きを返す', () => {
  it('UT-1800 1〜3', () => {
    const f = frameOf(F1);
    if (f === null || f.u === undefined) throw new Error('free frame');
    expect([f.origin, f.u, f.w]).toEqual([PLANE.origin, PLANE.u, PLANE.w]);
    near(f.v, [0, 0.8, 0.6]);
    expect([volumeOrientation(F1), volumeOrientation(V1), volumeOrientation(H1), volumeOrientation({})]).toEqual(['free', 'vertical', 'horizontal', 'horizontal']);
    for (const plane of [undefined, V1.plane]) {
      const { plane: _, ...rest } = F1;
      expect(() => frameOf(plane === undefined ? rest : { ...rest, plane })).toThrow(BundleEditorError);
    }
  });
});

describe('UT-1801 toLocal・fromLocal は往復で戻り、式の値と一致し、dirToLocal は長さを保つ', () => {
  it('UT-1801 1〜3', () => {
    const f = frameOf(F1);
    near(toLocal(f, site(0.5, 0.25, 0.05)), [0.5, 0.25, 0.05]);
    near(fromLocal(f, [0.5, 0.25, 0.05]), site(0.5, 0.25, 0.05));
    const p: Vec3 = [-3, 7, 11];
    near(fromLocal(f, toLocal(f, p)), p);
    const d = dirToLocal(f, [3, 4, 12]);
    near(d, [3, 4 * 0.8 + 12 * 0.6, 4 * -0.6 + 12 * 0.8]);
    expect(Math.abs(Math.hypot(...d) - 13)).toBeLessThan(1e-12);
  });
});

describe('UT-1802 垂直の面の自由の軸は垂直の写像と同じ局所座標を返す', () => {
  it('UT-1802 1', () => {
    // 向き 90° の V1 は面の点 (2, 1)。e_u = (0, 1, 0)・e_w = (1, 0, 0)・e_v = (0, 0, 1)。
    const free = frameOf({ ...F1, plane: { origin: [2, 1, 0], u: [0, 1, 0], w: [1, 0, 0] } });
    const vertical = frameOf(V1);
    for (const p of [[3, 4, 5], [2, 1, 1], [-1, 0.5, 2.25]] as Vec3[]) near(toLocal(free, p), toLocal(vertical, p));
  });
});

describe('UT-1803 pointInPrism は傾いた面の既知の点の内外を局所座標で判定する', () => {
  const planned = normalizeVolume(F1);
  it('UT-1803 1. 中', () => {
    for (const p of [site(0, 0, 0), site(0.5, 0.25, 0.05), site(-0.9, 0.4, -0.09)]) expect(pointInPrism(planned, p)).toBe(true);
  });
  it('UT-1803 2. 外(u・v・w のそれぞれ。外接箱の中の点を含む)', () => {
    for (const p of [site(1.1, 0, 0), site(0, 0.6, 0), site(0, 0, 0.2), site(0, 0, -0.2)]) expect(pointInPrism(planned, p)).toBe(false);
    const inBox = site(0.9, 0.4, 0.15);
    const { min, max } = planned.box;
    expect(inBox.every((x, i) => x >= (min[i] as number) && x <= (max[i] as number))).toBe(true);
    expect(pointInPrism(planned, inBox)).toBe(false);
  });
});

describe('UT-1804 rayEntry は傾いた面の柱へ入る距離を局所座標で求める', () => {
  const planned = normalizeVolume(F1);
  it('UT-1804 1〜3', () => {
    const t = rayEntry(planned, site(0, 0, 1), [0, 0.6, -0.8]);
    expect(Math.abs((t as number) - 0.9)).toBeLessThan(1e-12);
    expect(rayEntry(planned, site(5, 0, 1), [0, 0.6, -0.8])).toBeNull();
    expect(rayEntry(planned, site(0, 0, 0), [0, 0.6, -0.8])).toBe(0);
  });
});

describe('UT-1805 水平と垂直の写像と判定の値は変わらない', () => {
  it('UT-1805 1〜3', () => {
    expect(frameOf(H1)).toBeNull();
    expect(frameOf(V1)).toEqual({ origin: [2, 1], cos: 0, sin: 1 });
    expect(toLocal(frameOf(V1), [3, 4, 5])).toEqual([3, 5, 1]);
    const planned = normalizeVolume(V1);
    // 境界ちょうどは中(V1 は u ∈ [−1, 1]・v ∈ [1, 2]・w ∈ [−0.25, 0.125])。
    expect([pointInPrism(planned, [2.125, 2, 2]), pointInPrism(planned, [1.75, 0, 1]), pointInPrism(planned, [2.125 + 2 ** -20, 1, 1.5])]).toEqual([true, true, false]);
    expect(rayEntry(planned, [5, 1, 1.5], [-1, 0, 0])).toBe(2.875);
  });
});

describe('UT-1806 normalizeVolume は自由の柱のサイト座標の外接箱と局所座標の外接箱を持ち、写像は構造化複製で渡せる', () => {
  it('UT-1806 1〜3', () => {
    const planned = normalizeVolume(F1);
    expect(planned.orientation).toBe('free');
    expect([planned.bounds?.min, planned.bounds?.max]).toEqual([[-1, -0.5, -0.1], [1, 0.5, 0.1]]);
    near(planned.box.min, [0, 2 - 0.4 - 0.06, 3 - 0.3 - 0.08]);
    near(planned.box.max, [2, 2 + 0.4 + 0.06, 3 + 0.3 + 0.08]);
    expect(volumeCorners(F1)).toHaveLength(8);
    const clone = { ...planned, frame: structuredClone(planned.frame) };
    expect(clone.frame).toEqual(planned.frame);
    for (const p of [site(0, 0, 0), site(0, 0, 0.2)]) expect(pointInPrism(clone, p)).toBe(pointInPrism(planned, p));
  });
});

const project = (volume: unknown): unknown => ({ version: 3, source: { fileName: 's.bundle', size: 1, serial: '1' }, volumes: [volume], masks2d: [], export: {} });
const issuesOf = (volume: unknown): readonly { path: string; kind: string }[] => {
  try {
    validateProject(project(volume));
  } catch (e) {
    return (e as BundleEditorError).params['issues'] as { path: string; kind: string }[];
  }
  return [];
};

describe('UT-1807 スキーマは自由の面を受け付け、水平・垂直の形は従来どおり受け付ける', () => {
  it('UT-1807 1〜3', () => {
    for (const v of [F1, V1, H1, { ...H1, plane: { origin: [0, 0], headingDeg: 1 } }, { ...F1, plane: { ...PLANE, u: [1 + 1e-7, 0, 0] } }]) expect(issuesOf(v)).toEqual([]);
    expect(validateProject(project(F1))).toEqual(project(F1));
  });
});

describe('UT-1808 スキーマは形の違う面を path と kind つきで拒む', () => {
  const P = 'volumes.0.plane';
  const cases: readonly (readonly [string, unknown, readonly { path: string; kind: string }[]])[] = [
    ['面が無い', { ...F1, plane: undefined }, [{ path: P, kind: 'required' }]],
    ['自由に垂直の面', { ...F1, plane: V1.plane }, [{ path: P, kind: 'required' }]],
    ['垂直に自由の面', { ...V1, plane: PLANE }, [{ path: P, kind: 'required' }]],
    ['origin が 2 要素', { ...F1, plane: { ...PLANE, origin: [1, 2] } }, [{ path: `${P}.origin`, kind: 'too_small' }]],
    ['u が無い', { ...F1, plane: { origin: PLANE.origin, w: PLANE.w } }, [{ path: `${P}.u`, kind: 'invalid_type' }]],
    ['u が単位でない', { ...F1, plane: { ...PLANE, u: [2, 0, 0] } }, [{ path: `${P}.u`, kind: 'unit' }]],
    ['w が単位でない', { ...F1, plane: { ...PLANE, w: [0, -1.2, 1.6] } }, [{ path: `${P}.w`, kind: 'unit' }]],
    ['直交しない', { ...F1, plane: { ...PLANE, u: [0.6, 0.8, 0] } }, [{ path: `${P}.w`, kind: 'orthogonal' }]],
    ['headingDeg が無い垂直の形', { ...V1, plane: { origin: [0, 0] } }, [{ path: `${P}.headingDeg`, kind: 'invalid_type' }]],
    ['知らない向き', { ...F1, orientation: 'tilted' }, [{ path: 'volumes.0.orientation', kind: 'invalid_value' }]],
  ];
  for (const [name, volume, expected] of cases) {
    it(`UT-1808 ${name}`, () => {
      expect(issuesOf(volume)).toEqual(expected);
    });
  }
});

describe('UT-1809 CLI の書き出しの表は向き「自由」を出す', () => {
  it('UT-1809 1', () => {
    const src = readFileSync(join(process.cwd(), 'packages/cli/src/commands/export.ts'), 'utf8');
    expect(src).toContain("v.orientation === 'free' ? t('export.orientationFree')");
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/cli/src/i18n/ja.json'), 'utf8')) as { export: Record<string, string> };
    expect(dict.export['orientationFree']).toBe('自由');
  });
});
