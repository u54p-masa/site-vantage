// PoiLayer(詳細設計 §9.4.5)。WebGL を持たない three の Scene の上で試す。
import { BufferAttribute, Points, Scene, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { POI_RENDER_ORDER, POI_STATE, PoiLayer } from '../../../src/renderer/view/poi-layer.ts';

describe('UT-685・UT-4040 PoiLayer は箱の最小の角を原点にした Float32 の頂点で 1 つの Points に描く', () => {
  it('位置・区画・状態・材質・状態だけの変更・空の列', () => {
    const scene = new Scene();
    const layer = new PoiLayer(scene);
    const a = { id: 1, location: [1_000_000.5, 2_000_000.25, 10] as const, slot: 3, state: POI_STATE.normal };
    const b = { id: 2, location: [1_000_010.5, 2_000_000.25, 12] as const, slot: -1, state: POI_STATE.selected, occlude: true };
    layer.setMarkers([a, b]);
    const points = scene.children.filter((o) => o instanceof Points);
    expect(points).toHaveLength(1);
    expect(points[0]).toBe(layer.points);
    expect(layer.points.position.toArray()).toEqual([1_000_000.5, 2_000_000.25, 10]);
    const position = layer.points.geometry.getAttribute('position') as BufferAttribute;
    expect(position.array).toBeInstanceOf(Float32Array);
    expect([...position.array.slice(0, 6)]).toEqual([0, 0, 0, 10, 0, 2]);
    expect([...(layer.points.geometry.getAttribute('aSlot') as BufferAttribute).array.slice(0, 2)]).toEqual([3, -1]);
    expect([...(layer.points.geometry.getAttribute('aState') as BufferAttribute).array.slice(0, 2)]).toEqual([POI_STATE.normal, POI_STATE.selected]);
    const material = layer.points.material as ShaderMaterial;
    // 隠れの判定は頂点の深度で行い(隠れない印は近平面へ置く)、深度は書かない(詳細設計 §33.8)。
    expect([material.depthTest, material.depthWrite, material.transparent]).toEqual([true, false, true]);
    expect([...(layer.points.geometry.getAttribute('aOcclude') as BufferAttribute).array.slice(0, 2)]).toEqual([0, 1]);
    expect(material.vertexShader).toContain('gl_Position.z = -gl_Position.w');
    expect(material.fragmentShader).not.toContain('length(p) > outer');
    expect(layer.points.renderOrder).toBe(POI_RENDER_ORDER);
    expect(POI_RENDER_ORDER).toBeGreaterThan(0);
    layer.setVisible(true);
    expect(layer.points.visible).toBe(true);
    // 状態だけの変更は同じ属性を書き換える。
    layer.setMarkers([{ ...a, state: POI_STATE.hover }, { ...b, state: POI_STATE.normal }]);
    expect(layer.points.geometry.getAttribute('position')).toBe(position);
    expect([...(layer.points.geometry.getAttribute('aState') as BufferAttribute).array.slice(0, 2)]).toEqual([POI_STATE.hover, POI_STATE.normal]);
    // 空の列でバッファを捨てる。
    const geometry = layer.points.geometry;
    layer.setMarkers([]);
    expect(layer.points.geometry).not.toBe(geometry);
    expect(layer.points.geometry.getAttribute('position')).toBeUndefined();
    expect(layer.count).toBe(0);
    expect(layer.points.visible).toBe(false);
    layer.dispose();
    expect(scene.children).not.toContain(layer.points);
  });

  it('区画を持たない iconId は −1', () => {
    expect(new PoiLayer(new Scene()).slotOf(5)).toBe(-1);
  });
});

describe('UT-4356 PoiLayer.setDepthTest は材質の深度の比較を入れ切りし、変わったときだけ材質を作り直させる', () => {
  it('既定は比べる・切る・同じ値・入れ直す', () => {
    const layer = new PoiLayer(new Scene());
    const material = layer.points.material as ShaderMaterial;
    expect(material.depthTest).toBe(true);
    const v0 = material.version;
    layer.setDepthTest(false);
    expect(material.depthTest).toBe(false);
    expect(material.version).toBe(v0 + 1);
    layer.setDepthTest(false);
    expect(material.version).toBe(v0 + 1);
    layer.setDepthTest(true);
    expect(material.depthTest).toBe(true);
    expect(material.version).toBe(v0 + 2);
    expect(material.depthWrite).toBe(false);
  });
});
