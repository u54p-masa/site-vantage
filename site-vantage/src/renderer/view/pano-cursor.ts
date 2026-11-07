// パノラマの表示のカーソルの円盤(詳細設計 §21.4.18、機能設計 §20.3.8)。IVION の CursorLayer の PickedPoint と同じ作り:
// 半径 0.15 m・24 分割の白い円(不透明度 0.5、深度を比べず常に手前)と、高さ 0.05 m の側面の筒(3 本の細い輪の模様)を、面の位置に法線の向きで置く。
// 画面で大きくなりすぎないよう、直径が 50 px を超えるときだけ縮める(遠いときは実寸のまま小さく見える)。印の重ね(mark-overlay.ts)のシーンに描く。
// three の配線なので単体試験のカバレッジに数えない(拡大率と側面の模様は純関数・定数として試す)。
import { CircleGeometry, CylinderGeometry, DataTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, type OrthographicCamera, type PerspectiveCamera, RGBAFormat, type Scene, Vector3 } from 'three';
import { metersPerPxAt } from './height-band.ts';
import type { PanoSurface } from './pano-surface.ts';

/** 円盤の半径(m)。 */
export const PANO_CURSOR_RADIUS_M = 0.15;
/** 円の分割数。 */
export const PANO_CURSOR_SEGMENTS = 24;
/** 側面の筒の高さ(m)。 */
export const PANO_CURSOR_HEIGHT_M = 0.05;
/** 円と側面の不透明度。 */
export const PANO_CURSOR_OPACITY = 0.5;
/** 円の色(白)。 */
export const PANO_CURSOR_COLOR = 0xffffff;
/** 画面での直径の上限(px)。超えるときだけ縮める。 */
export const PANO_CURSOR_MAX_PX = 50;
/**
 * 側面の模様(上から下への 1 × 8 の RGBA)。上端と下から 3 段目に灰の輪、中央に白の輪、他は透明。
 * IVION の側面のテクスチャ(cursor_side.png。1 × 8 px)と同じ並びと値。
 */
export const PANO_CURSOR_SIDE_ROWS: readonly (readonly [number, number, number, number])[] = [
  [155, 155, 155, 230],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [255, 255, 255, 255],
  [0, 0, 0, 0],
  [156, 156, 156, 231],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
];

/** 画面の半径(px)に対する拡大率: 直径が PANO_CURSOR_MAX_PX を超えるときだけ 1 未満に縮め、他は 1。 */
export function panoCursorScale(radiusPx: number, maxPx: number = PANO_CURSOR_MAX_PX): number {
  if (!Number.isFinite(radiusPx) || radiusPx <= 0) return 1;
  return Math.min(1, maxPx / 2 / radiusPx);
}

/** 側面の模様の画素(テクスチャの行 0 が下なので、上から下の並びを逆にして詰める)。 */
export function panoCursorSidePixels(rows: readonly (readonly [number, number, number, number])[] = PANO_CURSOR_SIDE_ROWS): Uint8Array {
  const out = new Uint8Array(rows.length * 4);
  rows.forEach((row, i) => out.set(row, (rows.length - 1 - i) * 4));
  return out;
}

export class PanoCursor {
  readonly group = new Group();
  readonly #circle: Mesh<CircleGeometry, MeshBasicMaterial>;
  readonly #side: Mesh<CylinderGeometry, MeshBasicMaterial>;
  readonly #texture: DataTexture;
  readonly #scene: Scene;
  #surface: PanoSurface | null = null;
  readonly #target = new Vector3();

  constructor(scene: Scene) {
    this.#scene = scene;
    this.#texture = new DataTexture(panoCursorSidePixels(), 1, PANO_CURSOR_SIDE_ROWS.length, RGBAFormat);
    this.#texture.needsUpdate = true;
    const sideGeometry = new CylinderGeometry(PANO_CURSOR_RADIUS_M, PANO_CURSOR_RADIUS_M, PANO_CURSOR_HEIGHT_M, PANO_CURSOR_SEGMENTS, 1, true);
    // 筒の軸(y)を円の法線(z)に合わせる。
    sideGeometry.rotateX(Math.PI / 2);
    this.#side = new Mesh(sideGeometry, new MeshBasicMaterial({ map: this.#texture, side: DoubleSide, opacity: PANO_CURSOR_OPACITY, transparent: true, depthTest: false, depthWrite: false }));
    this.#side.renderOrder = 0;
    this.#circle = new Mesh(new CircleGeometry(PANO_CURSOR_RADIUS_M, PANO_CURSOR_SEGMENTS), new MeshBasicMaterial({ color: PANO_CURSOR_COLOR, side: DoubleSide, opacity: PANO_CURSOR_OPACITY, transparent: true, depthTest: false, depthWrite: false }));
    this.#circle.renderOrder = 0.1;
    this.group.add(this.#side, this.#circle);
    this.group.name = 'pano-cursor';
    this.group.up.set(0, 0, 1);
    this.group.visible = false;
    scene.add(this.group);
  }

  /** 今の面(試験の口。出していなければ null)。 */
  get surface(): PanoSurface | null {
    return this.#surface;
  }

  /** 面に置く(null は消す)。見た目が変わったら真。 */
  set(surface: PanoSurface | null): boolean {
    const before = this.#surface;
    this.#surface = surface;
    if (surface === null) {
      if (before === null) return false;
      this.group.visible = false;
      return true;
    }
    const [x, y, z] = surface.point;
    const [nx, ny, nz] = surface.normal;
    this.group.position.set(x, y, z);
    // 円の法線(+z)を面の法線へ向ける。
    this.#target.set(x + nx, y + ny, z + nz);
    this.group.lookAt(this.#target);
    this.group.visible = true;
    return true;
  }

  /** 描く前に、画面の直径が上限を超えるときだけ縮める(透視のみ。平行投影の間は実寸)。 */
  update(camera: PerspectiveCamera | OrthographicCamera, heightPx: number): void {
    if (!this.group.visible) return;
    const persp = (camera as PerspectiveCamera).isPerspectiveCamera === true;
    if (!persp) {
      this.group.scale.setScalar(1);
      return;
    }
    const mpp = metersPerPxAt(camera.position.distanceTo(this.group.position), (camera as PerspectiveCamera).fov, heightPx);
    this.group.scale.setScalar(panoCursorScale(PANO_CURSOR_RADIUS_M / Math.max(mpp, 1e-9)));
  }

  dispose(): void {
    this.#scene.remove(this.group);
    this.#circle.geometry.dispose();
    this.#circle.material.dispose();
    this.#side.geometry.dispose();
    this.#side.material.dispose();
    this.#texture.dispose();
  }
}
