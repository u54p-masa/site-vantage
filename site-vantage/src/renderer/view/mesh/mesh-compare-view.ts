// 見比べの画面の描画とカメラ(詳細設計 §17.5.6、機能設計 §16.8.5)。WebGL を持つ(vitest の数えない対象)。
// 写真は mesh:pano-image の JPEG(サイトの軸の 4,096 × 2,048)を、パノラマの位置を中心とする内向きの球に、方向から shared/mesh-grid.ts と
// 同じ式で経緯度を求めるシェーダで貼る(three の球の UV の約束に依らない)。描画は同じカメラでメッシュの層(削った面を除き、入の印を重ねる)を描く。
// 桁落ちを避けるため、パノラマの位置を原点にした局所で描く。
import {
  BackSide,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Texture,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  LinearFilter,
  LinearSRGBColorSpace,
  SRGBColorSpace,
} from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';
import { faceRayDirection } from '../../mesh/mesh-faces.ts';
import { createSceneLights } from '../model3d/model3d-layer.ts';
import type { MeshLayer } from './mesh-layer.ts';

export type CompareMode = 'side' | 'overlay';

/** 視野の範囲(度)。 */
export const COMPARE_FOV_MIN = 30;
export const COMPARE_FOV_MAX = 110;

const PHOTO_VERTEX = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 方位はサイトの +X から +Y へ、列 j は (j + 0.5) / W × 360° − 180°。行 i は仰角 90° − (i + 0.5) / H × 180°(上の行が v = 0)。
const PHOTO_FRAGMENT = `
uniform sampler2D map;
uniform float hasMap;
varying vec3 vDir;
const float PI = 3.141592653589793;
void main() {
  if (hasMap < 0.5) { gl_FragColor = vec4(0.12, 0.12, 0.12, 1.0); return; }
  vec3 d = normalize(vDir);
  float az = atan(d.y, d.x);
  float el = asin(clamp(d.z, -1.0, 1.0));
  vec2 uv = vec2((az + PI) / (2.0 * PI), (PI / 2.0 - el) / PI);
  gl_FragColor = texture2D(map, uv);
}
`;

export class MeshCompareView {
  readonly #canvas: HTMLCanvasElement;
  readonly #renderer: WebGLRenderer;
  readonly #layer: MeshLayer;
  readonly camera = new PerspectiveCamera(80, 1, 0.05, 2000);
  readonly #photoScene = new Scene();
  readonly #photoMaterial: ShaderMaterial;
  readonly #meshScene = new Scene();
  readonly #quadScene = new Scene();
  readonly #quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly #quadMaterial = new MeshBasicMaterial({ transparent: true, depthTest: false });
  #target: WebGLRenderTarget | null = null;
  #texture: Texture | null = null;
  #position: Vec3 = [0, 0, 0];
  #yaw = 0;
  #pitch = 0;
  mode: CompareMode = 'side';
  ratio = 0.5;

  constructor(canvas: HTMLCanvasElement, layer: MeshLayer) {
    this.#canvas = canvas;
    this.#layer = layer;
    this.#renderer = new WebGLRenderer({ canvas, antialias: true });
    // 出力は 3D 表示・IVION と同じく線形のまま(機能設計 §13.18.2)
    this.#renderer.outputColorSpace = LinearSRGBColorSpace;
    this.#renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.#photoMaterial = new ShaderMaterial({ vertexShader: PHOTO_VERTEX, fragmentShader: PHOTO_FRAGMENT, uniforms: { map: { value: null }, hasMap: { value: 0 } }, side: BackSide, depthWrite: false });
    this.#photoScene.add(new Mesh(new SphereGeometry(500, 64, 32), this.#photoMaterial));
    this.#meshScene.add(...createSceneLights());
    this.#quadScene.add(new Mesh(new PlaneGeometry(2, 2), this.#quadMaterial));
    this.camera.up.set(0, 0, 1);
  }

  /** パノラマを替える(向きは前のまま)。jpeg が null なら写真の場所を空にする。 */
  async setPanorama(position: Vec3, jpeg: Uint8Array | null): Promise<void> {
    this.#position = position;
    this.#texture?.dispose();
    this.#texture = null;
    this.#photoMaterial.uniforms['hasMap']!.value = 0;
    if (jpeg !== null) {
      const bitmap = await createImageBitmap(new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), { imageOrientation: 'none' });
      const texture = new Texture(bitmap);
      texture.flipY = false;
      texture.colorSpace = SRGBColorSpace;
      texture.minFilter = LinearFilter;
      texture.generateMipmaps = false;
      texture.needsUpdate = true;
      this.#texture = texture;
      this.#photoMaterial.uniforms['map']!.value = texture;
      this.#photoMaterial.uniforms['hasMap']!.value = 1;
    }
    this.render();
  }

  /** 見回す(ラジアン)。 */
  look(dYaw: number, dPitch: number): void {
    this.#yaw += dYaw;
    this.#pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, this.#pitch + dPitch));
    this.render();
  }

  /** 視野を変える(度、30〜110)。 */
  zoom(deltaDeg: number): void {
    this.camera.fov = Math.max(COMPARE_FOV_MIN, Math.min(COMPARE_FOV_MAX, this.camera.fov + deltaDeg));
    this.render();
  }

  /** 指摘の面の箱(面の 0〜1000)を、描く面の左(並べるとき)か全体の CSS px の四角形へ写す。カメラの後ろなら null。 */
  projectBox(face: number, box: readonly [number, number, number, number]): { x0: number; y0: number; x1: number; y1: number } | null {
    const k = 1008 / 1000;
    const corners = [
      [box[0], box[1]],
      [box[2], box[1]],
      [box[2], box[3]],
      [box[0], box[3]],
    ] as const;
    const { width, height } = this.#panelSize();
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [a, b] of corners) {
      const d = faceRayDirection(face, a * k, b * k);
      const v = new Vector3(d[0], d[1], d[2]).multiplyScalar(10);
      const camSpace = v.clone().applyMatrix4(this.camera.matrixWorldInverse);
      if (camSpace.z >= 0) return null;
      v.project(this.camera);
      const x = ((v.x + 1) / 2) * width;
      const y = ((1 - v.y) / 2) * height;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return { x0, y0, x1, y1 };
  }

  #panelSize(): { width: number; height: number } {
    const width = this.#canvas.clientWidth;
    const height = this.#canvas.clientHeight;
    return { width: this.mode === 'side' ? width / 2 : width, height };
  }

  #syncCamera(): void {
    const { width, height } = this.#panelSize();
    this.camera.aspect = Math.max(1, width) / Math.max(1, height);
    this.camera.position.set(0, 0, 0);
    const dir = new Vector3(Math.cos(this.#pitch) * Math.cos(this.#yaw), Math.cos(this.#pitch) * Math.sin(this.#yaw), Math.sin(this.#pitch));
    this.camera.lookAt(dir);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  /** 層の今の Mesh(本体と入の印)を、パノラマの位置を引いた局所に置いた写しで並べる。 */
  #syncMesh(): void {
    for (const c of [...this.#meshScene.children]) if ((c as Mesh).isMesh === true) this.#meshScene.remove(c);
    this.#layer.root.updateMatrixWorld(true);
    for (const child of this.#layer.inner.children) {
      const m = child as Mesh;
      if (m.isMesh !== true || !m.visible) continue;
      const copy = new Mesh(m.geometry, m.material);
      copy.renderOrder = m.renderOrder;
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(m.matrixWorld);
      copy.matrix.elements[12]! -= this.#position[0];
      copy.matrix.elements[13]! -= this.#position[1];
      copy.matrix.elements[14]! -= this.#position[2];
      copy.matrixWorld.copy(copy.matrix);
      this.#meshScene.add(copy);
    }
  }

  resize(): void {
    this.#renderer.setSize(this.#canvas.clientWidth, this.#canvas.clientHeight, false);
    this.render();
  }

  render(): void {
    const w = this.#canvas.clientWidth;
    const h = this.#canvas.clientHeight;
    if (w === 0 || h === 0) return;
    this.#renderer.setSize(w, h, false);
    this.#syncCamera();
    this.#syncMesh();
    const r = this.#renderer;
    r.autoClear = false;
    r.setScissorTest(true);
    if (this.mode === 'side') {
      const half = Math.floor(w / 2);
      r.setViewport(0, 0, half, h);
      r.setScissor(0, 0, half, h);
      r.setClearColor(0x000000, 1);
      r.clear();
      r.render(this.#photoScene, this.camera);
      r.setViewport(half, 0, w - half, h);
      r.setScissor(half, 0, w - half, h);
      r.setClearColor(0x202124, 1);
      r.clear();
      r.render(this.#meshScene, this.camera);
    } else {
      r.setViewport(0, 0, w, h);
      r.setScissor(0, 0, w, h);
      r.setClearColor(0x000000, 1);
      r.clear();
      r.render(this.#photoScene, this.camera);
      const pr = r.getPixelRatio();
      if (this.#target === null || this.#target.width !== Math.round(w * pr) || this.#target.height !== Math.round(h * pr)) {
        this.#target?.dispose();
        this.#target = new WebGLRenderTarget(Math.round(w * pr), Math.round(h * pr));
      }
      r.setRenderTarget(this.#target);
      r.setClearColor(0x000000, 0);
      r.clear();
      r.render(this.#meshScene, this.camera);
      r.setRenderTarget(null);
      this.#quadMaterial.map = this.#target.texture;
      this.#quadMaterial.opacity = this.ratio;
      this.#quadMaterial.needsUpdate = true;
      r.render(this.#quadScene, this.#quadCamera);
    }
    r.setScissorTest(false);
    r.autoClear = true;
  }

  dispose(): void {
    this.#texture?.dispose();
    this.#target?.dispose();
    this.#photoMaterial.dispose();
    this.#quadMaterial.dispose();
    this.#renderer.dispose();
  }
}
