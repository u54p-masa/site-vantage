// renderer/view/pano-node.ts の PanoNode の置き方(詳細設計 §4.23。test-unit/app-renderer.yml の UT-513)。WebGL なしで three の Group と頂点を読む。
import { Group, Vector3, type Mesh, type MeshBasicMaterial, type ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { regionDirection, rotateByQuat, type Quat, type Vec3 } from '../../../src/shared/pano-geometry.ts';
import { PanoNode } from '../../../src/renderer/view/pano-node.ts';

// M6 の地点 mtg-03/00002 の位置と姿勢(サイトの原点から約 14 m。2026-10-31 の ST-42 で背景がずれた地点)。
const CENTER: Vec3 = [-12.971142445996408, 5.354107684617719, 0.927511660268019];
const QUAT: Quat = [0.6604385477948013, 0.003040764650130509, -0.010115479177976141, -0.7508058040652299];

/** 区画 m の格子の頂点 (i, j) のワールド座標(正距円筒は 1 区画 8 × 8 の格子)。 */
function vertex(node: PanoNode, m: number, i: number, j: number): Vector3 {
  node.group.updateMatrixWorld(true);
  const mesh = node.group.children[m]!;
  const pos = (mesh as unknown as { geometry: { getAttribute(n: string): { getX(k: number): number; getY(k: number): number; getZ(k: number): number } } }).geometry.getAttribute('position');
  const k = j * 9 + i;
  return new Vector3(pos.getX(k), pos.getY(k), pos.getZ(k)).applyMatrix4(mesh.matrixWorld);
}

describe('UT-513 背景の球は地点の位置を中心に置き、画素はカメラから core と同じ向きに見える', () => {
  it('UT-513 a〜c', () => {
    // a: 作った時点で中心が地点の位置。
    const a = new PanoNode('k', 'equirect', QUAT, CENTER);
    expect(a.group.position.toArray()).toEqual([...CENTER]);
    // b: 区画の頂点はカメラ(地点の位置)から半径 50 m で、向きが core の局所の方向を siteQuaternion で回した向きと一致する。
    for (const [m, i, j] of [[0, 4, 4], [9, 0, 8], [14, 8, 3], [27, 2, 6]] as const) {
      const v = vertex(a, m, i, j).sub(new Vector3(...CENTER));
      expect(v.length()).toBeCloseTo(50, 4);
      const want = rotateByQuat(QUAT, regionDirection('equirect', m, i / 8, j / 8));
      const got = v.normalize();
      expect(got.x).toBeCloseTo(want[0], 5);
      expect(got.y).toBeCloseTo(want[1], 5);
      expect(got.z).toBeCloseTo(want[2], 5);
    }
    // c: placeAt で中心を移動先へ置き直す(フェード中の前の地点の球)。
    a.placeAt([1, 2, 3]);
    expect(a.group.position.toArray()).toEqual([1, 2, 3]);
    expect(vertex(a, 0, 4, 4).sub(new Vector3(1, 2, 3)).length()).toBeCloseTo(50, 4);
  });
});

describe('UT-W302 PanoNode は球と平面の group を持ち、タイルは両方の材質へ同じ Texture を入れ、不透明度・描く順・捨てるを両方へ当て、placeAt は球だけを動かす(test-unit/app-pano-equirect.yml)', () => {
  type Shader = ShaderMaterial & { uniforms: Record<string, { value: unknown }> };
  const meshes = (g: Group): Mesh[] => g.children as Mesh[];
  it('UT-W302 1〜3', () => {
    const m6 = [new PanoNode('a', 'equirect', QUAT, CENTER), new PanoNode('b', 'equirect', QUAT, CENTER)];
    const vlx = [new PanoNode('c', 'cubemap', QUAT, CENTER), new PanoNode('d', 'cubemap', QUAT, CENTER)];
    expect([meshes(m6[0]!.planeGroup).length, meshes(vlx[0]!.planeGroup).length]).toEqual([32, 48]);
    for (const [x, y] of [m6, vlx] as [PanoNode, PanoNode][]) {
      meshes(x.planeGroup).forEach((mesh, m) => {
        expect(mesh.geometry).toBe(meshes(y.planeGroup)[m]!.geometry);
        const pos = mesh.geometry.getAttribute('position');
        for (let k = 0; k < pos.count; k++) expect(pos.getZ(k)).toBe(0);
      });
    }
    // 2. 区画 5 に貼る。
    const node = m6[0]!;
    const closed: number[] = [];
    const bitmap = { width: 8, height: 8, close: () => closed.push(1) } as unknown as ImageBitmap;
    node.setTile(5, bitmap);
    const sphere = meshes(node.group).map((x) => x.material as MeshBasicMaterial);
    const plane = meshes(node.planeGroup).map((x) => x.material as Shader);
    expect(plane[5]!.uniforms['map']!.value).toBe(sphere[5]!.map);
    expect(plane.map((p, m) => [m, p.uniforms['hasMap']!.value]).filter(([, v]) => v === 1).map(([m]) => m)).toEqual([5]);
    // 3. 不透明度・描く順・placeAt・dispose。
    node.setOpacity(0.3);
    node.setRenderOrder(7);
    for (const mesh of [...meshes(node.group), ...meshes(node.planeGroup)]) expect(mesh.renderOrder).toBe(7);
    for (const s of sphere) expect(s.opacity).toBe(0.3);
    for (const p of plane) expect(p.uniforms['opacity']!.value).toBe(0.3);
    node.placeAt([1, 2, 3]);
    expect(node.planeGroup.position.toArray()).toEqual([0, 0, 0]);
    const parentA = new Group();
    const parentB = new Group();
    parentA.add(node.group);
    parentB.add(node.planeGroup);
    const texture = sphere[5]!.map!;
    const dispose = vi.spyOn(texture, 'dispose');
    node.dispose();
    expect([node.group.parent, node.planeGroup.parent]).toEqual([null, null]);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
