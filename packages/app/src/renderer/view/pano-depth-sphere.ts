// パノラマの表示の奥行きの球(詳細設計 §21.4.16、機能設計 §20.5.12)。印の重ね(mark-overlay.ts)の描画の最初に、今のパノラマの奥行きの画像から
// 深度だけを書く(色は書かない)。IVION がパノラマを奥行き付きで描く深度バッファの代わりで、遮蔽 ON の印の材質(depthTest)が画素ごとに隠れる
// (mmview2 の height-viz.service.ts の depthCheck と同じ隠れ方)。視線の向きを撮影の向きの逆で局所へ戻し、写真の球(pano-sphere.ts)と同じ
// 正距円筒の式で奥行き(m)を引き、撮影位置からその方向へ 奥行き + 寄せ(既定 MARK_OCCLUDE_BIAS_M)進んだ点の深度を gl_FragDepth に書く。値なし(0)は書かない。
// 3D 表示のシーンにも、寄せ PANO_MODEL_OCCLUDE_BIAS_M の別の 1 つを写真の球の後・3D モデルより先に置き、深度を比べる物(3D モデル・メッシュ化の結果・部材など)を
// 奥行きの画像で隠す(IVION 12.1.6 の写真の球が奥行き + 0.1 m の深度を書くのと同じ。詳細設計 §21.4.19、機能設計 §20.3.5)。
// three と WebGL の配線なので単体試験のカバレッジに数えない(mm → m の並べ替えは mark-occlusion.ts の depthMeters)。
import { AlwaysDepth, BackSide, DataTexture, FloatType, Matrix4, Mesh, NearestFilter, RedFormat, type Scene, ShaderMaterial, SphereGeometry, Vector3, Vector4 } from 'three';
import type { QuatTuple, Vec3Tuple } from '../../shared/ai-api.ts';
import type { ViewPanoDepth } from '../../shared/viewer-api.ts';
import { MARK_OCCLUDE_BIAS_M, depthMeters } from './mark-occlusion.ts';

const VERTEX = `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const FRAGMENT = `
uniform sampler2D uDepth;
uniform vec4 uQuatInv;
uniform vec3 uOrigin;
uniform mat4 uViewProj;
uniform float uBias;
varying vec3 vWorld;
const float PI = 3.141592653589793;
vec3 rotate(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}
void main() {
  vec3 dir = normalize(vWorld - uOrigin);
  vec3 d = normalize(rotate(uQuatInv, dir));
  float lon = atan(d.y, d.x);
  float lat = asin(clamp(d.z, -1.0, 1.0));
  float m = texture2D(uDepth, vec2(fract(0.5 - lon / (2.0 * PI)), 0.5 - lat / PI)).r;
  if (m <= 0.0) discard;
  vec4 clip = uViewProj * vec4(uOrigin + dir * (m + uBias), 1.0);
  gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
  gl_FragColor = vec4(0.0);
}
`;

/** 奥行きの球の描く順(印の MARK_ORDER より先。不透明なので印の半透明の列より先にも描かれる)。 */
export const PANO_DEPTH_SPHERE_RENDER_ORDER = -10;

/** 奥行きの球の作り方(寄せ m と名前。省けば印の重ねの球: MARK_OCCLUDE_BIAS_M・'pano-depth-sphere')。 */
export interface PanoDepthSphereOptions {
  readonly bias?: number;
  readonly name?: string;
}

export class PanoDepthSphere {
  readonly mesh: Mesh<SphereGeometry, ShaderMaterial>;
  readonly #material: ShaderMaterial;
  #texture: DataTexture | null = null;
  #on = false;

  constructor(scene: Pick<Scene, 'add'>, options: PanoDepthSphereOptions = {}) {
    this.#material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uDepth: { value: null },
        uQuatInv: { value: new Vector4(0, 0, 0, 1) },
        uOrigin: { value: new Vector3() },
        uViewProj: { value: new Matrix4() },
        uBias: { value: options.bias ?? MARK_OCCLUDE_BIAS_M },
      },
      side: BackSide,
      colorWrite: false,
      depthWrite: true,
      // 深度の比較を切ると WebGL は深度も書かないので、比較は入れて常に通す。
      depthTest: true,
      depthFunc: AlwaysDepth,
    });
    this.mesh = new Mesh(new SphereGeometry(1, 64, 32), this.#material);
    this.mesh.renderOrder = PANO_DEPTH_SPHERE_RENDER_ORDER;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.name = options.name ?? 'pano-depth-sphere';
    this.mesh.onBeforeRender = (_r, _s, camera) => {
      (this.#material.uniforms['uViewProj']!.value as Matrix4).multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.#material.uniformsNeedUpdate = true;
    };
    scene.add(this.mesh);
  }

  /** 今のパノラマの奥行きの画像(null で捨てる。無い間は描かない)。 */
  setDepth(depth: ViewPanoDepth | null): void {
    this.#texture?.dispose();
    this.#texture = null;
    if (depth !== null) {
      const texture = new DataTexture(depthMeters(depth), depth.width, depth.height, RedFormat, FloatType);
      texture.flipY = false;
      texture.generateMipmaps = false;
      texture.minFilter = NearestFilter;
      texture.magFilter = NearestFilter;
      texture.needsUpdate = true;
      this.#texture = texture;
    }
    this.#material.uniforms['uDepth']!.value = this.#texture;
    this.mesh.visible = this.#on && this.#texture !== null;
  }

  /** 撮影位置と向き(局所 → サイト [w, x, y, z])。シェーダへは逆(共役)を渡す。 */
  setPano(position: Vec3Tuple, quaternion: QuatTuple): void {
    (this.#material.uniforms['uOrigin']!.value as Vector3).set(position[0], position[1], position[2]);
    const [w, x, y, z] = quaternion;
    const n = Math.hypot(w, x, y, z) || 1;
    (this.#material.uniforms['uQuatInv']!.value as Vector4).set(-x / n, -y / n, -z / n, w / n);
  }

  /** 中心と半径(描くたびに視点の位置と近平面・遠平面の間へ置く)。 */
  place(position: Vec3Tuple, radius: number): void {
    this.mesh.position.set(position[0], position[1], position[2]);
    this.mesh.scale.setScalar(radius);
    this.mesh.updateMatrixWorld();
  }

  /** 描いているか(奥行きがあって入れているときだけ真)。 */
  get visible(): boolean {
    return this.mesh.visible;
  }

  set visible(on: boolean) {
    this.#on = on;
    this.mesh.visible = on && this.#texture !== null;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.#material.dispose();
    this.#texture?.dispose();
    this.#texture = null;
  }
}
