// glb-to-occt.ts(詳細設計 §67.5.2)。試験の中で組んだ小さな GLB を OcctReadResult に組み直す。
import { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { GlbError, glbToOcct } from '../../../src/main/cad/glb-to-occt.ts';
import type { OcctReadResult as SharedResult } from '../../../src/shared/occt-result.ts';
import { buildOcctGroup, judgeOcctResultJson, serializeOcctResult } from '../../../src/renderer/view/model3d/occt-result-json.ts';
import type { OcctReadResult as WorkerResult } from '../../../src/renderer/view/model3d/occt.worker.ts';
import { QUAD, buildGlb, glbFromParts, type PrimSpec } from './glb-fixtures.ts';

const close = (a: ArrayLike<number>, b: readonly number[]): void => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < b.length; i++) expect(Math.abs(a[i]! - b[i]!), `[${i}] ${a[i]} vs ${b[i]}`).toBeLessThanOrEqual(1e-6);
};
const errorKind = (bytes: Uint8Array): string => {
  try {
    glbToOcct(bytes);
    return 'ok';
  } catch (error) {
    return error instanceof GlbError ? error.kind : `other:${String(error)}`;
  }
};

describe('UT-7144 1 つのメッシュの GLB を Float32Array・Uint32Array に組み直し、軸と単位を変えない', () => {
  it('値が GLB と同じ', () => {
    const r = glbToOcct(buildGlb({ scene: { name: 'S', nodes: [0] }, nodes: [{ name: 'N', mesh: 0 }], meshes: [{ name: 'M', primitives: [QUAD] }] }));
    expect(r.success).toBe(true);
    expect(r.root).toEqual({ name: 'S', meshes: [], children: [{ name: 'N', meshes: [0], children: [] }] });
    expect(r.meshes).toHaveLength(1);
    const m = r.meshes[0]!;
    expect(m.attributes.position.array).toBeInstanceOf(Float32Array);
    expect(m.attributes.normal!.array).toBeInstanceOf(Float32Array);
    expect(m.index.array).toBeInstanceOf(Uint32Array);
    close(m.attributes.position.array, QUAD.positions);
    close(m.attributes.normal!.array, QUAD.normals!);
    expect([...m.index.array]).toEqual(QUAD.indices);
  });
});

/** UT-7145 の GLB。 */
function treeGlb(): Uint8Array {
  const rotScale = [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1];
  return buildGlb({
    scene: { nodes: [0] },
    nodes: [
      { name: 'Assy', translation: [0, 0, 1], children: [1, 2, 3] },
      { name: 'PartA', translation: [1, 0, 0], mesh: 0 },
      { name: 'PartB', matrix: rotScale, mesh: 0 },
      { mesh: 1 },
    ],
    meshes: [{ primitives: [QUAD] }, { name: 'M', primitives: [QUAD] }],
  });
}

describe('UT-7145 ノードの木と名前を写し、ワールド行列を頂点と法線に焼き込み、同じメッシュを指す数だけ展開する', () => {
  it('木・展開・焼き込み', () => {
    const r = glbToOcct(treeGlb());
    expect(r.root).toEqual({
      name: 'root',
      meshes: [],
      children: [{ name: 'Assy', meshes: [], children: [{ name: 'PartA', meshes: [0], children: [] }, { name: 'PartB', meshes: [1], children: [] }, { name: 'M', meshes: [2], children: [] }] }],
    });
    expect(r.meshes).toHaveLength(3);
    const p = QUAD.positions;
    const shifted = p.map((v, i) => v + [1, 0, 1][i % 3]!);
    close(r.meshes[0]!.attributes.position.array, shifted);
    // PartB: 親 T(0,0,1) × Rz(90°)・scale 2 → (x, y, z) は (−2y, 2x, 2z + 1)。
    const b: number[] = [];
    for (let i = 0; i < p.length; i += 3) b.push(-2 * p[i + 1]!, 2 * p[i]!, 2 * p[i + 2]! + 1);
    close(r.meshes[1]!.attributes.position.array, b);
    const n = r.meshes[1]!.attributes.normal!.array;
    for (let i = 0; i < n.length; i += 3) {
      close([n[i]!, n[i + 1]!, n[i + 2]!], [1, 0, 0]);
      expect(Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!)).toBeCloseTo(1, 6);
    }
    expect(r.meshes[0]!.name).toBe('PartA');
    expect(r.meshes[2]!.name).toBe('M');
  });
});

const RED = { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } };
const BLUE = { pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 1] } };
const tri = (n: number, material?: number, mode?: number): PrimSpec => {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    positions.push(i, 0, 0, i, 1, 0, i, 0, 1);
    indices.push(i * 3, i * 3 + 1, i * 3 + 2);
  }
  return { positions, indices, ...(material === undefined ? {} : { material }), ...(mode === undefined ? {} : { mode }) };
};
const oneMesh = (primitives: PrimSpec[], materials?: Record<string, unknown>[]) => glbToOcct(buildGlb({ nodes: [{ mesh: 0 }], meshes: [{ primitives }], ...(materials === undefined ? {} : { materials }) }));

describe('UT-7146 プリミティブは 1 件にまとめ、色は最初のプリミティブ、違う色が混じれば brep_faces に詰める', () => {
  it('a〜e', () => {
    const a = oneMesh([{ ...QUAD, material: 0 }], [{ pbrMetallicRoughness: { baseColorFactor: [0.8, 0.2, 0.1, 0.5] } }]);
    close(a.meshes[0]!.color!, [0.8, 0.2, 0.1]);
    expect(a.meshes[0]!.color).toHaveLength(3);
    expect(oneMesh([QUAD]).meshes[0]!.color).toBeUndefined();
    const c = oneMesh([tri(2, 0), tri(3, 1)], [RED, BLUE]);
    expect(c.meshes).toHaveLength(1);
    expect([...c.meshes[0]!.index.array]).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(c.meshes[0]!.color).toEqual([1, 0, 0]);
    expect(c.meshes[0]!.brep_faces).toEqual([
      { first: 0, last: 1, color: [1, 0, 0] },
      { first: 2, last: 4, color: [0, 0, 1] },
    ]);
    const d = oneMesh([tri(2, 0), tri(3, 1)], [RED, RED]);
    expect(d.meshes[0]!.brep_faces).toBeUndefined();
    const e = oneMesh([tri(2, 0), tri(1, 0, 1), tri(3, 1)], [RED, BLUE]);
    expect(e).toEqual(c);
  });
});

describe('UT-7147 indices の型 5121・5123・5125 と、indices・法線の無いメッシュ、メッシュの名前', () => {
  it('a〜e', () => {
    const big: PrimSpec = { positions: new Array(70001 * 3).fill(0), indices: [0, 1, 70000], indexType: 5125 };
    expect([...oneMesh([big]).meshes[0]!.index.array]).toEqual([0, 1, 70000]);
    for (const indexType of [5121, 5123, 5125] as const) {
      const idx = oneMesh([{ ...QUAD, indexType }]).meshes[0]!.index.array;
      expect(idx).toBeInstanceOf(Uint32Array);
      expect([...idx]).toEqual(QUAD.indices);
    }
    const noIndex = oneMesh([{ positions: new Array(18).fill(0).map((_, i) => i) }]);
    expect([...noIndex.meshes[0]!.index.array]).toEqual([0, 1, 2, 3, 4, 5]);
    const { normals: _n, ...bare } = QUAD;
    expect(oneMesh([QUAD, bare]).meshes[0]!.attributes.normal).toBeUndefined();
    const degenerate = glbToOcct(buildGlb({ nodes: [{ scale: [0, 1, 1], mesh: 0 }], meshes: [{ primitives: [QUAD] }] }));
    expect(degenerate.meshes[0]!.attributes.normal).toBeUndefined();
    const named = (mesh: string | undefined, node: string | undefined) =>
      glbToOcct(buildGlb({ nodes: [{ mesh: 0, ...(node === undefined ? {} : { name: node }) }], meshes: [{ ...(mesh === undefined ? {} : { name: mesh }), primitives: [QUAD] }] })).meshes[0]!;
    expect(named('MeshName', 'Node').name).toBe('MeshName');
    expect(named(undefined, 'Node').name).toBe('Node');
    expect('name' in named(undefined, undefined)).toBe(false);
  });
});

describe('UT-7148 壊れた GLB・読まない拡張・三角形の無い GLB は GlbError を投げる', () => {
  it('a〜i', () => {
    const good = buildGlb({ nodes: [{ mesh: 0 }], meshes: [{ primitives: [QUAD] }] });
    const patch = (offset: number, value: number): Uint8Array => {
      const b = good.slice();
      new DataView(b.buffer).setUint32(offset, value, true);
      return b;
    };
    const json = JSON.parse(new TextDecoder().decode(good.subarray(20, 20 + new DataView(good.buffer).getUint32(12, true))));
    const bin = good.subarray(20 + new DataView(good.buffer).getUint32(12, true) + 8);
    expect(errorKind(patch(0, 0x12345678))).toBe('glbInvalid');
    expect(errorKind(patch(4, 1))).toBe('glbInvalid');
    expect(errorKind(patch(8, good.length + 4))).toBe('glbInvalid');
    expect(errorKind(patch(16, 0x004e4942))).toBe('glbInvalid');
    expect(errorKind(glbFromParts({ ...json, extensionsRequired: ['KHR_draco_mesh_compression'] }, bin))).toBe('glbInvalid');
    expect(errorKind(glbFromParts({ ...json, buffers: [{ byteLength: bin.length, uri: 'x.bin' }] }, bin))).toBe('glbInvalid');
    expect(errorKind(glbFromParts({ ...json, accessors: json.accessors.map((a: Record<string, unknown>, i: number) => (i === 0 ? { ...a, sparse: { count: 1 } } : a)) }, bin))).toBe('glbInvalid');
    expect(errorKind(glbFromParts({ ...json, accessors: json.accessors.map((a: Record<string, unknown>, i: number) => (i === 0 ? { ...a, count: 1000 } : a)) }, bin))).toBe('glbInvalid');
    expect(errorKind(buildGlb({ nodes: [{ name: 'only' }], meshes: [] }))).toBe('empty');
    expect(errorKind(glbFromParts({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }] }, null))).toBe('empty');
  });
});

describe('UT-7149 組み直した結果は wasm の結果と同じ形で、変換結果の JSON に書いて読み直し組み立てられる', () => {
  it('書いて読み直し、buildOcctGroup がメッシュ 3 件を作る', () => {
    const r = glbToOcct(treeGlb());
    expect(Object.keys(r).sort()).toEqual(['meshes', 'root', 'success']);
    const typed: WorkerResult = r;
    const shared: SharedResult = typed;
    const judged = judgeOcctResultJson(new TextEncoder().encode(serializeOcctResult(shared, 'v1')));
    expect(judged.kind).toBe('usable');
    if (judged.kind !== 'usable') return;
    expect(judged.result.root).toEqual(r.root);
    expect(judged.result.meshes.map((m) => [...m.attributes.position.array])).toEqual(r.meshes.map((m) => [...m.attributes.position.array]));
    expect(judged.result.meshes.map((m) => [...m.index.array])).toEqual(r.meshes.map((m) => [...m.index.array]));
    const group = buildOcctGroup(judged.result, 'step');
    let meshes = 0;
    group.traverse((o) => {
      if ((o as Mesh).isMesh) meshes++;
    });
    expect(meshes).toBe(3);
  });
});

describe('UT-W3030 GLB の組み直しの分岐', () => {
  it('rotation だけ・scale だけ・byteStride・byteOffset・FLOAT 以外の POSITION・scene の無い GLB・baseColorFactor の無い材質', () => {
    const q = Math.SQRT1_2;
    const rot = glbToOcct(buildGlb({ nodes: [{ rotation: [0, 0, q, q], mesh: 0 }], meshes: [{ primitives: [QUAD] }] }));
    close(rot.meshes[0]!.attributes.position.array.slice(3, 6), [0, 1, 0]);
    const scaled = glbToOcct(buildGlb({ nodes: [{ scale: [2, 3, 4], mesh: 0 }], meshes: [{ primitives: [QUAD] }] }));
    close(scaled.meshes[0]!.attributes.position.array.slice(6, 9), [2, 0, 4]);
    // byteStride と accessor の byteOffset(位置と法線を 1 つの bufferView に交互に置く)。
    const inter = new Float32Array(24);
    for (let i = 0; i < 4; i++) {
      inter.set(QUAD.positions.slice(i * 3, i * 3 + 3), i * 6);
      inter.set(QUAD.normals!.slice(i * 3, i * 3 + 3), i * 6 + 3);
    }
    const idx = new Uint16Array(QUAD.indices!);
    const bin = new Uint8Array(96 + 12);
    bin.set(new Uint8Array(inter.buffer), 0);
    bin.set(new Uint8Array(idx.buffer), 96);
    const strided = {
      asset: { version: '2.0' },
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' },
        { bufferView: 0, byteOffset: 12, componentType: 5126, count: 4, type: 'VEC3' },
        { bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR' },
      ],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 96, byteStride: 24 }, { buffer: 0, byteOffset: 96, byteLength: 12 }],
      buffers: [{ byteLength: bin.length }],
    };
    // scene の無い GLB はノードを根に置かない(三角形が無いので empty)。
    expect(errorKind(glbFromParts(strided, bin))).toBe('empty');
    const withScene = glbToOcct(glbFromParts({ ...strided, scenes: [{ nodes: [0] }] }, bin));
    close(withScene.meshes[0]!.attributes.position.array, QUAD.positions);
    close(withScene.meshes[0]!.attributes.normal!.array, QUAD.normals!);
    const intPos = { ...strided, scenes: [{ nodes: [0] }], accessors: [{ ...strided.accessors[0], componentType: 5123 }, strided.accessors[1], strided.accessors[2]] };
    expect(errorKind(glbFromParts(intPos, bin))).toBe('glbInvalid');
    const white = oneMesh([{ ...QUAD, material: 0 }], [{ name: 'plain' }]);
    expect(white.meshes[0]!.color).toEqual([1, 1, 1]);
    // 形の外れ(行列・TRS・添字・材質・ノードの輪)。
    const bad: Record<string, unknown>[] = [
      { nodes: [{ matrix: [1, 2], mesh: 0 }] },
      { nodes: [{ translation: [1], mesh: 0 }] },
      { nodes: [{ rotation: 'x', mesh: 0 }] },
      { nodes: [{ scale: [1, 1], mesh: 0 }] },
      { nodes: [{ mesh: 5 }] },
      { nodes: [{ mesh: -1 }] },
      { nodes: [{ mesh: 0, children: [0] }] },
      { scene: 'x' },
      { scenes: ['x'] },
      { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 7 }] }] },
      { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 'x' }] }] },
      { meshes: [{ primitives: ['x'] }] },
      { meshes: [{ primitives: [{ attributes: 'x' }] }] },
      { meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 2 } }] }] },
      { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 0 }] }] },
      { meshes: 'x' },
      { buffers: ['x'] },
      { bufferViews: [{ buffer: 1, byteLength: 96 }] },
      { extensionsRequired: 'x' },
    ];
    const base = { ...strided, scenes: [{ nodes: [0] }] };
    for (const over of bad) expect(errorKind(glbFromParts({ ...base, ...over }, bin)), JSON.stringify(over)).toBe('glbInvalid');
    const materials = [{ pbrMetallicRoughness: { baseColorFactor: [1, 0] } }];
    expect(errorKind(glbFromParts({ ...base, materials, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 2, material: 0 }] }] }, bin))).toBe('glbInvalid');
    expect(errorKind(glbFromParts({ ...base, materials: ['x'], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 2, material: 0 }] }] }, bin))).toBe('glbInvalid');
    // 添字が頂点の数を越える。
    const over = new Uint8Array(bin);
    new DataView(over.buffer).setUint16(96, 9, true);
    expect(errorKind(glbFromParts(base, over))).toBe('glbInvalid');
    // 短すぎる・JSON が読めない・BIN の長さが外れる。
    expect(errorKind(new Uint8Array(8))).toBe('glbInvalid');
    const broken = glbFromParts({ a: 1 }, null);
    broken.set(new TextEncoder().encode('{{{{'), 20);
    expect(errorKind(broken)).toBe('glbInvalid');
    expect(errorKind(glbFromParts([1, 2], null))).toBe('glbInvalid');
    const badBin = glbFromParts(base, bin);
    new DataView(badBin.buffer).setUint32(badBin.length - bin.length - 8, bin.length + 400, true);
    expect(errorKind(badBin)).toBe('glbInvalid');
  });
});

describe('UT-W3030 GLB の組み直しの分岐(accessor・bufferView・材質・ノードの形)', () => {
  /** 位置 0・法線 1・添字 2(と、空の位置 3)を 1 つの BIN に置いた基の JSON。 */
  function base() {
    const pos = new Float32Array(QUAD.positions);
    const nor = new Float32Array(QUAD.normals!);
    const idx = new Uint16Array(QUAD.indices!);
    const bin = new Uint8Array(48 + 48 + 12);
    bin.set(new Uint8Array(pos.buffer), 0);
    bin.set(new Uint8Array(nor.buffer), 48);
    bin.set(new Uint8Array(idx.buffer), 96);
    const json = {
      asset: { version: '2.0' },
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' },
        { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
        { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
        { componentType: 5126, count: 0, type: 'VEC3' },
      ],
      bufferViews: [{ buffer: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 48 }, { buffer: 0, byteOffset: 96, byteLength: 12 }],
      buffers: [{ byteLength: bin.length }],
    };
    return { json, bin };
  }
  const prim = (over: Record<string, unknown>) => ({ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, ...over });

  it('通る形: byteOffset の無い bufferView・空の accessor・三角形の無いプリミティブとメッシュ・長さ 0 の法線', () => {
    const { json, bin } = base();
    const r = glbToOcct(glbFromParts(json, bin));
    close(r.meshes[0]!.attributes.position.array, QUAD.positions);
    // 空のプリミティブ(count 0)を混ぜたメッシュと、空のプリミティブだけのメッシュ(meshes に足さない)。
    const mixed = { ...json, nodes: [{ mesh: 0, children: [1] }, { mesh: 1 }], meshes: [{ primitives: [prim({}), { attributes: { POSITION: 3 } }] }, { primitives: [{ attributes: { POSITION: 3 } }] }] };
    const m = glbToOcct(glbFromParts(mixed, bin));
    expect(m.meshes).toHaveLength(1);
    expect(m.root!.children[0]!.children[0]!.meshes).toEqual([]);
    // 長さ 0 の法線は 1 で割る(NaN にしない)。
    const zero = new Uint8Array(bin);
    zero.fill(0, 48, 96);
    const z = glbToOcct(glbFromParts(json, zero));
    expect([...z.meshes[0]!.attributes.normal!.array].every((v) => v === 0)).toBe(true);
  });

  it('外れる形はどれも glbInvalid', () => {
    const { json, bin } = base();
    const views = json.bufferViews;
    const acc = json.accessors;
    const cases: [string, unknown, Uint8Array | null][] = [
      ['POSITION が添字でない', { ...json, meshes: [{ primitives: [prim({ attributes: { POSITION: 'x' } })] }] }, bin],
      ['bufferView の無い accessor', { ...json, accessors: [{ ...acc[0], bufferView: undefined }, acc[1], acc[2]] }, bin],
      ['BIN の無い GLB', json, null],
      ['bufferView の byteOffset が数でない', { ...json, bufferViews: [{ ...views[0], byteOffset: 'x' }, views[1], views[2]] }, bin],
      ['bufferView の byteLength が無い', { ...json, bufferViews: [{ buffer: 0 }, views[1], views[2]] }, bin],
      ['accessor の byteOffset が負', { ...json, accessors: [{ ...acc[0], byteOffset: -4 }, acc[1], acc[2]] }, bin],
      ['byteStride が要素より短い', { ...json, bufferViews: [{ ...views[0], byteStride: 4 }, views[1], views[2]] }, bin],
      ['材質が添字でない', { ...json, meshes: [{ primitives: [prim({ material: 'x' })] }] }, bin],
      ['法線の数が位置と違う', { ...json, accessors: [acc[0], { ...acc[1], count: 3 }, acc[2]] }, bin],
      ['ノードがオブジェクトでない', { ...json, nodes: ['x'] }, bin],
    ];
    for (const [name, j, b] of cases) expect(errorKind(glbFromParts(j, b)), name).toBe('glbInvalid');
  });
});
