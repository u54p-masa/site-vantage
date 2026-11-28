// 点群の裏の判定(詳細設計 §4.43・§5.38・機能設計 §2.19)。点群表示では、点群を深度テクスチャ付きの描画先へ描いて画面へ写し、
// そのあとで編集の層を描く。編集の層のボリュームの辺と面は、深度テクスチャの近傍の最小(近いほうを周りへ広げた深度)と自分の深度を比べて、
// 点群の裏かを決める(点と点の隙間から裏の辺や面が透けないようにするため)。点群は 1 回だけ描く。
// 判定の式の正はこのファイルの純関数で、シェーダの文字列(CLOUD_HIDE_GLSL)は同じ式を GLSL で書いたもの。
// エッジの強調(Eye-Dome Lighting。詳細設計 §4.43・§5.38・機能設計 §2.10)も、同じ描画先の深度を使い、色を画面へ写す段で陰を掛ける。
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
import { CLOUD_HIDE } from '../edit/edit-look.ts';
import { HIDE_POS_VARYING, PANO_HIDE_GLSL } from './pano-depth.ts';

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

/** 振り分け: 点群の深度があれば点群の判定、無ければ地点の深度の判定(pano-depth.ts。詳細設計 §4.72)。 */
export const VOLUME_HIDE_GLSL = `
bool behindVolume() {
  if (uHideOn) return behindCloud();
  return behindPano();
}
`;

/** 見える所だけを描くか、裏の所だけを描くか。 */
export type HidePart = 'visible' | 'hidden';

/** 捨てる行(visible は裏を捨て、hidden は裏でない所を捨てる)。 */
export function hideDiscard(part: HidePart): string {
  return part === 'visible' ? 'if (behindVolume()) discard;' : 'if (!behindVolume()) discard;';
}

/** フラグメントの原文の main の前に判定を、main の頭に捨てる行を差し込む(main が 1 つでなければ投げる)。 */
export function withCloudHide(fragmentShader: string, part: HidePart): string {
  const anchor = 'void main() {';
  const at = fragmentShader.indexOf(anchor);
  if (at < 0 || fragmentShader.indexOf(anchor, at + 1) >= 0) throw new Error('fragment shader: main が 1 つでない');
  return `${fragmentShader.slice(0, at)}${CLOUD_HIDE_GLSL}\n${PANO_HIDE_GLSL}\n${VOLUME_HIDE_GLSL}\n${anchor}\n  ${hideDiscard(part)}${fragmentShader.slice(at + anchor.length)}`;
}

/** ボリュームの面の材質の原文(色と不透明度を出し、点群の裏の所は捨てる)。 */
export const FACE_VERTEX_SHADER = `
${HIDE_POS_VARYING}
void main() {
  vHidePos = (modelMatrix * vec4(position, 1.0)).xyz;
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

/**
 * エッジの強調(Eye-Dome Lighting)の値(詳細設計 §4.43。Potree 1.8 の EDL に合わせ、実物レビューで直す)。
 * strength は強さ、radiusPx は近傍までの画面の px(描画先では画素比を掛ける)、neighbours は近傍の数(等しい角度で並べる)、
 * scale は陰の式の係数、noPoint は点の無い画素が点のある近傍 1 つから受ける値、orthoDistPerHeight はオルソの奥行きを割る距離の
 * 画面の縦の長さに対する比(縦の画角 75° の透視で同じ縦の長さが入る距離 = 1 ÷ (2 tan 37.5°))。
 */
export const CLOUD_EDL = { strength: 1.0, radiusPx: 1.4, neighbours: 8, scale: 300, noPoint: 100, orthoDistPerHeight: 0.6516 } as const;

/**
 * 陰を比べる値(点の無い画素は null): パースペクティブは奥行きの log2、オルソは奥行きを orthoRef × ln 2 で割ったもの
 * (差が透視の距離 orthoRef での log2 の差と同じ大きさになる)。
 */
export function edlDepth(z: number, near: number, far: number, ortho: boolean, orthoRef: number): number | null {
  if (z >= 1) return null;
  const d = viewDepth(z, near, far, ortho);
  return ortho ? d / (orthoRef * Math.LN2) : Math.log2(d);
}

/** オルソの奥行きを割る距離(m): 画面の縦に入る長さ × orthoDistPerHeight。 */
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

/**
 * 陰の応答: 点のある近傍ごとに、自分に点があれば max(0, 自分 − 近傍)(周りより奥にある分)を、無ければ noPoint を足し、近傍の数で割る。
 * 点の無い近傍は足さない。
 */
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

/**
 * 画素 (x, y) の陰。depths は width × height の窓の深度(行は下から)。近傍の画素は (x + 0.5 + ずれ, y + 0.5 + ずれ) の切り捨て
 * (GLSL で画素の中心からずらして最近傍で読むのと同じ)で、描画先の外は点の無い画素とみなす。
 */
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

/** 色をそのまま写す段のフラグメント(エッジの強調が OFF のとき)。 */
export const COPY_FRAGMENT_SHADER = 'uniform sampler2D tColor;\nvarying vec2 vUv;\nvoid main() {\n  gl_FragColor = texture2D(tColor, vUv);\n}\n';

/**
 * 色に陰を掛けて写す段のフラグメント(エッジの強調が ON のとき。edlDepth・edlOffsets・edlResponse・edlShade と同じ式)。
 * 描画先の深度をそのまま画面の深度へ書き(gl_FragDepth)、あとで描くマーカーが点群の深度と比べられるようにする。
 */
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
  /** エッジの強調を掛ける点群の根(シーンの直下の子。null は掛けない)。 */
  #edl: Object3D | null = null;
  readonly #copyScene = new Scene();
  readonly #copyCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly #copyMaterial = new ShaderMaterial({
    uniforms: { tColor: { value: null } },
    vertexShader: COPY_VERTEX_SHADER,
    fragmentShader: COPY_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
  });
  readonly #edlMaterial = new ShaderMaterial({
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
  readonly #quad: Mesh;
  readonly #size = new Vector2();

  constructor(factory: TargetFactory = createDepthTarget) {
    this.#factory = factory;
    this.#quad = new Mesh(new PlaneGeometry(2, 2), this.#copyMaterial);
    this.#quad.frustumCulled = false;
    this.#copyScene.add(this.#quad);
  }

  /** エッジの強調を掛ける点群の根(null で切る。点群表示で層があるときだけ掛かる)。 */
  setEdl(cloud: Object3D | null): void {
    this.#edl = cloud;
  }

  /** エッジの強調を掛けているか。 */
  get edl(): boolean {
    return this.#edl !== null;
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
    const edl = this.#edl;
    if (edl === null) {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      group.visible = visible;
      (this.#copyMaterial.uniforms['tColor'] as IUniform<Texture | null>).value = target.texture;
      this.#quad.material = this.#copyMaterial;
      renderer.render(this.#copyScene, this.#copyCamera);
    } else {
      this.#renderEdl(renderer, scene, camera, target, edl, width, height);
    }
    group.visible = visible;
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

  /**
   * エッジの強調を掛けて描く(詳細設計 §5.38 の 2-2・2-3): 点群の根だけを描画先へ描き、陰を掛けて画面へ写し(深度も書く)、
   * 点群と層を隠したシーン(マーカー・クロップの箱など)を背景なし・autoClear なしで重ねる。
   */
  #renderEdl(renderer: DepthPassRenderer, scene: Scene, camera: PerspectiveCamera | OrthographicCamera, target: WebGLRenderTarget, edl: Object3D, width: number, height: number): void {
    const shown = scene.children.map((c) => c.visible);
    scene.children.forEach((c, i) => (c.visible = c === edl && shown[i] === true));
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    scene.children.forEach((c, i) => (c.visible = shown[i] as boolean));
    const u = this.#edlMaterial.uniforms;
    const ortho = camera instanceof OrthographicCamera;
    (u['tColor'] as IUniform<Texture | null>).value = target.texture;
    (u['tDepth'] as IUniform<Texture | null>).value = target.depthTexture;
    (u['uSize'] as IUniform<Vector2>).value.set(width, height);
    (u['uRadius'] as IUniform<number>).value = edlRadius(renderer.getPixelRatio());
    (u['uStrength'] as IUniform<number>).value = CLOUD_EDL.strength;
    (u['uNear'] as IUniform<number>).value = camera.near;
    (u['uFar'] as IUniform<number>).value = camera.far;
    (u['uOrtho'] as IUniform<boolean>).value = ortho;
    (u['uOrthoRef'] as IUniform<number>).value = ortho ? edlOrthoRef((camera.top - camera.bottom) / camera.zoom) : 1;
    this.#quad.material = this.#edlMaterial;
    renderer.render(this.#copyScene, this.#copyCamera);
    const cloudVisible = edl.visible;
    const background = scene.background;
    const autoClear = renderer.autoClear;
    edl.visible = false;
    scene.background = null;
    renderer.autoClear = false;
    renderer.render(scene, camera);
    renderer.autoClear = autoClear;
    scene.background = background;
    edl.visible = cloudVisible;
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
    this.#edlMaterial.dispose();
    for (const c of this.#copyScene.children) (c as Mesh).geometry.dispose();
  }
}
