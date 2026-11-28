// renderer/bim/bim-pack.ts の BimPacker(詳細設計 §18.5.3)。復号の出力の形の配列とラベルの列を直接渡す。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { BimPacker, type BimPackedChunk } from '../../../src/renderer/bim/bim-pack.ts';

type V3 = [number, number, number];
const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
/** z 軸の周りに 90° 回す行列(x → y、y → −x)。 */
const ROT90: AffineMatrix12 = [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

describe('UT-2290 切り取りは nodeMin と行列を倍精度で当て、原点を引き、−yaw で回して 3 軸の半分以内(境を含む)を残す', () => {
  const yaw = (30 * Math.PI) / 180;
  const locals: V3[] = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [1.0001, 0, 0], [0.5, 0.5, 0.5]];
  /** 範囲の局所の点を、行列 ROT90 のデータセット座標へ戻す(site = R90·q → q = R−90·site)。 */
  const datasetOf = (origin: V3, l: V3): V3 => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const site: V3 = [origin[0] + l[0] * c - l[1] * s, origin[1] + l[0] * s + l[1] * c, origin[2] + l[2]];
    return [site[1], -site[0], site[2]];
  };
  const run = (origin: V3): { kept: number; bytes: Uint8Array } => {
    const packer = new BimPacker(origin, { center: [0, 0, 0], size: [2, 2, 2], yaw }, { '7': ROT90 });
    let kept = 0;
    // 点ごとに nodeMin を点そのものにした 1 点のノードで送る(単精度の位置の丸めを境の判定に混ぜない)。
    for (const l of locals) kept += packer.add(7, datasetOf(origin, l), 1, new Float32Array([0, 0, 0]), null, []).kept;
    const done = packer.finish();
    return { kept, bytes: done.chunk!.bytes };
  };

  it('境の 4 点と (0.5, 0.5, 0.5) を残し、(1.0001, 0, 0) を捨てる。座標はサイト座標 − 原点の float32', () => {
    const near = run([0, 0, 0]);
    expect(near.kept).toBe(5);
    const pos = new Float32Array(near.bytes.buffer, 0, 15);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const expected = locals.filter((_, i) => i !== 4).flatMap((l) => [l[0] * c - l[1] * s, l[0] * s + l[1] * c, l[2]]);
    expect([...pos]).toEqual([...new Float32Array(expected)]);
  });

  it('近い座標と遠い座標で塊のバイト列が同じ', () => {
    const near = run([0, 0, 0]);
    const far = run([1e6, -1e6, 0]);
    expect(far.kept).toBe(5);
    expect([...far.bytes]).toEqual([...near.bytes]);
  });
});

describe('UT-2291 ラベルは元の番号を昇順の列で引き、優先の高いラベルの種類を付け、当たらなければ 0', () => {
  const labels = [
    { kind: 4, indices: new Uint32Array([1, 3]) },
    { kind: 1, indices: new Uint32Array([0, 1, 2]) },
  ];
  const kindsOf = (c: BimPackedChunk): number[] => [...c.bytes.subarray(c.count * 12)];

  it('a: indices が null なら並びの番号で引く', () => {
    const packer = new BimPacker([0, 0, 0], { center: [0, 0, 0], size: [10, 10, 10], yaw: 0 }, { '1': IDENTITY });
    packer.add(1, [0, 0, 0], 6, new Float32Array(18), null, labels);
    expect(kindsOf(packer.finish().chunk!)).toEqual([1, 4, 1, 4, 0, 0]);
  });

  it('b: indices の元の番号で引き、切り取りで捨てた点は詰めた列に無い', () => {
    const packer = new BimPacker([0, 0, 0], { center: [0, 0, 0], size: [10, 10, 10], yaw: 0 }, { '1': IDENTITY });
    const positions = new Float32Array(18);
    // 3 番目の点(元の番号 12)を範囲の外へ置く。
    positions[2 * 3] = 100;
    const r = packer.add(1, [0, 0, 0], 6, positions, new Uint32Array([10, 11, 12, 13, 0, 1]), labels);
    expect(r.kept).toBe(5);
    const chunk = packer.finish().chunk!;
    expect(chunk.count).toBe(5);
    expect(kindsOf(chunk)).toEqual([0, 0, 0, 1, 4]);
  });
});

describe('UT-2699 形 2 のラベルの番号は優先の順の列で番号の小さいほうを採り、当たらなければ 0。色は表示の色付けでない元の RGB', () => {
  it('UT-2699 番号 1 が [1, 2]、番号 3 が [0, 1] の 4 点は [3, 1, 1, 0]、色は渡した元の色', () => {
    const packer = new BimPacker([0, 0, 0], { center: [0, 0, 0], size: [10, 10, 10], yaw: 0 }, { '1': IDENTITY }, undefined, 2);
    // 優先の順(番号の小さいほうが先)。
    const labels = [
      { kind: 1, indices: new Uint32Array([1, 2]) },
      { kind: 3, indices: new Uint32Array([0, 1]) },
    ];
    const colors = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]);
    packer.add(1, [0, 0, 0], 4, new Float32Array(12), null, labels, colors);
    const c = packer.finish().chunk!;
    expect(c.bytes.byteLength).toBe(4 * 16);
    expect([...c.bytes.subarray(4 * 15)]).toEqual([3, 1, 1, 0]);
    expect([...c.bytes.subarray(4 * 12, 4 * 15)]).toEqual([...colors]);
  });
});
