// mark-composite.ts と cloud-edl.ts の出力の描画先(詳細設計 §21.4.16、機能設計 §20.5.12。単体試験仕様 test-unit/pano-marks.yml)。
import { AmbientLight, BoxGeometry, Group, Line, BufferGeometry, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, Points, Scene, Color, Vector2, type WebGLRenderTarget } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CloudEdlPass, viewDepth, type EdlPassRenderer } from '../../../src/renderer/view/cloud-edl.ts';
import { MarkComposite, biasedDepth, compositeDepth, hasVisibleMesh, type CompositeRenderer, type SolidRenderer } from '../../../src/renderer/view/mark-composite.ts';
import { Model3dLayer } from '../../../src/renderer/view/model3d/model3d-layer.ts';

/** 透視の奥行き v(m)の窓の深度。 */
const zOf = (v: number, near: number, far: number): number => (far * (v - near)) / (v * (far - near));

describe('UT-4342 biasedDepth は窓の深度を視線の奥へ bias m 寄せ、透視・平行投影の式に合い、点の無い画素は 1、遠平面を越えれば 1', () => {
  it('a 透視・b 平行投影・c 点の無い画素・d 遠平面の先・e 寄せ 0', () => {
    const z5 = zOf(5, 0.1, 1000);
    expect(viewDepth(biasedDepth(z5, 0.1, 1000, false, 0.3), 0.1, 1000, false)).toBeCloseTo(5.3, 6);
    expect(biasedDepth(0.25, 0.1, 1000, true, 0.3)).toBeCloseTo(0.25 + 0.3 / 999.9, 12);
    expect(biasedDepth(0.9999999, 0.1, 1000, true, 0.3)).toBe(1);
    expect(biasedDepth(1, 0.1, 1000, false, 0.3)).toBe(1);
    expect(biasedDepth(1.2, 0.1, 1000, true, 0.3)).toBe(1);
    expect(biasedDepth(zOf(999.9, 0.1, 1000), 0.1, 1000, false, 0.3)).toBe(1);
    expect(biasedDepth(z5, 0.1, 1000, false, 0)).toBeCloseTo(z5, 9);
  });
});

describe('UT-4343 MarkComposite は描画先を大きさで作り直し、compose で写してから印を地なし・消さずに描いて元へ戻し、描画先が無ければ偽', () => {
  const fakeTargets = () => {
    const targets: { width: number; height: number; dispose: ReturnType<typeof vi.fn>; depthTexture: { dispose: ReturnType<typeof vi.fn> }; texture: object }[] = [];
    const factory = (width: number, height: number): WebGLRenderTarget => {
      const t = { width, height, dispose: vi.fn(), depthTexture: { dispose: vi.fn() }, texture: {} };
      targets.push(t);
      return t as unknown as WebGLRenderTarget;
    };
    return { targets, factory };
  };

  it('a 描画先の前・b 作り直し・c 写す段 → before → 印・d 捨てる', () => {
    const { targets, factory } = fakeTargets();
    const calls: { scene: Scene; target: unknown; autoClear: boolean; background: unknown }[] = [];
    let current: unknown = 'x';
    const marks = new Scene();
    marks.background = new Color(1, 0, 0);
    const renderer = {
      autoClear: true,
      render: vi.fn((s: Scene) => calls.push({ scene: s, target: current, autoClear: renderer.autoClear, background: marks.background })),
      setRenderTarget: vi.fn((t: unknown) => (current = t)),
    };
    const r = renderer as unknown as CompositeRenderer;
    const order: string[] = [];
    const layer = { scene: marks, before: () => order.push(`before:${calls.length}`) };
    const comp = new MarkComposite(factory);
    const persp = new PerspectiveCamera(60, 1, 0.2, 500);
    // a
    expect(comp.compose(r, layer, persp)).toBe(false);
    expect(calls).toHaveLength(0);
    expect(comp.ready(10, 10)).toBe(false);
    // b
    const t1 = comp.target(10, 10);
    expect(comp.target(10, 10)).toBe(t1);
    expect(comp.ready(10, 10)).toBe(true);
    expect(comp.ready(20, 10)).toBe(false);
    const t2 = comp.target(20, 10);
    expect(t2).not.toBe(t1);
    expect(targets[0]!.dispose).toHaveBeenCalled();
    expect(targets[0]!.depthTexture.dispose).toHaveBeenCalled();
    // c 透視
    expect(comp.compose(r, layer, persp)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.scene).not.toBe(marks);
    expect(calls[0]!.target).toBeNull();
    const quad = calls[0]!.scene.children[0] as unknown as { material: { uniforms: Record<string, { value: unknown }> } };
    const u = quad.material.uniforms;
    expect(u['tColor']!.value).toBe(targets[1]!.texture);
    expect(u['tDepth']!.value).toBe(targets[1]!.depthTexture);
    expect([u['uNear']!.value, u['uFar']!.value, u['uOrtho']!.value, u['uBias']!.value]).toEqual([0.2, 500, false, 0.3]);
    expect(order).toEqual(['before:1']);
    expect(calls[1]!.scene).toBe(marks);
    expect(calls[1]!.autoClear).toBe(false);
    expect(calls[1]!.background).toBeNull();
    expect(renderer.autoClear).toBe(true);
    expect(marks.background).not.toBeNull();
    // c 平行投影
    const ortho = new OrthographicCamera(-1, 1, 1, -1, 1, 50);
    expect(comp.compose(r, layer, ortho)).toBe(true);
    expect([u['uNear']!.value, u['uFar']!.value, u['uOrtho']!.value]).toEqual([1, 50, true]);
    // d
    comp.dispose();
    expect(targets[1]!.dispose).toHaveBeenCalled();
    expect(comp.ready(20, 10)).toBe(false);
  });

  it('CloudEdlPass.render は出力の描画先があれば、切りでも 3 段でもそこへ描いて最後に画面へ戻す', () => {
    const { factory } = fakeTargets();
    const scene = new Scene();
    const root = new Group();
    scene.add(root);
    const out = { name: 'out' };
    const calls: unknown[] = [];
    let current: unknown = null;
    const renderer = {
      autoClear: true,
      render: vi.fn(() => calls.push(current)),
      setRenderTarget: vi.fn((t: unknown) => (current = t)),
      getDrawingBufferSize: (v: Vector2) => v.set(8, 4),
      getPixelRatio: () => 1,
    };
    const pass = new CloudEdlPass(factory);
    const r = renderer as unknown as EdlPassRenderer;
    const camera = new PerspectiveCamera();
    pass.render(r, scene, camera, out as unknown as WebGLRenderTarget);
    expect(calls).toEqual([out]);
    expect(current).toBeNull();
    pass.setEdl(root);
    calls.length = 0;
    pass.render(r, scene, camera, out as unknown as WebGLRenderTarget);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toBe(pass.target);
    expect(calls[1]).toBe(out);
    expect(calls[2]).toBe(out);
    expect(current).toBeNull();
    pass.dispose();
  });
});

describe('UT-4350 compositeDepth は寄せた描画先の深度と置いた物の深度(寄せ無し)の小さいほう、hasVisibleMesh は見える Mesh を根の下に持つか', () => {
  it('a 置いた物なし・b 置いた物が手前・c 置いた物が奥・d 点の無い画素・e 見える Mesh・f 親が隠れる・g Mesh でないものだけ・h 根が隠れる', () => {
    const z5 = zOf(5, 0.1, 1000);
    const z5b = biasedDepth(z5, 0.1, 1000, false, 0.3);
    // a
    expect(compositeDepth(z5, null, 0.1, 1000, false, 0.3)).toBe(z5b);
    // b 奥行き 5.1 m の面(寄せた 5.3 m より手前)
    const s51 = zOf(5.1, 0.1, 1000);
    expect(compositeDepth(z5, s51, 0.1, 1000, false, 0.3)).toBe(s51);
    // c 奥行き 6 m の面
    expect(compositeDepth(z5, zOf(6, 0.1, 1000), 0.1, 1000, false, 0.3)).toBe(z5b);
    // d 点の無い画素でも置いた物の面で隠す
    expect(compositeDepth(1, s51, 0.1, 1000, false, 0.3)).toBe(s51);
    expect(compositeDepth(1, null, 0.1, 1000, false, 0.3)).toBe(1);
    // e
    const root = new Group();
    const inner = new Group();
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    inner.add(mesh);
    root.add(inner);
    expect(hasVisibleMesh(root)).toBe(true);
    // f
    inner.visible = false;
    expect(hasVisibleMesh(root)).toBe(false);
    // g
    const other = new Group();
    other.add(new Points(new BufferGeometry()), new Line(new BufferGeometry()), new Group());
    expect(hasVisibleMesh(other)).toBe(false);
    // h
    inner.visible = true;
    root.visible = false;
    expect(hasVisibleMesh(root)).toBe(false);
  });
});

describe('UT-4351 MarkComposite.drawSolids は登録された根だけを色を書かずに合成の描画先と同じ大きさの深度だけの描画先へ描いて元へ戻し、写す段と当たりに置いた物の深度を渡す', () => {
  const fake = () => {
    const made: { width: number; height: number; dispose: ReturnType<typeof vi.fn>; depthTexture: { dispose: ReturnType<typeof vi.fn> }; texture: object }[] = [];
    const factory = (width: number, height: number): WebGLRenderTarget => {
      const t = { width, height, dispose: vi.fn(), depthTexture: { dispose: vi.fn() }, texture: {} };
      made.push(t);
      return t as unknown as WebGLRenderTarget;
    };
    return { made, factory };
  };

  it('a 合成の描画先の前・b 描く根が無い・c 描く・d 写す段と当たり・e 見えなくなったら捨てる・f 大きさが変われば作り直す', () => {
    const main = fake();
    const solid = fake();
    const comp = new MarkComposite(main.factory, solid.factory);
    const scene = new Scene();
    scene.background = new Color(0, 0, 1);
    const cloud = new Group();
    const light = new AmbientLight();
    const model = new Group();
    model.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    const empty = new Group();
    const nested = new Group();
    nested.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    const hiddenOther = new Group();
    hiddenOther.visible = false;
    cloud.add(nested);
    scene.add(cloud, light, model, empty, hiddenOther);
    const log: string[] = [];
    let current: unknown = 'x';
    const renderer = {
      autoClear: false,
      render: vi.fn((s: Scene) =>
        log.push(
          `render:${current === null ? 'null' : current === solid.made.at(-1) ? 'solid' : 'other'}:${s.children.map((c) => (c.visible ? 1 : 0)).join('')}:bg=${s.background === null ? 'null' : 'set'}:auto=${renderer.autoClear}`,
        ),
      ),
      setRenderTarget: vi.fn((t: unknown) => (current = t)),
      state: { buffers: { color: { setMask: vi.fn((m: boolean) => log.push(`mask:${m}`)), setLocked: vi.fn((l: boolean) => log.push(`lock:${l}`)) } } },
    };
    const r = renderer as unknown as SolidRenderer;
    const camera = new PerspectiveCamera(60, 1, 0.2, 500);
    // a
    expect(comp.drawSolids(r, scene, [model], camera)).toBe(false);
    expect(log).toEqual([]);
    expect(comp.solid).toBe(false);
    // b 見える Mesh の無い根・シーンの直下でない根
    comp.target(8, 4);
    expect(comp.drawSolids(r, scene, [empty, nested], camera)).toBe(false);
    expect(solid.made).toHaveLength(0);
    // c
    expect(comp.drawSolids(r, scene, new Set([model, empty]), camera)).toBe(true);
    expect(solid.made).toHaveLength(1);
    expect([solid.made[0]!.width, solid.made[0]!.height]).toEqual([8, 4]);
    // 子の並び: cloud・light・model・empty・hiddenOther。描く間は model と光源だけが見える。
    expect(log).toEqual(['mask:false', 'lock:true', 'render:solid:01100:bg=null:auto=true', 'lock:false', 'mask:true']);
    expect(scene.children.map((c) => c.visible)).toEqual([true, true, true, true, false]);
    expect(scene.background).not.toBeNull();
    expect(renderer.autoClear).toBe(false);
    expect(current).toBeNull();
    expect(comp.solid).toBe(true);
    // d
    const marks = { scene: new Scene(), before: () => undefined };
    comp.compose(renderer as unknown as CompositeRenderer, marks, camera);
    const quad = (renderer.render.mock.calls.at(-2)![0] as Scene).children[0] as unknown as { material: { uniforms: Record<string, { value: unknown }> } };
    expect(quad.material.uniforms['tSolid']!.value).toBe(solid.made[0]!.depthTexture);
    expect(quad.material.uniforms['uSolid']!.value).toBe(true);
    // e
    model.visible = false;
    expect(comp.drawSolids(r, scene, [model], camera)).toBe(false);
    expect(solid.made[0]!.dispose).toHaveBeenCalled();
    expect(solid.made[0]!.depthTexture.dispose).toHaveBeenCalled();
    comp.depthAt(renderer as unknown as CompositeRenderer, camera, 0.5, 0.5);
    expect(quad.material.uniforms['tSolid']!.value).toBeNull();
    expect(quad.material.uniforms['uSolid']!.value).toBe(false);
    // f
    model.visible = true;
    comp.drawSolids(r, scene, [model], camera);
    comp.target(16, 8);
    expect(comp.solid).toBe(false);
    comp.drawSolids(r, scene, [model], camera);
    expect([solid.made.at(-1)!.width, solid.made.at(-1)!.height]).toEqual([16, 8]);
    comp.dispose();
    expect(solid.made.at(-1)!.dispose).toHaveBeenCalled();
  });
});

describe('UT-4352 Model3dLayer は遮蔽の深度に入れる根を登録し、dispose で外す', () => {
  it('Model3dLayer は作ったときに根を registerOccluder で登録し、dispose で外す(口の無いエンジンでは登録しない)', () => {
    const scene = new Scene();
    const off = vi.fn();
    const registerOccluder = vi.fn(() => off);
    const layer = new Model3dLayer({ scene, beforeEachRender: () => () => true, requestRender: () => undefined, registerOccluder });
    expect(registerOccluder).toHaveBeenCalledWith(layer.root);
    expect(layer.root.parent).toBe(scene);
    layer.dispose();
    expect(off).toHaveBeenCalledTimes(1);
    const bare = new Model3dLayer({ scene: new Scene(), beforeEachRender: () => () => true, requestRender: () => undefined });
    expect(() => bare.dispose()).not.toThrow();
  });
});
