// エッジの強調(Eye-Dome Lighting。詳細設計 §47.5、機能設計 §47.3)。bundle-editor の view/cloud-depth.ts のエッジの強調の分を同じ式・同じ値で移した
// (編集の層へ深度を渡す分は移さない)。点群の根だけを深度テクスチャ付きの描画先へ描き、周りの画素より奥の画素ほど暗くして画面へ写し(深度も書く)、
// そのあとで点群を除いたシーンを地なしで重ねる。判定の式の正はこのファイルの純関数で、シェーダの文字列(EDL_FRAGMENT_SHADER)は同じ式を GLSL で書いたもの。
import {
  AlwaysDepth,
  DepthTexture,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type IUniform,
  type Object3D,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from 'three';

/** 窓の深度(0〜1)→ カメラからの奥行き(m。透視はビュー座標の −z、平行投影は近い面からの線形)。 */
export function viewDepth(z: number, near: number, far: number, ortho: boolean): number {
  if (ortho) return near + z * (far - near);
  return (near * far) / (far - z * (far - near));
}

/**
 * エッジの強調の値(Potree 1.8 の EDL に合わせた bundle-editor と同じ値)。strength は強さ、radiusPx は近傍までの画面の px(描画先では画素比を掛ける)、
 * neighbours は近傍の数(等しい角度で並べる)、scale は陰の式の係数、noPoint は点の無い画素が点のある近傍 1 つから受ける値、
 * orthoDistPerHeight は平行投影の奥行きを割る距離の画面の縦の長さに対する比(縦の画角 75° の透視で同じ縦の長さが入る距離 = 1 ÷ (2 tan 37.5°))。
 */
export const CLOUD_EDL = { strength: 1.0, radiusPx: 1.4, neighbours: 8, scale: 300, noPoint: 100, orthoDistPerHeight: 0.6516 } as const;

/** 陰を比べる値(点の無い画素は null): 透視は奥行きの log2、平行投影は奥行きを orthoRef × ln 2 で割ったもの。 */
export function edlDepth(z: number, near: number, far: number, ortho: boolean, orthoRef: number): number | null {
  if (z >= 1) return null;
  const d = viewDepth(z, near, far, ortho);
  return ortho ? d / (orthoRef * Math.LN2) : Math.log2(d);
}

/** 平行投影の奥行きを割る距離(m): 画面の縦に入る長さ × orthoDistPerHeight。 */
export function edlOrthoRef(height: number): number {
  return height * CLOUD_EDL.orthoDistPerHeight;
}

/** 近傍の半径(描画先の px): 画面の px × 画素比(丸めない)。 */
export function edlRadius(pixelRatio: number): number {
  return CLOUD_EDL.radiusPx * pixelRatio;
}

/** 近傍のずれ(描画先の px): 半径 radius の円の上に、角度 0 から 360° ÷ neighbours おきに neighbours 個。 */
export function edlOffsets(radius: number): [number, number][] {
  const n = CLOUD_EDL.neighbours;
  return Array.from({ length: n }, (_, i): [number, number] => [radius * Math.cos((2 * Math.PI * i) / n), radius * Math.sin((2 * Math.PI * i) / n)]);
}

/** 陰の応答: 点のある近傍ごとに、自分に点があれば max(0, 自分 − 近傍)を、無ければ noPoint を足し、近傍の数で割る。点の無い近傍は足さない。 */
export function edlResponse(center: number | null, neighbours: readonly (number | null)[]): number {
  if (neighbours.length === 0) return 0;
  let sum = 0;
  for (const n of neighbours) {
    if (n === null) continue;
    sum += center === null ? CLOUD_EDL.noPoint : Math.max(0, center - n);
  }
  return sum / neighbours.length;
}

/** 陰(色に掛ける 0〜1): exp(−強さ × scale × 応答)。 */
export function edlShade(response: number, strength: number = CLOUD_EDL.strength): number {
  return Math.exp(-strength * CLOUD_EDL.scale * response);
}

/** 画素 (x, y) の陰。depths は width × height の窓の深度(行は下から)。近傍の画素は (x + 0.5 + ずれ) の切り捨てで、描画先の外は点の無い画素とみなす。 */
export function edlShadeAt(
  depths: ArrayLike<number>,
  width: number,
  height: number,
  x: number,
  y: number,
  radius: number,
  camera: { readonly near: number; readonly far: number; readonly ortho: boolean; readonly orthoRef: number },
): number {
  const at = (px: number, py: number): number | null =>
    px < 0 || py < 0 || px >= width || py >= height ? null : edlDepth(depths[py * width + px] as number, camera.near, camera.far, camera.ortho, camera.orthoRef);
  const neighbours = edlOffsets(radius).map(([dx, dy]) => at(Math.floor(x + 0.5 + dx), Math.floor(y + 0.5 + dy)));
  return edlShade(edlResponse(at(x, y), neighbours));
}

/** 写す段の頂点のシェーダ(全面の四角形)。 */
const COPY_VERTEX_SHADER = 'varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = vec4(position.xy, 0.0, 1.0);\n}\n';

/** 色に陰を掛けて写す段のフラグメント(edlDepth・edlOffsets・edlResponse・edlShade と同じ式)。描画先の深度を画面の深度へ書き、後で描く印が点群の深度と比べられるようにする。 */
export const EDL_FRAGMENT_SHADER = `
#define EDL_N ${CLOUD_EDL.neighbours}
#define EDL_SCALE ${CLOUD_EDL.scale.toFixed(1)}
#define EDL_NO_POINT ${CLOUD_EDL.noPoint.toFixed(1)}
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uSize;
uniform float uRadius;
uniform float uStrength;
uniform float uNear;
uniform float uFar;
uniform bool uOrtho;
uniform float uOrthoRef;
float edlViewDepth(float z) {
  if (uOrtho) return uNear + z * (uFar - uNear);
  return (uNear * uFar) / (uFar - z * (uFar - uNear));
}
float edlDepth(float z) {
  float d = edlViewDepth(z);
  return uOrtho ? d / (uOrthoRef * 0.6931471805599453) : log2(d);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec4 color = texture2D(tColor, uv);
  float zc = texture2D(tDepth, uv).x;
  bool has = zc < 1.0;
  float c = has ? edlDepth(zc) : 0.0;
  float sum = 0.0;
  for (int i = 0; i < EDL_N; i++) {
    float a = 6.283185307179586 * float(i) / float(EDL_N);
    vec2 p = gl_FragCoord.xy + uRadius * vec2(cos(a), sin(a));
    if (p.x < 0.0 || p.y < 0.0 || p.x >= uSize.x || p.y >= uSize.y) continue;
    float zn = texture2D(tDepth, p / uSize).x;
    if (zn >= 1.0) continue;
    sum += has ? max(0.0, c - edlDepth(zn)) : EDL_NO_POINT;
  }
  float shade = exp(-uStrength * EDL_SCALE * sum / float(EDL_N));
  gl_FragColor = vec4(color.rgb * shade, color.a);
  gl_FragDepth = zc;
}
`;

/** 描画先の作り直しが要るか(無い・大きさが違う)。 */
export function needsTarget(current: { readonly width: number; readonly height: number } | null, width: number, height: number): boolean {
  return current === null || current.width !== width || current.height !== height;
}

/** CloudEdlPass が使う renderer の口。 */
export type EdlPassRenderer = Pick<WebGLRenderer, 'render' | 'setRenderTarget' | 'getDrawingBufferSize' | 'getPixelRatio' | 'autoClear'>;

/** 描画先の作り方(試験で差し替える)。 */
export type TargetFactory = (width: number, height: number) => WebGLRenderTarget;

/** 深度テクスチャ付きの描画先(色は MSAA 4、深度は 24 ビットのテクスチャ)。 */
export function createDepthTarget(width: number, height: number): WebGLRenderTarget {
  return new WebGLRenderTarget(width, height, { samples: 4, depthBuffer: true, depthTexture: new DepthTexture(width, height) });
}

/** シーンを描く。エッジの強調を掛ける点群の根があり見えている間だけ 3 段で描き、それ以外は 1 回で描く(切ったら描画先を捨てる)。 */
export class CloudEdlPass {
  readonly #factory: TargetFactory;
  #target: WebGLRenderTarget | null = null;
  #edl: Object3D | null = null;
  readonly #quadScene = new Scene();
  readonly #quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly #material = new ShaderMaterial({
    uniforms: {
      tColor: { value: null },
      tDepth: { value: null },
      uSize: { value: new Vector2(1, 1) },
      uRadius: { value: CLOUD_EDL.radiusPx },
      uStrength: { value: CLOUD_EDL.strength },
      uNear: { value: 0.1 },
      uFar: { value: 1000 },
      uOrtho: { value: false },
      uOrthoRef: { value: 1 },
    },
    vertexShader: COPY_VERTEX_SHADER,
    fragmentShader: EDL_FRAGMENT_SHADER,
    depthTest: true,
    depthFunc: AlwaysDepth,
    depthWrite: true,
  });
  readonly #size = new Vector2();

  constructor(factory: TargetFactory = createDepthTarget) {
    this.#factory = factory;
    const quad = new Mesh(new PlaneGeometry(2, 2), this.#material);
    quad.frustumCulled = false;
    this.#quadScene.add(quad);
  }

  /** 掛ける点群の根(シーンの直下の子。null で切る)。 */
  setEdl(cloud: Object3D | null): void {
    this.#edl = cloud;
    if (cloud === null) this.#release();
  }

  get edl(): boolean {
    return this.#edl !== null;
  }

  /** 掛けている点群の根(副ペインの描き方へ写す。詳細設計 §58.7)。 */
  get cloud(): Object3D | null {
    return this.#edl;
  }

  /** 今の描画先(無ければ null)。 */
  get target(): WebGLRenderTarget | null {
    return this.#target;
  }

  /**
   * output は描く先(既定の null は画面。ロケーションマーカーの遮蔽の合成は描画先へ描かせる。詳細設計 §21.4.16)。
   * size は描く大きさ(device px。副ペインは canvas の左下の一部へ描く。省けば描画バッファの大きさ。詳細設計 §58.7)。
   */
  render(renderer: EdlPassRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera, output: WebGLRenderTarget | null = null, size?: { readonly width: number; readonly height: number }): void {
    const edl = this.#edl;
    if (edl === null || !edl.visible || edl.parent !== scene) {
      if (output !== null) renderer.setRenderTarget(output);
      renderer.render(scene, camera);
      if (output !== null) renderer.setRenderTarget(null);
      return;
    }
    const drawn = size === undefined ? renderer.getDrawingBufferSize(this.#size) : this.#size.set(size.width, size.height);
    const width = Math.max(1, Math.floor(drawn.x));
    const height = Math.max(1, Math.floor(drawn.y));
    if (needsTarget(this.#target, width, height)) {
      this.#release();
      this.#target = this.#factory(width, height);
    }
    const target = this.#target as WebGLRenderTarget;
    // (1) 点群の根だけを描画先へ。
    const shown = scene.children.map((c) => c.visible);
    scene.children.forEach((c) => (c.visible = c === edl));
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(output);
    scene.children.forEach((c, i) => (c.visible = shown[i] as boolean));
    // (2) 陰を掛けて画面へ(深度も書く)。
    const u = this.#material.uniforms;
    const ortho = camera instanceof OrthographicCamera;
    (u['tColor'] as IUniform<Texture | null>).value = target.texture;
    (u['tDepth'] as IUniform<Texture | null>).value = target.depthTexture;
    (u['uSize'] as IUniform<Vector2>).value.set(width, height);
    (u['uRadius'] as IUniform<number>).value = edlRadius(renderer.getPixelRatio());
    (u['uNear'] as IUniform<number>).value = camera.near;
    (u['uFar'] as IUniform<number>).value = camera.far;
    (u['uOrtho'] as IUniform<boolean>).value = ortho;
    (u['uOrthoRef'] as IUniform<number>).value = ortho ? edlOrthoRef((camera.top - camera.bottom) / camera.zoom) : 1;
    renderer.render(this.#quadScene, this.#quadCamera);
    // (3) 点群を除いたシーンを地なしで重ねる。
    const background = scene.background;
    const autoClear = renderer.autoClear;
    edl.visible = false;
    scene.background = null;
    renderer.autoClear = false;
    renderer.render(scene, camera);
    renderer.autoClear = autoClear;
    scene.background = background;
    edl.visible = true;
    if (output !== null) renderer.setRenderTarget(null);
  }

  #release(): void {
    if (this.#target === null) return;
    this.#target.depthTexture?.dispose();
    this.#target.dispose();
    this.#target = null;
  }

  dispose(): void {
    this.#release();
    this.#material.dispose();
    for (const c of this.#quadScene.children) (c as Mesh).geometry.dispose();
  }
}
