// エッジの強調(詳細設計 §47.5)。式は bundle-editor の cloud-depth.ts と同じ値、描く順は偽の renderer で見る。
import { Group, Object3D, PerspectiveCamera, Scene, Vector2, Color, type Mesh, type ShaderMaterial, type WebGLRenderTarget } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CLOUD_EDL, CloudEdlPass, EDL_FRAGMENT_SHADER, edlDepth, edlOffsets, edlOrthoRef, edlRadius, edlResponse, edlShade, edlShadeAt, needsTarget, viewDepth, type EdlPassRenderer } from '../../../src/renderer/view/cloud-edl.ts';

describe('cloud-edl', () => {
  it('UT-5913 エッジの強調の式は bundle-editor と同じ値を返す', () => {
    expect(CLOUD_EDL).toEqual({ strength: 1.0, radiusPx: 1.4, neighbours: 8, scale: 300, noPoint: 100, orthoDistPerHeight: 0.6516 });
    expect(edlDepth(1, 0.1, 100, false, 1)).toBeNull();
    expect(edlDepth(0.5, 0.1, 100, false, 1)).toBeCloseTo(Math.log2(viewDepth(0.5, 0.1, 100, false)));
    expect(viewDepth(0.5, 0.1, 100, true)).toBeCloseTo(50.05);
    expect(edlDepth(0.5, 0.1, 100, true, 2)).toBeCloseTo(50.05 / (2 * Math.LN2));
    expect(edlOrthoRef(10)).toBeCloseTo(6.516);
    expect(edlRadius(2)).toBeCloseTo(2.8);
    const offsets = edlOffsets(2);
    expect(offsets).toHaveLength(8);
    for (const [x, y] of offsets) expect(Math.hypot(x, y)).toBeCloseTo(2);
    expect(offsets[0]![0]).toBeCloseTo(2);
    expect(edlResponse(5, [4, 6, null])).toBeCloseTo(1 / 3);
    expect(edlResponse(null, [4, null])).toBeCloseTo(CLOUD_EDL.noPoint / 2);
    expect(edlResponse(5, [])).toBe(0);
    expect(edlShade(0)).toBe(1);
    expect(edlShade(0.01)).toBeCloseTo(Math.exp(-3));
    const cam = { near: 0.1, far: 100, ortho: false, orthoRef: 1 };
    expect(edlShadeAt(new Array(9).fill(0.5), 3, 3, 1, 1, 1, cam)).toBe(1);
    // 真ん中だけ奥(深度が大きい)なら陰が付く。
    const step = new Array(9).fill(0.5);
    step[4] = 0.99;
    expect(edlShadeAt(step, 3, 3, 1, 1, 1, cam)).toBeLessThan(1);
    expect(EDL_FRAGMENT_SHADER).toContain('gl_FragDepth = zc');
    expect(needsTarget(null, 1, 1)).toBe(true);
    expect(needsTarget({ width: 2, height: 2 }, 2, 2)).toBe(false);
  });

  it('UT-5914 CloudEdlPass は切り・根が見えないなら 1 回だけ描き、入れると 3 段で描いて元へ戻し、大きさが変われば作り直し、切ると捨てる', () => {
    const scene = new Scene();
    scene.background = new Color(0, 0, 0);
    const root = new Group();
    const marker = new Object3D();
    scene.add(root, marker);
    const camera = new PerspectiveCamera();
    let size = { x: 100, y: 50 };
    const calls: { target: unknown; scene: unknown; visible: boolean[]; background: unknown; autoClear: boolean }[] = [];
    let current: unknown = null;
    const renderer = {
      autoClear: true,
      render: vi.fn((s: Scene) => calls.push({ target: current, scene: s, visible: scene.children.map((c) => c.visible), background: scene.background, autoClear: renderer.autoClear })),
      setRenderTarget: vi.fn((t: unknown) => (current = t)),
      getDrawingBufferSize: (v: Vector2) => v.set(size.x, size.y),
      getPixelRatio: () => 1,
    };
    const targets: { width: number; height: number; dispose: ReturnType<typeof vi.fn>; depthTexture: { dispose: ReturnType<typeof vi.fn> }; texture: object }[] = [];
    const factory = (width: number, height: number): WebGLRenderTarget => {
      const t = { width, height, dispose: vi.fn(), depthTexture: { dispose: vi.fn() }, texture: {} };
      targets.push(t);
      return t as unknown as WebGLRenderTarget;
    };
    const pass = new CloudEdlPass(factory);
    const r = renderer as unknown as EdlPassRenderer;
    pass.render(r, scene, camera);
    expect(calls).toHaveLength(1);
    expect(pass.edl).toBe(false);

    pass.setEdl(root);
    root.visible = false;
    pass.render(r, scene, camera);
    expect(calls).toHaveLength(2);
    root.visible = true;

    calls.length = 0;
    pass.render(r, scene, camera);
    expect(calls).toHaveLength(3);
    expect(calls[0]!.target).toBe(targets[0]);
    expect(calls[0]!.visible).toEqual([true, false]);
    expect(calls[1]!.scene).not.toBe(scene);
    expect(calls[1]!.target).toBeNull();
    expect(calls[2]!.scene).toBe(scene);
    expect(calls[2]!.visible).toEqual([false, true]);
    expect(calls[2]!.background).toBeNull();
    expect(calls[2]!.autoClear).toBe(false);
    expect(scene.children.map((c) => c.visible)).toEqual([true, true]);
    expect(scene.background).not.toBeNull();
    expect(renderer.autoClear).toBe(true);
    expect(targets).toHaveLength(1);

    pass.render(r, scene, camera);
    expect(targets).toHaveLength(1);
    size = { x: 200, y: 50 };
    pass.render(r, scene, camera);
    expect(targets).toHaveLength(2);
    expect(targets[0]!.dispose).toHaveBeenCalled();
    pass.setEdl(null);
    expect(targets[1]!.dispose).toHaveBeenCalled();
    expect(pass.target).toBeNull();
    pass.dispose();
  });
  it('UT-6518 CloudEdlPass.render の size を渡すと描画先とシェーダの uSize にその大きさを使い、無ければ描画バッファの大きさ', () => {
    const scene = new Scene();
    const root = new Group();
    scene.add(root);
    const camera = new PerspectiveCamera();
    const sizes: Vector2[] = [];
    const renderer = {
      autoClear: true,
      render: vi.fn((s: Scene) => {
        // 2 段目(陰を掛ける四角)の uSize を控える。
        if (s !== scene) sizes.push(((s.children[0] as Mesh).material as ShaderMaterial).uniforms['uSize']!.value.clone());
      }),
      setRenderTarget: vi.fn(),
      getDrawingBufferSize: (v: Vector2) => v.set(400, 300),
      getPixelRatio: () => 1,
    };
    const made: { width: number; height: number }[] = [];
    const factory = (width: number, height: number): WebGLRenderTarget => {
      made.push({ width, height });
      return { width, height, dispose: vi.fn(), depthTexture: { dispose: vi.fn() }, texture: {} } as unknown as WebGLRenderTarget;
    };
    const pass = new CloudEdlPass(factory);
    pass.setEdl(root);
    const r = renderer as unknown as EdlPassRenderer;
    pass.render(r, scene, camera, null, { width: 100, height: 50 });
    expect(made).toEqual([{ width: 100, height: 50 }]);
    expect([sizes[0]!.x, sizes[0]!.y]).toEqual([100, 50]);
    pass.render(r, scene, camera);
    expect(made).toEqual([{ width: 100, height: 50 }, { width: 400, height: 300 }]);
    expect([sizes[1]!.x, sizes[1]!.y]).toEqual([400, 300]);
    pass.dispose();
  });
});
