// アイコンのバイト列を、アトラスの 1 区画の canvas と一覧の行の画像の URL にする(詳細設計 §9.3.1・§9.4.4)。
// 画像は blob: の画像として読み、文書として開かない(SVG の中のスクリプトと外部の参照は画像の読み込みでは動かない)。
import type { PoiIcon } from '../../shared/bridge-api.ts';
import { POI_ATLAS_CELL_PX } from './constants.ts';

export interface DecodedPoiIcon {
  /** アトラスの 1 区画の大きさの canvas(縦横比を保って収め、余白は透明)。 */
  readonly image: HTMLCanvasElement;
  /** 一覧の行と詳細の画像の URL(blob:)。捨てるときに URL.revokeObjectURL で解く。 */
  readonly url: string;
}

/** 区画の縁の余白(px。隣の区画へにじませない)。 */
const PADDING_PX = 2;

/** 復号できなければ null(以後その候補は飛ばす)。 */
export async function decodePoiIcon(icon: PoiIcon): Promise<DecodedPoiIcon | null> {
  const url = URL.createObjectURL(new Blob([icon.bytes as BlobPart], { type: icon.mime }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = POI_ATLAS_CELL_PX;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('2d の canvas を作れません');
    // 大きさを持たない SVG は区画いっぱいとする。
    const w = img.naturalWidth > 0 ? img.naturalWidth : 1;
    const h = img.naturalHeight > 0 ? img.naturalHeight : 1;
    const box = POI_ATLAS_CELL_PX - PADDING_PX * 2;
    const k = box / Math.max(w, h);
    const dw = w * k;
    const dh = h * k;
    context.drawImage(img, (POI_ATLAS_CELL_PX - dw) / 2, (POI_ATLAS_CELL_PX - dh) / 2, dw, dh);
    return { image: canvas, url };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

export function releasePoiIcon(icon: Pick<DecodedPoiIcon, 'url'>): void {
  URL.revokeObjectURL(icon.url);
}
