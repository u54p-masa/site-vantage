// 点群の裏の判定(詳細設計 §4.43・§5.38・機能設計 §2.19)。点群表示では、点群を深度テクスチャ付きの描画先へ描いて画面へ写し、
// そのあとで編集の層を描く。編集の層のボリュームの辺と面は、深度テクスチャの近傍の最小(近いほうを周りへ広げた深度)と自分の深度を比べて、
// 点群の裏かを決める(点と点の隙間から裏の辺や面が透けないようにするため)。点群は 1 回だけ描く。
// 判定の式の正はこのファイルの純関数で、シェーダの文字列(CLOUD_HIDE_GLSL)は同じ式を GLSL で書いたもの。
import {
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
import { CLOUD_HIDE } from '../edit/edit-look.ts';

/** 窓の深度(0〜1)→ カメラからの奥行き(m。パースペクティブはビュー座標の −z、オルソは近い面からの線形)。 */
export function viewDepth(z: number, near: number, far: number, ortho: boolean): number {
  if (ortho) return near + z * (far - near);
  return (near * far) / (far - z * (far - near));
}

/**
 * 広げた深度: (x, y) を中心に半径 radius px の円の中の画素の深度の最小(近いほう)。描画先の外の画素は数えない。
 * depths は width × height の窓の深度(行は下から。WebGL の画素の並び)。
 */
export function spreadDepth(depths: ArrayLike<number>, width: number, height: number, x: number, y: number, radius: number): number {
  let z = 1;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const px = x + dx;
      const py = y + dy;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      z = Math.min(z, depths[py * width + px] as number);
    }
  }
  return z;
}

/** 比べる余裕(m): 点群の奥行きの marginRel 倍と marginMinM の大きいほう。 */
export function hideMargin(cloudDepth: number): number {
  return Math.max(CLOUD_HIDE.marginMinM, CLOUD_HIDE.marginRel * Math.abs(cloudDepth));
}

/**
 * 点群の裏か: 広げた深度 cloudZ に点が無ければ(1 以上)裏でない。あれば奥行きに直し、自分の奥行きが点群の奥行き + 余裕より奥なら裏。
 * 余裕ちょうどは裏でない。
 */
export function isBehindCloud(fragZ: number, cloudZ: number, near: number, far: number, ortho: boolean): boolean {
  if (cloudZ >= 1) return false;
  const cloud = viewDepth(cloudZ, near, far, ortho);
  return viewDepth(fragZ, near, far, ortho) - cloud > hideMargin(cloud);
}

/** 広げる半径(描画先の px): 画面の px の幅に画素比を掛けて丸め、maxSpreadPx で挟む。 */
export function spreadRadius(pixelRatio: number): number {
  return Math.min(CLOUD_HIDE.maxSpreadPx, Math.max(0, Math.round(CLOUD_HIDE.spreadPx * pixelRatio)));
}

/** 判定の uniform(編集の層の材質で同じ参照を共有する)。 */
export interface CloudHideUniforms {
  readonly [name: string]: IUniform;
  readonly uHideOn: IUniform<boolean>;
  readonly uHideDepth: IUniform<Texture | null>;
  readonly uHideSize: IUniform<Vector2>;
  readonly uHideRadius: IUniform<number>;
  readonly uHideNear: IUniform<number>;
  readonly uHideFar: IUniform<number>;
  readonly uHideOrtho: IUniform<boolean>;
  readonly uHideRel: IUniform<number>;
  readonly uHideMin: IUniform<number>;
}

export function createCloudHideUniforms(): CloudHideUniforms {
  return {
    uHideOn: { value: false },
    uHideDepth: { value: null },
    uHideSize: { value: new Vector2(1, 1) },
    uHideRadius: { value: 0 },
    uHideNear: { value: 0.1 },
    uHideFar: { value: 1000 },
    uHideOrtho: { value: false },
    uHideRel: { value: CLOUD_HIDE.marginRel },
    uHideMin: { value: CLOUD_HIDE.marginMinM },
  };
}

/** 点群の深度(描画先の深度テクスチャと、そのときのカメラ)。null は判定しない(パノラマ表示・正距円筒の表示)。 */
export interface CloudDepth {
  readonly texture: Texture;
  readonly width: number;
  readonly height: number;
  readonly near: number;
  readonly far: number;
  readonly ortho: boolean;
  readonly pixelRatio: number;
}

/** uniform へ書く(null なら判定を切る)。 */
export function applyCloudDepth(uniforms: CloudHideUniforms, depth: CloudDepth | null): void {
  uniforms.uHideOn.value = depth !== null;
  uniforms.uHideDepth.value = depth?.texture ?? null;
  if (depth === null) return;
  uniforms.uHideSize.value.set(depth.width, depth.height);
  uniforms.uHideRadius.value = spreadRadius(depth.pixelRatio);
  uniforms.uHideNear.value = depth.near;
  uniforms.uHideFar.value = depth.far;
  uniforms.uHideOrtho.value = depth.ortho;
}

/** 判定の GLSL(viewDepth・spreadDepth・isBehindCloud と同じ式)。フラグメントの main の前に置く。 */
export const CLOUD_HIDE_GLSL = `
uniform bool uHideOn;
uniform sampler2D uHideDepth;
uniform vec2 uHideSize;
uniform float uHideRadius;
uniform float uHideNear;
uniform float uHideFar;
uniform bool uHideOrtho;
uniform float uHideRel;
uniform float uHideMin;
float hideViewDepth(float z) {
  if (uHideOrtho) return uHideNear + z * (uHideFar - uHideNear);
  return (uHideNear * uHideFar) / (uHideFar - z * (uHideFar - uHideNear));
}
bool behindCloud() {
  if (!uHideOn) return false;
  int r = int(uHideRadius);
  float zc = 1.0;
  for (int dy = -r; dy <= r; dy++) {
    for (int dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      vec2 p = gl_FragCoord.xy + vec2(float(dx), float(dy));
      if (p.x < 0.0 || p.y < 0.0 || p.x >= uHideSize.x || p.y >= uHideSize.y) continue;
      zc = min(zc, texture2D(uHideDepth, p / uHideSize).x);
    }
  }
  if (zc >= 1.0) return false;
  float cloud = hideViewDepth(zc);
  return hideViewDepth(gl_FragCoord.z) - cloud > max(uHideMin, uHideRel * abs(cloud));
}
`;

/** 見える所だけを描くか、裏の所だけを描くか。 */
export type HidePart = 'visible' | 'hidden';

/** 捨てる行(visible は裏を捨て、hidden は裏でない所を捨てる)。 */
export function hideDiscard(part: HidePart): string {
  return part === 'visible' ? 'if (behindCloud()) discard;' : 'if (!behindCloud()) discard;';
}

/** フラグメントの原文の main の前に判定を、main の頭に捨てる行を差し込む(main が 1 つでなければ投げる)。 */
export function withCloudHide(fragmentShader: string, part: HidePart): string {
  const anchor = 'void main() {';
  const at = fragmentShader.indexOf(anchor);
  if (at < 0 || fragmentShader.indexOf(anchor, at + 1) >= 0) throw new Error('fragment shader: main が 1 つでない');
  return `${fragmentShader.slice(0, at)}${CLOUD_HIDE_GLSL}\n${anchor}\n  ${hideDiscard(part)}${fragmentShader.slice(at + anchor.length)}`;
}

/** ボリュームの面の材質の原文(色と不透明度を出し、点群の裏の所は捨てる)。 */
export const FACE_VERTEX_SHADER = `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const FACE_FRAGMENT_SHADER = withCloudHide(
  `
uniform vec3 uColor;
uniform float uOpacity;
void main() {
  gl_FragColor = vec4(uColor, uOpacity);
}
`,
  'visible',
);

/** 編集の層のうち、点群の深度を受けて描くもの(EditLayer)。 */
export interface DepthOverlay {
  readonly group: Object3D;
  setCloudDepth(depth: CloudDepth | null): void;
}

/** 描画先の作り直しが要るか(無い・大きさが違う)。 */
export function needsTarget(current: { readonly width: number; readonly height: number } | null, width: number, height: number): boolean {
  return current === null || current.width !== width || current.height !== height;
}

/** CloudDepthPass が使う renderer の口。 */
export type DepthPassRenderer = Pick<WebGLRenderer, 'render' | 'setRenderTarget' | 'getDrawingBufferSize' | 'getPixelRatio' | 'autoClear'>;

/** 描画先の作り方(試験で差し替える)。 */
export type TargetFactory = (width: number, height: number) => WebGLRenderTarget;

/** 深度テクスチャ付きの描画先(色は MSAA 4 で、深度は 24 ビットのテクスチャへ写す)。 */
export function createDepthTarget(width: number, height: number): WebGLRenderTarget {
  return new WebGLRenderTarget(width, height, { samples: 4, depthBuffer: true, depthTexture: new DepthTexture(width, height) });
}

/**
 * 透視のシーンを描く(詳細設計 §5.38)。点群表示で編集の層があるときは、層を隠してシーンを描画先へ描き、色を画面へ写し、
 * 層へ深度を渡してから層だけを描く。それ以外は 1 回で描き、前に深度を渡していた層には null を渡して描画先を捨てる。
 */
export class CloudDepthPass {
  readonly #factory: TargetFactory;
  #target: WebGLRenderTarget | null = null;
  #overlay: { readonly layer: DepthOverlay; readonly cloud: () => boolean } | null = null;
  /** 前の描画で深度を渡したか。 */
  #depthOn = false;
  readonly #copyScene = new Scene();
  readonly #copyCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly #copyMaterial = new ShaderMaterial({
    uniforms: { tColor: { value: null } },
    vertexShader: 'varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = vec4(position.xy, 0.0, 1.0);\n}\n',
    fragmentShader: 'uniform sampler2D tColor;\nvarying vec2 vUv;\nvoid main() {\n  gl_FragColor = texture2D(tColor, vUv);\n}\n',
    depthTest: false,
    depthWrite: false,
  });
  readonly #size = new Vector2();

  constructor(factory: TargetFactory = createDepthTarget) {
    this.#factory = factory;
    const quad = new Mesh(new PlaneGeometry(2, 2), this.#copyMaterial);
    quad.frustumCulled = false;
    this.#copyScene.add(quad);
  }

  /** 深度を渡す層と、点群表示かの問い(null で外す)。 */
  setOverlay(layer: DepthOverlay | null, cloud: () => boolean = () => false): void {
    if (this.#overlay !== null && this.#depthOn) this.#overlay.layer.setCloudDepth(null);
    this.#depthOn = false;
    this.#overlay = layer === null ? null : { layer, cloud };
    this.#release();
  }

  /** 今の描画先(無ければ null)。 */
  get target(): WebGLRenderTarget | null {
    return this.#target;
  }

  render(renderer: DepthPassRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera): void {
    const overlay = this.#overlay;
    if (overlay === null || !overlay.cloud()) {
      if (this.#depthOn) {
        overlay?.layer.setCloudDepth(null);
        this.#depthOn = false;
        this.#release();
      }
      renderer.render(scene, camera);
      return;
    }
    const size = renderer.getDrawingBufferSize(this.#size);
    const width = Math.max(1, Math.floor(size.x));
    const height = Math.max(1, Math.floor(size.y));
    if (needsTarget(this.#target, width, height)) {
      this.#release();
      this.#target = this.#factory(width, height);
    }
    const target = this.#target as WebGLRenderTarget;
    const group = overlay.layer.group;
    const visible = group.visible;
    group.visible = false;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    group.visible = visible;
    (this.#copyMaterial.uniforms['tColor'] as IUniform<Texture | null>).value = target.texture;
    renderer.render(this.#copyScene, this.#copyCamera);
    overlay.layer.setCloudDepth({
      texture: target.depthTexture as Texture,
      width,
      height,
      near: camera.near,
      far: camera.far,
      ortho: camera instanceof OrthographicCamera,
      pixelRatio: renderer.getPixelRatio(),
    });
    this.#depthOn = true;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(group, camera);
    renderer.autoClear = autoClear;
  }

  #release(): void {
    if (this.#target === null) return;
    this.#target.depthTexture?.dispose();
    this.#target.dispose();
    this.#target = null;
  }

  dispose(): void {
    this.setOverlay(null);
    this.#copyMaterial.dispose();
    for (const c of this.#copyScene.children) (c as Mesh).geometry.dispose();
  }
}
