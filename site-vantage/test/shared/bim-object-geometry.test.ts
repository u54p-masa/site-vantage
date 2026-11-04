// オブジェクトの外接箱の幾何(詳細設計 §20.4.3・§20.5.2)。期待値は手計算。遠い座標は x・y に (1e6, −1e6) を足したもの。
import { describe, expect, it } from 'vitest';
import type { Vec3Tuple } from '../../src/shared/bim-api.ts';
import { type BimObjectBox, parseMarks } from '../../src/shared/bim-object-api.ts';
import { boxOverlapVolume, joinedLongestEdge, objectInRange, objectReadBox } from '../../src/shared/bim-object-geometry.ts';
import { parseCropBox } from '../../src/shared/crop.ts';

const FAR: Vec3Tuple = [1e6, -1e6, 0];
const box = (center: Vec3Tuple, size: Vec3Tuple, yaw = 0): BimObjectBox => ({ center, size, yaw });
const far = (b: BimObjectBox): BimObjectBox => ({ ...b, center: [b.center[0] + FAR[0], b.center[1] + FAR[1], b.center[2]] });

describe('UT-2618 boxOverlapVolume は水平の回した矩形の共通部分の面積 × 高さの重なり', () => {
  const unit = box([0, 0, 0], [1, 1, 1]);
  const cases: [string, BimObjectBox, BimObjectBox, number][] = [
    ['a 同じ箱', unit, box([0, 0, 0], [1, 1, 1]), 1],
    ['b x に 0.5 ずらした箱', unit, box([0.5, 0, 0], [1, 1, 1]), 0.5],
    ['c 45° 回した同じ中心の箱(八角形)', unit, box([0, 0, 0], [1, 1, 1], Math.PI / 4), 2 * (Math.SQRT2 - 1)],
    ['d 高さを 0.4 ずらした箱', unit, box([0, 0, 0.4], [1, 1, 1]), 0.6],
    ['e 面で接するだけの箱', unit, box([1, 0, 0], [1, 1, 1]), 0],
    ['f 離れた箱', unit, box([3, 0, 0], [1, 1, 1]), 0],
    ['g 大きい箱に入る小さい箱', box([0, 0, 0], [4, 3, 2]), box([0.5, -0.5, 0.2], [1, 0.5, 0.6], 0.3), 0.3],
  ];
  for (const [label, a, b, want] of cases) {
    it(`${label} は ${want}(順を替えても、遠い座標でも)`, () => {
      for (const [p, q] of [
        [a, b],
        [b, a],
        [far(a), far(b)],
        [far(b), far(a)],
      ] as const) expect(boxOverlapVolume(p, q)).toBeCloseTo(want, 9);
    });
  }
});

describe('UT-2619 objectInRange は box.center が回した範囲の箱の中(境を含む)', () => {
  const yaw = Math.PI / 4;
  const range = (shift: Vec3Tuple = [0, 0, 0]) => ({ center: [shift[0], shift[1], 1] as Vec3Tuple, size: [4, 2, 2] as Vec3Tuple, yaw });
  /** 範囲の局所の座標をサイトへ。 */
  const at = (lx: number, ly: number, z: number, shift: Vec3Tuple = [0, 0, 0]): BimObjectBox =>
    box([shift[0] + lx * Math.cos(yaw) - ly * Math.sin(yaw), shift[1] + lx * Math.sin(yaw) + ly * Math.cos(yaw), z], [10, 10, 10]);
  it('局所の 2.001 だけが外で、箱の大きさは判定に効かない。遠い座標でも同じ', () => {
    for (const shift of [[0, 0, 0], FAR] as Vec3Tuple[]) {
      expect(objectInRange({ box: at(1.999, 0, 1, shift) }, range(shift))).toBe(true);
      expect(objectInRange({ box: at(2, 0, 1, shift) }, range(shift))).toBe(true);
      expect(objectInRange({ box: at(2.001, 0, 1, shift) }, range(shift))).toBe(false);
      expect(objectInRange({ box: at(0, 1, 1, shift) }, range(shift))).toBe(true);
    }
  });
});

describe('UT-2620 objectReadBox は対象の外接箱を各辺 0.1 m 広げた箱の全部を囲むサイトの軸の直方体', () => {
  const a = box([1, 2, 0.5], [1, 0.6, 0.8]);
  const expectBox = (got: ReturnType<typeof objectReadBox>, center: Vec3Tuple, size: Vec3Tuple): void => {
    for (let i = 0; i < 3; i++) {
      expect(got.center[i]).toBeCloseTo(center[i]!, 9);
      expect(got.size[i]).toBeCloseTo(size[i]!, 9);
    }
    expect(got.yaw).toBe(0);
    // §10.2.1 の箱の形。
    expect(parseCropBox(got)).not.toBeNull();
  };
  it('a 中心 (1,2,0.5)・大きさ (1.2,0.8,1.0)・yaw 0', () => {
    expectBox(objectReadBox([{ box: a }]), [1, 2, 0.5], [1.2, 0.8, 1.0]);
  });
  it('b yaw π/4 の水平の大きさは (1.2 + 0.8)/√2 の正方形', () => {
    const s = (1.2 + 0.8) / Math.SQRT2;
    expectBox(objectReadBox([{ box: { ...a, yaw: Math.PI / 4 } }]), [1, 2, 0.5], [s, s, 1.0]);
  });
  it('c a と中心 (3,2,0.5) の同じ箱の 2 つは x が 0.4〜3.6', () => {
    expectBox(objectReadBox([{ box: a }, { box: box([3, 2, 0.5], [1, 0.6, 0.8]) }]), [2, 2, 0.5], [3.2, 0.8, 1.0]);
  });
  it('つなぐの大きさの判定は合わせた外接箱の最も長い辺', () => {
    expect(joinedLongestEdge([{ box: a }, { box: box([3, 2, 0.5], [1, 0.6, 0.8]) }])).toBeCloseTo(3, 9);
  });
});

describe('UT-W1403 parseMarks の長さの早期の判定と、boxOverlapVolume の早期の 0', () => {
  it('a 長さ 11 バイトの印のファイルは読めない', () => {
    expect(parseMarks(new Uint8Array(11))).toBeNull();
  });
  it('b n が 2^31 の見出しだけは配列を作らずに読めない', () => {
    const b = new Uint8Array(12);
    b.set([0x53, 0x56, 0x4d, 0x4b]);
    const dv = new DataView(b.buffer);
    dv.setUint32(4, 1, true);
    dv.setUint32(8, 2 ** 31, true);
    expect(parseMarks(b)).toBeNull();
  });
  it('c 高さが重ならない・d 水平の外接矩形が離れた・e 頂点 1 つだけで接する 45° の箱は 0', () => {
    expect(boxOverlapVolume(box([0, 0, 0], [1, 1, 1]), box([0, 0, 2], [1, 1, 1]))).toBe(0);
    expect(boxOverlapVolume(box([0, 0, 0], [1, 1, 1]), box([5, 5, 0], [1, 1, 1], 0.3))).toBe(0);
    // 45° の箱の頂点 (0.5, 0) が軸の箱の辺 x = 0.5 に 1 点で触れる。
    const h = Math.SQRT1_2;
    expect(boxOverlapVolume(box([0, 0, 0], [1, 1, 1]), box([0.5 + h, 0, 0], [1, 1, 1], Math.PI / 4))).toBeCloseTo(0, 12);
  });
});
