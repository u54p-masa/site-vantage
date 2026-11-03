// mesh-glb.ts(詳細設計 §17.4.4)。GLB は three の GLTFLoader で読み戻して比べる。
import { BufferGeometry, Mesh, MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { readMeshGlb, readMeshGlbAt, writeMeshGlb, writeMeshGlbAt } from '../../../src/main/mesh/mesh-glb.ts';
import { cubeMesh } from './mesh-fixture.ts';

const SIZE = [4, 3, 3] as const;

const arrayBufferOf = (b: Uint8Array): ArrayBuffer => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** GLB を書き換える(JSON の塊を mutate して作り直す)。 */
function editGlb(glb: Uint8Array, mutate: (json: Record<string, any>) => void): Uint8Array {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
  const bin = glb.subarray(28 + jsonLen);
  mutate(json);
  let text = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array((text.length + 3) & ~3).fill(0x20);
  padded.set(text);
  text = padded;
  const out = new Uint8Array(12 + 8 + text.length + 8 + bin.length);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, 0x46546c67, true);
  ov.setUint32(4, 2, true);
  ov.setUint32(8, out.length, true);
  ov.setUint32(12, text.length, true);
  ov.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  ov.setUint32(20 + text.length, bin.length, true);
  ov.setUint32(24 + text.length, 0x004e4942, true);
  out.set(bin, 28 + text.length);
  return out;
}

describe('mesh-glb', () => {
  it('UT-2072 GLB は 1 メッシュ 1 プリミティブで POSITION・COLOR_0・添字だけを持ち、底面の中心を原点に Y を上にする', async () => {
    const m = cubeMesh();
    const glb = writeMeshGlb(m, SIZE);
    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(arrayBufferOf(glb), '');
    expect(gltf.parser.json.meshes).toHaveLength(1);
    expect(gltf.parser.json.meshes[0].primitives).toHaveLength(1);
    expect(gltf.parser.json.images).toBeUndefined();
    const meshes: Mesh[] = [];
    gltf.scene.traverse((o) => {
      if ((o as Mesh).isMesh) meshes.push(o as Mesh);
    });
    expect(meshes).toHaveLength(1);
    const geo = meshes[0]!.geometry as BufferGeometry;
    expect(Object.keys(geo.attributes).sort()).toEqual(['color', 'position']);
    const pos = geo.getAttribute('position');
    const col = geo.getAttribute('color');
    expect(pos.array).toBeInstanceOf(Float32Array);
    expect(col.array).toBeInstanceOf(Uint8Array);
    expect(col.itemSize).toBe(4);
    expect(col.normalized).toBe(true);
    expect(geo.index!.array).toBeInstanceOf(Uint32Array);
    const accessors = gltf.parser.json.accessors;
    expect(accessors[1]).toMatchObject({ componentType: 5121, normalized: true, type: 'VEC4' });
    expect(accessors[2]).toMatchObject({ componentType: 5125, type: 'SCALAR' });
    const mat = meshes[0]!.material as MeshStandardMaterial;
    expect(mat.color.getHex()).toBe(0xffffff);
    expect(mat.metalness).toBe(0);
    expect(mat.roughness).toBe(1);
    expect(mat.map).toBeNull();
    // 頂点 (1, 2, −1.5) → (1, 0, −2)。
    expect([pos.getX(0), pos.getY(0), pos.getZ(0)]).toEqual([1, 0, -2]);
    for (let v = 0; v < 8; v++) {
      expect(pos.getX(v)).toBeCloseTo(m.vertices[3 * v]!, 6);
      expect(pos.getY(v)).toBeCloseTo(m.vertices[3 * v + 2]! + 1.5, 6);
      expect(pos.getZ(v)).toBeCloseTo(-m.vertices[3 * v + 1]!, 6);
      for (let k = 0; k < 3; k++) expect((col.array as Uint8Array)[4 * v + k]).toBe(m.colors[3 * v + k]);
      expect((col.array as Uint8Array)[4 * v + 3]).toBe(255);
    }
    expect([...(geo.index!.array as Uint32Array)]).toEqual([...m.faces]);
  });

  it('UT-2073 readMeshGlb は自分が書いた GLB だけを受け、他の形を corrupt にする', () => {
    const m = cubeMesh();
    const glb = writeMeshGlb(m, SIZE);
    // a. 自分の GLB は L の頂点・色・面へ戻る。
    const back = readMeshGlb(glb, SIZE)!;
    expect(back).not.toBeNull();
    for (let i = 0; i < 24; i++) expect(back.vertices[i]).toBeCloseTo(m.vertices[i]!, 6);
    expect(back.colors).toEqual(m.colors);
    expect([...back.faces]).toEqual([...m.faces]);
    // b. NORMAL を足す
    expect(readMeshGlb(editGlb(glb, (j) => (j.meshes[0].primitives[0].attributes.NORMAL = 0)), SIZE)).toBeNull();
    // c. プリミティブ 2 つ
    expect(readMeshGlb(editGlb(glb, (j) => j.meshes[0].primitives.push(j.meshes[0].primitives[0])), SIZE)).toBeNull();
    // d. COLOR_0 が float32
    expect(readMeshGlb(editGlb(glb, (j) => ((j.accessors[1].componentType = 5126), delete j.accessors[1].normalized)), SIZE)).toBeNull();
    // e. GLB でないバイト列
    expect(readMeshGlb(new TextEncoder().encode('not a glb at all, really not'), SIZE)).toBeNull();
    // 画像を持つ・面の番号が頂点の数の外・長さの合わない GLB も読まない。
    expect(readMeshGlb(editGlb(glb, (j) => (j.images = [{ uri: 'x.png' }])), SIZE)).toBeNull();
    expect(readMeshGlb(glb.subarray(0, glb.length - 4), SIZE)).toBeNull();
    const badIndex = glb.slice();
    badIndex[badIndex.length - 4] = 99;
    expect(readMeshGlb(badIndex, SIZE)).toBeNull();
  });

  it('UT-2494 mesh-glb は頂点から引く原点を引数で受ける', async () => {
    const mesh = { vertices: new Float32Array([10, 20, 3, 11, 20, 3, 10, 21, 3]), colors: new Uint8Array(9).fill(7), faces: new Uint32Array([0, 1, 2]) };
    const firstPosition = async (glb: Uint8Array): Promise<number[]> => {
      const gltf = await new GLTFLoader().parseAsync(arrayBufferOf(glb), '');
      let pos: number[] = [];
      gltf.scene.traverse((o) => {
        if ((o as Mesh).isMesh) {
          const a = ((o as Mesh).geometry as BufferGeometry).getAttribute('position');
          pos = [a.getX(0), a.getY(0), a.getZ(0)];
        }
      });
      return pos;
    };
    // a. 箱の底面の中心 (9, 19, 0) → (1, 1, 3) を glTF の軸 (x, z, −y) へ。
    const a = writeMeshGlbAt(mesh, [9, 19, 0]);
    expect(await firstPosition(a)).toEqual([1, 3, -1]);
    // b. R の原点 (0, 0, 0) → (10, 20, 3) を写した (10, 3, −20)。
    const b = writeMeshGlbAt(mesh, [0, 0, 0]);
    expect(await firstPosition(b)).toEqual([10, 3, -20]);
    // 読み戻しは同じ原点を足して元へ戻る。
    expect([...readMeshGlbAt(a, [9, 19, 0])!.vertices]).toEqual([...mesh.vertices]);
    expect([...readMeshGlbAt(b, [0, 0, 0])!.vertices]).toEqual([...mesh.vertices]);
    // §16 の箱の形は原点 (0, 0, −H/2) と同じバイト列。
    expect(writeMeshGlb(cubeMesh(), SIZE)).toEqual(writeMeshGlbAt(cubeMesh(), [0, 0, -SIZE[2] / 2]));
  });
});
