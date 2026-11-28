// ドールハウスの裏側の判定(詳細設計 §12.12.2、機能設計 §11.3)。シェーダと同じ式の純関数と、描いているノードの裏側の点の数え方。
import { describe, expect, it } from 'vitest';
import { DOLLHOUSE_BACKFACE_DOT, countBackfacing, isBackfacing, type CullNode } from '../../../src/renderer/view/dollhouse-cull.ts';

describe('UT-1065 裏側の判定は法線とカメラから点への向きの内積が閾値を超える点で、法線の無い点は裏側にしない', () => {
  const p = [0, 0, 0] as const;
  const n = [0, 1, 0] as const;
  // 内積 c の位置: カメラから点への向き (sqrt(1 − c²), c, 0) の逆に 5 m。
  const eyeAt = (c: number): [number, number, number] => [-5 * Math.sqrt(1 - c * c), -5 * c, 0];
  it('a〜e', () => {
    expect(DOLLHOUSE_BACKFACE_DOT).toBe(0.1);
    expect(isBackfacing(n, p, [0, -5, 0])).toBe(true);
    expect(isBackfacing([0, 127, 0], p, [0, -5, 0])).toBe(true);
    expect(isBackfacing(n, p, [0, 5, 0])).toBe(false);
    expect(isBackfacing(n, p, eyeAt(0.09))).toBe(false);
    expect(isBackfacing(n, p, eyeAt(0.11))).toBe(true);
    expect(isBackfacing([0, 0, 0], p, [0, -5, 0])).toBe(false);
  });
});

/** z 軸まわり 90° 回して (100, 200, 0) 動かす列優先の 16 項目。 */
const ROT: number[] = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 100, 200, 0, 1];
const node = (normals: Int8Array | null): CullNode => ({
  transform: ROT,
  min: [0, 0, 0],
  box: { min: [0, 0, 0], max: [1, 1, 1] },
  count: 3,
  positions: new Float32Array([0, 0, 0, 0, 0.5, 0, 0, 0, 0.5]),
  colors: new Uint8Array(9),
  normals,
});

describe('UT-1066 描いているノードの裏側の点を、サイトへの変換で移した位置と回した法線で数える', () => {
  // 法線 +x は回すとサイトの +y を向く。点はサイトの (100, 200, 0) あたり。
  const withX = new Int8Array([127, 0, 0, 127, 0, 0, 0, 0, 0]);
  it('a. 外側(−y の側)から b. 内側から c. 法線の無いノード', () => {
    expect(countBackfacing([node(withX)], [100, 190, 0])).toEqual({ withNormals: 2, backfacing: 2 });
    expect(countBackfacing([node(withX)], [100, 210, 0])).toEqual({ withNormals: 2, backfacing: 0 });
    expect(countBackfacing([node(null)], [100, 190, 0])).toEqual({ withNormals: 0, backfacing: 0 });
  });
});

describe('UT-W609 dollhouse-cull.ts の分岐', () => {
  it('カメラが点と同じ位置・長さ 0.5 未満の法線・閾値を渡す', () => {
    expect(isBackfacing([0, 1, 0], [1, 2, 3], [1, 2, 3])).toBe(false);
    expect(countBackfacing([node(new Int8Array([60, 0, 0, 0, 0, 0, 0, 0, 0]))], [100, 190, 0])).toEqual({ withNormals: 0, backfacing: 0 });
    expect(isBackfacing([0, 1, 0], [0, 0, 0], [0, -5, 0], 1)).toBe(false);
    expect(isBackfacing([0, 1, 0], [0, 0, 0], [0, -5, 0], Number.NaN)).toBe(false);
  });
});
