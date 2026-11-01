// 左の列の下のパノラマの全周(機能設計 §2.6.1・詳細設計 §4.70)。ビューとは別の描画面で、区画の平面(pano-plane.ts)を経度 −180°〜+180° × 緯度 −90°〜+90° の
// 2:1 に収めて描く。タイルは元の段の控えと、プレビューの差し替えを区画ごとに別に持ち、プレビューを外すと控えへ戻す(読み直さない)。
import { Group, LinearFilter, Mesh, NoColorSpace, OrthographicCamera, Scene, Texture, type ShaderMaterial, type WebGLRenderer } from 'three';
import { LEVEL_COUNT, REGION_COUNT, type PanoFormat } from '../../shared/pano-geometry.ts';
import { createPlaneMaterial, planeGeometries, setPlaneTexture } from './pano-plane.ts';
import { PLANE_BACKGROUND } from './equirect-view.ts';
import { COPY_SHIFTS, continuousPolylineToPlane, normalViewFrame, type NormalViewInput } from './equirect-plane.ts';
import { FRAME_LOOK } from '../edit/edit-look.ts';

/** 全周の幅と 1 タイルの幅の比(正距円筒は 8 列。キューブは面 4 枚で一周し、1 面が 2 列)。 */
const TILES_AROUND = 8;

/**
 * 描画面の物理 px の幅に見合う段。最下段のタイルの幅 bottomTile から段ごとに倍になるとして、全周の幅が足りる最も浅い段を返す。
 * 最上段は読まない(1 地点で約 400 MB になるため。機能設計 §4.28)。
 */
export function thumbLevel(widthPx: number, bottomTile: number, levelCount: number = LEVEL_COUNT): number {
  const deepest = Math.max(0, levelCount - 2);
  if (bottomTile <= 0) return 0;
  for (let level = 0; level < deepest; level++) {
    if (bottomTile * 2 ** level * TILES_AROUND >= widthPx) return level;
  }
  return deepest;
}

/** プレビューのタイルの番号(段をまたいだ通し)→ 区画(最上段の外は −1)。 */
export function previewRegion(format: PanoFormat, index: number, levelCount: number = LEVEL_COUNT): number {
  const count = REGION_COUNT[format];
  const region = index - (levelCount - 1) * count;
  return region >= 0 && region < count ? region : -1;
}

/** 箱の中に 2:1 で収めた大きさ(px。小数は切り捨て)。 */
export function fitTwoToOne(width: number, height: number): { readonly width: number; readonly height: number } {
  const w = Math.max(0, Math.min(width, height * 2));
  return { width: Math.floor(w), height: Math.floor(w / 2) };
}

/** 見えている範囲の線の見た目(色は正距円筒の表示の枠と同じ。太さ 2 px と暗い縁取り。機能設計 §2.6.1)。 */
export const THUMB_FRAME_LOOK = { color: FRAME_LOOK.color, width: 2, outlineColor: FRAME_LOOK.outlineColor, outlineWidth: 4 } as const;

/** 枠を出すか: 通常の見せ方のパノラマ表示で地点があるときだけ。 */
export function thumbFrameVisible(mode: 'pano' | 'cloud', panoView: 'normal' | 'equirect', key: string | null): boolean {
  return mode === 'pano' && panoView === 'normal' && key !== null;
}

/**
 * 見えている範囲の線(枠の px の折れ線の並び。詳細設計 §4.74.5)。形は正距円筒の表示の枠と同じ normalViewFrame で、平面の X = −経度を
 * 枠の x へ写す。±180° の継ぎ目で分かれる線は 360° ずらした写しが枠の反対側に出る。枠に掛からない写しは除く。
 */
export function thumbViewFrame(input: NormalViewInput, width: number, height: number): [number, number][][] {
  const plane = continuousPolylineToPlane(normalViewFrame(input));
  const out: [number, number][][] = [];
  for (const shift of COPY_SHIFTS) {
    const line = plane.map(([x, y]): [number, number] => [((x + shift + 180) / 360) * width, ((90 - y) / 180) * height]);
    const xs = line.map((p) => p[0]);
    if (Math.max(...xs) >= 0 && Math.min(...xs) <= width) out.push(line);
  }
  return out;
}

/** 線を 2D の面へ描く(縁取り → 線。消すのは呼び手)。 */
export function drawThumbFrame(context: Pick<CanvasRenderingContext2D, 'beginPath' | 'moveTo' | 'lineTo' | 'stroke' | 'strokeStyle' | 'lineWidth' | 'lineJoin'>, lines: readonly (readonly (readonly [number, number])[])[]): void {
  const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
  context.lineJoin = 'round';
  for (const [color, width] of [
    [THUMB_FRAME_LOOK.outlineColor, THUMB_FRAME_LOOK.outlineWidth],
    [THUMB_FRAME_LOOK.color, THUMB_FRAME_LOOK.width],
  ] as const) {
    context.strokeStyle = hex(color);
    context.lineWidth = width;
    for (const line of lines) {
      context.beginPath();
      line.forEach(([x, y], i) => (i === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
      context.stroke();
    }
  }
}

interface Tile {
  readonly texture: Texture;
  readonly bitmap: ImageBitmap;
}

function tileOf(bitmap: ImageBitmap): Tile {
  const texture = new Texture(bitmap);
  texture.flipY = false;
  texture.colorSpace = NoColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return { texture, bitmap };
}

function release(tile: Tile | undefined): void {
  tile?.texture.dispose();
  tile?.bitmap.close();
}

export class EquirectThumb {
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #camera = new OrthographicCamera(-180, 180, 90, -90, 0.1, 100);
  readonly #group = new Group();
  #format: PanoFormat | null = null;
  #materials: ShaderMaterial[] = [];
  readonly #base = new Map<number, Tile>();
  readonly #preview = new Map<number, Tile>();

  constructor(renderer: WebGLRenderer) {
    this.#renderer = renderer;
    this.#renderer.setClearColor(PLANE_BACKGROUND, 1);
    this.#scene.add(this.#group);
    this.#camera.position.set(0, 0, 10);
    this.#camera.lookAt(0, 0, 0);
  }

  /** 型を決めて空にする(地点が変わるたび。null は何も描かない)。 */
  reset(format: PanoFormat | null): void {
    this.#clearTiles();
    if (format !== this.#format) {
      this.#group.clear();
      for (const m of this.#materials) m.dispose();
      this.#materials = [];
      this.#format = format;
      if (format !== null) {
        planeGeometries(format).forEach((g, m) => {
          const material = createPlaneMaterial(format, m);
          const mesh = new Mesh(g, material);
          mesh.frustumCulled = false;
          this.#group.add(mesh);
          this.#materials.push(material);
        });
      }
    } else {
      // 同じ型なら材質を使い回す(前の地点のテクスチャが残らないよう黒へ戻す)。
      for (const m of this.#materials) m.uniforms['hasMap']!.value = 0;
    }
    this.render();
  }

  /** 元の段のタイルを貼る(プレビューの差し替えがある区画は控えるだけ)。 */
  setBase(region: number, bitmap: ImageBitmap): void {
    const material = this.#materials[region];
    if (material === undefined) {
      bitmap.close();
      return;
    }
    const tile = tileOf(bitmap);
    release(this.#base.get(region));
    this.#base.set(region, tile);
    if (!this.#preview.has(region)) setPlaneTexture(material, tile.texture);
  }

  /** プレビューの差し替えを丸ごと入れ替える(今回に無い区画は控えへ戻す)。 */
  setPreview(images: readonly { readonly region: number; readonly bitmap: ImageBitmap }[]): void {
    this.clearPreview(false);
    for (const { region, bitmap } of images) {
      const material = this.#materials[region];
      if (material === undefined) {
        bitmap.close();
        continue;
      }
      const tile = tileOf(bitmap);
      this.#preview.set(region, tile);
      setPlaneTexture(material, tile.texture);
    }
    this.render();
  }

  /** プレビューの差し替えをすべて控えへ戻す。 */
  clearPreview(draw = true): void {
    for (const [region, tile] of this.#preview) {
      release(tile);
      const material = this.#materials[region];
      const base = this.#base.get(region);
      if (material === undefined) continue;
      if (base !== undefined) setPlaneTexture(material, base.texture);
      else material.uniforms['hasMap']!.value = 0;
    }
    this.#preview.clear();
    if (draw) this.render();
  }

  /** 描画面の大きさを合わせる(CSS px)。 */
  setSize(width: number, height: number): void {
    this.#renderer.setSize(width, height, false);
    this.render();
  }

  render(): void {
    this.#renderer.render(this.#scene, this.#camera);
  }

  #clearTiles(): void {
    for (const t of this.#base.values()) release(t);
    for (const t of this.#preview.values()) release(t);
    this.#base.clear();
    this.#preview.clear();
  }

  dispose(): void {
    this.#clearTiles();
    for (const m of this.#materials) m.dispose();
    this.#materials = [];
    this.#renderer.dispose();
  }
}
