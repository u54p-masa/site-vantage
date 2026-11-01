// renderer/view/marker-layer.ts の色(詳細設計 §4.23・§5.33。test-unit/app-dataset-style.yml の UT-W293)。
// 実物の Scene に実物の MarkerLayer を置き、インスタンスの色と強調の円盤の色を読む(WebGL は要らない)。
import { Color, InstancedMesh, Mesh, OrthographicCamera, PerspectiveCamera, Scene, type MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { MarkerLayer } from '../../../src/renderer/view/marker-layer.ts';
import type { SummaryPanorama } from '../../../src/shared/summary.ts';

const K = ['#56b4e9', '#d55e00', '#009e73', '#ffaabb', '#0072b2', '#f0e442', '#cc79a7', '#e69f00', '#44bb99', '#dddddd'];

const pano = (dataset: number, x: number): SummaryPanorama => ({
  key: `${dataset}/00001`,
  dataset,
  index: 1,
  name: '00001',
  position: [x, 0, 1.6],
  quaternion: [1, 0, 0, 0],
  footprint: [x, 0, 0],
  hidden: false,
  hasNvr: true,
  floor: null,
});

/** 塗りの InstancedMesh(シーンの中で instanceColor を持つもの)。 */
const fillOf = (scene: Scene): InstancedMesh => scene.children.find((o): o is InstancedMesh => o instanceof InstancedMesh && (o.material as MeshBasicMaterial).transparent)!;
const instanceColors = (mesh: InstancedMesh): string[] =>
  Array.from({ length: mesh.count }, (_, i) => {
    const c = new Color();
    mesh.getColorAt(i, c);
    return `#${c.getHexString()}`;
  });
/** カーソルの強調の円盤(不透明の Mesh。輪ではない方)。 */
const hoverDisk = (scene: Scene): Mesh => scene.children.find((o): o is Mesh => o instanceof Mesh && !(o instanceof InstancedMesh) && o.geometry.type === 'CircleGeometry')!;

describe('UT-W293 MarkerLayer の色の書き換えは円盤を作り直さずにインスタンスの色とカーソルの強調の色を替え、色の表に無い位置は既定の色で描く', () => {
  it('UT-W293 1・2', () => {
    const scene = new Scene();
    const layer = new MarkerLayer(scene);
    layer.show([pano(0, 0), pano(1, 1), pano(5, 2)], true, new Map([[0, K[0]!], [1, K[1]!]]));
    expect(layer.setHover('0/00001')).toBe(true);
    const fill = fillOf(scene);
    expect(instanceColors(fill)).toEqual([K[0], K[1], K[5]]);
    const disk = hoverDisk(scene);
    expect([disk.visible, `#${(disk.material as MeshBasicMaterial).color.getHexString()}`]).toEqual([true, K[0]]);
    // a
    layer.setColors(new Map([[0, '#123456'], [1, K[1]!]]));
    expect(fillOf(scene)).toBe(fill);
    expect(instanceColors(fill)).toEqual(['#123456', K[1], K[5]]);
    expect(`#${(disk.material as MeshBasicMaterial).color.getHexString()}`).toBe('#123456');
  });
});

describe('UT-1532 MarkerLayer.pick は遠平面の外の地点を返さない(描かれていない地点を押して飛ばない)。オルソは変わらない', () => {
  const place = (cam: PerspectiveCamera | OrthographicCamera): void => {
    cam.up.set(0, 1, 0);
    cam.position.set(100, 0, 20);
    cam.lookAt(100, 0, 0);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
  };
  it('UT-1532 a〜c', () => {
    const layer = new MarkerLayer(new Scene());
    layer.show([pano(0, 100)], true);
    // a. 遠平面の内側は当たる。b. 外は当たらない
    const near = new PerspectiveCamera(60, 1, 0.1, 150);
    place(near);
    expect(layer.pick(near, 0, 0)).toBe('0/00001');
    const far = new PerspectiveCamera(60, 1, 0.1, 10);
    place(far);
    expect(layer.pick(far, 0, 0)).toBeNull();
    // c. オルソ(near −10000・far 10000)は当たる
    const ortho = new OrthographicCamera(-5, 5, 5, -5, -10000, 10000);
    place(ortho);
    expect(layer.pick(ortho, 0, 0)).toBe('0/00001');
  });
});

describe('UT-1580 MarkerLayer.pick はオルソで視線の面より手前(カメラの後ろ)の地点にも当たり、手前の地点を先に返す', () => {
  const top = (z: number): OrthographicCamera => {
    const cam = new OrthographicCamera(-5, 5, 5, -5, -10000, 10000);
    cam.up.set(0, 1, 0);
    cam.position.set(0, 0, z);
    cam.lookAt(0, 0, z - 1);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    return cam;
  };
  const at = (name: string, z: number): SummaryPanorama => ({ ...pano(0, 0), key: `0/${name}`, footprint: [0, 0, z] });

  it('UT-1580 a. カメラより 8 m 上の地点(描かれている)に当たる', () => {
    const layer = new MarkerLayer(new Scene());
    layer.show([at('above', 8)], true);
    expect(layer.pick(top(0), 0, 0)).toBe('0/above');
  });
  it('UT-1580 b. カメラの上と下に重なれば、描かれた手前(上)の地点を返す', () => {
    const layer = new MarkerLayer(new Scene());
    layer.show([at('below', -4), at('above', 8)], true);
    expect(layer.pick(top(0), 0, 0)).toBe('0/above');
  });
  it('UT-1580 c. 近い面の外の地点には当たらない', () => {
    const layer = new MarkerLayer(new Scene());
    layer.show([at('out', 10001)], true);
    expect(layer.pick(top(0), 0, 0)).toBeNull();
  });
  it('UT-1580 d. 透視はカメラの後ろの地点に当たらない', () => {
    const layer = new MarkerLayer(new Scene());
    layer.show([at('above', 8)], true);
    const cam = new PerspectiveCamera(60, 1, 0.1, 150);
    cam.up.set(0, 1, 0);
    cam.position.set(0, 0, 0);
    cam.lookAt(0, 0, -1);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    expect(layer.pick(cam, 0, 0)).toBeNull();
  });
});
