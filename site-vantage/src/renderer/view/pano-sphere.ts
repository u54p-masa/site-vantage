// パノラマの表示の写真の球(詳細設計 §21.4.2、機能設計 §20.3.2)。視点に中心を置いた内向きの球に、パノラマの局所の向きの正距円筒を貼る。
// 視線の向き d(サイト座標)を撮影の向きの逆で局所へ戻し、pano-geometry.ts の正距円筒の式(経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°)の
// 逆で写真の位置へ写す。深度を書かず深度を見ず、最初に描く(点群は隠すので、POI・計測・3D モデルは写真の上に出る)。色は変換せずに JPEG の値のまま描く。
// パノラマ → パノラマの切り替わりの間は、前の写真と向きも持ち、画面の円(中心・半径・ぼかし。描画の画素)の内側を今の写真、外側を前の写真で描く
// (詳細設計 §31.3.2、機能設計 §31.2)。
// 画質調整(詳細設計 §68.7、機能設計 §68.5): 色を引いた直後に mmview2 の pano-adjust の補正(pano-adjust-shader.ts)を当てる。値は setAdjust で受け、
// 写真ごとに 1 回測った統計(pano-adjust-sampler.ts)で意図を実際の量へ直して uniform へ書く。モードが切り・調整前を見る・無調整の間は rvcOn = 0 で素通しにする。
// 補正の明暗の差は写真の縮小の段を引くので、写真は段(mipmap)を作って持つ。色は最も細かい段 0 から引く(段を作る前と同じ見え方)。
import { BackSide, ClampToEdgeWrapping, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, NoColorSpace, RGBAFormat, type Scene, ShaderMaterial, SphereGeometry, Texture, UnsignedByteType, Vector2, Vector3, Vector4 } from 'three';
import type { QuatTuple, Vec3Tuple } from '../../shared/ai-api.ts';
import { NEUTRAL, isNeutralValues, type PanoAdjustValues } from '../../shared/pano-adjust.ts';
import { adaptValues, blackFloorFor, buildCurve, identityCurve, scaledWbGain, type PanoStats } from './pano-adjust-math.ts';
import { DEFAULT_NOISE, measurePano, type PanoMeasure, type SamplerContextFactory, defaultSamplerContext } from './pano-adjust-sampler.ts';
import { PANO_ADJUST_ADAPTER, PANO_ADJUST_DECLS, PANO_ADJUST_SNIPPET } from './pano-adjust-shader.ts';

const VERTEX = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** 断片シェーダ(試験が補正の GLSL を含むことを原文で見る)。 */
export const PANO_SPHERE_FRAGMENT = `
${PANO_ADJUST_DECLS}
uniform float rvcOn;
${PANO_ADJUST_ADAPTER}
#undef texture2D
#define texture2D rvcSample
// 画質調整(移植元の補正の本体をそのまま関数の中へ置く。map = 写真、vUv = 正距円筒の位置、color = 引いた色)。
vec4 rvcAdjust(sampler2D map, vec2 vUv, vec4 color) {
${PANO_ADJUST_SNIPPET}
  return color;
}
#undef texture2D
#define texture2D texture
uniform sampler2D uTex;
uniform float uHasTex;
uniform vec4 uQuatInv;
uniform sampler2D uPrevTex;
uniform vec4 uPrevQuatInv;
uniform float uWiping;
uniform vec4 uWipe;
varying vec3 vDir;
const float PI = 3.141592653589793;
vec3 rotate(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}
vec2 equirect(vec4 qInv) {
  vec3 d = normalize(rotate(qInv, normalize(vDir)));
  float lon = atan(d.y, d.x);
  float lat = asin(clamp(d.z, -1.0, 1.0));
  return vec2(fract(0.5 - lon / (2.0 * PI)), 0.5 - lat / PI);
}
void main() {
  if (uHasTex < 0.5) { gl_FragColor = vec4(0.12, 0.12, 0.12, 1.0); return; }
  vec2 uv = equirect(uQuatInv);
  vec4 color = textureLod(uTex, uv, 0.0);
  if (rvcOn > 0.5) color = rvcAdjust(uTex, uv, color);
  if (uWiping > 0.5) {
    // 円の外側(ぼかしの外)ほど前の写真。uWipe = (中心 x, 中心 y, 半径, ぼかしの幅)。前の写真にも同じ補正を当てる(切り替わりで前の写真の見え方が跳ねないように)。
    float r = distance(gl_FragCoord.xy, uWipe.xy);
    float outside = smoothstep(uWipe.z - uWipe.w, uWipe.z, r);
    vec2 puv = equirect(uPrevQuatInv);
    vec4 prev = textureLod(uPrevTex, puv, 0.0);
    if (rvcOn > 0.5) prev = rvcAdjust(uPrevTex, puv, prev);
    color = mix(color, prev, outside);
  }
  gl_FragColor = color;
}
`;

/** 写真の球の描く順(印 PANO_RENDER_ORDER = 9 と他の層より先)。 */
export const PANO_SPHERE_RENDER_ORDER = -10;

/** 写真の球へ渡す画質調整の状態(PanoAdjustService.state)。on が偽なら素通し。values は意図(写真ごとの量は統計で決める)。 */
export interface PanoAdjustState {
  readonly on: boolean;
  readonly values: Readonly<PanoAdjustValues>;
}

/** 素通しの状態。 */
export const PANO_ADJUST_OFF: PanoAdjustState = Object.freeze({ on: false, values: NEUTRAL });

/** 曲線の 256 × 1 のテクスチャ。 */
function curveTexture(data: Uint8Array): DataTexture {
  const t = new DataTexture(data, 256, 1, RGBAFormat, UnsignedByteType);
  t.wrapS = ClampToEdgeWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.minFilter = LinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** 補正の uniform(移植元の patchMaterial が作る 17 個の既定値と、入切 rvcOn = 0)。 */
function adjustUniforms(identity: DataTexture): Record<string, { value: unknown }> {
  return {
    rvcBrightness: { value: 1 },
    rvcGamma: { value: 1 },
    rvcContrast: { value: 1 },
    rvcSaturation: { value: 1 },
    rvcSharpen: { value: 0 },
    rvcShadows: { value: 0 },
    rvcHighlights: { value: 0 },
    rvcBlack: { value: 0 },
    rvcWhite: { value: 1 },
    rvcCurve: { value: identity },
    rvcCurveStrength: { value: 0 },
    rvcBlackFloor: { value: 0 },
    rvcDenoise: { value: 0 },
    rvcCompress: { value: 0 },
    rvcWbGain: { value: new Vector3(1, 1, 1) },
    rvcNoise: { value: DEFAULT_NOISE },
    rvcTexel: { value: new Vector2(1 / 4096, 1 / 2048) },
    rvcOn: { value: 0 },
  };
}

export class PanoSphere {
  readonly mesh: Mesh;
  readonly #material: ShaderMaterial;
  #texture: Texture | null = null;
  #prev: Texture | null = null;
  readonly #ctx2d: SamplerContextFactory;
  readonly #identityCurve = curveTexture(identityCurve());
  #curve: DataTexture | null = null;
  #adjust: PanoAdjustState = PANO_ADJUST_OFF;
  /** 今の写真の統計(undefined はまだ測っていない、null は測れなかった)。 */
  #measure: PanoMeasure | null | undefined = undefined;

  /** ctx2d は写真の統計を読むキャンバスの作り方(単体試験は偽物に替える)。 */
  constructor(scene: Pick<Scene, 'add'>, ctx2d: SamplerContextFactory = defaultSamplerContext) {
    this.#ctx2d = ctx2d;
    this.#material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: PANO_SPHERE_FRAGMENT,
      uniforms: {
        uTex: { value: null },
        uHasTex: { value: 0 },
        uQuatInv: { value: new Vector4(0, 0, 0, 1) },
        uPrevTex: { value: null },
        uPrevQuatInv: { value: new Vector4(0, 0, 0, 1) },
        uWiping: { value: 0 },
        uWipe: { value: new Vector4(0, 0, 0, 0) },
        ...adjustUniforms(this.#identityCurve),
      },
      side: BackSide,
      depthTest: false,
      depthWrite: false,
    });
    this.mesh = new Mesh(new SphereGeometry(1, 64, 32), this.#material);
    this.mesh.renderOrder = PANO_SPHERE_RENDER_ORDER;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.name = 'pano-sphere';
    scene.add(this.mesh);
  }

  /** 写真を替える(前の写真は捨てる)。画質調整が効いていれば、新しい写真で測り直して当て直す。 */
  setImage(image: ImageBitmap): void {
    const texture = new Texture(image);
    texture.flipY = false;
    // 画質調整の明暗の差が縮小の段を引く(詳細設計 §68.7)。色そのものは段 0 から引く。
    texture.generateMipmaps = true;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    // 色を変換しない(シェーダは出力の色空間の変換を持たないので、sRGB の値をそのまま描く。bundle-editor の PanoNode と同じ)。
    texture.colorSpace = NoColorSpace;
    texture.needsUpdate = true;
    this.#texture?.dispose();
    this.#texture = texture;
    this.#material.uniforms['uTex']!.value = texture;
    this.#material.uniforms['uHasTex']!.value = 1;
    this.#measure = undefined;
    this.#curve?.dispose();
    this.#curve = null;
    this.#applyAdjust();
  }

  /** 画質調整の状態を受けて当てる(詳細設計 §68.7)。 */
  setAdjust(state: PanoAdjustState): void {
    this.#adjust = state;
    this.#applyAdjust();
  }

  /** 素通しでないか(rvcOn。試験の口)。 */
  get adjusting(): boolean {
    return this.#material.uniforms['rvcOn']!.value === 1;
  }

  /** 補正の uniform の値(試験の口)。 */
  adjustUniform(name: string): unknown {
    return this.#material.uniforms[name]?.value;
  }

  /** 今の写真の統計(プリセットの解析)。写真が無い・測れなければ null。同じ写真なら測り直さない。 */
  analyze(): PanoStats | null {
    return this.#measured()?.stats ?? null;
  }

  #measured(): PanoMeasure | null {
    if (this.#measure !== undefined) return this.#measure;
    const image = this.#texture?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
    let m: PanoMeasure | null = null;
    try {
      m = image === undefined || image === null ? null : measurePano(image, this.#ctx2d);
    } catch {
      m = null;
    }
    // 写真が無い間は覚えない(次の写真で測る)。
    if (image !== undefined && image !== null) this.#measure = m;
    return m;
  }

  /** 効かせる値を uniform へ書く(移植元の effectiveValues・uniformValues・writeUniforms の 1 枚分)。 */
  #applyAdjust(): void {
    const u = this.#material.uniforms;
    const a = this.#adjust;
    if (!a.on || isNeutralValues(a.values as PanoAdjustValues) || this.#texture === null) {
      u['rvcOn']!.value = 0;
      return;
    }
    const m = this.#measured();
    const v = adaptValues({ ...a.values }, m?.stats ?? null);
    u['rvcBrightness']!.value = v.exposure;
    u['rvcGamma']!.value = v.gamma;
    u['rvcContrast']!.value = v.contrast;
    u['rvcSaturation']!.value = v.saturation;
    u['rvcSharpen']!.value = v.sharpen;
    u['rvcShadows']!.value = v.shadows;
    u['rvcHighlights']!.value = v.highlights;
    u['rvcBlack']!.value = v.blackPoint;
    u['rvcWhite']!.value = v.whitePoint;
    u['rvcCurveStrength']!.value = v.autoTone;
    u['rvcDenoise']!.value = v.denoise;
    u['rvcCompress']!.value = v.compress;
    const g = scaledWbGain(m?.stats.wb ?? null, v.wb);
    (u['rvcWbGain']!.value as Vector3).set(g.x, g.y, g.z);
    u['rvcNoise']!.value = m?.stats.noise ?? DEFAULT_NOISE;
    u['rvcBlackFloor']!.value = blackFloorFor(v);
    if (v.autoTone > 0 && m) {
      this.#curve ??= curveTexture(buildCurve(m.hist));
      u['rvcCurve']!.value = this.#curve;
    } else u['rvcCurve']!.value = this.#identityCurve;
    const image = this.#texture.image as { width?: number; height?: number } | null;
    const w = image?.width ?? 0;
    const h = image?.height ?? 0;
    (u['rvcTexel']!.value as Vector2).set(w > 0 ? 1 / w : 1 / 4096, h > 0 ? 1 / h : 1 / 2048);
    u['rvcOn']!.value = 1;
  }

  /** 撮影の向き(局所 → サイト [w, x, y, z])。シェーダへは逆(共役)を渡す。 */
  setQuaternion(q: QuatTuple): void {
    const [w, x, y, z] = q;
    const n = Math.hypot(w, x, y, z) || 1;
    (this.#material.uniforms['uQuatInv']!.value as Vector4).set(-x / n, -y / n, -z / n, w / n);
  }

  /**
   * 切り替わりを始める: 今の写真と向きを前の写真へ移す(この後の setImage・setQuaternion が今の写真になる)。写真が無ければ何もせずに偽。
   * 切り替わりの途中なら、先に終わらせる(途中の前の写真は捨てる)。
   */
  beginWipe(): boolean {
    this.endWipe();
    if (this.#texture === null) return false;
    const u = this.#material.uniforms;
    this.#prev = this.#texture;
    this.#texture = null;
    u['uPrevTex']!.value = this.#prev;
    (u['uPrevQuatInv']!.value as Vector4).copy(u['uQuatInv']!.value as Vector4);
    u['uWiping']!.value = 1;
    (u['uWipe']!.value as Vector4).set(0, 0, 0, 0);
    return true;
  }

  /** 円(描画の画素の中心・半径・ぼかしの幅)。 */
  setWipe(cx: number, cy: number, radius: number, feather: number): void {
    (this.#material.uniforms['uWipe']!.value as Vector4).set(cx, cy, radius, feather);
  }

  /** 切り替わりの途中か。 */
  get wiping(): boolean {
    return this.#prev !== null;
  }

  /** 切り替わりを終える(前の写真を捨て、今の写真だけを描く)。 */
  endWipe(): void {
    const u = this.#material.uniforms;
    u['uWiping']!.value = 0;
    u['uPrevTex']!.value = null;
    this.#prev?.dispose();
    this.#prev = null;
  }

  /** 中心と半径(描くたびに視点の位置と近平面・遠平面の間へ置く)。 */
  place(position: Vec3Tuple, radius: number): void {
    this.mesh.position.set(position[0], position[1], position[2]);
    this.mesh.scale.setScalar(radius);
    this.mesh.updateMatrixWorld();
  }

  get visible(): boolean {
    return this.mesh.visible;
  }

  set visible(on: boolean) {
    this.mesh.visible = on;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.#material.dispose();
    this.#texture?.dispose();
    this.#texture = null;
    this.#curve?.dispose();
    this.#curve = null;
    this.#identityCurve.dispose();
    this.#prev?.dispose();
    this.#prev = null;
  }
}
