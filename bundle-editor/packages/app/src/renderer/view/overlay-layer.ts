// 重ね表示の層(詳細設計 §4.27・機能設計 §2.21)。背景と同じ区画の割り当ての CanvasTexture を背景の球・立方体の内側に重ね、
// 区分の矩形を塗り、区分の境目の画素を輪郭にする。2D マスクの塗りもこの層に描く(書き出しと同じ画素の判定から作る)。
// 同じ CanvasTexture で正距円筒の表示の平面の Mesh も作り、平面のシーンへ置く(詳細設計 §4.39。求め直す時機は見せ方で変えない)。
import { CanvasTexture, DoubleSide, Group, LinearFilter, Mesh, MeshBasicMaterial, NoColorSpace, Quaternion, type Material, type Object3D, type Scene } from 'three';
import type { Mask2d, Quat, Volume } from '@bundle-editor/core/geometry';
import { rasterMask2d } from '../edit/pano-mask-raster.ts';
import type { MaskOverlayValue } from '../services/edit-ports.ts';
import { geometries } from './pano-node.ts';
import { createPlaneMaterial, planeGeometries } from './pano-plane.ts';

/** 2D マスクの塗りの細かさ(正距円筒の幅・キューブの面の一辺)。 */
const MASK_RASTER = { equirect: 1024, cubemap: 256 } as const;

type Rgb = readonly [number, number, number];
const ACCENT: Rgb = [255, 154, 46];
const BLUE: Rgb = [77, 148, 255];
const GREY: Rgb = [170, 170, 170];
const MASK: Rgb = [255, 210, 74];

export interface OverlayLayerInput {
  readonly format: 'equirect' | 'cubemap';
  readonly quaternion: Quat;
  readonly overlay: MaskOverlayValue | null;
  readonly volumes: readonly Volume[];
  readonly masks2d: readonly Mask2d[];
  readonly selectedId: string | null;
  /** プレビューの間は塗らない(選択中のマスクの輪郭は EditLayer が描く)。 */
  readonly fills: boolean;
}

/** 段の上の画素(面・x・y)を区画と区画の中の位置へ。 */
function regionOf(format: 'equirect' | 'cubemap', tileW: number, tileH: number, face: number, x: number, y: number): [number, number, number] {
  const col = Math.floor(x / tileW);
  const row = Math.floor(y / tileH);
  const m = format === 'equirect' ? row * 8 + col : face * 8 + row * 2 + col;
  return [m, x - col * tileW, y - row * tileH];
}

export class OverlayLayer {
  readonly group = new Group();
  /** 正距円筒の表示の平面の group。 */
  readonly planeGroup = new Group();
  #meshes: Mesh[] = [];
  #textures: CanvasTexture[] = [];
  #format: 'equirect' | 'cubemap' | null = null;

  constructor(scene: Scene, planeScene: Object3D | null = null) {
    scene.add(this.group);
    planeScene?.add(this.planeGroup);
  }

  /** 背景と同じくカメラの位置に置く。 */
  placeAt(x: number, y: number, z: number): void {
    this.group.position.set(x, y, z);
  }

  clear(): void {
    for (const m of this.#meshes) {
      (m.material as Material).dispose();
      m.removeFromParent();
    }
    for (const t of this.#textures) t.dispose();
    this.#meshes = [];
    this.#textures = [];
    this.#format = null;
  }

  update(input: OverlayLayerInput | null): void {
    this.clear();
    if (input === null || !input.fills) return;
    const { format } = input;
    const W = input.overlay?.width ?? MASK_RASTER[format];
    const H = input.overlay?.height ?? (format === 'equirect' ? W / 2 : W);
    const tileW = format === 'equirect' ? W / 8 : W / 2;
    const tileH = format === 'equirect' ? H / 4 : W / 4;
    const buffers = new Map<number, Uint8ClampedArray>();
    const bufferOf = (m: number): Uint8ClampedArray => {
      let b = buffers.get(m);
      if (b === undefined) {
        b = new Uint8ClampedArray(tileW * tileH * 4);
        buffers.set(m, b);
      }
      return b;
    };
    const put = (face: number, x: number, y: number, rgb: Rgb, alpha: number): void => {
      const [m, px, py] = regionOf(format, tileW, tileH, face, x, y);
      const b = bufferOf(m);
      const o = (py * tileW + px) * 4;
      if (b[o + 3]! >= alpha * 255) return;
      b[o] = rgb[0];
      b[o + 1] = rgb[1];
      b[o + 2] = rgb[2];
      b[o + 3] = alpha * 255;
    };
    // 2D マスクの塗り(選択中 0.25、ほか 0.15)。
    for (const mask of input.masks2d) {
      const faces = rasterMask2d(mask, format, W, H);
      const alpha = mask.id === input.selectedId ? 0.25 : 0.15;
      faces.forEach((plane, face) => {
        const w = W;
        const h = format === 'equirect' ? H : W;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (plane[y * w + x] === 1) put(face, x, y, mask.id === input.selectedId ? ACCENT : MASK, alpha);
      });
    }
    // 区分(当たって見えている 0.35、隠れる 0.1、境目は輪郭。パノラマへの処理が「無し」は灰色の輪郭だけ)。
    for (const v of input.overlay?.volumes ?? []) {
      const volume = input.volumes.find((x) => x.id === v.id);
      if (volume === undefined) continue;
      const none = volume.panorama.method === 'none';
      const color = none ? GREY : v.id === input.selectedId ? ACCENT : BLUE;
      for (const r of v.rects) {
        const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= r.width || y >= r.height ? 0 : (r.classes[y * r.width + x] as number));
        for (let y = 0; y < r.height; y++) {
          for (let x = 0; x < r.width; x++) {
            const c = at(x, y);
            if (c === 0) continue;
            const edge = at(x - 1, y) !== c || at(x + 1, y) !== c || at(x, y - 1) !== c || at(x, y + 1) !== c;
            if (none) {
              if (edge) put(r.face, r.x + x, r.y + y, color, 0.8);
            } else {
              put(r.face, r.x + x, r.y + y, color, edge ? (c === 1 ? 0.9 : 0.5) : c === 1 ? 0.35 : 0.1);
            }
          }
        }
      }
    }
    if (buffers.size === 0) return;
    const [w, x, y, z] = input.quaternion;
    this.group.quaternion.copy(new Quaternion(x, y, z, w));
    this.group.scale.setScalar(0.9);
    this.#format = format;
    const regions = geometries(format);
    const planes = planeGeometries(format);
    for (const [m, data] of buffers) {
      const canvas = document.createElement('canvas');
      canvas.width = tileW;
      canvas.height = tileH;
      canvas.getContext('2d')?.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, tileW, tileH), 0, 0);
      const texture = new CanvasTexture(canvas);
      texture.flipY = false;
      texture.colorSpace = NoColorSpace;
      texture.minFilter = LinearFilter;
      texture.generateMipmaps = false;
      const material = new MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, side: DoubleSide });
      const mesh = new Mesh(regions[m], material);
      mesh.renderOrder = -5;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.#meshes.push(mesh);
      const plane = new Mesh(planes[m], createPlaneMaterial(format, m, texture));
      plane.renderOrder = -5;
      plane.frustumCulled = false;
      this.planeGroup.add(plane);
      this.#meshes.push(plane);
      this.#textures.push(texture);
    }
  }

  get format(): 'equirect' | 'cubemap' | null {
    return this.#format;
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    this.planeGroup.removeFromParent();
  }
}
