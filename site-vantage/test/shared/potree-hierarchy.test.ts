// hierarchy.bin の塊の解析(詳細設計 §5.4)。
import { describe, expect, it } from 'vitest';
import { handleWorkerRequest } from '../../../src/renderer/view/node-decode.ts';
import { readHierarchyChunk } from '../../../src/renderer/view/potree-hierarchy.ts';

/** 22 バイトのレコード列。 */
function records(rows: readonly (readonly [number, number, number, number | bigint, number | bigint])[]): Uint8Array {
  const buf = new Uint8Array(rows.length * 22);
  const v = new DataView(buf.buffer);
  rows.forEach(([type, mask, points, offset, size], i) => {
    v.setUint8(i * 22, type);
    v.setUint8(i * 22 + 1, mask);
    v.setUint32(i * 22 + 2, points, true);
    v.setBigUint64(i * 22 + 6, BigInt(offset), true);
    v.setBigUint64(i * 22 + 14, BigInt(size), true);
  });
  return buf;
}

describe('potree-hierarchy', () => {
  it('UT-80 22 バイトのレコードから名前・点数・範囲を読む', () => {
    const c = readHierarchyChunk(records([[0, 0b00100001, 11, 100, 200], [1, 0, 22, 300, 400], [1, 0, 33, 500, 600]]), 'r', false);
    expect(c.nodes).toEqual([
      { name: 'r', points: 11, offset: 100, size: 200 },
      { name: 'r0', points: 22, offset: 300, size: 400 },
      { name: 'r5', points: 33, offset: 500, size: 600 },
    ]);
    expect(c.proxies).toEqual([]);
    for (const n of c.nodes) {
      expect(n).not.toHaveProperty('box');
      expect(n).not.toHaveProperty('boundingBox');
      expect(n).not.toHaveProperty('level');
    }
  });

  it('UT-81 PROXY のレコードは nodes に入れず proxies に分けて返す', () => {
    const c = readHierarchyChunk(records([[0, 0b10, 5, 0, 10], [2, 0, 999, 1000, 220]]), 'r', false);
    expect(c.nodes.map((n) => n.name)).toEqual(['r']);
    expect(c.proxies).toEqual([{ name: 'r1', offset: 1000, size: 220 }]);
    expect(c.proxies[0]).not.toHaveProperty('points');
  });

  it('UT-82 先頭の名前から子のマスクの全ビットを読む', () => {
    const leaves = Array.from({ length: 8 }, (_, i) => [1, 0, i + 1, i, 1] as const);
    const c = readHierarchyChunk(records([[0, 0xff, 9, 0, 1], ...leaves]), 'r3', false);
    expect(c.nodes.map((n) => n.name)).toEqual(['r3', 'r30', 'r31', 'r32', 'r33', 'r34', 'r35', 'r36', 'r37']);
  });

  it('UT-83 種別は下位 4 bit で読み、可視性の階層では上位 4 bit を可視性にする', () => {
    const bytes = records([[0x01, 0b111, 1, 0, 1], [0x11, 0, 2, 1, 1], [0x21, 0, 3, 2, 1], [0x12, 0, 4, 3, 1]]);
    const a = readHierarchyChunk(bytes, 'r', true);
    expect(a.nodes.map((n) => n.visibility)).toEqual([0, 1, 2]);
    expect(a.proxies.map((p) => p.name)).toEqual(['r2']);
    const b = readHierarchyChunk(bytes, 'r', false);
    for (const n of b.nodes) expect(n).not.toHaveProperty('visibility');
    expect(b.proxies.map((p) => p.name)).toEqual(['r2']);
  });

  it('UT-84 未知の可視性は既知の値に丸めない', () => {
    const c = readHierarchyChunk(records([[0x31, 0, 1, 0, 1]]), 'r', true);
    expect(c.nodes[0]!.visibility).toBe(3);
  });

  it('UT-85 offset と size が MAX_SAFE_INTEGER を超えるノードは木に残す', () => {
    const max = 2n ** 53n - 1n;
    const over = 2n ** 53n;
    const a = readHierarchyChunk(records([[1, 0, 1, max, 1]]), 'r', false);
    expect(a.nodes[0]).toMatchObject({ name: 'r', offset: Number.MAX_SAFE_INTEGER, size: 1 });
    const b = readHierarchyChunk(records([[1, 0, 1, over, 1]]), 'r', false);
    expect(b.nodes[0]).toMatchObject({ name: 'r', offset: null, size: 1 });
    const c = readHierarchyChunk(records([[1, 0, 1, 1, over]]), 'r', false);
    expect(c.nodes[0]).toMatchObject({ name: 'r', offset: 1, size: null });
  });

  it('UT-86 塊の長さが契約に合わなければ invalid', () => {
    const cases = [new Uint8Array(21), new Uint8Array(45), new Uint8Array(0), records([[0, 0b11, 1, 0, 1], [1, 0, 1, 1, 1]])];
    for (const bytes of cases) {
      expect(() => readHierarchyChunk(bytes, 'r', false)).toThrow();
      // worker の応答は失敗だけで、部分的な結果を持たない(サービスが invalid にする)。
      expect(handleWorkerRequest({ id: 9, generation: 0, task: { type: 'hierarchy', bytes, rootName: 'r', visibility: false } }, 0)).toEqual({ response: { id: 9, ok: false }, transfer: [] });
    }
  });

  it('幅優先で名前を付け、proxy を分けて返し点数に数えない', () => {
    const c = readHierarchyChunk(records([[0, 0b00000101, 10, 0, 100], [1, 0, 20, 100, 50], [2, 0, 30, 1000, 220]]), 'r', false);
    expect(c.nodes.map((n) => [n.name, n.points, n.offset, n.size])).toEqual([['r', 10, 0, 100], ['r0', 20, 100, 50]]);
    expect(c.proxies).toEqual([{ name: 'r2', offset: 1000, size: 220 }]);
  });

  it('可視性の階層は上位 4 bit を読む', () => {
    const c = readHierarchyChunk(records([[0x20, 0b1, 5, 0, 1], [0x11, 0, 5, 1, 1]]), 'r', true);
    expect(c.nodes.map((n) => n.visibility)).toEqual([2, 1]);
  });

  it('安全な範囲を超える offset は null で残す', () => {
    const c = readHierarchyChunk(records([[1, 0, 1, Number.MAX_SAFE_INTEGER + 2, 1]]), 'r', false);
    expect(c.nodes[0]!.offset).toBeNull();
  });

  it('worker の口が塊を解析する', () => {
    const { response } = handleWorkerRequest({ id: 1, generation: 0, task: { type: 'hierarchy', bytes: records([[1, 0, 1, 0, 1]]), rootName: 'r3', visibility: false } }, 0);
    expect(response).toMatchObject({ id: 1, ok: true, value: { nodes: [{ name: 'r3' }] } });
  });
});
