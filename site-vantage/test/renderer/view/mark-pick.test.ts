// mark-pick.ts(詳細設計 §21.4.17、機能設計 §20.5.10・§20.5.12。単体試験仕様 test-unit/pano-marks.yml)。
import { BoxGeometry, Color, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Sprite } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { MarkIdPass, decodeMarkId, encodeMarkId, type MarkPickRenderer } from '../../../src/renderer/view/mark-pick.ts';

describe('UT-4344 encodeMarkId と decodeMarkId は ID + 1 を 24 bit の色で往復し、透明・0 は null', () => {
  it('往復・境目・透明', () => {
    for (const id of [0, 1, 254, 255, 256, 65535, 65536, 0xfffffe - 1]) {
      const [r, g, b] = encodeMarkId(id);
      expect(decodeMarkId([r, g, b, 255])).toBe(id);
    }
    expect(encodeMarkId(0)).toEqual([1, 0, 0]);
    expect(encodeMarkId(255)).toEqual([0, 1, 0]);
    expect(decodeMarkId([0, 0, 0, 0])).toBeNull();
    expect(decodeMarkId([0, 0, 0, 255])).toBeNull();
    expect(decodeMarkId([5, 0, 0, 128])).toBeNull();
  });
});

describe('UT-4345 MarkIdPass は的の円盤と残すものだけを ID の色で描いて 1 画素を読み、見た目・視野・描く先・消す色を元へ戻す', () => {
  it('a 的が無い b 当たり c 何も無い d 深度の関数', () => {
    const scene = new Scene();
    scene.background = new Color(1, 1, 1);
    const group = new Group();
    const discA = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    const discB = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    discB.visible = false;
    const icon = new Sprite();
    const sphere = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    sphere.name = 'pano-depth-sphere';
    group.add(discA, discB, icon);
    scene.add(group, sphere);
    const matA = discA.material;
    const camera = new PerspectiveCamera(60, 2, 0.1, 100);
    const proj = camera.projectionMatrix.clone();
    let pixel = [0, 0, 0, 0];
    const seen: { visible: Record<string, boolean>; materialA: unknown; view: unknown; background: unknown; autoClear: boolean; target: unknown }[] = [];
    let current: unknown = 'screen';
    const order: string[] = [];
    const renderer = {
      autoClear: true,
      render: vi.fn(() => {
        order.push('render');
        seen.push({ visible: { a: discA.visible, b: discB.visible, icon: icon.visible, sphere: sphere.visible }, materialA: discA.material, view: camera.view && { ...camera.view }, background: scene.background, autoClear: renderer.autoClear, target: current });
      }),
      setRenderTarget: vi.fn((t: unknown) => (current = t)),
      getRenderTarget: () => current,
      clear: vi.fn(() => order.push('clear')),
      readRenderTargetPixels: vi.fn((_t: unknown, _x: number, _y: number, _w: number, _h: number, buf: Uint8Array) => buf.set(pixel)),
      getClearColor: (c: Color) => c.set(0.2, 0.3, 0.4),
      getClearAlpha: () => 1,
      setClearColor: vi.fn(),
    };
    const r = renderer as unknown as MarkPickRenderer;
    const pass = new MarkIdPass();
    const items = [
      { mesh: discA, id: 0 },
      { mesh: discB, id: 1 },
    ];
    const keep = (o: { name: string }) => o.name === 'pano-depth-sphere';
    // a
    expect(pass.pick(r, scene, camera, 800, 600, 10, 20, [], keep)).toBeNull();
    expect(renderer.render).not.toHaveBeenCalled();
    // b
    pixel = [...encodeMarkId(1), 255];
    expect(pass.pick(r, scene, camera, 800, 600, 10, 20, items, keep)).toBe(1);
    expect(seen[0]!.visible).toEqual({ a: true, b: true, icon: false, sphere: true });
    expect(seen[0]!.materialA).not.toBe(matA);
    const idColor = (seen[0]!.materialA as MeshBasicMaterial).color;
    expect([idColor.r * 255, idColor.g * 255, idColor.b * 255].map(Math.round)).toEqual([1, 0, 0]);
    expect(seen[0]!.view).toMatchObject({ fullWidth: 800, fullHeight: 600, offsetX: 10, offsetY: 20, width: 1, height: 1 });
    expect(seen[0]!.background).toBeNull();
    expect(seen[0]!.autoClear).toBe(false);
    expect(seen[0]!.target).not.toBe('screen');
    expect(order.slice(0, 2)).toEqual(['clear', 'render']);
    expect([discA.visible, discB.visible, icon.visible, sphere.visible]).toEqual([true, false, true, true]);
    expect(discA.material).toBe(matA);
    expect(camera.view === null || camera.view.enabled === false).toBe(true);
    camera.projectionMatrix.elements.forEach((v, i) => expect(v).toBeCloseTo(proj.elements[i]!, 9));
    expect(scene.background).not.toBeNull();
    expect(renderer.autoClear).toBe(true);
    expect(current).toBe('screen');
    expect(renderer.setClearColor).toHaveBeenLastCalledWith(expect.objectContaining({ r: 0.2 }), 1);
    // c
    pixel = [0, 0, 0, 0];
    expect(pass.pick(r, scene, camera, 800, 600, 10, 20, items, keep)).toBeNull();
    // d 深度の関数は印より先に描く先を当てて呼ばれる
    const depth = vi.fn(() => order.push('depth'));
    order.length = 0;
    pass.pick(r, scene, camera, 800, 600, 1, 2, items, keep, depth);
    expect(order).toEqual(['clear', 'depth', 'render']);
    pass.dispose();
  });
});
