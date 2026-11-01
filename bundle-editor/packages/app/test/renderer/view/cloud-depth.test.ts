// renderer/view/cloud-depth.ts(詳細設計 §4.43・§5.38。test-unit/app-volume-occlusion.yml の UT-943〜UT-949・UT-1040〜UT-1046)。
// 判定の純関数は数値で、シェーダは原文で、描き方は renderer の口(DepthPassRenderer)を記録する偽物で確かめる。WebGL は使わない。
import { describe, expect, it } from 'vitest';
import { AlwaysDepth, Color, DepthTexture, Group, Mesh, OrthographicCamera, PerspectiveCamera, Scene, ShaderMaterial, Texture, Vector2, WebGLRenderTarget, type Object3D } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { CLOUD_HIDE } from '../../../src/renderer/edit/edit-look.ts';
import {
  CLOUD_EDL,
  CLOUD_HIDE_GLSL,
  COPY_FRAGMENT_SHADER,
  CloudDepthPass,
  EDL_FRAGMENT_SHADER,
  edlDepth,
  edlOffsets,
  edlOrthoRef,
  edlRadius,
  edlResponse,
  edlShade,
  edlShadeAt,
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
      ['visible', 'if (behindVolume()) discard;'],
      ['hidden', 'if (!behindVolume()) discard;'],
    ] as const) {
      const out = withCloudHide(source, part);
      const main = out.indexOf('void main() {');
      expect(out.indexOf('bool behindCloud()')).toBeLessThan(main);
      expect(out.slice(main).split('\n')[1]!.trim()).toBe(discard);
      expect(out.split('void main() {')).toHaveLength(2);
    }
    expect(() => withCloudHide('void f() {}', 'visible')).toThrow();
    expect(() => withCloudHide('void main() {}\nvoid main() {}', 'visible')).toThrow();
    expect(FACE_FRAGMENT_SHADER).toContain('if (behindVolume()) discard;');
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

// ---- エッジの強調(Eye-Dome Lighting。詳細設計 §4.43・§5.38) ----

describe('UT-1040 エッジの強調の値は CLOUD_EDL の 1 か所にあり、Potree 1.8 の既定(強さ 1.0・半径 1.4 px・近傍 8・係数 300・点なし 100)と完全一致', () => {
  it('UT-1040', () => {
    expect(CLOUD_EDL).toEqual({ strength: 1.0, radiusPx: 1.4, neighbours: 8, scale: 300, noPoint: 100, orthoDistPerHeight: 0.6516 });
    // オルソの比は縦の画角 75° の透視で同じ縦の長さが入る距離。
    near(CLOUD_EDL.orthoDistPerHeight, 1 / (2 * Math.tan((37.5 * Math.PI) / 180)), 1e-4);
  });
});

describe('UT-1041 陰を比べる値: 透視は奥行きの log2、オルソは奥行き ÷ (距離 × ln 2)、点が無ければ null。半径は px × 画素比、近傍は等しい角度で 8 つ', () => {
  it('UT-1041 1. edlDepth・edlOrthoRef', () => {
    for (const d of [0.5, 1, 4, 30]) near(edlDepth(zOf(d, 0.1, 10000), 0.1, 10000, false, 1)!, Math.log2(d), 1e-6);
    expect(edlDepth(1, 0.1, 10000, false, 1)).toBeNull();
    expect(edlDepth(1.5, -10000, 10000, true, 10)).toBeNull();
    // オルソ: 0.5 は奥行き 0、0.5 + 0.1 ÷ 20000 は 0.1 m 奥。差は 0.1 ÷ (10 × ln 2)。
    near(edlDepth(0.5, -10000, 10000, true, 10)!, 0);
    near(edlDepth(0.5 + 0.1 / 20000, -10000, 10000, true, 10)!, 0.1 / (10 * Math.LN2), 1e-9);
    near(edlDepth(0.25, -10000, 10000, true, 10)!, -5000 / (10 * Math.LN2), 1e-6);
    near(edlOrthoRef(20), 20 * 0.6516);
  });
  it('UT-1041 2. edlRadius・edlOffsets', () => {
    expect([edlRadius(1), edlRadius(2), edlRadius(1.5)]).toEqual([1.4, 2.8, 1.4 * 1.5]);
    const o = edlOffsets(2);
    expect(o).toHaveLength(8);
    const want: [number, number][] = [[2, 0], [Math.SQRT2, Math.SQRT2], [0, 2], [-Math.SQRT2, Math.SQRT2], [-2, 0], [-Math.SQRT2, -Math.SQRT2], [0, -2], [Math.SQRT2, -Math.SQRT2]];
    o.forEach(([x, y], i) => {
      near(x, want[i]![0], 1e-12);
      near(y, want[i]![1], 1e-12);
    });
  });
});

describe('UT-1042 応答は周りより奥にある分の和を近傍の数で割り、点の無い画素は点のある近傍ごとに 100 を足す。陰は exp(−強さ × 300 × 応答)', () => {
  it('UT-1042 1. edlResponse', () => {
    const eight = (v: number | null): (number | null)[] => Array<number | null>(8).fill(v);
    expect(edlResponse(3, eight(3))).toBe(0);
    expect(edlResponse(3, eight(4))).toBe(0);
    expect(edlResponse(3, [2, 2.5, 3, 4, null, null, null, null])).toBe((1 + 0.5) / 8);
    expect(edlResponse(null, [2, null, null, null, null, null, null, null])).toBe(100 / 8);
    expect(edlResponse(null, [2, 5, null, null, null, null, null, null])).toBe(200 / 8);
    expect(edlResponse(null, eight(null))).toBe(0);
    expect(edlResponse(3, eight(null))).toBe(0);
    expect(edlResponse(3, [])).toBe(0);
  });
  it('UT-1042 2. edlShade と境目', () => {
    expect(edlShade(0)).toBe(1);
    near(edlShade(1 / 300), Math.exp(-1));
    near(edlShade(1 / 300, 2), Math.exp(-2));
    near(edlShade(1 / 600, 0.5), Math.exp(-0.25));
    // 点の無い画素の縁は、点のある近傍 1 つでほぼ 0(真っ黒)。
    expect(edlShade(100 / 8)).toBeLessThan(1e-100);
    expect(edlShade(0, 0)).toBe(1);
  });
});

describe('UT-1043 画素の陰: 近傍は画素の中心からずらして切り捨てた画素で、描画先の外は点なし。段差の奥側だけが暗く、点の縁の外側の点なしの画素は黒、点の無い所は 1', () => {
  // 5 × 5 の窓の深度(透視 0.1〜10000)。
  const cam = { near: 0.1, far: 10000, ortho: false, orthoRef: 1 };
  // 窓の深度は 64 ビットで持つ(log の差が小さいので 32 ビットの丸めを避ける)。
  const grid = (fill: (x: number, y: number) => number | null): Float64Array => {
    const a = new Float64Array(25);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) a[y * 5 + x] = fill(x, y) === null ? 1 : zOf(fill(x, y)!, 0.1, 10000);
    return a;
  };
  it('UT-1043 1. 平らな面は 1、半径 1.4 は 8 近傍の画素を読む', () => {
    const flat = grid(() => 5);
    near(edlShadeAt(flat, 5, 5, 2, 2, 1.4, cam), 1, 1e-9);
    // 中心だけが 10 m(周りは 5 m): 8 近傍がどれも 1 だけ手前なので応答は log2(10/5) = 1。
    const hole = grid((x, y) => (x === 2 && y === 2 ? 10 : 5));
    near(edlShadeAt(hole, 5, 5, 2, 2, 1.4, cam), Math.exp(-300), 1e-12);
    // 半径 0.4 は自分の画素だけを読む(差 0)。
    near(edlShadeAt(hole, 5, 5, 2, 2, 0.4, cam), 1, 1e-9);
  });
  it('UT-1043 2. 段差: x ≤ 1 は 4 m、x ≥ 2 は 4.04 m。奥側の x = 2 だけが暗く、手前側の x = 1 は 1', () => {
    const step = grid((x) => (x <= 1 ? 4 : 4.04));
    const darker = edlShadeAt(step, 5, 5, 2, 2, 1.4, cam);
    near(darker, Math.exp(-300 * ((3 * Math.log2(4.04 / 4)) / 8)), 1e-9);
    expect(darker).toBeLessThan(0.7);
    near(edlShadeAt(step, 5, 5, 1, 2, 1.4, cam), 1, 1e-9);
    near(edlShadeAt(step, 5, 5, 3, 2, 1.4, cam), 1, 1e-9);
  });
  it('UT-1043 3. 点の無い画素: 点に接すれば 0、接しなければ 1。描画先の外は点なしとみなす', () => {
    const dot = grid((x, y) => (x === 2 && y === 2 ? 5 : null));
    expect(edlShadeAt(dot, 5, 5, 1, 1, 1.4, cam)).toBeLessThan(1e-100);
    expect(edlShadeAt(dot, 5, 5, 0, 0, 1.4, cam)).toBe(1);
    near(edlShadeAt(dot, 5, 5, 2, 2, 1.4, cam), 1, 1e-9);
    const all = grid(() => 5);
    near(edlShadeAt(all, 5, 5, 0, 0, 1.4, cam), 1, 1e-9);
  });
  it('UT-1043 4. オルソは奥行きの差を距離で割る(段差 0.1 m・距離 10 m は透視の 10 m で 0.1 m の段差とほぼ同じ陰)', () => {
    const o = { near: -10000, far: 10000, ortho: true, orthoRef: 10 };
    const z = (d: number): number => (d + 10000) / 20000;
    const a = new Float64Array(25).map((_, i) => z(i % 5 <= 1 ? 0 : 0.1));
    const shade = edlShadeAt(a, 5, 5, 2, 2, 1.4, o);
    near(shade, Math.exp(-300 * ((3 * 0.1) / (10 * Math.LN2)) / 8), 1e-6);
    const p = edlShadeAt(grid((x) => (x <= 1 ? 10 : 10.1)), 5, 5, 2, 2, 1.4, cam);
    expect(Math.abs(shade - p)).toBeLessThan(0.02);
  });
});

describe('UT-1044 写す段の原文: OFF は色を写すだけ、ON は純関数と同じ式で陰を掛け、深度を書く', () => {
  it('UT-1044', () => {
    expect(COPY_FRAGMENT_SHADER).toContain('gl_FragColor = texture2D(tColor, vUv);');
    expect(COPY_FRAGMENT_SHADER).not.toContain('tDepth');
    const g = EDL_FRAGMENT_SHADER;
    for (const line of [
      '#define EDL_N 8',
      '#define EDL_SCALE 300.0',
      '#define EDL_NO_POINT 100.0',
      'if (uOrtho) return uNear + z * (uFar - uNear);',
      'return (uNear * uFar) / (uFar - z * (uFar - uNear));',
      'return uOrtho ? d / (uOrthoRef * 0.6931471805599453) : log2(d);',
      'float a = 6.283185307179586 * float(i) / float(EDL_N);',
      'vec2 p = gl_FragCoord.xy + uRadius * vec2(cos(a), sin(a));',
      'if (p.x < 0.0 || p.y < 0.0 || p.x >= uSize.x || p.y >= uSize.y) continue;',
      'if (zn >= 1.0) continue;',
      'sum += has ? max(0.0, c - edlDepth(zn)) : EDL_NO_POINT;',
      'float shade = exp(-uStrength * EDL_SCALE * sum / float(EDL_N));',
      'gl_FragColor = vec4(color.rgb * shade, color.a);',
      'gl_FragDepth = zc;',
    ])
      expect(g).toContain(line);
    near(0.6931471805599453, Math.LN2);
  });
});

/** 写す段の材質と、点群の根・マーカー・背景の見え方も記録する偽物。 */
class EdlRenderer extends FakeRenderer {
  readonly materials: ShaderMaterial[] = [];
  readonly #scene: Scene;
  readonly #cloud: Object3D;
  readonly #marker: Object3D;
  readonly #names2: Map<Object3D, string>;
  readonly #edit2: Object3D;
  constructor(names: Map<Object3D, string>, edit: Object3D, scene: Scene, cloud: Object3D, marker: Object3D) {
    super(names, edit);
    this.#names2 = names;
    this.#edit2 = edit;
    this.#scene = scene;
    this.#cloud = cloud;
    this.#marker = marker;
  }
  override render(scene: Object3D): void {
    const mat = scene.children[0] instanceof Mesh ? (scene.children[0].material as ShaderMaterial) : null;
    const name = this.#names2.get(scene) ?? (mat?.fragmentShader === EDL_FRAGMENT_SHADER ? 'edl' : 'copy');
    if (mat !== null && !this.#names2.has(scene)) this.materials.push(mat);
    this.log.push(`render:${name}:autoClear=${this.autoClear}:edit=${this.#edit2.visible}:cloud=${this.#cloud.visible}:marker=${this.#marker.visible}:bg=${this.#scene.background !== null}`);
  }
}

function edlSetup(cloud: { value: boolean }) {
  const scene = new Scene();
  scene.background = new Color(0x202124);
  const root = new Group();
  const marker = new Group();
  const group = new Group();
  scene.add(root, marker, group);
  const depths: (CloudDepth | null)[] = [];
  const layer: DepthOverlay = { group, setCloudDepth: (d) => void depths.push(d) };
  const renderer = new EdlRenderer(new Map<Object3D, string>([[scene, 'scene'], [group, 'edit']]), group, scene, root, marker);
  const made: WebGLRenderTarget[] = [];
  const pass = new CloudDepthPass((w, h) => {
    const t = new WebGLRenderTarget(w, h, { depthTexture: new DepthTexture(w, h) });
    made.push(t);
    return t;
  });
  pass.setOverlay(layer, () => cloud.value);
  return { scene, root, marker, group, depths, renderer, made, pass };
}

describe('UT-1045 ON の点群表示は 点群の根だけを描画先へ → 陰を掛けて写す(深度も書く)→ 点群と層を隠したシーンを背景なし・autoClear なしで重ねる → 層 の順で描き、見え方を戻す', () => {
  it('UT-1045 1. 透視の順と見え方', () => {
    const h = edlSetup({ value: true });
    h.pass.setEdl(h.root);
    h.renderer.pixelRatio = 2;
    const bg = h.scene.background;
    h.pass.render(h.renderer, h.scene, new PerspectiveCamera(60, 1, 0.1, 10000));
    expect(h.renderer.log).toEqual([
      'target:800x600',
      'render:scene:autoClear=true:edit=false:cloud=true:marker=false:bg=true',
      'target:null',
      'render:edl:autoClear=true:edit=false:cloud=true:marker=true:bg=true',
      'render:scene:autoClear=false:edit=false:cloud=false:marker=true:bg=false',
      'render:edit:autoClear=false:edit=true:cloud=true:marker=true:bg=true',
    ]);
    expect([h.renderer.autoClear, h.scene.background, h.root.visible, h.marker.visible, h.group.visible]).toEqual([true, bg, true, true, true]);
    expect(h.depths).toHaveLength(1);
    const m = h.renderer.materials[0]!;
    const u = (k: string): unknown => m.uniforms[k]!.value;
    expect([u('tColor'), u('tDepth'), (u('uSize') as Vector2).toArray(), u('uRadius'), u('uStrength'), u('uNear'), u('uFar'), u('uOrtho'), u('uOrthoRef')]).toEqual([
      h.made[0]!.texture,
      h.made[0]!.depthTexture,
      [800, 600],
      2.8,
      1,
      0.1,
      10000,
      false,
      1,
    ]);
    expect([m.depthTest, m.depthWrite, m.depthFunc]).toEqual([true, true, AlwaysDepth]);
  });
  it('UT-1045 2. オルソは近い面・遠い面と、縦の長さ ÷ zoom × 0.6516 の距離を渡す。隠れていた子は点群を描く間も隠れたまま', () => {
    const h = edlSetup({ value: true });
    h.pass.setEdl(h.root);
    h.marker.visible = false;
    const cam = new OrthographicCamera(-15, 15, 10, -10, -10000, 10000);
    cam.zoom = 2;
    h.pass.render(h.renderer, h.scene, cam);
    const u = h.renderer.materials[0]!.uniforms;
    expect([u['uOrtho']!.value, u['uNear']!.value, u['uFar']!.value]).toEqual([true, -10000, 10000]);
    near(u['uOrthoRef']!.value as number, 10 * 0.6516);
    expect(h.renderer.log[3]).toBe('render:edl:autoClear=true:edit=false:cloud=true:marker=false:bg=true');
    expect(h.marker.visible).toBe(false);
  });
});

describe('UT-1046 既定は OFF で写す段は色を写すだけ。ON / OFF で写す段の材質が切り替わり、点群表示で層があるときだけ掛かる', () => {
  it('UT-1046 1. 既定と切り替え', () => {
    const h = edlSetup({ value: true });
    const cam = new PerspectiveCamera();
    expect(h.pass.edl).toBe(false);
    h.pass.render(h.renderer, h.scene, cam);
    h.pass.setEdl(h.root);
    expect(h.pass.edl).toBe(true);
    h.pass.render(h.renderer, h.scene, cam);
    h.pass.setEdl(null);
    expect(h.pass.edl).toBe(false);
    h.pass.render(h.renderer, h.scene, cam);
    const [off, on, back] = h.renderer.materials;
    expect([off!.fragmentShader, on!.fragmentShader, back!.fragmentShader]).toEqual([COPY_FRAGMENT_SHADER, EDL_FRAGMENT_SHADER, COPY_FRAGMENT_SHADER]);
    expect([off!.depthTest, off!.depthWrite]).toEqual([false, false]);
    expect(h.renderer.log.filter((l) => l.startsWith('render:'))).toHaveLength(3 + 4 + 3);
  });
  it('UT-1046 2. パノラマ表示(問いが偽)と層が無いときは ON でもシーンを 1 回描くだけ', () => {
    const h = edlSetup({ value: false });
    h.pass.setEdl(h.root);
    h.pass.render(h.renderer, h.scene, new PerspectiveCamera());
    expect([h.renderer.log, h.renderer.materials, h.made]).toEqual([['render:scene:autoClear=true:edit=true:cloud=true:marker=true:bg=true'], [], []]);
    const plain = new CloudDepthPass(() => {
      throw new Error('作らない');
    });
    plain.setEdl(h.root);
    h.renderer.log.length = 0;
    plain.render(h.renderer, h.scene, new PerspectiveCamera());
    expect(h.renderer.log).toEqual(['render:scene:autoClear=true:edit=true:cloud=true:marker=true:bg=true']);
    plain.dispose();
  });
});
