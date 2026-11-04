// node-decode の純関数と worker の口(詳細設計 §5.6・§2.4)。Morton の期待値は本体を通さず、手で決めたビットの固定バイト列で作る。
import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { nodeBox } from '../../../src/shared/node-box.ts';
import { decodeNode, decodeOct16, handleWorkerRequest, pointBytes, type DecodedNode, type NodeDecodeInput } from '../../../src/renderer/view/node-decode.ts';
import { affineMatrix } from '../../../src/renderer/view/site-fit.ts';

/** 3 つの 16 ビットの値の morton(48 ビット)を 1 語にして書く(復号の逆。試験だけで使う)。 */
function writeWord(buf: Uint8Array, offset: number, a: number, b: number, c: number): void {
  let low = 0n;
  for (let i = 0n; i < 16n; i++) {
    low |= BigInt((a >>> Number(i)) & 1) << (3n * i);
    low |= BigInt((b >>> Number(i)) & 1) << (3n * i + 1n);
    low |= BigInt((c >>> Number(i)) & 1) << (3n * i + 2n);
  }
  new DataView(buf.buffer, buf.byteOffset, buf.byteLength).setBigUint64(offset, low, true);
}

function nodeBytes(points: readonly (readonly [number, number, number])[], colors: readonly (readonly [number, number, number])[], extraPerPoint = 0): Uint8Array {
  const n = points.length;
  const buf = new Uint8Array(n * (extraPerPoint + 16 + 8));
  // 順は intensity(読み飛ばす)→ position → rgb。
  const posAt = n * extraPerPoint;
  points.forEach(([x, y, z], i) => {
    writeWord(buf, posAt + i * 16, x >>> 16, y >>> 16, z >>> 16);
    writeWord(buf, posAt + i * 16 + 8, x & 0xffff, y & 0xffff, z & 0xffff);
  });
  colors.forEach(([r, g, b], i) => writeWord(buf, posAt + n * 16 + i * 8, r, g, b));
  return buf;
}

/** 位置の 4 語を固定のビットで作る 1 点(mc1 が +0、mc0 が +4、mc3 が +8、mc2 が +12。MM の読み順)。 */
function mcPoint(mc: { mc0?: number; mc1?: number; mc2?: number; mc3?: number }): Uint8Array {
  const buf = new Uint8Array(24);
  const v = new DataView(buf.buffer);
  v.setUint32(0, (mc.mc1 ?? 0) >>> 0, true);
  v.setUint32(4, (mc.mc0 ?? 0) >>> 0, true);
  v.setUint32(8, (mc.mc3 ?? 0) >>> 0, true);
  v.setUint32(12, (mc.mc2 ?? 0) >>> 0, true);
  return buf;
}

const ATTRS = [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }];
/** 実データ(kke)の属性。 */
const REAL_ATTRS = [{ name: 'position', size: 12 }, { name: 'rgb', size: 6 }, { name: 'normal_oct16', size: 2 }];

const input = (over: Partial<NodeDecodeInput>): NodeDecodeInput => ({
  points: 1,
  bytes: nodeBytes([[0, 0, 0]], [[0, 0, 0]]),
  mask: null,
  attributes: ATTRS,
  scale: [1, 1, 1],
  offset: [0, 0, 0],
  origin: [0, 0, 0],
  colorDivisor: 1,
  ...over,
});

const xyz = (mc: Parameters<typeof mcPoint>[0]): number[] => [...decodeNode(input({ bytes: mcPoint(mc) })).positions];

describe('node-decode', () => {
  it('UT-220 Morton の位置の語から x・y・z の下位のビットを読む', () => {
    expect(xyz({ mc3: 1 << 0 })).toEqual([1, 0, 0]);
    expect(xyz({ mc3: 1 << 1 })).toEqual([0, 1, 0]);
    expect(xyz({ mc3: 1 << 2 })).toEqual([0, 0, 1]);
    expect(xyz({ mc3: 1 << 24 })).toEqual([256, 0, 0]);
    expect(xyz({ mc3: 1 << 3 })).toEqual([2, 0, 0]);
  });

  it('UT-221 Morton の上位の語を読む', () => {
    expect(xyz({ mc1: 1 << 0 })).toEqual([65536, 0, 0]);
    expect(xyz({ mc1: 1 << 24 })).toEqual([16777216, 0, 0]);
  });

  it('UT-222 整数は符号なし 32 ビットで解釈する', () => {
    expect(xyz({ mc1: 1, mc0: 1 << 13 })).toEqual([Math.fround(2147549184), 0, 0]);
    // Float32 に丸める前の値を見る: origin を引いて桁を残す。
    const out = decodeNode(input({ bytes: mcPoint({ mc1: 1, mc0: 1 << 13 }), origin: [2147549184, 0, 0] }));
    expect([...out.positions]).toEqual([0, 0, 0]);
  });

  it('UT-223 位置は倍精度で計算して Float32 へ 1 回だけ丸める', () => {
    const i = 12345678;
    const out = decodeNode(input({ bytes: nodeBytes([[i, 0, 0]], [[0, 0, 0]]), scale: [0.001, 1, 1], offset: [10000000.5, 0, 0], origin: [10012345.0, 0, 0] }));
    expect(out.positions[0]).toBe(Math.fround(12345678 * 0.001 + 10000000.5 - 10012345.0));
    expect(Math.abs(out.positions[0]! - 1.178)).toBeLessThan(1e-3);
  });

  it('UT-224 色は min(255, floor(値 ÷ colorDivisor)) で、r・g・b が入れ替わらない', () => {
    const r = (value: number, colorDivisor: number): number[] => [...decodeNode(input({ bytes: nodeBytes([[0, 0, 0]], [[value, 2 * colorDivisor, 3 * colorDivisor]]), colorDivisor })).colors];
    expect(r(255, 1)).toEqual([255, 2, 3]);
    expect(r(256, 1)).toEqual([255, 2, 3]);
    expect(r(256, 256)).toEqual([1, 2, 3]);
    expect(r(255, 256)).toEqual([0, 2, 3]);
    expect(r(65535, 256)).toEqual([255, 2, 3]);
  });

  it('UT-224 f. 色を作らない指定では colors が長さ 0 で、points と positions が指定なしと同じ', () => {
    const bytes = nodeBytes([[1, 2, 3], [4, 5, 6], [7, 8, 9]], [[255, 0, 0], [256, 1, 2], [65535, 3, 4]]);
    for (const mask of [null, Uint8Array.of(0, 1, 0)]) {
      const withColors = decodeNode(input({ points: 3, bytes, mask, colorDivisor: 256 }));
      const without = decodeNode(input({ points: 3, bytes, mask, colorDivisor: 256, colors: false }));
      expect(without.colors).toHaveLength(0);
      expect(without.points).toBe(withColors.points);
      expect([...without.positions]).toEqual([...withColors.positions]);
    }
  });

  it('UT-226 マスクは 0 が可視で、それ以外は捨てる', () => {
    const bytes = nodeBytes([[1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]], [[1, 1, 1], [2, 2, 2], [3, 3, 3], [4, 4, 4]]);
    const a = decodeNode(input({ points: 4, bytes, mask: Uint8Array.of(0, 1, 0, 255) }));
    expect(a.points).toBe(2);
    expect([...a.positions]).toEqual([1, 0, 0, 3, 0, 0]);
    expect([...a.colors]).toEqual([1, 1, 1, 3, 3, 3]);
    const b = decodeNode(input({ points: 4, bytes, mask: Uint8Array.of(1, 1, 1, 1) }));
    expect(b.points).toBe(0);
    expect(b.positions.length).toBe(0);
    expect(b.colors.length).toBe(0);
    expect(decodeNode(input({ points: 4, bytes, mask: null })).points).toBe(4);
  });

  it('UT-227 点数 0 は空を返す', () => {
    const out = decodeNode(input({ points: 0, bytes: new Uint8Array(0) }));
    expect(out.points).toBe(0);
    expect(out.positions.length).toBe(0);
    expect(out.colors.length).toBe(0);
  });

  it('UT-229 バイト列の長さの契約と属性の読み飛ばし', () => {
    const attributes = [{ name: 'intensity', size: 2 }, { name: 'position', size: 12 }, { name: 'classification', size: 1 }, { name: 'rgb', size: 6 }];
    expect(pointBytes(attributes)).toBe(27);
    const buf = new Uint8Array(81).fill(0xff);
    // 位置は intensity 6 バイトの後、色は classification 3 バイトの後。
    const body = nodeBytes([[1, 2, 3], [4, 5, 6], [7, 8, 9]], [[10, 11, 12], [13, 14, 15], [16, 17, 18]]);
    buf.set(body.subarray(0, 48), 6);
    buf.set(body.subarray(48), 57);
    const a = decodeNode(input({ points: 3, bytes: buf, attributes }));
    expect([...a.positions]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect([...a.colors]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
    for (const n of [80, 82]) {
      const bad = input({ points: 3, bytes: new Uint8Array(n), attributes });
      expect(() => decodeNode(bad)).toThrow();
      expect(handleWorkerRequest({ id: 3, generation: 0, task: { type: 'decode', input: bad } }, 0)).toEqual({ response: { id: 3, ok: false }, transfer: [] });
    }
  });

  it('UT-266 座標変換の 7 段を通した結果が既知のサイト座標とカメラ基準の座標に一致する', () => {
    const scale = [0.001, 0.001, 0.001] as const;
    const offset = [1_000_000, 2_000_000, 50] as const;
    const root = { min: [1_000_000, 2_000_000, 50], max: [1_000_256, 2_000_256, 306] } as const;
    const box = nodeBox(root, 'r53');
    expect(box.min).toEqual([1_000_128, 2_000_064, 242]);
    // position の属性自身の scale と offset は当てない(実物の metadata にはある項目)。
    const withOwnScale = { name: 'position', size: 12, scale: [100, 100, 100], offset: [9, 9, 9] };
    const out = decodeNode(input({ bytes: nodeBytes([[130_000, 100_000, 200_000]], [[0, 0, 0]]), attributes: [withOwnScale, ATTRS[1]!], scale, offset, origin: box.min }));
    const S = affineMatrix([0, -1, 0, 5_000_000, 1, 0, 0, -3_000_000, 0, 0, 1, 10]);
    const T = new Matrix4().makeTranslation(box.min[0], box.min[1], box.min[2]);
    const site = new Vector3(out.positions[0], out.positions[1], out.positions[2]).applyMatrix4(new Matrix4().multiplyMatrices(S, T));
    // 手で解いた値: d = (1000130, 2000100, 250)、サイト = (−y + 5e6, x − 3e6, z + 10)。
    expect(site.distanceTo(new Vector3(2_999_900, -1_999_870, 260))).toBeLessThan(1e-3);
    const V = new Matrix4().makeTranslation(-2_999_890, 1_999_860, -255);
    expect(site.clone().applyMatrix4(V).distanceTo(new Vector3(10, -10, 5))).toBeLessThan(1e-3);
  });

  it('UT-W25 属性の位置の積み上げは position 16・rgb 8・他は size', () => {
    const body = nodeBytes([[1, 2, 3], [4, 5, 6]], [[7, 8, 9], [10, 11, 12]]);
    const positions = body.subarray(0, 32);
    const colors = body.subarray(32);
    // a. rgb・position の順。
    const a = new Uint8Array(48);
    a.set(colors, 0);
    a.set(positions, 16);
    const outA = decodeNode(input({ points: 2, bytes: a, attributes: [ATTRS[1]!, ATTRS[0]!] }));
    expect([...outA.positions]).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...outA.colors]).toEqual([7, 8, 9, 10, 11, 12]);
    // b. intensity・position・classification・rgb の順。
    const b = new Uint8Array(54).fill(0xff);
    b.set(positions, 4);
    b.set(colors, 38);
    const outB = decodeNode(input({ points: 2, bytes: b, attributes: [{ name: 'intensity', size: 2 }, ATTRS[0]!, { name: 'classification', size: 1 }, ATTRS[1]!] }));
    expect([...outB.positions]).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...outB.colors]).toEqual([7, 8, 9, 10, 11, 12]);
    // 実データ(kke)の並び: position・rgb・normal_oct16 で 1 点 26 バイト。
    expect(pointBytes(REAL_ATTRS)).toBe(26);
    const c = new Uint8Array(52).fill(0xff);
    c.set(body, 0);
    const outC = decodeNode(input({ points: 2, bytes: c, attributes: REAL_ATTRS }));
    expect([...outC.positions]).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...outC.colors]).toEqual([7, 8, 9, 10, 11, 12]);
  });

  it('UT-W60 Morton の上位を足す条件の両側', () => {
    expect(xyz({ mc0: 1 << 13 })).toEqual([0, 0, 0]);
    expect(xyz({ mc2: 1 << 1 })).toEqual([2048, 0, 0]);
    expect(xyz({ mc1: 1 })).toEqual([65536, 0, 0]);
  });

  it('UT-W61 複数の点の位置と色の並び(byteOffset の付いた view)', () => {
    const body = nodeBytes([[1, 2, 3], [4, 5, 6], [7, 8, 9]], [[10, 11, 12], [13, 14, 15], [16, 17, 18]]);
    const outer = new Uint8Array(body.length + 13).fill(0xff);
    outer.set(body, 5);
    const out = decodeNode(input({ points: 3, bytes: outer.subarray(5, 5 + body.length) }));
    expect([...out.positions]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect([...out.colors]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
  });

  it('UT-361 worker は処理を始めるときに世代を照合する', () => {
    // 古い世代には復号すれば例外になる入力を渡す(復号していれば stale が付かない)。
    expect(handleWorkerRequest({ id: 1, generation: 1, task: { type: 'decode', input: input({ points: 2 }) } }, 2)).toEqual({ response: { id: 1, ok: false, stale: true }, transfer: [] });
    const current = handleWorkerRequest({ id: 2, generation: 2, task: { type: 'decode', input: input({ bytes: nodeBytes([[1, 2, 3]], [[4, 5, 6]]) }) } }, 2);
    expect(current.response).toMatchObject({ id: 2, ok: true, value: { points: 1 } });
    expect(current.transfer.length).toBe(2);
  });

  it('Morton の整数に scale・offset を当て、ノードの角を引き、他の属性を読み飛ばす', () => {
    const bytes = nodeBytes([[1000, 2000, 3000]], [[10, 20, 30]], 2);
    const out = decodeNode(input({ bytes, attributes: [{ name: 'intensity', size: 2 }, ...ATTRS], scale: [0.5, 0.25, 0.125], offset: [100, 200, 300], origin: [600, 700, 675] }));
    expect([...out.positions]).toEqual([0, 0, 0]);
    expect([...out.colors]).toEqual([10, 20, 30]);
  });

  it('0x80000000 以上の整数が負にならない(3 軸)', () => {
    const out = decodeNode(input({ bytes: nodeBytes([[0x80000000, 0xffffffff, 1]], [[0, 0, 0]]), scale: [1, 1, 1], origin: [0x80000000, 0xffffffff, 0] }));
    expect([...out.positions]).toEqual([0, 0, 1]);
  });

  it('色は colorDivisor で割り 255 に挟む', () => {
    const out = decodeNode(input({ bytes: nodeBytes([[0, 0, 0]], [[65535, 256, 255]]), colorDivisor: 256 }));
    expect([...out.colors]).toEqual([255, 1, 0]);
    expect([...decodeNode(input({ bytes: nodeBytes([[0, 0, 0]], [[300, 255, 0]]) })).colors]).toEqual([255, 255, 0]);
  });

  it('長さ・属性の契約に合わなければ例外で、応答は失敗になる', () => {
    expect(() => decodeNode(input({ points: 2 }))).toThrow();
    expect(() => decodeNode(input({ mask: new Uint8Array(2) }))).toThrow();
    expect(() => decodeNode(input({ points: -1 }))).toThrow();
    expect(() => decodeNode(input({ attributes: [{ name: 'rgb', size: 6 }, { name: 'x', size: 16 }] }))).toThrow();
    expect(() => decodeNode(input({ attributes: [{ name: 'position', size: 12 }, { name: 'x', size: 8 }] }))).toThrow();
    expect(handleWorkerRequest({ id: 7, generation: 0, task: { type: 'decode', input: input({ points: 2 }) } }, 0).response).toEqual({ id: 7, ok: false });
  });

  it('pointBytes は position 16・rgb 8・他は size の和', () => {
    expect(pointBytes([...ATTRS, { name: 'intensity', size: 2 }])).toBe(26);
  });

  it('7 段を通した結果が、整数・scale・offset・S から直接求めたサイト座標に一致する(原点から遠くても)', () => {
    const scale = [0.001, 0.001, 0.001] as const;
    const offset = [1_000_000, 2_000_000, 50] as const;
    const root = { min: [1_000_000, 2_000_000, 50], max: [1_000_256, 2_000_256, 306] } as const;
    const box = nodeBox(root, 'r7');
    const ints = [200_000, 201_000, 130_000] as const;
    const out = decodeNode(input({ bytes: nodeBytes([ints], [[0, 0, 0]]), scale, offset, origin: box.min }));
    const S = affineMatrix([0, -1, 0, 5_000_000, 1, 0, 0, -3_000_000, 0, 0, 1, 10]);
    const T = new Matrix4().makeTranslation(box.min[0], box.min[1], box.min[2]);
    const got = new Vector3(out.positions[0], out.positions[1], out.positions[2]).applyMatrix4(new Matrix4().multiplyMatrices(S, T));
    const d = ints.map((v, i) => v * scale[i]! + offset[i]!);
    const want = new Vector3(d[0], d[1], d[2]).applyMatrix4(S);
    expect(got.distanceTo(want)).toBeLessThan(1e-4);
  });
});

// ---- 法線(詳細設計 §12.12.1、機能設計 §11.10.1) ----

/** 八面体の符号化(Potree の NORMAL_OCT16 の逆。試験だけで使う)。 */
function encodeOct16(n: readonly [number, number, number]): [number, number] {
  const l = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]);
  let x = n[0] / l;
  let y = n[1] / l;
  if (n[2] < 0) {
    const ox = x;
    x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1);
    y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1);
  }
  return [Math.round(((x + 1) / 2) * 255), Math.round(((y + 1) / 2) * 255)];
}

/** 位置・色・法線(oct16 か float × 3)の 3 列のノード。 */
function normalNode(normals: readonly (readonly number[])[], kind: 'oct' | 'float'): Uint8Array {
  const n = normals.length;
  const base = nodeBytes(normals.map((_, i) => [i, 0, 0] as const), normals.map(() => [0, 0, 0] as const));
  const per = kind === 'oct' ? 2 : 12;
  const buf = new Uint8Array(base.byteLength + n * per);
  buf.set(base);
  const v = new DataView(buf.buffer);
  normals.forEach((nm, i) => {
    if (kind === 'oct') buf.set(encodeOct16(nm as [number, number, number]), base.byteLength + i * 2);
    else for (let k = 0; k < 3; k++) v.setFloat32(base.byteLength + i * 12 + k * 4, nm[k]!, true);
  });
  return buf;
}

describe('UT-1061 八面体の 2 バイトを長さ 1 の法線へ戻す(本物の kke の値を含む)', () => {
  const close = (a: readonly number[], b: readonly number[], eps = 0.02): void => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThan(eps));
  it('a〜f', () => {
    close(decodeOct16(127, 128), [0, 0, 1]);
    close(decodeOct16(255, 255), [0, 0, -1], 1e-9);
    close(decodeOct16(0, 127), [-1, 0, 0]);
    close(decodeOct16(255, 127), [1, 0, 0]);
    expect(decodeOct16(118, 129)[2]).toBeGreaterThan(0.9);
    expect(decodeOct16(0, 254)[2]).toBeLessThan(-0.9);
    for (const [u, v] of [[127, 128], [255, 255], [0, 127], [255, 127], [118, 129], [0, 254], [0, 0], [255, 0], [10, 250]] as const) expect(Math.hypot(...decodeOct16(u, v))).toBeCloseTo(1, 9);
  });
});

/** Int8 の法線を ±1 で比べる(量子化の丸め)。 */
const nearInt8 = (a: ArrayLike<number>, b: readonly number[]): void => {
  expect(a.length).toBe(b.length);
  b.forEach((v, i) => expect(Math.abs(a[i]! - v)).toBeLessThanOrEqual(1));
};

describe('UT-1062 normals が真で normal_oct16 を持つノードは、法線をマスクの後の点の順に Int8 × 127 で返す', () => {
  const bytes = normalNode([[0, 0, 1], [0, 0, -1], [1, 0, 0]], 'oct');
  const base = { points: 3, bytes, attributes: REAL_ATTRS };
  it('a. マスク無し', () => {
    const out = decodeNode(input({ ...base, normals: true }));
    nearInt8(out.normals!, [0, 0, 127, 0, 0, -127, 127, 0, 0]);
    const plain = decodeNode(input({ ...base }));
    expect([...out.positions]).toEqual([...plain.positions]);
    expect([...out.colors]).toEqual([...plain.colors]);
  });
  it('b. 2 点目を隠すマスク', () => {
    nearInt8(decodeNode(input({ ...base, normals: true, mask: new Uint8Array([0, 1, 0]) })).normals!, [0, 0, 127, 127, 0, 0]);
  });
  it('c. normals を渡さない d. 属性が無い', () => {
    expect(decodeNode(input({ ...base })).normals).toBeNull();
    expect(decodeNode(input({ points: 3, bytes: nodeBytes([[0, 0, 0], [1, 0, 0], [2, 0, 0]], [[0, 0, 0], [0, 0, 0], [0, 0, 0]]), normals: true })).normals).toBeNull();
  });
});

describe('UT-1063 float × 3 の normal 属性も読み、長さ 0 と有限でない法線は (0, 0, 0) にする', () => {
  it('a〜c', () => {
    const out = decodeNode(input({ points: 3, bytes: normalNode([[0, 2, 0], [0, 0, 0], [Number.NaN, 0, 1]], 'float'), attributes: [...ATTRS, { name: 'normal', size: 12 }], normals: true }));
    expect([...out.normals!]).toEqual([0, 127, 0, 0, 0, 0, 0, 0, 0]);
  });
  it('d. 両方を持つと normal_oct16 を使う', () => {
    const oct = normalNode([[1, 0, 0]], 'oct');
    const bytes = new Uint8Array(oct.byteLength + 12);
    bytes.set(oct.subarray(0, 24));
    new DataView(bytes.buffer).setFloat32(24 + 8, 1, true); // float の法線は +z
    bytes.set(oct.subarray(24), 36);
    const out = decodeNode(input({ points: 1, bytes, attributes: [...ATTRS, { name: 'normal', size: 12 }, { name: 'NORMAL_OCT16', size: 2 }], normals: true }));
    nearInt8(out.normals!, [127, 0, 0]);
  });
});

describe('UT-1064 worker は法線の配列も転送し、表示のノードの復号だけが normals を求める', () => {
  const task = (normals: boolean) => ({ id: 1, generation: 0, task: { type: 'decode' as const, input: input({ points: 1, bytes: normalNode([[0, 0, 1]], 'oct'), attributes: REAL_ATTRS, normals }) } });
  it('a. normals 真 b. 偽', () => {
    const a = handleWorkerRequest(task(true), 0);
    expect(a.response.ok).toBe(true);
    const node = (a.response as { value: DecodedNode }).value;
    expect(a.transfer).toContain(node.normals!.buffer);
    const b = handleWorkerRequest(task(false), 0);
    expect(b.transfer).toHaveLength(2);
  });
});

describe('UT-W608 node-decode.ts の法線の分岐', () => {
  it('大文字の名前・u か v が 0 で z < 0・size の違う法線は読まない', () => {
    expect(decodeOct16(0, 0)[2]).toBeCloseTo(-1, 9);
    const [x, y, z] = decodeOct16(255, 0);
    expect(z).toBeLessThan(-0.99);
    expect(Math.abs(x) + Math.abs(y)).toBeLessThan(0.01);
    // size の違う normal(4 バイト)は法線として読まない。
    const bytes = new Uint8Array(24 + 4);
    expect(decodeNode(input({ points: 1, bytes: (bytes.set(nodeBytes([[0, 0, 0]], [[0, 0, 0]])), bytes), attributes: [...ATTRS, { name: 'normal', size: 4 }], normals: true })).normals).toBeNull();
  });
});
