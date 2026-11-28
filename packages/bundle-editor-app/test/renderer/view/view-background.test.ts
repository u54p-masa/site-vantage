// 点群表示の背景色(詳細設計 §4.69・§5.52。test-unit/app-view-background.yml の UT-1764〜UT-1766)。
// ViewController は view-harness の偽物(実物の型から Pick で導出)で渡す色を読み、CloudDepthPass は実物を render を記録する偽の renderer で動かす。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group, OrthographicCamera, PerspectiveCamera, Scene, Vector2, type Object3D, type Scene as ThreeScene, type WebGLRenderTarget } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CloudDepthPass, COPY_FRAGMENT_SHADER, EDL_FRAGMENT_SHADER, edlResponse, edlShade, type DepthOverlay, type DepthPassRenderer } from '../../../src/renderer/view/cloud-depth.ts';
import { equirectHarness } from './equirect-harness.ts';
import { controllerHarness } from './view-harness.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8');

describe('UT-1764 ViewController は点群表示の間だけ選んだ背景色をクリアの色にし、パノラマ表示と閉じた後は決まった色へ戻す', () => {
  it('UT-1764 1. 入る・選び直す・出る・もう一度入る', async () => {
    const h = equirectHarness();
    await h.open();
    h.clearColors.length = 0;
    h.background.cloud.set('#ffffff');
    // パノラマ表示の間に選んでも何も当てず、描き直しも求めない。
    const requestRender = vi.spyOn(h.engine, 'requestRender');
    h.controller.refreshCloudBackground();
    expect([h.clearColors, requestRender.mock.calls.length]).toEqual([[], 0]);
    h.controller.setMode('cloud');
    expect(h.clearColors).toEqual([0xffffff]);
    expect(h.engine.scene.background).toBeNull();
    // 点群表示で選び直すと、クリアの色を替えて描き直しを 1 回求める。
    h.background.cloud.set('#404040');
    requestRender.mockClear();
    h.controller.refreshCloudBackground();
    expect(h.clearColors).toEqual([0xffffff, 0x404040]);
    expect(requestRender.mock.calls.length).toBe(1);
    h.clearColors.length = 0;
    h.nav.setMode('pano');
    await h.settle();
    const back = h.pending().find((r) => r.args.level === 0);
    if (back !== undefined) await h.answer(back);
    expect(h.nav.mode()).toBe('pano');
    expect(h.clearColors).toEqual([0x202124]);
    h.clearColors.length = 0;
    h.nav.setMode('cloud');
    expect(h.clearColors).toEqual([0x404040]);
    h.dispose();
  });

  it('UT-1764 2. 点群表示のまま閉じると決まった色へ戻る', () => {
    const h = controllerHarness();
    h.background.cloud.set('#ffffff');
    h.controller.setMode('cloud');
    h.clearColors.length = 0;
    h.controller.setSummary(null);
    expect(h.clearColors).toEqual([0x202124]);
    expect(h.nav.mode()).toBe('pano');
    h.dispose();
  });

  it('UT-1764 3. Viewport の effect は色の変化で refreshCloudBackground を呼ぶ', () => {
    const src = read('packages/bundle-editor-app/src/renderer/app/viewport.ts');
    expect(src).toMatch(/effect\(\(\) => \{\s*this\.background\.cloud\(\);\s*untracked\(\(\) => this\.#controller\?\.refreshCloudBackground\(\)\);\s*\}\);/);
    expect(src).toContain('background: this.background,');
  });
});

/** render の時点の状態を記録する偽の renderer(実物の型から Pick で導出)。 */
class RecordingRenderer implements DepthPassRenderer {
  readonly log: string[] = [];
  autoClear = true;
  #target: WebGLRenderTarget | null = null;
  readonly scene: ThreeScene;
  constructor(scene: ThreeScene) {
    this.scene = scene;
  }
  getDrawingBufferSize(v: Vector2): Vector2 {
    return v.set(8, 6);
  }
  getPixelRatio(): number {
    return 1;
  }
  setRenderTarget(t: WebGLRenderTarget | null): void {
    this.#target = t;
  }
  render(scene: Object3D): void {
    const to = this.#target === null ? 'screen' : 'target';
    const what = scene === this.scene ? 'scene' : 'other';
    this.log.push(`${what}>${to}:clear=${this.autoClear}:bg=${this.scene.background === null ? 'none' : 'set'}`);
  }
}

function pass(edl: boolean, cloud = true) {
  const scene = new Scene();
  scene.background = null;
  const root = new Group();
  const group = new Group();
  scene.add(root, group);
  const layer: DepthOverlay = { group, setCloudDepth: () => undefined };
  const p = new CloudDepthPass();
  p.setOverlay(layer, () => cloud);
  if (edl) p.setEdl(root);
  return { p, scene, r: new RecordingRenderer(scene) };
}

describe('UT-1765 点群表示の背景は EDL の ON / OFF のどちらも、クリアの色で塗った描画先から来る', () => {
  const FIRST = 'scene>target:clear=true:bg=none';

  it.each([
    ['OFF・透視', false, new PerspectiveCamera()],
    ['OFF・オルソ', false, new OrthographicCamera()],
    ['ON・透視', true, new PerspectiveCamera()],
    ['ON・オルソ', true, new OrthographicCamera()],
  ])('UT-1765 1. %s', (_name, edl, camera) => {
    const h = pass(edl);
    h.p.render(h.r, h.scene, camera);
    // 最初の段が autoClear で描画先をクリアの色に塗り、画面の段はそれを写す。後の段は autoClear 偽で塗り直さない。
    expect(h.r.log).toEqual(
      edl
        ? [FIRST, 'other>screen:clear=true:bg=none', 'scene>screen:clear=false:bg=none', 'other>screen:clear=false:bg=none']
        : [FIRST, 'other>screen:clear=true:bg=none', 'other>screen:clear=false:bg=none'],
    );
    expect(h.scene.background).toBeNull();
    h.p.dispose();
  });

  it('UT-1765 2. 描き方はクリアの色に触らず、写す段は描画先の色をそのまま出す(色の換算の式が無い)', () => {
    const src = read('packages/bundle-editor-app/src/renderer/view/cloud-depth.ts');
    expect(src).not.toContain('setClearColor');
    expect(src).not.toContain('colorspace_fragment');
    expect(COPY_FRAGMENT_SHADER).toContain('gl_FragColor = texture2D(tColor, vUv);');
    expect(read('packages/bundle-editor-app/src/renderer/view/view-engine.ts')).toContain('ColorManagement.enabled = false;');
  });

  it('UT-1765 3. setMode は scene.background を外してクリアの色を当てる', () => {
    const src = read('packages/bundle-editor-app/src/renderer/view/view-controller.ts');
    expect(src).toMatch(/this\.#engine\.scene\.background = null;\s*this\.#applyCloudBackground\(\);/);
    expect(src.match(/setClearColor\(/g)).toHaveLength(3);
  });
});

describe('UT-1766 エッジの強調は点の有無を深度だけで決め、背景の色を見ない', () => {
  it('UT-1766 1. 点の有無の判定と陰の掛け方の原文', () => {
    const g = EDL_FRAGMENT_SHADER;
    expect(g).toContain('bool has = zc < 1.0;');
    expect(g).toContain('float zn = texture2D(tDepth, p / uSize).x;');
    expect(g).toContain('gl_FragColor = vec4(color.rgb * shade, color.a);');
    // color を読むのは取り出しと最後の掛け算の 2 か所だけ(判定と和に入らない)。
    expect(g.split('\n').filter((l) => /\bcolor\b/.test(l)).map((l) => l.trim())).toEqual(['vec4 color = texture2D(tColor, uv);', 'gl_FragColor = vec4(color.rgb * shade, color.a);']);
  });

  it('UT-1766 2. 近くに点の無い背景の画素は陰が 1 で、背景の色のまま', () => {
    expect(edlShade(edlResponse(null, new Array<null>(8).fill(null)))).toBe(1);
  });

  it('UT-1766 3. 点に接する背景の画素は暗くなる(点の輪郭。背景の色によらない)', () => {
    const neighbours = [1, null, null, null, null, null, null, null];
    expect(edlResponse(null, neighbours)).toBe(100 / 8);
    expect(edlShade(edlResponse(null, neighbours))).toBe(Math.exp(-300 * (100 / 8)));
  });
});
