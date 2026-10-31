// renderer/view/equirect-view.ts の描き方と view-engine.ts の描く関数の差し替え口(詳細設計 §4.39。test-unit/app-pano-equirect.yml の UT-W303)。
// WebGL を持たないので、呼び出しを順に記録する偽の WebGLRenderer(実物の口だけ)を使う。ViewEngine は three の WebGLRenderer を偽物に差し替えて作る。
import { describe, expect, it, vi } from 'vitest';
import type { Camera, Color, ColorRepresentation, Object3D, Scene, WebGLRenderer } from 'three';

const log: string[] = [];

/** 呼び出しを記録する偽の WebGLRenderer(EquirectView と ViewEngine が使う実物の口だけ)。 */
class FakeRenderer {
  autoClear = true;
  outputColorSpace = '';
  readonly domElement: unknown;
  constructor(params: { canvas?: unknown } = {}) {
    this.domElement = params.canvas;
  }
  getClearColor(target: Color): Color {
    return target;
  }
  getClearAlpha(): number {
    return 1;
  }
  setClearColor(color: ColorRepresentation): void {
    log.push(`clearColor:${typeof color === 'number' ? color.toString(16) : 'restore'}`);
  }
  clear(): void {
    log.push('clear');
  }
  setScissor(x: number, y: number, w: number, h: number): void {
    log.push(`scissor:${x},${y},${w},${h}`);
  }
  setScissorTest(on: boolean): void {
    log.push(`scissorTest:${on}`);
  }
  render(scene: Scene, camera: Camera): void {
    const shown = scene.children.filter((c: Object3D) => c.visible).length;
    log.push(`render:${scene.uuid}:${camera.type}:${camera.position.x},${camera.position.y}:${this.autoClear}:${shown}`);
  }
  setPixelRatio(): void {}
  getPixelRatio(): number {
    return 1;
  }
  setSize(): void {}
  dispose(): void {}
}

vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: FakeRenderer }));

const { EquirectView, PLANE_BACKGROUND } = await import('../../../src/renderer/view/equirect-view.ts');
const { ViewEngine } = await import('../../../src/renderer/view/view-engine.ts');
const { WHEEL_ZOOM_RATE } = await import('../../../src/renderer/view/equirect-plane.ts');

describe('UT-W303 EquirectView は scissor を外して全面を消し、窓に scissor をかけて段ごとに 3 回を消さずに描いて外し、ViewEngine は描く関数を差し替え・戻せる', () => {
  it('UT-W303 1. 描き方の順', () => {
    const view = new EquirectView();
    view.setViewSize(720, 480);
    // (370, 20)・z 4: 画面の中心で倍率を 4 にしてから(中心は動かない)、中心を (370, 20) へ。
    view.wheel(360, 240, -Math.log(4) / WHEEL_ZOOM_RATE);
    view.setCenterX(370);
    view.centerOn(20, -370);
    expect(view.state.zoom).toBeCloseTo(4, 9);
    expect([view.state.xc, view.state.yc]).toEqual([370, 20]);
    log.length = 0;
    view.render(new FakeRenderer() as unknown as WebGLRenderer);
    expect(log.slice(0, 5)).toEqual(['scissorTest:false', `clearColor:${PLANE_BACKGROUND.toString(16)}`, 'clear', 'scissor:0,0,720,480', 'scissorTest:true']);
    const renders = log.filter((l) => l.startsWith('render:'));
    // 描く順の段(タイル・重ね表示・編集の層)ごとに 3 回。どれも消さずに(autoClear 偽)、段ごとに 1 つの段だけを見せる。
    expect(renders).toHaveLength(9);
    for (const r of renders) expect(r.endsWith(':false:1')).toBe(true);
    const xs = renders.map((r) => r.split(':')[3]!);
    for (let tier = 0; tier < 3; tier++) expect(new Set(xs.slice(tier * 3, tier * 3 + 3))).toEqual(new Set(['-350,20', '10,20', '370,20']));
    const firstRender = log.indexOf(renders[0]!);
    const lastRender = log.lastIndexOf(renders[8]!);
    expect(log.slice(firstRender, lastRender + 1).filter((l) => !l.startsWith('render:'))).toEqual([]);
    expect(log.slice(lastRender + 1)).toContain('scissorTest:false');
    // 段の見せ方は描いた後に元へ戻す。
    expect([view.tiles.visible, view.overlays.visible, view.edits.visible]).toEqual([true, true, true]);
  });

  it('UT-W303 2. ViewEngine の描く関数の差し替え', () => {
    const frames: ((now: number) => void)[] = [];
    const parent = { clientWidth: 720, clientHeight: 480 };
    const canvas = Object.assign(new EventTarget(), { parentElement: parent, clientWidth: 720, clientHeight: 480 });
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        disconnect(): void {}
      },
    );
    try {
      const engine = new ViewEngine(canvas as unknown as HTMLCanvasElement);
      const view = new EquirectView();
      view.setViewSize(720, 480);
      const step = (): void => {
        for (const f of frames.splice(0)) f(0);
      };
      step();
      log.length = 0;
      engine.setDraw(() => view.render(engine.renderer));
      step();
      const first = log.filter((l) => l.startsWith('render:'));
      expect(first.length).toBeGreaterThan(0);
      for (const r of first) expect(r.split(':')[1]).toBe(view.scene.uuid);
      log.length = 0;
      engine.setDraw(null);
      step();
      const second = log.filter((l) => l.startsWith('render:'));
      expect(second).toHaveLength(1);
      expect(second[0]!.split(':').slice(1, 3)).toEqual([engine.scene.uuid, 'PerspectiveCamera']);
      engine.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
