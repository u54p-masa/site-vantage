// renderer/bim/bim-object-mesh.ts(詳細設計 §20.5.3)。小さな GLB は試験ベクトル bim-object-files.json(推論の部品の側が書く)と、
// test/main/bim/bim-object-bytes.ts の makeGlb で組んだものを GLTFLoader.parseAsync で解いて渡す。WebGL と DOM の描画を使わない。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BimState, Vec3Tuple } from '../../../src/shared/bim-api.ts';
import {
  ALL_MARKS_OFF,
  decodeObjectGlb,
  layerOriginOf,
  markFaces,
  objectGroups,
  placeGeometry,
  type ObjectGeometry,
  type ObjectMesh,
} from '../../../src/renderer/bim/bim-object-mesh.ts';
import { makeGlb } from '../../main/bim/bim-object-bytes.ts';

interface VectorGlb {
  readonly name: string;
  readonly base64: string;
  readonly ok: boolean;
  readonly faces: number | null;
  readonly index?: 16 | 32;
  readonly colorComponents?: 3 | 4;
  readonly positions?: number[];
  readonly colors?: number[];
  readonly indices?: number[];
}

const vectors = (): VectorGlb[] =>
  (JSON.parse(readFileSync(join(process.cwd(), 'inference/tests/vectors/bim-object-files.json'), 'utf8')) as { glb: VectorGlb[] }).glb;
const bytesOf = (v: VectorGlb): Uint8Array => new Uint8Array(Buffer.from(v.base64, 'base64'));
const FAR: Vec3Tuple = [1e6, -1e6, 0];

describe('UT-2690 メッシュの取り出しは glTF の (x, y, z) をサイトの (x, −z, y) に戻して中心を足し、層の原点からの float32 にし、添字の順を変えない', () => {
  it('UT-2690 ベクトルの GLB の頂点 (1, 2, 3) を中心 (10.4, 20.6, 1.2)・層の原点 (10, 21, 1) と遠い座標で取り出す', async () => {
    const v = vectors().find((x) => x.ok && x.positions !== undefined && hasVertex(x.positions, [1, 2, 3]));
    expect(v).toBeDefined();
    const g = (await decodeObjectGlb(bytesOf(v!)))!;
    expect(g).not.toBeNull();
    const k = vertexIndex(v!.positions!, [1, 2, 3]);
    const near = placeGeometry('a', g, [10.4, 20.6, 1.2], [10, 21, 1]);
    // (1, 2, 3) → サイトの (1, −3, 2) + 中心 = (11.4, 17.6, 3.2) − 原点。
    expect(near.positions[k * 3]).toBeCloseTo(1.4, 6);
    expect(near.positions[k * 3 + 1]).toBeCloseTo(-3.4, 6);
    expect(near.positions[k * 3 + 2]).toBeCloseTo(2.2, 6);
    const centerFar: Vec3Tuple = [10.4 + FAR[0], 20.6 + FAR[1], 1.2];
    const originFar: Vec3Tuple = [Math.round(centerFar[0]), Math.round(centerFar[1]), 1];
    const far = placeGeometry('a', g, centerFar, originFar);
    expect([...far.positions]).toEqual([...near.positions]);
    // 色と添字はベクトルの値のまま、添字の順も同じ。
    expect([...g.colors]).toEqual(v!.colors);
    expect([...g.indices]).toEqual(v!.indices);
    expect(g.faces).toBe(v!.faces);
  });
});

const hasVertex = (p: readonly number[], q: readonly number[]): boolean => vertexIndex(p, q) >= 0;
function vertexIndex(p: readonly number[], q: readonly number[]): number {
  for (let i = 0; i + 2 < p.length; i += 3) if (p[i] === q[0] && p[i + 1] === q[1] && p[i + 2] === q[2]) return i / 3;
  return -1;
}

describe('UT-W1430 メッシュの取り出しの添字の幅と色の成分の数の分岐', () => {
  it('UT-W1430 16・32 ビットの添字と 3・4 成分の色のベクトルで同じ形の配列を返し、4 成分目を捨てる', async () => {
    const list = vectors().filter((x) => x.ok);
    const kinds = new Set(list.map((x) => `${x.index}/${x.colorComponents}`));
    expect([...kinds].some((k) => k.startsWith('16/'))).toBe(true);
    expect([...kinds].some((k) => k.startsWith('32/'))).toBe(true);
    expect([...kinds].some((k) => k.endsWith('/3'))).toBe(true);
    expect([...kinds].some((k) => k.endsWith('/4'))).toBe(true);
    for (const v of list) {
      const g = (await decodeObjectGlb(bytesOf(v)))!;
      expect(g, v.name).not.toBeNull();
      expect(g.positions).toBeInstanceOf(Float32Array);
      expect(g.colors).toBeInstanceOf(Uint8Array);
      expect(g.indices).toBeInstanceOf(Uint32Array);
      expect([...g.positions], v.name).toEqual(v.positions!.map((x) => Math.fround(x)));
      expect([...g.colors], v.name).toEqual(v.colors);
      expect([...g.indices], v.name).toEqual(v.indices);
      expect(g.colors.length).toBe(g.positions.length);
    }
  });

  it('UT-W1430 解けないバイト列は null', async () => {
    expect(await decodeObjectGlb(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

/** 面が faces 個の小さなメッシュ(頂点は三角形ごとに 3 つ)。 */
async function geometry(faces: number): Promise<ObjectGeometry> {
  const positions: number[] = [];
  for (let f = 0; f < faces; f++) positions.push(f, 0, 0, f + 1, 0, 0, f, 1, 0);
  return (await decodeObjectGlb(makeGlb({ positions })))!;
}

describe('UT-2691 状態ごとのまとめは候補・確定・却下の 3 つで、選んだものと形を読めないものを入れない', () => {
  it('UT-2691 candidate 2・approved 1・edited 1・rejected 1・読めない approved 1', async () => {
    const objects: { id: string; state: BimState }[] = [
      { id: 'c1', state: 'candidate' },
      { id: 'c2', state: 'candidate' },
      { id: 'a1', state: 'approved' },
      { id: 'e1', state: 'edited' },
      { id: 'r1', state: 'rejected' },
      { id: 'x1', state: 'approved' },
    ];
    const meshes = new Map<string, ObjectMesh>();
    for (const [i, o] of objects.entries()) meshes.set(o.id, placeGeometry(o.id, await geometry(i + 1), [0, 0, 0], [0, 0, 0]));
    const g = objectGroups(objects, meshes, 'c1', new Set(['x1']));
    expect(g.candidate.ids).toEqual(['c2']);
    expect(g.confirmed.ids).toEqual(['a1', 'e1']);
    expect(g.rejected.ids).toEqual(['r1']);
    expect(g.candidate.triangles).toBe(2);
    expect(g.confirmed.triangles).toBe(3 + 4);
    expect(g.rejected.triangles).toBe(5);
    // まとめた添字は後のメッシュの頂点の分だけずらす。
    expect(Math.max(...g.confirmed.indices)).toBe(g.confirmed.positions.length / 3 - 1);
    expect(g.confirmed.colors.length).toBe(g.confirmed.positions.length);
  });

  it('UT-2691 層の原点は外接箱の外接箱の中心を 1 m に丸めた点(無ければ原点)', () => {
    expect(layerOriginOf([])).toEqual([0, 0, 0]);
    expect(layerOriginOf([{ box: { center: [10.4, 20.6, 1.2], size: [1, 1, 1], yaw: 0 } }, { box: { center: [12.4, 20.6, 1.2], size: [1, 1, 1], yaw: 0 } }])).toEqual([11, 21, 1]);
  });
});

describe('UT-2692 markFaces は入にした印の面を色ごとの添字の列にし、1 つの面の複数の印は表の下の行の色を採る', () => {
  // 機能設計 §16.8.4 の表の順: 点群から離れた面(far)・補完で足した面(filled)・塞いだ疑いが残る面(suspect)。後の行ほど上に出す。
  const flags = new Uint8Array([0b001, 0b010, 0b011, 0b100]);
  const indices = Uint32Array.from({ length: 12 }, (_, i) => i);
  const tri = (f: number): number[] => [f * 3, f * 3 + 1, f * 3 + 2];

  it('UT-2692 a 全部入', () => {
    const r = markFaces({ flags }, { far: true, filled: true, suspect: true }, indices);
    expect([...r.far]).toEqual(tri(0));
    expect([...r.filled]).toEqual([...tri(1), ...tri(2)]);
    expect([...r.suspect]).toEqual(tri(3));
  });

  it('UT-2692 b 補完で足した面だけ入', () => {
    const r = markFaces({ flags }, { far: false, filled: true, suspect: false }, indices);
    expect([...r.far]).toEqual([]);
    expect([...r.filled]).toEqual([...tri(1), ...tri(2)]);
    expect([...r.suspect]).toEqual([]);
  });

  it('UT-2692 c 全部切', () => {
    const r = markFaces({ flags }, ALL_MARKS_OFF, indices);
    expect([r.far.length, r.filled.length, r.suspect.length]).toEqual([0, 0, 0]);
  });
});
