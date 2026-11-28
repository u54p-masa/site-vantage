// .nvr の奥行きの段(詳細設計 §17.1.2・§17.13・§21.4.16、機能設計 §20.5.12)。
// kke の実物(2026-11-05、RVCテスト２ の 2020-11-01_17.25.29/pano/00000.nvr)で確かめた形: 正距円筒の型(160 エントリ)のエントリ 128〜159 が
// 奥行きの段で、写真の段と同じ横 8 × 縦 4 の並びの 128 × 128 px の PNG(8 bit の RGB、色の型 2)。画素の値は撮影位置からの距離の mm を
// R + 256 × G で持つ(B は 0)。真上が天井まで約 0.84 m、真下が床まで約 1.87 m で、撮影位置の床からの高さ(1.85 m)と合う。
// readNvrDepthMm はパノラマの表示の隠れに使う。readNvrDepth(メッシュ化の奥行きのタイル)はまだ呼び手の切り替えを確かめていないので、今も「無い」を返す。
// 例外を投げない。
import { inflateSync } from 'node:zlib';
import { parseNvr } from './nvr.ts';

/** 読めた奥行きのタイル(パノラマの向きの正距円筒、m)。 */
export interface NvrDepthTile {
  readonly width: number;
  readonly height: number;
  readonly depth: Float32Array;
}

/** 奥行きのタイル。無ければ null(今はいつも null。メッシュ化の呼び手は点群から作る奥行きの格子に替える)。 */
export function readNvrDepth(_nvr: Uint8Array): NvrDepthTile | null {
  return null;
}

/** 正距円筒の型の奥行きの段の最初のエントリと数(横 8 × 縦 4)。 */
export const NVR_DEPTH_FIRST = 128;
export const NVR_DEPTH_TILES = 32;

/** 復号した 8 bit の RGB の画像(色の型 2 か 6。6 は A を捨てる)。 */
export interface RgbImage {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * PNG(インターレース無し。色の型 0・2・6 は 8 bit、3(パレット)は 1・2・4・8 bit)を RGB へ。kke の奥行きの段には色の型 2 と 3 が混ざる
 * (同じサイトでもデータセットによって、色の少ないタイルがパレットに詰められている)。他の形・壊れたものは null。
 */
export function decodePngRgb(bytes: Uint8Array): RgbImage | null {
  try {
    if (bytes.byteLength < 33 || PNG_SIGNATURE.some((v, i) => bytes[i] !== v)) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let width = 0;
    let height = 0;
    let color = -1;
    let depth = 0;
    let palette: Uint8Array | null = null;
    const idat: Uint8Array[] = [];
    for (let p = 8; p + 8 <= bytes.byteLength; ) {
      const length = view.getUint32(p);
      const type = String.fromCharCode(bytes[p + 4]!, bytes[p + 5]!, bytes[p + 6]!, bytes[p + 7]!);
      const data = bytes.subarray(p + 8, p + 8 + length);
      if (data.byteLength !== length) return null;
      if (type === 'IHDR') {
        width = view.getUint32(p + 8);
        height = view.getUint32(p + 12);
        depth = data[8]!;
        color = data[9]!;
        const ok = color === 3 ? [1, 2, 4, 8].includes(depth) : (color === 0 || color === 2 || color === 6) && depth === 8;
        if (!ok || data[12] !== 0 || width === 0 || height === 0) return null;
      } else if (type === 'PLTE') palette = data;
      else if (type === 'IDAT') idat.push(data);
      else if (type === 'IEND') break;
      p += 12 + length;
    }
    if (color < 0 || idat.length === 0 || (color === 3 && palette === null)) return null;
    const channels = color === 2 ? 3 : color === 6 ? 4 : 1;
    const stride = Math.ceil((width * channels * depth) / 8);
    const bpp = Math.max(1, (channels * depth) / 8);
    const raw = inflateSync(Buffer.concat(idat));
    if (raw.byteLength < (stride + 1) * height) return null;
    const out = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
      const filter = raw[y * (stride + 1)]!;
      const src = y * (stride + 1) + 1;
      const row = y * stride;
      for (let i = 0; i < stride; i++) {
        const x = raw[src + i]!;
        const a = i >= bpp ? out[row + i - bpp]! : 0;
        const b = y > 0 ? out[row - stride + i]! : 0;
        const c = i >= bpp && y > 0 ? out[row - stride + i - bpp]! : 0;
        let v: number;
        if (filter === 0) v = x;
        else if (filter === 1) v = x + a;
        else if (filter === 2) v = x + b;
        else if (filter === 3) v = x + ((a + b) >> 1);
        else if (filter === 4) {
          const pa = Math.abs(b - c);
          const pb = Math.abs(a - c);
          const pc = Math.abs(a + b - 2 * c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        } else return null;
        out[row + i] = v & 0xff;
      }
    }
    const rgb = new Uint8Array(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 3;
        if (color === 2 || color === 6) {
          const s = y * stride + x * channels;
          rgb[o] = out[s]!;
          rgb[o + 1] = out[s + 1]!;
          rgb[o + 2] = out[s + 2]!;
        } else if (color === 0) rgb.fill(out[y * stride + x]!, o, o + 3);
        else {
          const bit = x * depth;
          const index = (out[y * stride + (bit >> 3)]! >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
          if (index * 3 + 2 >= palette!.byteLength) return null;
          rgb.set(palette!.subarray(index * 3, index * 3 + 3), o);
        }
      }
    }
    return { width, height, rgb };
  } catch {
    return null;
  }
}

/** 奥行きの段(mm、行の順)。正距円筒の型でない・タイルが読めない・大きさがそろわないときは null。 */
export function readNvrDepthMm(nvr: Uint8Array): { readonly width: number; readonly height: number; readonly mm: Uint16Array } | null {
  const archive = parseNvr(nvr);
  if (archive === null || archive.format !== 'equirect') return null;
  return depthMmFromTiles(archive.entries.slice(NVR_DEPTH_FIRST, NVR_DEPTH_FIRST + NVR_DEPTH_TILES));
}

/** 奥行きの段の 32 エントリ(PNG。横 8 × 縦 4 の並び)→ mm の並び(写真の段と同じ範囲の読みから使う。詳細設計 §43.4.2)。数が違う・読めない・大きさがそろわなければ null。 */
export function depthMmFromTiles(entries: readonly Uint8Array[]): { readonly width: number; readonly height: number; readonly mm: Uint16Array } | null {
  if (entries.length !== NVR_DEPTH_TILES) return null;
  const tiles: RgbImage[] = [];
  for (let k = 0; k < NVR_DEPTH_TILES; k++) {
    const t = decodePngRgb(entries[k]!);
    if (t === null || (tiles.length > 0 && (t.width !== tiles[0]!.width || t.height !== tiles[0]!.height))) return null;
    tiles.push(t);
  }
  const tw = tiles[0]!.width;
  const th = tiles[0]!.height;
  const width = tw * 8;
  const height = th * 4;
  const mm = new Uint16Array(width * height);
  tiles.forEach((t, k) => {
    const ox = (k % 8) * tw;
    const oy = Math.floor(k / 8) * th;
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const s = (y * tw + x) * 3;
      mm[(oy + y) * width + ox + x] = t.rgb[s]! + 256 * t.rgb[s + 1]!;
    }
  });
  return { width, height, mm };
}
