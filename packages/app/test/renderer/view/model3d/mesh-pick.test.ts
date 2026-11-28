// mesh-pick.ts(詳細設計 §14.6.3、機能設計 §13.19.1)。WebGL の無い three の Scene で、実物の Model3dLayer に置いたモデルを拾う。期待値は既知の交点で、式を通さずに作る。
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, Quaternion, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../../src/shared/node-box.ts';
import { meshPickable, pickMesh } from '../../../../src/renderer/view/model3d/mesh-pick.ts';
import { Model3dLayer } from '../../../../src/renderer/view/model3d/model3d-layer.ts';
import { pickNearest } from '../../../../src/renderer/view/pick.ts';
import { cloudPickable } from '../../../../src/renderer/view/pick.ts';
import { createViewCamera } from '../../../../src/renderer/view/view-engine.ts';
import { writeCloudCamera } from '../../../../src/renderer/view/cloud-navigator.ts';
import { boxMesh, cameraAt, nodeOf, queryAt, queryFor } from './input-fakes.ts';

const NO_CORRECTION = { leftToRight: false, upCorrection: 'none', originCorrection: 'none' } as const;

function newLayer(): Model3dLayer {
  return new Model3dLayer({ scene: new Scene(), beforeEachRender: () => () => true, requestRender: () => undefined });
}

const place = (layer: Model3dLayer, id: string, mesh: Mesh, p: Vec3, o: { visible?: boolean; quaternion?: Quaternion; scale?: Vec3 } = {}): void => {
  const q = o.quaternion ?? new Quaternion();
  layer.add(id, mesh, NO_CORRECTION, { position: p, quaternion: [q.x, q.y, q.z, q.w], scale: o.scale ?? [1, 1, 1] }, { visible: o.visible ?? true });
};

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** 局所の平面 x + y = 0 の上の三角形(インデックスなし・法線の属性なし)。局所の原点を含む。 */
function slantedTriangle(): Mesh {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([2, -2, -2, -2, 2, -2, 0, 0, 2]), 3));
  return new Mesh(g, new MeshBasicMaterial());
}

describe('mesh-pick', () => {
  it('UT-1483 meshPickable は表示中のモデルの中身の面の最も手前の交点を返し、補助の表示・非表示・読み込み中を辿らない', () => {
    for (const origin of [
      [0, 0, 0],
      [1e6, 1e6, 10],
    ] as Vec3[]) {
      const layer = newLayer();
      // 手前から: 補助の表示(y = 2)・非表示のモデル(y = 3)・読み込み中のモデル(層に無い、y = 4)・表示中の箱 A(y = 6)・表示中の箱 B(y = 9)。
      const helper = boxMesh([4, 0.2, 4]);
      helper.position.set(...add(origin, [0, 2, 0]));
      layer.overlay.add(helper);
      place(layer, 'hidden', boxMesh(), add(origin, [0, 3, 0]), { visible: false });
      const loading = boxMesh();
      loading.position.set(...add(origin, [0, 4, 0]));
      layer.root.parent!.add(loading);
      place(layer, 'A', boxMesh(), add(origin, [0, 6, 0]));
      place(layer, 'B', boxMesh(), add(origin, [0, 9, 0]));
      // B に手動のバウンディングボックス(補助の表示)を出しても当たりは変わらない。
      layer.setBoundingBox('B', true);

      const hit = pickMesh(layer, queryAt(100, 100, origin));
      expect(hit).not.toBeNull();
      expect(hit!.id).toBe('A');
      expect(hit!.source).toBe('mesh');
      const expected = add(origin, [0, 5.5, 0]);
      for (let i = 0; i < 3; i++) expect(Math.abs(hit!.point[i]! - expected[i]!), `${origin} ${i}`).toBeLessThanOrEqual(0.001);
      // meshPickable も同じ当たりで、ID を持たない。
      const viaPickable = meshPickable(layer).pick(queryAt(100, 100, origin));
      expect(viaPickable).toEqual({ point: hit!.point, depth: hit!.depth, source: 'mesh', normal: hit!.normal });
      // 何も無い位置は当たりなし。
      expect(pickMesh(layer, queryAt(0, 0, origin))).toBeNull();
    }
  });

  it('UT-1484 メッシュの当たりの奥行きは点群と同じ尺度で、法線はサイト座標でカメラの側を向く', () => {
    // 1. 奥行きが −(V × p).z。
    const layer = newLayer();
    place(layer, 'M', boxMesh([1, 2, 1]), [0.2, 8, 0.1]);
    const q = queryAt(100, 100, [0, 0, 0]);
    const hit = pickMesh(layer, q)!;
    const camera = createViewCamera();
    camera.aspect = 1;
    writeCloudCamera(cameraAt(), camera);
    const v = new Vector3(...hit.point).applyMatrix4(camera.matrixWorldInverse);
    expect(hit.depth).toBeCloseTo(-v.z, 9);
    expect(hit.depth).toBeCloseTo(7, 9);

    // 2. a は点(5 m)、b はメッシュ(5 m)を採る。
    const scenario = (cloudY: number, meshY: number) => {
      const l = newLayer();
      place(l, 'M', boxMesh([1, 0.0001, 1]), [0, meshY, 0]);
      const cloud = cloudPickable({ drawnNodes: () => [nodeOf([[0, cloudY, 0]])] });
      return pickNearest([cloud, meshPickable(l)], queryAt(100, 100));
    };
    const a = scenario(5, 7);
    expect(a!.source).toBe('cloud');
    expect(a!.depth).toBeCloseTo(5, 6);
    const b = scenario(7, 5);
    expect(b!.source).toBe('mesh');
    expect(b!.depth).toBeCloseTo(5, 3);

    // 3. 外側を Z まわり 90° に回し、スケール (2, 1, 1) にしたモデルの面(局所の法線 (1, 1, 0)/√2)。
    // スケールの後の法線は (1/2, 1, 0) の向き、回した後は (−1, 1/2, 0) の向き。
    const l = newLayer();
    place(l, 'S', slantedTriangle(), [0, 5, 0], { quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2), scale: [2, 1, 1] });
    const axis = new Vector3(-1, 0.5, 0).normalize();
    for (const [cam, toward] of [
      [cameraAt([0, 0, 0]), new Vector3(0, -1, 0)],
      [{ position: [0, 10, 0], yaw: -90, pitch: 0, fov: 90 }, new Vector3(0, 1, 0)],
    ] as const) {
      const h = pickMesh(l, queryFor(cam, 100, 100))!;
      expect(h).not.toBeNull();
      h.point.forEach((c, i) => expect(c).toBeCloseTo([0, 5, 0][i]!, 9));
      const n = new Vector3(...h.normal!);
      expect(n.length()).toBeCloseTo(1, 12);
      expect(Math.abs(n.dot(axis))).toBeCloseTo(1, 12);
      expect(n.dot(toward)).toBeGreaterThan(0);
    }
  });

  it('UT-W872 mesh-pick の分岐', () => {
    // モデルが 0 件。
    expect(pickMesh(newLayer(), queryAt(100, 100))).toBeNull();
    // 全部非表示。
    const hidden = newLayer();
    place(hidden, 'H1', boxMesh(), [0, 5, 0], { visible: false });
    place(hidden, 'H2', boxMesh(), [0, 8, 0], { visible: false });
    expect(pickMesh(hidden, queryAt(100, 100))).toBeNull();
    expect(meshPickable(hidden).pick(queryAt(100, 100))).toBeNull();
    // 法線の属性が無い・インデックスなしのジオメトリでも当たり、法線は三角形から作る。
    const l = newLayer();
    const tri = slantedTriangle();
    expect(tri.geometry.getAttribute('normal')).toBeUndefined();
    expect(tri.geometry.getIndex()).toBeNull();
    place(l, 'T', tri, [0, 5, 0]);
    const h = pickMesh(l, queryAt(100, 100))!;
    expect(h.id).toBe('T');
    const n = new Vector3(...h.normal!);
    expect(Math.abs(n.dot(new Vector3(1, 1, 0).normalize()))).toBeCloseTo(1, 12);
    expect(n.y).toBeLessThan(0);
    // インデックスありの箱(BoxGeometry)も当たる。
    expect(boxMesh().geometry.getIndex()).not.toBeNull();
    // 近平面より手前の当たりは採らない。
    const near = newLayer();
    place(near, 'N', boxMesh([1, 0.01, 1]), [0, 0.05, 0]);
    expect(pickMesh(near, queryAt(100, 100))).toBeNull();
  });
});
