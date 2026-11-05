// パノラマの表示の写真の球(詳細設計 §21.4.2、機能設計 §20.3.2)。視点に中心を置いた内向きの球に、パノラマの局所の向きの正距円筒を貼る。
// 視線の向き d(サイト座標)を撮影の向きの逆で局所へ戻し、pano-geometry.ts の正距円筒の式(経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°)の
// 逆で写真の位置へ写す。深度を書かず深度を見ず、最初に描く(点群は隠すので、POI・計測・3D モデルは写真の上に出る)。色は変換せずに JPEG の値のまま描く。
// パノラマ → パノラマの切り替わりの間は、前の写真と向きも持ち、画面の円(中心・半径・ぼかし。描画の画素)の内側を今の写真、外側を前の写真で描く
// (詳細設計 §31.3.2、機能設計 §31.2)。
import { BackSide, LinearFilter, Mesh, NoColorSpace, type Scene, ShaderMaterial, SphereGeometry, Texture, Vector4 } from 'three';
import type { QuatTuple, Vec3Tuple } from '../../shared/ai-api.ts';

const VERTEX = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT = `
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
  vec4 color = texture2D(uTex, equirect(uQuatInv));
  if (uWiping > 0.5) {
    // 円の外側(ぼかしの外)ほど前の写真。uWipe = (中心 x, 中心 y, 半径, ぼかしの幅)。
    float r = distance(gl_FragCoord.xy, uWipe.xy);
    float outside = smoothstep(uWipe.z - uWipe.w, uWipe.z, r);
    color = mix(color, texture2D(uPrevTex, equirect(uPrevQuatInv)), outside);
  }
  gl_FragColor = color;
}
`;

/** 写真の球の描く順(印 PANO_RENDER_ORDER = 9 と他の層より先)。 */
export const PANO_SPHERE_RENDER_ORDER = -10;

export class PanoSphere {
  readonly mesh: Mesh;
  readonly #material: ShaderMaterial;
  #texture: Texture | null = null;
  #prev: Texture | null = null;

  constructor(scene: Pick<Scene, 'add'>) {
    this.#material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uTex: { value: null },
        uHasTex: { value: 0 },
        uQuatInv: { value: new Vector4(0, 0, 0, 1) },
        uPrevTex: { value: null },
        uPrevQuatInv: { value: new Vector4(0, 0, 0, 1) },
        uWiping: { value: 0 },
        uWipe: { value: new Vector4(0, 0, 0, 0) },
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

  /** 写真を替える(前の写真は捨てる)。 */
  setImage(image: ImageBitmap): void {
    const texture = new Texture(image);
    texture.flipY = false;
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    // 色を変換しない(シェーダは出力の色空間の変換を持たないので、sRGB の値をそのまま描く。bundle-editor の PanoNode と同じ)。
    texture.colorSpace = NoColorSpace;
    texture.needsUpdate = true;
    this.#texture?.dispose();
    this.#texture = texture;
    this.#material.uniforms['uTex']!.value = texture;
    this.#material.uniforms['uHasTex']!.value = 1;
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
    this.#prev?.dispose();
    this.#prev = null;
  }
}
