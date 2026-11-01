// サムネイルのブラウザの部分(タイルの復号と JPEG への符号化。詳細設計 §4.74.2)。純関数は edit/mask-thumb.ts。
import type { PanoFormat } from '../../shared/pano-geometry.ts';
import type { PanoTile } from '../../shared/protocol.ts';
import { composeCrop, type LatLonRange } from '../edit/mask-thumb.ts';

const JPEG_QUALITY = 0.8;

export async function cropTilesInBrowser(format: PanoFormat, range: LatLonRange, size: number, tiles: readonly PanoTile[]): Promise<Uint8ClampedArray> {
  const decoded = new Map<number, ImageData>();
  let tileWidth = 0;
  for (const tile of tiles) {
    const bitmap = await createImageBitmap(new Blob([tile.bytes as Uint8Array<ArrayBuffer>], { type: tile.mime }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    tileWidth = bitmap.width;
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    context.drawImage(bitmap, 0, 0);
    decoded.set(tile.region, context.getImageData(0, 0, bitmap.width, bitmap.height));
    bitmap.close();
  }
  return composeCrop(format, range, size, tileWidth, (region, x, y) => {
    const image = decoded.get(region);
    if (image === undefined) return null;
    const at = (y * image.width + x) * 4;
    return [image.data[at] as number, image.data[at + 1] as number, image.data[at + 2] as number];
  });
}

export async function encodeJpegInBrowser(rgba: Uint8ClampedArray, size: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba), size, size), 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
  return new Uint8Array(await blob.arrayBuffer());
}
