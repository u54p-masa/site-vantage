// パノラマのプレビューのタイルを、貼り合わせた土台の上に描く(詳細設計 §73.14.3)。app.config の decodePanoImage が土台を描いた後に呼ぶ。
// main が添えるタイル(patches)は .nvr の一番細かい段の大きさなので、土台のタイルの一辺(見せている段の大きさ)へ縮めて同じ場所に描く。
// これがプレビューの「書き出しの結果を画面の細かさで見たもの」になる。壊れたタイル・範囲の外の番号は飛ばす(土台のまま)。
import type { ViewPanoPatch } from '../../shared/viewer-api.ts';
import { tilePlace } from './pano-prefetch.ts';

/** 描き先(OffscreenCanvasRenderingContext2D の一部)。 */
export interface PatchCanvas {
  drawImage(image: ImageBitmap, dx: number, dy: number, dw: number, dh: number): void;
}

/** タイルのバイト列を描ける絵へ(読めなければ null)。 */
export type PatchDecoder = (bytes: Uint8Array, mime: string) => Promise<ImageBitmap | null>;

/** 土台の並び(ViewPanoImage の tiles の形の一部)。 */
export interface PatchLayout {
  readonly columns: number;
  readonly rows: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
  readonly patches?: readonly ViewPanoPatch[];
}

/** .nvr のタイルの型(JPEG の印 FF D8 なら JPEG、ほかは WebP。§73.14.3)。 */
export function panoTileMime(bytes: Uint8Array): 'image/jpeg' | 'image/webp' {
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : 'image/webp';
}

/**
 * patches を土台の上に描き、描いた枚数を返す(§73.14.3)。region は columns × rows の行優先の番号で、範囲の外・整数でない番号は復号もしない。
 * 復号した絵は、描き終えた後(投げたときも)全部閉じる。
 */
export async function drawPanoPatches(ctx: PatchCanvas, layout: PatchLayout, decode: PatchDecoder): Promise<number> {
  const count = layout.columns * layout.rows;
  const patches = (layout.patches ?? []).filter((p) => Number.isInteger(p.region) && p.region >= 0 && p.region < count);
  if (patches.length === 0) return 0;
  const bitmaps = await Promise.all(patches.map((p) => decode(p.bytes, panoTileMime(p.bytes))));
  try {
    let drawn = 0;
    bitmaps.forEach((b, i) => {
      if (b === null) return;
      const at = tilePlace(patches[i]!.region, layout.columns, layout.tileWidth, layout.tileHeight);
      ctx.drawImage(b, at.x, at.y, layout.tileWidth, layout.tileHeight);
      drawn++;
    });
    return drawn;
  } finally {
    for (const b of bitmaps) b?.close();
  }
}
