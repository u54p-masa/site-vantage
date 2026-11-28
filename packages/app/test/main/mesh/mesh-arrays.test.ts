// mesh-arrays.ts(詳細設計 §17.4.4)。
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compactMesh, decodeMeshFile, encodeMeshFile, readMeshFile, writeMeshFile } from '../../../src/main/mesh/mesh-arrays.ts';
import { useTmp } from '../helpers.ts';
import { cubeMesh } from './mesh-fixture.ts';

const tmp = useTmp();
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

const bytesOf = (a: ArrayBufferView): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

describe('mesh-arrays', () => {
  it('UT-2070 正のメッシュ mesh.svf を書いて読むと頂点・色・面・印・距離が元と同じ', async () => {
    const m = cubeMesh([1, 0, 2, 4, 8, 0, 0, 0, 0, 0, 0, 15]);
    const path = join(tmp(), 'mesh.svf');
    await writeMeshFile(path, m);
    const back = await readMeshFile(path);
    expect(bytesOf(back.vertices)).toEqual(bytesOf(m.vertices));
    expect(back.colors).toEqual(m.colors);
    expect(bytesOf(back.faces)).toEqual(bytesOf(m.faces));
    expect(back.marks).toEqual(m.marks);
    expect(bytesOf(back.distances)).toEqual(bytesOf(m.distances));
    // 一時のファイルを残さず、形の合わないバイト列は読まない。
    expect(existsSync(path)).toBe(true);
    const enc = encodeMeshFile(m);
    expect(decodeMeshFile(enc.subarray(0, enc.length - 1))).toBeNull();
    expect(decodeMeshFile(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]))).toBeNull();
    const badVersion = enc.slice();
    badVersion[4] = 9;
    expect(decodeMeshFile(badVersion)).toBeNull();
    await expect(readMeshFile(join(tmp(), 'none.svf'))).rejects.toThrow();
  });

  it('UT-2071 compactMesh は削った面を除いて順を保ち、使う頂点だけを元の順で振り直し、印・距離・指摘を付け替える', () => {
    const m = cubeMesh();
    const { mesh, pointed } = compactMesh(m, [0, 1, 5], [
      { id: P1, faces: [1, 2] },
      { id: P2, faces: [0, 5] },
    ]);
    const kept = [2, 3, 4, 6, 7, 8, 9, 10, 11];
    expect(mesh.faces.length / 3).toBe(9);
    const used = [...new Set(kept.flatMap((f) => [...m.faces.subarray(3 * f, 3 * f + 3)]))].sort((a, b) => a - b);
    expect(mesh.vertices.length / 3).toBe(used.length);
    kept.forEach((f, i) => {
      for (let k = 0; k < 3; k++) {
        const oldV = m.faces[3 * f + k]!;
        const newV = mesh.faces[3 * i + k]!;
        expect(newV).toBe(used.indexOf(oldV));
        expect([...mesh.vertices.subarray(3 * newV, 3 * newV + 3)]).toEqual([...m.vertices.subarray(3 * oldV, 3 * oldV + 3)]);
        expect([...mesh.colors.subarray(3 * newV, 3 * newV + 3)]).toEqual([...m.colors.subarray(3 * oldV, 3 * oldV + 3)]);
      }
      expect(mesh.marks[i]).toBe(m.marks[f]);
      expect(mesh.distances[i]).toBe(m.distances[f]);
    });
    expect(pointed).toEqual([{ id: P1, faces: [0] }]);
  });

  it('UT-W1125 compactMesh の分岐(削らない・指摘なし・頂点の飛び)', () => {
    const m = cubeMesh();
    // a. 削らない
    const a = compactMesh(m, [], [{ id: P1, faces: [3] }]);
    expect(bytesOf(a.mesh.faces)).toEqual(bytesOf(m.faces));
    expect(bytesOf(a.mesh.vertices)).toEqual(bytesOf(m.vertices));
    expect(a.pointed).toEqual([{ id: P1, faces: [3] }]);
    // b. 指摘なし
    expect(compactMesh(m, [2], []).pointed).toEqual([]);
    // c. どの面も使わない頂点(頂点 8 を足す)
    const extra = { ...m, vertices: new Float32Array([...m.vertices, 9, 9, 9]), colors: new Uint8Array([...m.colors, 1, 2, 3]) };
    const c = compactMesh(extra, [], []);
    expect(c.mesh.vertices.length / 3).toBe(8);
    expect(c.mesh.colors.length).toBe(24);
  });
});
