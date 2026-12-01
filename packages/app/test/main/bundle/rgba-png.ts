// 試験の PNG の復号(詳細設計 §76.1)。packages/app は PNG の復号器を依存に持たないので、node:zlib で読む。
import { inflateSync } from 'node:zlib';

/** encodeRgbaPng の書く形(8 ビット RGBA・インターレース無し・各行のフィルタ 0)だけを読む PNG の復号(試験のため。依存を足さない)。 */
export function decodeRgbaPng(png: Uint8Array): { readonly width: number; readonly height: number; readonly depth: number; readonly colorType: number; readonly data: Uint8Array } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  const idat: Uint8Array[] = [];
  for (let at = 8; at < png.length; ) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const body = png.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      depth = body[8]!;
      colorType = body[9]!;
      if (body[12] !== 0) throw new Error('インターレースは読まない');
    } else if (type === 'IDAT') idat.push(body);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    if (raw[y * (stride + 1)] !== 0) throw new Error('フィルタ 0 だけを読む');
    data.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
  }
  return { width, height, depth, colorType, data };
}
