// クリックした面の法線の向きの分類(詳細設計 §65.8。単体試験仕様 test-unit/model-physics.yml)。
import { describe, expect, it } from 'vitest';
import { classifyFace } from '../../../src/renderer/physics/surface-normal.ts';

describe('UT-7021 面の向きは法線の z が 0.7 以上で上向き、−0.7 以下で下向き、他は横向きで xy を単位にした向き、null は上向き', () => {
  it('a・b. (0, 0, 1) と z 0.7 ちょうどは上向き', () => {
    expect(classifyFace([0, 0, 1])).toEqual({ kind: 'up' });
    expect(classifyFace([Math.sqrt(0.51), 0, 0.7])).toEqual({ kind: 'up' });
  });
  it('c. z 0.69(xy (0.72, 0))は横向き (1, 0)', () => {
    expect(classifyFace([0.72, 0, 0.69])).toEqual({ kind: 'side', dir: [1, 0] });
  });
  it('d・e. (0, 0, −1) と z −0.7 ちょうどは下向き', () => {
    expect(classifyFace([0, 0, -1])).toEqual({ kind: 'down' });
    expect(classifyFace([Math.sqrt(0.51), 0, -0.7])).toEqual({ kind: 'down' });
  });
  it('f. (−0.6, 0.8, 0) は横向き (−0.6, 0.8)', () => {
    const f = classifyFace([-0.6, 0.8, 0]);
    expect(f.kind).toBe('side');
    if (f.kind !== 'side') return;
    expect(f.dir[0]).toBeCloseTo(-0.6, 12);
    expect(f.dir[1]).toBeCloseTo(0.8, 12);
  });
  it('g. null は上向き', () => {
    expect(classifyFace(null)).toEqual({ kind: 'up' });
  });
});

describe('UT-7021 の分岐: xy の成分も z も無い法線', () => {
  it('(0, 0, 0) は上向き', () => {
    expect(classifyFace([0, 0, 0])).toEqual({ kind: 'up' });
  });
});
