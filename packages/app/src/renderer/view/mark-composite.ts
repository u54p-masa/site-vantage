// 点群の表示のロケーションマーカーの遮蔽の合成(詳細設計 §21.4.16、機能設計 §20.5.12)。遮蔽 ON の点群の表示の間、3D 表示は点群(とほかの層)を
// 画面の外の描画先(色と深度テクスチャ)へ描き、置いた物の層(登録された根)だけを深度だけの描画先へもう一度描き、ここで (1) 描画先の色を画面へ写し、
// 深度は「描画先の深度を MARK_OCCLUDE_BIAS_M だけ奥へ寄せたもの」と「置いた物の深度(寄せ無し)」の小さいほうを書き、(2) 印のシーンを
// 深度の比較付きで地なし・消さずに描く。印は点群の深度で画素ごとに隠れ(mmview2 の depthCheck と同じ隠れ方)、置いた物の面には寄せ無しで隠れる。
// ホバーなど印だけの変化は (1)(2) だけを描き直す(点群は描き直さない。機能設計 §20.5.10)。書く深度の式の正は compositeDepth で、シェーダの文字列は同じ式を GLSL で書いたもの。
import { AlwaysDepth, DepthTexture, Vector3, Mesh, type Object3D, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, type IUniform, type PerspectiveCamera, type Texture, WebGLRenderTarget, type WebGLRenderer } from 'three';
import { type TargetFactory, createDepthTarget, needsTarget, viewDepth } from './cloud-edl.ts';
import { MARK_OCCLUDE_BIAS_M } from './mark-occlusion.ts';

/** 窓の深度 z(0〜1)を、視線の奥へ bias m 寄せた窓の深度(透視はビュー座標の奥行き、平行投影は線形)。1 以上(点の無い画素)と遠平面を越えた分は 1。 */
export function biasedDepth(z: number, near: number, far: number, ortho: boolean, bias: number): number {
  if (z >= 1) return 1;
  if (ortho) return Math.min(1, z + bias / (far - near));
  const v = viewDepth(z, near, far, false) + bias;
  return Math.min(1, Math.max(0, (far * (v - near)) / (v * (far - near))));
}

/** 写す段が書く深度: 描画先の深度 z を bias m 寄せたものと、置いた物の深度 solid(寄せ無し。置いた物を描いていなければ null)の小さいほう。 */
export function compositeDepth(z: number, solid: number | null, near: number, far: number, ortho: boolean, bias: number): number {
  const zb = biasedDepth(z, near, far, ortho, bias);
  return solid === null ? zb : Math.min(zb, solid);
}

/** 根の下に見える Mesh があるか(根そのものと途中の親が見えていること)。深度だけの描画先を描くかの判定。 */
export function hasVisibleMesh(root: Object3D): boolean {
  if (!root.visible) return false;
  if ((root as Mesh).isMesh === true) return true;
  return root.children.some(hasVisibleMesh);
}

/** 深度だけの描画先(深度は 24 ビットのテクスチャ。色は使わないので MSAA にしない)。 */
export function createSolidDepthTarget(width: number, height: number): WebGLRenderTarget {
  return new WebGLRenderTarget(width, height, { depthBuffer: true, depthTexture: new DepthTexture(width, height) });
}

const VERTEX = 'varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = vec4(position.xy, 0.0, 1.0);\n}\n';

/** 写す段(compositeDepth と同じ式)。 */
const FRAGMENT = `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tSolid;
uniform bool uSolid;
uniform float uNear;
uniform float uFar;
uniform bool uOrtho;
uniform float uBias;
uniform vec3 uPick;
varying vec2 vUv;
void main() {
  // 当たりの 1 画素(uPick.z が 1)は描画先のその位置の深度を引く(詳細設計 §21.4.17)。
  vec2 uv = uPick.z > 0.5 ? uPick.xy : vUv;
  float z = texture2D(tDepth, uv).x;
  float zb = 1.0;
  if (z < 1.0) {
    if (uOrtho) zb = min(1.0, z + uBias / (uFar - uNear));
    else {
      float v = (uNear * uFar) / (uFar - z * (uFar - uNear)) + uBias;
      zb = clamp((uFar * (v - uNear)) / (v * (uFar - uNear)), 0.0, 1.0);
    }
  }
  // 置いた物の面は寄せ無しで隠す(詳細設計 §21.4.16)。
  if (uSolid) zb = min(zb, texture2D(tSolid, uv).x);
  gl_FragColor = texture2D(tColor, uv);
  gl_FragDepth = zb;
}
`;

/** 合成で描く印の層(印のシーンと、描く前に呼ぶ関数)。 */
export interface MarkLayer {
  readonly scene: Scene;
  before(): void;
}

/** MarkComposite が使う renderer の口。 */
export type CompositeRenderer = Pick<WebGLRenderer, 'render' | 'setRenderTarget' | 'autoClear'>;

/** 深度だけの描画先を描く renderer の口(色の書き込みを止める state.buffers.color を使う)。 */
export type SolidRenderer = Pick<WebGLRenderer, 'render' | 'setRenderTarget' | 'autoClear'> & {
  readonly state: { readonly buffers: { readonly color: { setMask(mask: boolean): void; setLocked(lock: boolean): void } } };
};

export class MarkComposite {
  readonly #factory: TargetFactory;
  readonly #solidFactory: TargetFactory;
  #target: WebGLRenderTarget | null = null;
  /** 置いた物の層の深度だけの描画先(合成の描画先と同じ大きさ。直前の drawSolids で描いた根が無ければ null)。 */
  #solid: WebGLRenderTarget | null = null;
  readonly #quadScene = new Scene();
  readonly #quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly #material = new ShaderMaterial({
    uniforms: {
      tColor: { value: null },
      tDepth: { value: null },
      tSolid: { value: null },
      uSolid: { value: false },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uOrtho: { value: false },
      uBias: { value: MARK_OCCLUDE_BIAS_M },
      uPick: { value: new Vector3(0, 0, 0) },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    depthTest: true,
    depthFunc: AlwaysDepth,
    depthWrite: true,
  });

  constructor(factory: TargetFactory = createDepthTarget, solidFactory: TargetFactory = createSolidDepthTarget) {
    this.#factory = factory;
    this.#solidFactory = solidFactory;
    const quad = new Mesh(new PlaneGeometry(2, 2), this.#material);
    quad.frustumCulled = false;
    this.#quadScene.add(quad);
  }

  /** 描画先(大きさが違えば作り直す)。 */
  target(width: number, height: number): WebGLRenderTarget {
    if (needsTarget(this.#target, width, height)) {
      this.#release();
      this.#target = this.#factory(width, height);
    }
    return this.#target as WebGLRenderTarget;
  }

  /** 今の描画先が width × height で在るか。 */
  ready(width: number, height: number): boolean {
    return this.#target !== null && !needsTarget(this.#target, width, height);
  }

  /** 深度だけの描画先を描いているか(写す段が置いた物の深度を使うか)。 */
  get solid(): boolean {
    return this.#solid !== null;
  }

  /**
   * 置いた物の層の深度だけの描画先を描く(合成の描画先を描いた直後に呼ぶ)。roots のうちシーンの直下の子で見える Mesh を持つものだけを見える状態にし
   * (光源の子は残す。材質の版を変えないため)、色を書かずに合成の描画先と同じ大きさの描画先へ描いて、シーンの直下の子の見え方を戻す。
   * 合成の描画先が無い・描く根が無ければ深度だけの描画先を捨てて偽。
   */
  drawSolids(renderer: SolidRenderer, scene: Scene, roots: Iterable<Object3D>, camera: PerspectiveCamera | OrthographicCamera): boolean {
    const target = this.#target;
    const drawn = [...roots].filter((r) => r.parent === scene && hasVisibleMesh(r));
    if (target === null || drawn.length === 0) {
      this.#releaseSolid();
      return false;
    }
    if (needsTarget(this.#solid, target.width, target.height)) {
      this.#releaseSolid();
      this.#solid = this.#solidFactory(target.width, target.height);
    }
    const shown = scene.children.map((c) => c.visible);
    const background = scene.background;
    const autoClear = renderer.autoClear;
    const color = renderer.state.buffers.color;
    scene.children.forEach((c) => (c.visible = drawn.includes(c) || (c as { isLight?: boolean }).isLight === true));
    scene.background = null;
    renderer.autoClear = true;
    color.setMask(false);
    color.setLocked(true);
    try {
      renderer.setRenderTarget(this.#solid);
      renderer.render(scene, camera);
    } finally {
      color.setLocked(false);
      color.setMask(true);
      renderer.setRenderTarget(null);
      renderer.autoClear = autoClear;
      scene.background = background;
      scene.children.forEach((c, i) => (c.visible = shown[i] as boolean));
    }
    return true;
  }

  #bindSolid(u: Record<string, IUniform>): void {
    (u['tSolid'] as IUniform<Texture | null>).value = this.#solid?.depthTexture ?? null;
    (u['uSolid'] as IUniform<boolean>).value = this.#solid !== null;
  }

  /** 描画先の色と寄せた深度を画面へ写し、印を地なし・消さずに描く。描画先が無ければ何もせずに偽。 */
  compose(renderer: CompositeRenderer, layer: MarkLayer, camera: PerspectiveCamera | OrthographicCamera): boolean {
    const target = this.#target;
    if (target === null) return false;
    const u = this.#material.uniforms;
    (u['tColor'] as IUniform<Texture | null>).value = target.texture;
    (u['tDepth'] as IUniform<Texture | null>).value = target.depthTexture;
    (u['uNear'] as IUniform<number>).value = camera.near;
    (u['uFar'] as IUniform<number>).value = camera.far;
    (u['uOrtho'] as IUniform<boolean>).value = (camera as OrthographicCamera).isOrthographicCamera === true;
    this.#bindSolid(u);
    renderer.setRenderTarget(null);
    renderer.render(this.#quadScene, this.#quadCamera);
    layer.before();
    const autoClear = renderer.autoClear;
    const background = layer.scene.background;
    renderer.autoClear = false;
    layer.scene.background = null;
    renderer.render(layer.scene, camera);
    layer.scene.background = background;
    renderer.autoClear = autoClear;
    return true;
  }

  /**
   * 当たりの 1 画素の深度だけを今の描画先へ書く(色は書かない)。(u, v) は描画先のテクスチャの座標(v は下が 0)。描画先が無ければ偽。
   */
  depthAt(renderer: Pick<WebGLRenderer, 'render'>, camera: PerspectiveCamera | OrthographicCamera, u: number, v: number): boolean {
    const target = this.#target;
    if (target === null) return false;
    const un = this.#material.uniforms;
    (un['tColor'] as IUniform<Texture | null>).value = target.texture;
    (un['tDepth'] as IUniform<Texture | null>).value = target.depthTexture;
    (un['uNear'] as IUniform<number>).value = camera.near;
    (un['uFar'] as IUniform<number>).value = camera.far;
    (un['uOrtho'] as IUniform<boolean>).value = (camera as OrthographicCamera).isOrthographicCamera === true;
    this.#bindSolid(un);
    (un['uPick'] as IUniform<Vector3>).value.set(u, v, 1);
    this.#material.colorWrite = false;
    try {
      renderer.render(this.#quadScene, this.#quadCamera);
    } finally {
      this.#material.colorWrite = true;
      (un['uPick'] as IUniform<Vector3>).value.set(0, 0, 0);
    }
    return true;
  }

  #release(): void {
    this.#releaseSolid();
    if (this.#target === null) return;
    this.#target.depthTexture?.dispose();
    this.#target.dispose();
    this.#target = null;
  }

  #releaseSolid(): void {
    if (this.#solid === null) return;
    this.#solid.depthTexture?.dispose();
    this.#solid.dispose();
    this.#solid = null;
  }

  dispose(): void {
    this.#release();
    this.#material.dispose();
    for (const c of this.#quadScene.children) (c as Mesh).geometry.dispose();
  }
}
