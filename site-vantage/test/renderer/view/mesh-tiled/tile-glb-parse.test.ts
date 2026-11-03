// renderer/view/mesh-tiled/tile-glb-parse.ts の GLB の解析(詳細設計 §19.5.4)。GLB は main の mesh-glb.ts が書いたもの(R の原点、Y が上)。
import { describe, expect, it } from 'vitest';
import { writeMeshGlbAt } from '../../../../src/main/mesh/mesh-glb.ts';
import { parseTileGlb, tileArraysBytes, tileArraysTransfer, vertexNormals } from '../../../../src/renderer/view/mesh-tiled/tile-glb-parse.ts';

// 頂点 0 を共有する、面積 1 の +Z の三角形と面積 3 の +X の三角形(R)。
const MESH = {
  vertices: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 3, 0, 0, 0, 2]),
  colors: Uint8Array.from([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150]),
  faces: Uint32Array.from([0, 1, 2, 0, 3, 4]),
};

/** GLB の JSON を書き換えて組み直す。 */
function rewrite(glb: Uint8Array, edit: (json: Record<string, unknown>) => void): Uint8Array {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))) as Record<string, unknown>;
  edit(json);
  const bin = glb.subarray(20 + jsonLen);
  let text = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (text.length % 4)) % 4;
  text = Uint8Array.from([...text, ...new Array<number>(pad).fill(0x20)]);
  const out = new Uint8Array(20 + text.length + bin.length);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, 0x46546c67, true);
  ov.setUint32(4, 2, true);
  ov.setUint32(8, out.length, true);
  ov.setUint32(12, text.length, true);
  ov.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  out.set(bin, 20 + text.length);
  return out;
}

describe('UT-2535 tile-glb-parse は mesh-glb.ts の形だけを配列に解き、面積の重みの頂点の法線を求める', () => {
  const glb = writeMeshGlbAt(MESH, [0, 0, 0]);
  it('a. 位置・色・添字が書いた値と一致し、頂点 0 の法線が R の (3, 0, 1)(GLB の Y が上の向きで (3, 1, 0))を正規化した向き', () => {
    const a = parseTileGlb(glb)!;
    expect(a).not.toBeNull();
    // GLB は (x, y, z) → (x, z, −y)。
    const want: number[] = [];
    for (let v = 0; v < 5; v++) want.push(MESH.vertices[3 * v]!, MESH.vertices[3 * v + 2]!, -MESH.vertices[3 * v + 1]! + 0);
    expect([...a.positions].map((x) => x + 0)).toEqual(want);
    expect([...a.colors]).toEqual([...MESH.colors]);
    expect([...a.indices]).toEqual([...MESH.faces]);
    const n = [a.normals[0]!, a.normals[1]!, a.normals[2]!];
    const len = Math.hypot(3, 1, 0);
    expect(n[0]).toBeCloseTo(3 / len, 6);
    expect(n[1]).toBeCloseTo(1 / len, 6);
    expect(n[2]).toBeCloseTo(0, 6);
    expect(tileArraysBytes(a)).toBe(60 + 15 + 60 + 24);
    expect(tileArraysTransfer(a)).toHaveLength(4);
  });
  it('b. 材質にテクスチャを持つ GLB は読めない', () => {
    expect(parseTileGlb(rewrite(glb, (j) => (j['textures'] = [{ source: 0 }])))).toBeNull();
    expect(parseTileGlb(rewrite(glb, (j) => (j['images'] = [{ uri: 'a.png' }])))).toBeNull();
  });
  it('c. 位置の型が別の GLB は読めない', () => {
    expect(parseTileGlb(rewrite(glb, (j) => ((j['accessors'] as Record<string, unknown>[])[0]!['componentType'] = 5123)))).toBeNull();
  });
  it('d. 途中で切れたバイト列は読めない', () => {
    expect(parseTileGlb(glb.subarray(0, glb.length - 4))).toBeNull();
    expect(parseTileGlb(glb.subarray(0, 20))).toBeNull();
  });
});

describe('UT-W1341 tile-glb-parse.ts の分岐(chunk の欠けと型の違い)', () => {
  const glb = writeMeshGlbAt(MESH, [0, 0, 0]);
  const acc = (j: Record<string, unknown>, i: number): Record<string, unknown> => (j['accessors'] as Record<string, unknown>[])[i]!;
  const view = (j: Record<string, unknown>, i: number): Record<string, unknown> => (j['bufferViews'] as Record<string, unknown>[])[i]!;
  const prim = (j: Record<string, unknown>): Record<string, unknown> => ((j['meshes'] as Record<string, unknown>[])[0]!['primitives'] as Record<string, unknown>[])[0]!;
  const cases: [string, (j: Record<string, unknown>) => void][] = [
    ['samplers', (j) => (j['samplers'] = [])],
    ['meshes が 2 つ', (j) => (j['meshes'] = [...(j['meshes'] as unknown[]), {}])],
    ['meshes が無い', (j) => delete j['meshes']],
    ['primitives が 2 つ', (j) => ((j['meshes'] as Record<string, unknown>[])[0]!['primitives'] = [prim(j), prim(j)])],
    ['mode が線', (j) => (prim(j)['mode'] = 1)],
    ['NORMAL を持つ', (j) => ((prim(j)['attributes'] as Record<string, unknown>)['NORMAL'] = 0)],
    ['attributes が無い', (j) => delete prim(j)['attributes']],
    ['accessors が無い', (j) => delete j['accessors']],
    ['添字が数でない', (j) => (prim(j)['indices'] = 'x')],
    ['色が正規化でない', (j) => (acc(j, 1)['normalized'] = false)],
    ['accessor の byteOffset', (j) => (acc(j, 0)['byteOffset'] = 4)],
    ['count が負', (j) => (acc(j, 0)['count'] = -1)],
    ['bufferView が無い', (j) => (acc(j, 0)['bufferView'] = 9)],
    ['byteStride', (j) => (view(j, 0)['byteStride'] = 12)],
    ['byteOffset が 4 の倍数でない', (j) => (view(j, 1)['byteOffset'] = 61)],
    ['長さが合わない', (j) => (view(j, 0)['byteLength'] = 48)],
    ['色の数が合わない', (j) => ((acc(j, 1)['count'] = 4), (view(j, 1)['byteLength'] = 16))],
    ['添字が 3 の倍数でない', (j) => ((acc(j, 2)['count'] = 5), (view(j, 2)['byteLength'] = 20))],
    ['JSON が空のオブジェクト', (j) => Object.keys(j).forEach((k) => delete j[k])],
  ];
  it.each(cases)('%s は読めない', (_, edit) => {
    expect(parseTileGlb(rewrite(glb, edit))).toBeNull();
  });
  it('頭の印・版・長さ・chunk の種類の違い、範囲の外の添字、有限でない位置、壊れた JSON は読めない', () => {
    const bad = (at: number, value: number): Uint8Array => {
      const c = glb.slice();
      new DataView(c.buffer).setUint32(at, value, true);
      return c;
    };
    const jsonLen = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
    expect(parseTileGlb(bad(0, 0))).toBeNull();
    expect(parseTileGlb(bad(4, 1))).toBeNull();
    expect(parseTileGlb(bad(8, glb.length + 1))).toBeNull();
    expect(parseTileGlb(bad(16, 0))).toBeNull();
    expect(parseTileGlb(bad(12, glb.length))).toBeNull();
    expect(parseTileGlb(bad(24 + jsonLen, 0))).toBeNull();
    expect(parseTileGlb(bad(20 + jsonLen, 4))).toBeNull();
    const binAt = 28 + jsonLen;
    expect(parseTileGlb(bad(binAt + 60 + 20 + 4 * 5, 99))).toBeNull();
    const nan = glb.slice();
    new DataView(nan.buffer).setFloat32(binAt, NaN, true);
    expect(parseTileGlb(nan)).toBeNull();
    const broken = glb.slice();
    broken[20] = 0x7b + 1;
    expect(parseTileGlb(broken)).toBeNull();
    expect(parseTileGlb(rewrite(glb, (j) => (prim(j)['mode'] = 4)))).not.toBeNull();
  });
  it('面積 0 の面だけの頂点の法線は (0, 0, 0)', () => {
    const n = vertexNormals(Float32Array.from([0, 0, 0, 1, 0, 0, 2, 0, 0, 5, 5, 5]), Uint32Array.from([0, 1, 2]));
    expect([...n]).toEqual(new Array(12).fill(0));
  });
});
