// 当たる範囲の重ね表示の面(詳細設計 §73.15.4、機能設計 §73.10)。パノラマの写真の球(pano-sphere.ts)の内側にもう 1 枚の面を置き、
// overlayPixels の RGBA を貼る(奥行きの球 pano-depth-sphere.ts と同じく、描くたびに視点の位置へ置く)。
// 正距円筒は球 1 つ(頂点は core の equirectDirection、UV は段の画素の位置 x / W・y / H)、キューブは 6 面(隅は core の cubeDirection)。
// 頂点はパノラマの局所の向きで置き、群をパノラマの向き(局所 → サイト)で回す。写真の球と同じく、経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°。
// テクスチャは flipY を切る(データの 1 行目が UV の v = 0 = 画像の上)。描く順は写真の球(−10)の後の −9、深度は比べず書かない。
import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, DoubleSide, Group, LinearFilter, Mesh, NoColorSpace, RGBAFormat, type Scene, ShaderMaterial, UnsignedByteType } from 'three';
import type { QuatTuple, Vec3Tuple } from '../../shared/ai-api.ts';
import { cubeDirection, equirectDirection } from '../../shared/be-core.ts';
import type { MaskOverlayValue } from '../../shared/mask-service-api.ts';
import { type OverlayPaint, overlayPixels } from './pano-overlay-pixels.ts';

/** 重ね表示の描く順(写真の球 PANO_SPHERE_RENDER_ORDER −10 の後)。 */
export const PANO_OVERLAY_RENDER_ORDER = -9;

/** 写真の球の半径に対する大きさ(写真の球の内側に置く)。 */
const INSIDE = 0.9;

/** 正距円筒の球の分け方(経度・緯度)。 */
const SPHERE_COLUMNS = 128;
const SPHERE_ROWS = 64;

/** 面のシェーダ(パノラマのマスクの塗り pano-mask-layer.ts も使う。§73.23.6)。 */
export const PANO_OVERLAY_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 色は塗りの値のまま出す(写真の球と同じく色空間の変換をしない)。
export const PANO_OVERLAY_FRAGMENT = `
uniform sampler2D uMap;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(uMap, vUv);
  if (c.a <= 0.0) discard;
  gl_FragColor = c;
}
`;

/** 面の形(位置はパノラマの局所の向き、長さ 1 以下。UV は段の画素の位置 ÷ 大きさ)。 */
export interface OverlaySurface {
  readonly positions: Float32Array;
  readonly uvs: Float32Array;
  readonly index: Uint32Array;
}

/** 格子 (columns + 1) × (rows + 1) の頂点を作る(at は UV (u, v) → 局所の向き)。 */
function grid(columns: number, rows: number, at: (u: number, v: number) => readonly [number, number, number]): OverlaySurface {
  const positions = new Float32Array((columns + 1) * (rows + 1) * 3);
  const uvs = new Float32Array((columns + 1) * (rows + 1) * 2);
  const index = new Uint32Array(columns * rows * 6);
  let k = 0;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) {
      const u = i / columns;
      const v = j / rows;
      const p = at(u, v);
      positions.set(p, k * 3);
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = v;
      k++;
    }
  }
  let t = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const a = j * (columns + 1) + i;
      const b = a + 1;
      const c = a + columns + 1;
      const d = c + 1;
      index.set([a, c, b, b, c, d], t);
      t += 6;
    }
  }
  return { positions, uvs, index };
}

/** 正距円筒の球(§73.15.4)。UV (u, v) の頂点は core の equirectDirection(1, 1, u, v)(段の画素 (x, y) は u = x / W・v = y / H)。 */
export function equirectSurface(columns = SPHERE_COLUMNS, rows = SPHERE_ROWS): OverlaySurface {
  return grid(columns, rows, (u, v) => equirectDirection(1, 1, u, v));
}

/**
 * キューブの面 face の四角(§73.15.4)。UV (u, v) の隅は core の cubeDirection(1, face, u, v)(長さ 1。4 隅は立方体の隅を同じ割合で縮めたものなので、
 * 四角は面の平面のままで、UV は面の上で線形 = 段の画素の位置 ÷ 一辺)。
 */
export function cubeFaceSurface(face: number): OverlaySurface {
  return grid(1, 1, (u, v) => cubeDirection(1, face, u, v));
}

/** 面の形の BufferGeometry(pano-mask-layer.ts も使う)。 */
export function geometryOf(surface: OverlaySurface): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(surface.positions, 3));
  g.setAttribute('uv', new BufferAttribute(surface.uvs, 2));
  g.setIndex(new BufferAttribute(surface.index, 1));
  return g;
}

/** RGBA の DataTexture(flipY 切・色空間を変えない。pano-mask-layer.ts も使う)。 */
export function textureOf(data: Uint8ClampedArray, width: number, height: number): DataTexture {
  const texture = new DataTexture(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height, RGBAFormat, UnsignedByteType);
  texture.flipY = false;
  texture.colorSpace = NoColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export class PanoOverlay {
  /** 面の群(パノラマの向きで回し、視点の位置へ置く)。 */
  readonly group = new Group();
  #meshes: Mesh<BufferGeometry, ShaderMaterial>[] = [];
  #textures: DataTexture[] = [];
  /** 面の形(作り直さずに使い回す。添字は正距円筒が 0、キューブが 1 + 面)。 */
  readonly #geometries = new Map<number, BufferGeometry>();

  constructor(scene: Pick<Scene, 'add' | 'remove'>) {
    this.group.name = 'pano-mask-overlay';
    this.group.visible = false;
    scene.add(this.group);
  }

  /** パノラマの向き(局所 → サイト [w, x, y, z])。 */
  setPano(quaternion: QuatTuple): void {
    const [w, x, y, z] = quaternion;
    this.group.quaternion.set(x, y, z, w).normalize();
    this.group.updateMatrixWorld();
  }

  /** 中心と半径(描くたびに視点の位置へ、写真の球と同じ半径で渡す。内側に置くため INSIDE 倍にする)。 */
  place(position: Vec3Tuple, radius: number): void {
    this.group.position.set(position[0], position[1], position[2]);
    this.group.scale.setScalar(radius * INSIDE);
    this.group.updateMatrixWorld();
  }

  /** 区分を描き直す(前の面とテクスチャは捨てる)。null で見えなくする。 */
  update(value: MaskOverlayValue | null, paints: readonly OverlayPaint[]): void {
    this.#clear();
    if (value === null) return;
    const faces = overlayPixels(value, paints);
    const W = value.width;
    const H = value.format === 'equirect' ? value.height : value.width;
    faces.forEach((data, face) => {
      // 何も塗らない面は置かない。
      if (!hasAlpha(data)) return;
      const texture = textureOf(data, W, H);
      const material = new ShaderMaterial({
        vertexShader: PANO_OVERLAY_VERTEX,
        fragmentShader: PANO_OVERLAY_FRAGMENT,
        uniforms: { uMap: { value: texture } },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: DoubleSide,
      });
      const mesh = new Mesh(this.#geometry(value.format === 'equirect' ? 0 : 1 + face), material);
      mesh.renderOrder = PANO_OVERLAY_RENDER_ORDER;
      mesh.frustumCulled = false;
      mesh.name = `pano-mask-overlay-${face}`;
      this.group.add(mesh);
      this.#meshes.push(mesh);
      this.#textures.push(texture);
    });
    this.group.visible = this.#meshes.length > 0;
  }

  /** 描いているか(塗る面があるときだけ真)。 */
  get visible(): boolean {
    return this.group.visible;
  }

  dispose(): void {
    this.#clear();
    for (const g of this.#geometries.values()) g.dispose();
    this.#geometries.clear();
    this.group.removeFromParent();
  }

  #geometry(slot: number): BufferGeometry {
    let g = this.#geometries.get(slot);
    if (g === undefined) {
      g = geometryOf(slot === 0 ? equirectSurface() : cubeFaceSurface(slot - 1));
      this.#geometries.set(slot, g);
    }
    return g;
  }

  #clear(): void {
    for (const m of this.#meshes) {
      m.removeFromParent();
      m.material.dispose();
    }
    for (const t of this.#textures) t.dispose();
    this.#meshes = [];
    this.#textures = [];
    this.group.visible = false;
  }
}

function hasAlpha(data: Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return true;
  return false;
}
