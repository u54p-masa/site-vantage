// renderer/view/cloud-depth.ts(詳細設計 §4.43・§5.38。test-unit/app-volume-occlusion.yml の UT-943〜UT-949)。
// 判定の純関数は数値で、シェーダは原文で、描き方は renderer の口(DepthPassRenderer)を記録する偽物で確かめる。WebGL は使わない。
import { describe, expect, it } from 'vitest';
import { DepthTexture, Group, OrthographicCamera, PerspectiveCamera, Scene, Texture, Vector2, WebGLRenderTarget, type Object3D } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { CLOUD_HIDE } from '../../../src/renderer/edit/edit-look.ts';
import {
  CLOUD_HIDE_GLSL,
  CloudDepthPass,
  FACE_FRAGMENT_SHADER,
  createDepthTarget,
  applyCloudDepth,
  createCloudHideUniforms,
  hideMargin,
  isBehindCloud,
  needsTarget,
  spreadDepth,
  spreadRadius,
  viewDepth,
  withCloudHide,
  type CloudDepth,
  type DepthOverlay,
  type DepthPassRenderer,
} from '../../../src/renderer/view/cloud-depth.ts';

const near = (a: number, b: number, eps = 1e-9): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(eps);
/** 奥行き d(m)→ パースペクティブの窓の深度(viewDepth の逆)。 */
const zOf = (d: number, n: number, f: number): number => (f * (d - n)) / (d * (f - n));

describe('UT-943 窓の深度から奥行きへ: パースペクティブは n·f / (f − z(f − n))、オルソは n + z(f − n)', () => {
  it('UT-943 1・2', () => {
    near(viewDepth(0, 0.1, 10000, false), 0.1);
    near(viewDepth(1, 0.1, 10000, false), 10000, 1e-6);
    for (const d of [0.5, 3, 30, 300]) near(viewDepth(zOf(d, 0.1, 10000), 0.1, 10000, false), d, 1e-6 * d);
    near(viewDepth(0, -10000, 10000, true), -10000);
    near(viewDepth(0.5, -10000, 10000, true), 0);
    near(viewDepth(1, -10000, 10000, true), 10000);
  });
});

describe('UT-944 広げた深度は半径 r px の円の中の最小で、円の外と描画先の外の画素は数えない', () => {
  // 9 × 9 の深度(どこも 1 = 点なし)に 1 画素だけ 0.5 を置く。
  const grid = (x: number, y: number, z = 0.5): Float32Array => {
    const a = new Float32Array(81).fill(1);
    a[y * 9 + x] = z;
    return a;
  };
  it('UT-944 1. 中心 (4,4)・r 3: 距離 3 の (7,4)・(4,1) は入り、(7,5)(距離 √10)と (6,6)(距離 √8)は (6,6) だけ入る', () => {
    expect(spreadDepth(grid(7, 4), 9, 9, 4, 4, 3)).toBe(0.5);
    expect(spreadDepth(grid(4, 1), 9, 9, 4, 4, 3)).toBe(0.5);
    expect(spreadDepth(grid(6, 6), 9, 9, 4, 4, 3)).toBe(0.5);
    expect(spreadDepth(grid(7, 5), 9, 9, 4, 4, 3)).toBe(1);
    expect(spreadDepth(grid(8, 4), 9, 9, 4, 4, 3)).toBe(1);
  });
  it('UT-944 2. 最小を採り、r 0 は自分の画素だけ、端の画素は描画先の外を数えない', () => {
    const a = grid(5, 4, 0.75);
    a[3 * 9 + 4] = 0.25;
    expect(spreadDepth(a, 9, 9, 4, 4, 3)).toBe(0.25);
    expect(spreadDepth(grid(5, 4), 9, 9, 4, 4, 0)).toBe(1);
    expect(spreadDepth(grid(4, 4), 9, 9, 4, 4, 0)).toBe(0.5);
    expect(spreadDepth(grid(0, 0), 9, 9, 0, 0, 3)).toBe(0.5);
    expect(spreadDepth(grid(8, 8), 9, 9, 8, 8, 3)).toBe(0.5);
  });
});

describe('UT-945 点群の裏か: 自分の奥行き − 点群の奥行きが余裕(奥行きの 1.5% と 0.02 m の大きいほう)を超えたら裏、ちょうどは裏でない、点が無ければ裏でない', () => {
  const n = 0.1;
  const f = 10000;
  const behind = (frag: number, cloud: number): boolean => isBehindCloud(zOf(frag, n, f), zOf(cloud, n, f), n, f, false);
  it('UT-945 1. 余裕の値: 10 m で 0.15 m、1 m で 0.02 m(下限)、境目は 0.02 ÷ 0.015 ≒ 1.333 m', () => {
    near(hideMargin(10), 0.15);
    near(hideMargin(1), 0.02);
    near(hideMargin(0.02 / 0.015), 0.02);
    near(hideMargin(-10), 0.15);
  });
  it('UT-945 2. 10 m の点群に対し 10.14 m は見え、10.16 m は裏。1 m の点群に対し 1.01 m は見え、1.03 m は裏。手前は見える', () => {
    expect(behind(10.14, 10)).toBe(false);
    expect(behind(10.16, 10)).toBe(true);
    expect(behind(1.01, 1)).toBe(false);
    expect(behind(1.03, 1)).toBe(true);
    expect(behind(5, 10)).toBe(false);
  });
  it('UT-945 3. 点が無い(1 以上)は奥でも裏でない。オルソは線形の奥行きで比べる', () => {
    expect(isBehindCloud(0.999, 1, n, f, false)).toBe(false);
    // オルソ −10000〜10000: z 0.5 は 0 m、z 0.5 + 0.03 / 20000 は 0.03 m(余裕 0.02 を超える)、0.01 m は超えない。
    expect(isBehindCloud(0.5 + 0.03 / 20000, 0.5, -10000, 10000, true)).toBe(true);
    expect(isBehindCloud(0.5 + 0.01 / 20000, 0.5, -10000, 10000, true)).toBe(false);
  });
});

describe('UT-946 広げる半径は画面の px × 画素比を丸めて描画先の px の上限で挟み、深度を渡すと uniform を書き、null で判定を切る', () => {
  it('UT-946 1. 画素比 1 → 3、1.5 → 5(4.5 を丸め)、2 → 6、3 → 8(上限)、0 → 0', () => {
    expect([1, 1.5, 2, 3, 0].map(spreadRadius)).toEqual([3, 5, 6, 8, 0]);
    expect(CLOUD_HIDE.spreadPx * 3).toBeGreaterThan(CLOUD_HIDE.maxSpreadPx);
  });
  it('UT-946 2. applyCloudDepth', () => {
    const u = createCloudHideUniforms();
    expect(u.uHideOn.value).toBe(false);
    const texture = new Texture();
    const depth: CloudDepth = { texture, width: 640, height: 480, near: 0.1, far: 10000, ortho: true, pixelRatio: 2 };
    applyCloudDepth(u, depth);
    expect([u.uHideOn.value, u.uHideDepth.value, u.uHideSize.value.toArray(), u.uHideRadius.value, u.uHideNear.value, u.uHideFar.value, u.uHideOrtho.value]).toEqual([
      true,
      texture,
      [640, 480],
      6,
      0.1,
      10000,
      true,
    ]);
    expect([u.uHideRel.value, u.uHideMin.value]).toEqual([CLOUD_HIDE.marginRel, CLOUD_HIDE.marginMinM]);
    applyCloudDepth(u, null);
    expect([u.uHideOn.value, u.uHideDepth.value]).toEqual([false, null]);
  });
});

describe('UT-947 シェーダの原文: 判定の GLSL は純関数と同じ式で、見える所は裏を捨て、裏の所は裏でない所を捨てる。面の原文も裏を捨てる', () => {
  it('UT-947 1. GLSL の式', () => {
    for (const line of [
      'if (uHideOrtho) return uHideNear + z * (uHideFar - uHideNear);',
      'return (uHideNear * uHideFar) / (uHideFar - z * (uHideFar - uHideNear));',
      'if (!uHideOn) return false;',
      'if (dx * dx + dy * dy > r * r) continue;',
      'if (p.x < 0.0 || p.y < 0.0 || p.x >= uHideSize.x || p.y >= uHideSize.y) continue;',
      'zc = min(zc, texture2D(uHideDepth, p / uHideSize).x);',
      'if (zc >= 1.0) return false;',
      'return hideViewDepth(gl_FragCoord.z) - cloud > max(uHideMin, uHideRel * abs(cloud));',
    ])
      expect(CLOUD_HIDE_GLSL).toContain(line);
  });
  it('UT-947 2. LineMaterial の原文へ差し込む: main の前に判定、main の頭に捨てる行。main が無い・2 つは投げる', () => {
    const source = new LineMaterial().fragmentShader;
    for (const [part, discard] of [
      ['visible', 'if (behindCloud()) discard;'],
      ['hidden', 'if (!behindCloud()) discard;'],
    ] as const) {
      const out = withCloudHide(source, part);
      const main = out.indexOf('void main() {');
      expect(out.indexOf('bool behindCloud()')).toBeLessThan(main);
      expect(out.slice(main).split('\n')[1]!.trim()).toBe(discard);
      expect(out.split('void main() {')).toHaveLength(2);
    }
    expect(() => withCloudHide('void f() {}', 'visible')).toThrow();
    expect(() => withCloudHide('void main() {}\nvoid main() {}', 'visible')).toThrow();
    expect(FACE_FRAGMENT_SHADER).toContain('if (behindCloud()) discard;');
    expect(FACE_FRAGMENT_SHADER).toContain('gl_FragColor = vec4(uColor, uOpacity);');
  });
});

/** renderer の口の呼び出しを記録する偽物(実物の WebGLRenderer の口から型を取る)。 */
class FakeRenderer implements DepthPassRenderer {
  readonly log: string[] = [];
  autoClear = true;
  size = new Vector2(800, 600);
  pixelRatio = 1;
  readonly #names: Map<Object3D, string>;
  readonly #edit: Object3D;
  /** names は描いたものの呼び名(無ければ copy)、edit は記録の中で見えているかを出す編集の層。 */
  constructor(names: Map<Object3D, string>, edit: Object3D) {
    this.#names = names;
    this.#edit = edit;
  }
  render(scene: Object3D): void {
    this.log.push(`render:${this.#names.get(scene) ?? 'copy'}:autoClear=${this.autoClear}:edit=${this.#edit.visible}`);
  }
  setRenderTarget(target: WebGLRenderTarget | null): void {
    this.log.push(target === null ? 'target:null' : `target:${target.width}x${target.height}`);
  }
  getDrawingBufferSize(out: Vector2): Vector2 {
    return out.copy(this.size);
  }
  getPixelRatio(): number {
    return this.pixelRatio;
  }
}

function setup(cloud: { value: boolean }) {
  const scene = new Scene();
  const group = new Group();
  scene.add(group);
  const depths: (CloudDepth | null)[] = [];
  const layer: DepthOverlay = { group, setCloudDepth: (d) => void depths.push(d) };
  const names = new Map<Object3D, string>([
    [scene, 'scene'],
    [group, 'edit'],
  ]);
  const renderer = new FakeRenderer(names, group);
  const made: WebGLRenderTarget[] = [];
  const disposed: WebGLRenderTarget[] = [];
  const pass = new CloudDepthPass((w, h) => {
    const t = new WebGLRenderTarget(w, h, { depthTexture: new DepthTexture(w, h) });
    t.addEventListener('dispose', () => void disposed.push(t));
    made.push(t);
    return t;
  });
  pass.setOverlay(layer, () => cloud.value);
  return { scene, group, depths, renderer, made, disposed, pass };
}

describe('UT-948 点群表示のときだけ、層を隠したシーンを描画先へ描き、画面へ写し、深度を渡して層だけを autoClear なしで描く。ほかは 1 回で描く', () => {
  it('UT-948 1. パノラマ表示(問いが偽)は scene を 1 回描くだけで描画先を作らず、深度を渡さない', () => {
    const h = setup({ value: false });
    h.pass.render(h.renderer, h.scene, new PerspectiveCamera());
    expect(h.renderer.log).toEqual(['render:scene:autoClear=true:edit=true']);
    expect([h.made.length, h.depths.length, h.pass.target]).toEqual([0, 0, null]);
  });
  it('UT-948 2. 点群表示の順と、渡す深度(大きさ・カメラの近い面と遠い面・オルソか・画素比)', () => {
    const h = setup({ value: true });
    h.renderer.pixelRatio = 2;
    const camera = new PerspectiveCamera(60, 1, 0.1, 10000);
    h.pass.render(h.renderer, h.scene, camera);
    expect(h.renderer.log).toEqual([
      'target:800x600',
      'render:scene:autoClear=true:edit=false',
      'target:null',
      'render:copy:autoClear=true:edit=true',
      'render:edit:autoClear=false:edit=true',
    ]);
    expect(h.renderer.autoClear).toBe(true);
    expect(h.group.visible).toBe(true);
    const d = h.depths[0]!;
    expect([h.depths.length, d.texture, d.width, d.height, d.near, d.far, d.ortho, d.pixelRatio]).toEqual([1, h.made[0]!.depthTexture, 800, 600, 0.1, 10000, false, 2]);
    h.pass.render(h.renderer, h.scene, new OrthographicCamera(-1, 1, 1, -1, -10000, 10000));
    expect([h.depths[1]!.ortho, h.depths[1]!.near, h.depths[1]!.far]).toEqual([true, -10000, 10000]);
  });
});

describe('UT-949 描画先は描画バッファの大きさに合わせ、変わったときだけ作り直す。点群表示を出る・層を外すと null を渡して描画先を捨てる', () => {
  it('UT-949 1. needsTarget', () => {
    expect(needsTarget(null, 800, 600)).toBe(true);
    expect(needsTarget({ width: 800, height: 600 }, 800, 600)).toBe(false);
    expect(needsTarget({ width: 800, height: 600 }, 801, 600)).toBe(true);
    expect(needsTarget({ width: 800, height: 600 }, 800, 601)).toBe(true);
  });
  it('UT-949 2. 同じ大きさは使い回し、変われば前を捨てて作り直す', () => {
    const h = setup({ value: true });
    const cam = new PerspectiveCamera();
    h.pass.render(h.renderer, h.scene, cam);
    h.pass.render(h.renderer, h.scene, cam);
    expect([h.made.length, h.disposed.length]).toEqual([1, 0]);
    h.renderer.size = new Vector2(1600, 1200);
    h.pass.render(h.renderer, h.scene, cam);
    expect([h.made.length, h.disposed, h.made[1]!.width, h.made[1]!.height]).toEqual([2, [h.made[0]], 1600, 1200]);
    expect(h.pass.target).toBe(h.made[1]);
  });
  it('UT-949 3. 点群表示を出た最初の描画で null を渡して捨て、次からは渡さない。層を外したときも null を渡す', () => {
    const cloud = { value: true };
    const h = setup(cloud);
    const cam = new PerspectiveCamera();
    h.pass.render(h.renderer, h.scene, cam);
    cloud.value = false;
    h.pass.render(h.renderer, h.scene, cam);
    h.pass.render(h.renderer, h.scene, cam);
    expect([h.depths.length, h.depths[1], h.disposed, h.pass.target]).toEqual([2, null, [h.made[0]], null]);
    cloud.value = true;
    h.pass.render(h.renderer, h.scene, cam);
    h.pass.setOverlay(null);
    expect([h.depths.length, h.depths[3], h.disposed.length, h.pass.target]).toEqual([4, null, 2, null]);
    h.renderer.log.length = 0;
    h.pass.render(h.renderer, h.scene, cam);
    expect(h.renderer.log).toEqual(['render:scene:autoClear=true:edit=true']);
  });
  it('UT-949 4. 既定の描画先は MSAA 4 と描画先の大きさの深度テクスチャを持つ。問いを渡さない層は描画先を使わず、片付けは深度を渡していれば null を渡して捨てる', () => {
    const t = createDepthTarget(320, 200);
    expect([t.width, t.height, t.samples, t.depthBuffer, t.depthTexture instanceof DepthTexture, t.depthTexture?.image.width, t.depthTexture?.image.height]).toEqual([320, 200, 4, true, true, 320, 200]);
    t.dispose();
    const depths: (CloudDepth | null)[] = [];
    const group = new Group();
    const scene = new Scene();
    scene.add(group);
    const renderer = new FakeRenderer(new Map<Object3D, string>([[scene, 'scene']]), group);
    const plain = new CloudDepthPass();
    plain.setOverlay({ group, setCloudDepth: (d) => void depths.push(d) });
    plain.render(renderer, scene, new PerspectiveCamera());
    expect([renderer.log, depths, plain.target]).toEqual([['render:scene:autoClear=true:edit=true'], [], null]);
    plain.dispose();
    expect(depths).toEqual([]);
    const h = setup({ value: true });
    h.pass.render(h.renderer, h.scene, new PerspectiveCamera());
    h.pass.dispose();
    expect([h.depths.length, h.depths[1], h.disposed, h.pass.target]).toEqual([2, null, [h.made[0]], null]);
  });
});
