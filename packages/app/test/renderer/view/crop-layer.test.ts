// crop-layer.ts の辺の色・隠れた辺の点線・回転の取っ手(詳細設計 §58.15・§10.14.5)。WebGL を持たない three の群で試す。
import { GreaterDepth, LessEqualDepth, LineBasicMaterial, LineDashedMaterial, LineSegments, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { CROP_CORNER_BORDER, CROP_EDGE_COLOR, type CropBox, type PlacedCropHandle } from '../../../src/renderer/view/crop-box.ts';
import { CropLayer } from '../../../src/renderer/view/crop-layer.ts';

const BOX: CropBox = { center: [1, 2, 3], size: [2, 2, 2], yaw: 0.2 };

describe('UT-6526 CropLayer は edgeColor を渡すとその色で辺を描き、無ければ黄', () => {
  it('UT-6526 handles 空で edgeColor #7fd3ff と無し', () => {
    const layer = new CropLayer(new Scene(), new PerspectiveCamera());
    // 辺は実線と点線の 2 本(LineDashedMaterial は LineBasicMaterial の子)。どちらも同じ色。
    const edgeHex = (): string => {
      const lines = layer.materials().filter((m): m is LineBasicMaterial => m instanceof LineBasicMaterial);
      expect(lines.length).toBe(2);
      expect(lines[1]!.color.getHexString()).toBe(lines[0]!.color.getHexString());
      return `#${lines[0]!.color.getHexString()}`;
    };
    layer.update({ box: BOX, handles: [], hover: null, edgeColor: '#7fd3ff', metersPerPx: () => 0.01 });
    expect(layer.group.visible).toBe(true);
    expect(edgeHex()).toBe('#7fd3ff');
    layer.update({ box: BOX, handles: [], hover: null, metersPerPx: () => 0.01 });
    expect(edgeHex()).toBe(CROP_EDGE_COLOR);
    layer.dispose();
  });
});

describe('UT-7420 箱の辺は点群の手前の分を LessEqualDepth の実線、隠れた分を GreaterDepth の点線(0.07 m・0.05 m)で描き、深度を書かない。取っ手は深度で隠さない', () => {
  it('UT-7420 辺の 2 本の材質と取っ手の材質', () => {
    const layer = new CropLayer(new Scene(), new PerspectiveCamera());
    const corner: PlacedCropHandle = { handle: { kind: 'corner', corner: 7 }, point: { site: [2, 3, 4], px: [10, 10], depth: 5 } };
    layer.update({ box: BOX, handles: [corner], hover: null, metersPerPx: () => 0.01 });
    const lines = layer.group.children.filter((o): o is LineSegments => o instanceof LineSegments);
    expect(lines.length).toBe(2);
    const solid = lines.find((l) => !(l.material instanceof LineDashedMaterial))!;
    const dashed = lines.find((l) => l.material instanceof LineDashedMaterial)!;
    const sm = solid.material as LineBasicMaterial;
    const dm = dashed.material as LineDashedMaterial;
    expect([sm.depthTest, sm.depthWrite, sm.depthFunc, sm.transparent]).toEqual([true, false, LessEqualDepth, true]);
    expect([dm.depthTest, dm.depthWrite, dm.depthFunc, dm.transparent, dm.dashSize, dm.gapSize, dm.scale, dm.opacity]).toEqual([true, false, GreaterDepth, true, 0.07, 0.05, 1, 1]);
    // 破線の距離は点線の線にだけ求める(12 本の辺の 24 点)。
    expect(dashed.geometry.getAttribute('lineDistance')?.count).toBe(24);
    expect(solid.geometry.getAttribute('position').count).toBe(24);
    const meshes = layer.materials().filter((m) => !(m instanceof LineBasicMaterial));
    expect(meshes.length).toBeGreaterThan(0);
    for (const m of meshes) expect(m.depthTest).toBe(false);
    layer.dispose();
  });
});

describe('UT-7421 回転の取っ手は 2D と同じく、頂点と結ぶ黄の線・橙の丸・暗い縁(載せると白)・白の矢印と矢じりを、画面の px の大きさでカメラへ向けて描く', () => {
  const rotate: PlacedCropHandle = { handle: { kind: 'rotate', corner: 7 }, point: { site: [2, 3, 4], px: [130, 70], depth: 5 }, base: [100, 100] };
  const colors = (layer: CropLayer): string[] =>
    layer.group.children
      .filter((o): o is Mesh => o instanceof Mesh)
      .sort((a, b) => a.renderOrder - b.renderOrder)
      .map((o) => `#${(o.material as MeshBasicMaterial).color.getHexString()}`);
  it('UT-7421 載せていない・載せた', () => {
    const camera = new PerspectiveCamera();
    camera.quaternion.set(0, 0.6, 0, 0.8);
    const layer = new CropLayer(new Scene(), camera);
    layer.update({ box: BOX, handles: [rotate], hover: null, metersPerPx: () => 0.02 });
    expect(colors(layer)).toEqual([CROP_EDGE_COLOR, '#f2994a', CROP_CORNER_BORDER, '#ffffff', '#ffffff']);
    const meshes = layer.group.children.filter((o): o is Mesh => o instanceof Mesh);
    for (const m of meshes) {
      expect(m.scale.x).toBeCloseTo(0.02, 12);
      expect(m.quaternion.equals(camera.quaternion)).toBe(true);
      // 群は箱の中心にあり、取っ手は中心からの相対に置く。
      expect([m.position.x, m.position.y, m.position.z]).toEqual([1, 1, 1]);
    }
    // 結ぶ線は取っ手の面の上で頂点の px の差 (−30, 30) を局所の (−30, −30) にした所まで伸びる。
    const stalk = meshes.find((m) => m.renderOrder === 24)!;
    const pos = stalk.geometry.getAttribute('position');
    const xs = Array.from({ length: pos.count }, (_, i) => pos.getX(i));
    const ys = Array.from({ length: pos.count }, (_, i) => pos.getY(i));
    expect(Math.min(...xs)).toBeLessThan(-29);
    expect(Math.min(...ys)).toBeLessThan(-29);
    layer.update({ box: BOX, handles: [rotate], hover: { kind: 'rotate', corner: 7 }, metersPerPx: () => 0.02 });
    expect(colors(layer)).toEqual([CROP_EDGE_COLOR, '#f2994a', '#ffffff', '#ffffff', '#ffffff']);
    layer.dispose();
  });
});

describe('UT-7422 CropLayer は垂直変形の取っ手を回転の取っ手と同じ作法(結ぶ黄の線・紫の丸・暗い縁(載せると白)・白の上下の矢印)で描く', () => {
  const vertical: PlacedCropHandle = { handle: { kind: 'vertical', corner: 7 }, point: { site: [2, 3, 4], px: [158, 42], depth: 5 }, base: [100, 100] };
  const meshes = (layer: CropLayer): Mesh[] => layer.group.children.filter((o): o is Mesh => o instanceof Mesh).sort((a, b) => a.renderOrder - b.renderOrder);
  it('UT-7422 載せていない・載せた', () => {
    const layer = new CropLayer(new Scene(), new PerspectiveCamera());
    layer.update({ box: BOX, handles: [vertical], hover: null, metersPerPx: () => 0.02 });
    const list = meshes(layer);
    expect(list.map((o) => `#${(o.material as MeshBasicMaterial).color.getHexString()}`)).toEqual([CROP_EDGE_COLOR, '#bb6bd9', CROP_CORNER_BORDER, '#ffffff']);
    // 絵は縦の棒(2 つの三角形)と上下の矢じりの 4 つの三角形で、上下に対称。
    const icon = list[3]!.geometry.getAttribute('position');
    expect(icon.count).toBe(12);
    const ys = Array.from({ length: icon.count }, (_, i) => icon.getY(i));
    expect([Math.max(...ys), Math.min(...ys)]).toEqual([6.5, -6.5]);
    layer.update({ box: BOX, handles: [vertical], hover: { kind: 'vertical', corner: 7 }, metersPerPx: () => 0.02 });
    expect(`#${(meshes(layer)[2]!.material as MeshBasicMaterial).color.getHexString()}`).toBe('#ffffff');
    layer.dispose();
  });
});
