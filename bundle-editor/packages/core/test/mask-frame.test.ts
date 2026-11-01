// ボリュームの局所座標の写像(詳細設計 §4.55・機能設計 §3.10。単体試験仕様 test-unit/core-vertical-volume.yml の UT-1160〜UT-1163)。
// 期待は frame.ts を通さず、機能設計 §3.10 の式を試験の中で書いた値で持つ。境界の値は 2 進で割り切れるものを選び === で比べる。
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { dirToLocal, frameOf, fromLocal, toLocal, volumeCorners, volumeOrientation, type VerticalFrame, type VolumeFrame } from '../src/mask/frame.ts';
import type { Volume } from '../src/project/schema.ts';
import type { Vec3 } from '../src/bundle/transform.ts';
import { H1, V1, V1_CROSSED, withoutOrientation } from './synth/vertical.ts';

const vertical = (headingDeg: number, origin: readonly [number, number] = [2, 1]): Volume => ({ ...V1, plane: { origin, headingDeg } });
const frame = (headingDeg: number): VerticalFrame => frameOf(vertical(headingDeg)) as VerticalFrame;

/** 成分ごとに === で比べる(−0 と 0 は等しいとみなす)。 */
const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const near = (a: readonly number[], b: readonly number[], eps = 1e-12): boolean => a.length === b.length && a.every((x, i) => Math.abs(x - (b[i] as number)) <= eps);
const key = (p: Vec3): string => p.map((x) => (x === 0 ? 0 : x)).join(',');

describe('UT-1160 toLocal・fromLocal は 0°・90°・180°・−90°・270° で手で決めた値と === で一致し、30° は往復で戻り、水平は値を変えない', () => {
  const p: Vec3 = [3, 4, 5];
  it('UT-1160 1・2. 90° の倍数の向きの値と往復', () => {
    const cases: readonly (readonly [number, Vec3])[] = [
      [0, [1, 5, -3]],
      [90, [3, 5, 1]],
      [180, [-1, 5, 3]],
      [-90, [-3, 5, -1]],
      [270, [-3, 5, -1]],
    ];
    for (const [h, expected] of cases) {
      const local = toLocal(frame(h), p);
      expect(same(local, expected), `${h}: ${local.join(',')}`).toBe(true);
      expect(same(fromLocal(frame(h), local), p), `${h}`).toBe(true);
    }
  });

  it('UT-1160 3. 30° は式の値と差 1e-12 以内、往復で元へ戻る', () => {
    const s3 = Math.sqrt(3);
    const local = toLocal(frame(30), p);
    expect(near(local, [s3 / 2 + 1.5, 5, 0.5 - (3 * s3) / 2])).toBe(true);
    expect(near(fromLocal(frame(30), local), p)).toBe(true);
  });

  it('UT-1160 4. 水平は値を変えない', () => {
    expect(toLocal(null, p)).toEqual([3, 4, 5]);
    expect(fromLocal(null, p)).toEqual([3, 4, 5]);
  });
});

describe('UT-1161 dirToLocal は回転だけで面の点を足さず、長さを保つ', () => {
  it('UT-1161 1. 90° の軸の向き', () => {
    expect(same(dirToLocal(frame(90), [1, 0, 0]), [0, 0, 1])).toBe(true);
    expect(same(dirToLocal(frame(90), [0, 1, 0]), [1, 0, 0])).toBe(true);
    expect(same(dirToLocal(frame(90), [0, 0, 1]), [0, 1, 0])).toBe(true);
  });

  it('UT-1161 2. 30° の向きは 2 点の局所座標の差と等しく、長さは √14', () => {
    const f = frame(30);
    const d = dirToLocal(f, [1, 2, 3]);
    const a = toLocal(f, [3, 3, 3]);
    const b = toLocal(f, [2, 1, 0]);
    expect(near(d, [a[0] - b[0], a[1] - b[1], a[2] - b[2]])).toBe(true);
    expect(Math.abs(Math.hypot(...d) - Math.sqrt(14))).toBeLessThanOrEqual(1e-12);
  });

  it('UT-1161 3. 水平は値を変えない', () => {
    expect(dirToLocal(null, [1, 2, 3])).toEqual([1, 2, 3]);
  });
});

describe('UT-1162 frameOf は水平を null にし、垂直は 90° の倍数で余弦・正弦を 0・±1 ちょうどにし、面の無い垂直は INTERNAL', () => {
  const bare = withoutOrientation(V1);
  const horizontalWithPlane: Volume = { ...bare, orientation: 'horizontal', plane: { origin: [2, 1], headingDeg: 90 } };

  it('UT-1162 1. 向きを省いたもの・horizontal は null', () => {
    expect(frameOf(bare)).toBeNull();
    expect(frameOf(horizontalWithPlane)).toBeNull();
  });

  it('UT-1162 2. 垂直の frame のキーと (cos, sin)', () => {
    const quarter: readonly (readonly [number, number, number])[] = [
      [90, 0, 1],
      [180, -1, 0],
      [-90, 0, -1],
      [450, 0, 1],
    ];
    for (const [h, cos, sin] of quarter) {
      const f = frame(h);
      expect(Object.keys(f).sort()).toEqual(['cos', 'origin', 'sin']);
      expect(f.origin).toEqual([2, 1]);
      expect(f.cos === cos && f.sin === sin, `${h}: ${f.cos}, ${f.sin}`).toBe(true);
    }
    const f30 = frame(30);
    expect(f30.cos).toBe(Math.cos((30 * Math.PI) / 180));
    expect(f30.sin).toBe(Math.sin((30 * Math.PI) / 180));
  });

  it('UT-1162 3. 面の無い垂直は INTERNAL', () => {
    const noPlane = { ...bare, orientation: 'vertical' } as Volume;
    expect(() => frameOf(noPlane)).toThrow(BundleEditorError);
    try {
      frameOf(noPlane);
    } catch (e) {
      expect((e as BundleEditorError).code).toBe('INTERNAL');
    }
  });

  it('UT-1162 4・5. volumeOrientation と、frame の構造化複製', () => {
    expect([volumeOrientation(bare), volumeOrientation(horizontalWithPlane), volumeOrientation(V1)]).toEqual(['horizontal', 'horizontal', 'vertical']);
    expect(structuredClone(frame(90))).toEqual(frame(90));
  });
});

describe('UT-1163 volumeCorners は柱の頂点をサイト座標の 8 点にし、自己交差する形でも投げない', () => {
  const box = new Set(['1.75,0,1', '1.75,2,1', '1.75,2,2', '1.75,0,2', '2.125,0,1', '2.125,2,1', '2.125,2,2', '2.125,0,2']);

  it('UT-1163 1・2. V1 と H1 の頂点の集合は同じ 8 点', () => {
    const a = volumeCorners(V1);
    expect(a).toHaveLength(8);
    expect(new Set(a.map(key))).toEqual(box);
    const b = volumeCorners(H1);
    expect(b).toHaveLength(8);
    expect(new Set(b.map(key))).toEqual(box);
  });

  it('UT-1163 3. 自己交差する形でも投げずに 8 点を返す', () => {
    const c = volumeCorners(V1_CROSSED);
    expect(c).toHaveLength(8);
    expect(new Set(c.map((p) => p[0]))).toEqual(new Set([1.75, 2.125]));
  });
});
