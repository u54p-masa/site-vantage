// 1 地点の背景の球・立方体(詳細設計 §4.23)。地点の siteQuaternion で回し、位置はいつもカメラの位置に置く(作るときに地点の位置を中心にし、
// フェード中の前の地点の球は placeAt で移動先へ置き直す。原点のままだと地点が原点から離れるほど視差で歪み、サイト座標で描く重ね表示とずれる)。
// depthWrite・depthTest を切って最初に描く。正距円筒は 1 区画を 8 × 8 の格子の球面、キューブは 1 区画を 1 枚の平面にする。
// ImageBitmap では flipY が効かないので、区画の UV を画像の上端が v = 0 になる向きで張る。
// 正距円筒の表示の平面の group(区画ごとの平面の Mesh。詳細設計 §4.39)も持ち、タイル・不透明度・描く順・捨てるを球と平面の両方へ当てる
// (タイルの Texture は両方の材質へ同じ参照で入れる。見せ方を切り替えてもタイルを読み直さない・復号し直さない)。
import { BufferAttribute, BufferGeometry, DoubleSide, Group, LinearFilter, Mesh, MeshBasicMaterial, NoColorSpace, Quaternion, Texture, type ShaderMaterial } from 'three';
import { REGION_COUNT, regionDirection, type PanoFormat, type Quat, type Vec3 } from '../../shared/pano-geometry.ts';
import { createPlaneMaterial, planeGeometries, setPlaneOpacity, setPlaneTexture } from './pano-plane.ts';

const RADIUS = 50;
const GRID = 8;

function regionGeometry(format: PanoFormat, m: number): BufferGeometry {
  const segments = format === 'equirect' ? GRID : 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  for (let j = 0; j <= segments; j++) {
    for (let i = 0; i <= segments; i++) {
      const s = i / segments;
      const t = j / segments;
      let d = regionDirection(format, m, s, t);
      // キューブは面の平面に置く(タイルの中の画素が面の上で線形に並ぶため)。
      if (format === 'cubemap') {
        const k = Math.max(Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2]));
        d = [d[0] / k, d[1] / k, d[2] / k];
      }
      positions.push(d[0] * RADIUS, d[1] * RADIUS, d[2] * RADIUS);
      uvs.push(s, t);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * (segments + 1) + i;
      const b = a + 1;
      const c = a + segments + 1;
      const e = c + 1;
      index.push(a, c, b, b, c, e);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  g.setIndex(index);
  return g;
}

const GEOMETRY_CACHE: Partial<Record<PanoFormat, BufferGeometry[]>> = {};

/** 区画ごとの面(背景と重ね表示の層が同じ割り当てを使う。詳細設計 §4.27)。 */
export function geometries(format: PanoFormat): BufferGeometry[] {
  let list = GEOMETRY_CACHE[format];
  if (list === undefined) {
    list = Array.from({ length: REGION_COUNT[format] }, (_, m) => regionGeometry(format, m));
    GEOMETRY_CACHE[format] = list;
  }
  return list;
}

export class PanoNode {
  readonly key: string;
  readonly format: PanoFormat;
  readonly group = new Group();
  /** 正距円筒の表示の平面の group(平面のシーンに置く。位置・向きは動かさない)。 */
  readonly planeGroup = new Group();
  readonly #materials: MeshBasicMaterial[] = [];
  readonly #planeMaterials: ShaderMaterial[] = [];
  readonly #bitmaps: (ImageBitmap | null)[] = [];
  #disposed = false;

  /** center は地点の位置(カメラを置く位置。サイト座標)。 */
  constructor(key: string, format: PanoFormat, quaternion: Quat, center: Vec3) {
    this.key = key;
    this.format = format;
    const [w, x, y, z] = quaternion;
    this.group.quaternion.copy(new Quaternion(x, y, z, w));
    this.placeAt(center);
    for (const g of geometries(format)) {
      const material = new MeshBasicMaterial({ color: 0x000000, side: DoubleSide, depthTest: false, depthWrite: false, transparent: true, opacity: 1 });
      const mesh = new Mesh(g, material);
      mesh.renderOrder = -10;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.#materials.push(material);
      this.#bitmaps.push(null);
    }
    planeGeometries(format).forEach((g, m) => {
      const material = createPlaneMaterial(format, m);
      const mesh = new Mesh(g, material);
      mesh.renderOrder = -10;
      mesh.frustumCulled = false;
      this.planeGroup.add(mesh);
      this.#planeMaterials.push(material);
    });
  }

  /** 球の中心をカメラの位置へ置く。 */
  placeAt(center: Vec3): void {
    this.group.position.set(center[0], center[1], center[2]);
  }

  setRenderOrder(order: number): void {
    for (const child of this.group.children) child.renderOrder = order;
    for (const child of this.planeGroup.children) child.renderOrder = order;
  }

  setOpacity(opacity: number): void {
    for (const m of this.#materials) m.opacity = opacity;
    for (const m of this.#planeMaterials) setPlaneOpacity(m, opacity);
  }

  /** 区画にタイルを貼る(前のテクスチャは dispose、ImageBitmap は close)。 */
  setTile(region: number, bitmap: ImageBitmap): void {
    const material = this.#materials[region];
    if (material === undefined || this.#disposed) {
      bitmap.close();
      return;
    }
    const texture = new Texture(bitmap);
    texture.flipY = false;
    texture.colorSpace = NoColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    texture.needsUpdate = true;
    material.map?.dispose();
    this.#bitmaps[region]?.close();
    material.map = texture;
    material.color.set(0xffffff);
    material.needsUpdate = true;
    const plane = this.#planeMaterials[region];
    if (plane !== undefined) setPlaneTexture(plane, texture);
    this.#bitmaps[region] = bitmap;
  }

  dispose(): void {
    this.#disposed = true;
    this.group.removeFromParent();
    this.planeGroup.removeFromParent();
    for (const m of this.#materials) {
      m.map?.dispose();
      m.dispose();
    }
    for (const m of this.#planeMaterials) m.dispose();
    for (const b of this.#bitmaps) b?.close();
  }
}
