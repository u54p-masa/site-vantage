// 階の純関数(詳細設計 §12.5、機能設計 §11.5)。階の高さ・選択欄の並び・見せる範囲。クロップのフロアのモード(詳細設計 §10.15.2)と部材・タイル化が使う。
// 階の切り取り(天井の高さ・スライダー・ノードの天井の係数)は 2026-11-07 に廃止した。高さはサイト座標の z(m)。
import type { FloorView } from '../../shared/bridge-api.ts';
import type { Box3 } from '../../shared/node-box.ts';
import { cropCorners, type CropBox } from './crop-box.ts';

/** 階の高さ: 床 + 2.5 m(上端がそれより低ければ上端)。 */
export const FLOOR_CEILING_OFFSET_M = 2.5;
/** 階との一致(この差未満なら同じ高さ。m)。 */
export const FLOOR_MATCH_TOLERANCE_M = 0.01;

/** 階の高さ。 */
export function floorCeiling(f: Pick<FloorView, 'floor' | 'top'>): number {
  const h = f.floor + FLOOR_CEILING_OFFSET_M;
  return f.top !== null && f.top > f.floor && f.top < h ? f.top : h;
}

/** 階の選択欄の項目。 */
export interface FloorOption {
  readonly floor: FloorView;
  /** 「<建物名> / <階名>」か、建物が 1 つ・建物の無い階は階名だけ。 */
  readonly label: string;
  readonly ceiling: number;
}

/** 選択欄の並び: 建物の順(応答の順で最初に現れた順)、その中で床の高い順。建物が 1 つなら建物名を付けない。 */
export function floorOptions(floors: readonly FloorView[] | null): FloorOption[] {
  if (floors === null) return [];
  const groups = new Map<string | null, FloorView[]>();
  for (const f of floors) {
    const g = groups.get(f.building);
    if (g === undefined) groups.set(f.building, [f]);
    else g.push(f);
  }
  const buildings = [...groups.keys()].filter((b) => b !== null).length;
  const out: FloorOption[] = [];
  for (const [building, list] of groups) {
    const sorted = [...list].sort((a, b) => b.floor - a.floor);
    for (const f of sorted) out.push({ floor: f, label: building !== null && buildings > 1 ? `${building} / ${f.name}` : f.name, ceiling: floorCeiling(f) });
  }
  return out;
}

/**
 * 見せる範囲: サイトの箱と、クロップの箱(矩形かフロアの箱)の 8 頂点を囲む軸に沿った箱との共通部分。共通部分が無い・箱が無ければサイトの箱。
 * 階の切り取り(天井の高さ)は 2026-11-07 に廃止してクロップのフロアのモードへ置き換えた(詳細設計 §10.15)。
 */
export function showBox(siteBox: Box3, crop: CropBox | null): Box3 {
  const min: [number, number, number] = [siteBox.min[0], siteBox.min[1], siteBox.min[2]];
  const max: [number, number, number] = [siteBox.max[0], siteBox.max[1], siteBox.max[2]];
  if (crop !== null) {
    const corners = cropCorners(crop);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.max(min[i]!, Math.min(...corners.map((c) => c[i]!)));
      max[i] = Math.min(max[i]!, Math.max(...corners.map((c) => c[i]!)));
    }
    if (min.some((v, i) => v > max[i]!)) return siteBox;
  }
  return { min, max };
}
