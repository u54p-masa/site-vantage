// renderer/view/pano-node.ts の PanoNode の置き方(詳細設計 §4.23。test-unit/app-renderer.yml の UT-513)。WebGL なしで three の Group と頂点を読む。
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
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
