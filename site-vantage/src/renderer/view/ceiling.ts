// ドールハウスの天井の高さの純関数(詳細設計 §12.5〜§12.7、機能設計 §11.3・§11.5・§11.6)。階の高さ・既定・階との一致・選択欄の並び・スライダーとの対応・見せる範囲・ノードごとの係数・ノードの最も低い点。
// 高さはサイト座標の z(m)、null は「切らない」。
import type { AffineMatrix12, FloorView } from '../../shared/bridge-api.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { cropCorners, type CropBox } from './crop-box.ts';

/** 階の高さ: 床 + 2.5 m(上端がそれより低ければ上端)。 */
export const FLOOR_CEILING_OFFSET_M = 2.5;
/** スライダーの刻み(m)。 */
export const CEILING_SLIDER_STEP_M = 0.1;
/** 階との一致(この差未満なら同じ高さ。m)。 */
export const FLOOR_MATCH_TOLERANCE_M = 0.01;

/** 階の高さ。 */
export function floorCeiling(f: Pick<FloorView, 'floor' | 'top'>): number {
  const h = f.floor + FLOOR_CEILING_OFFSET_M;
  return f.top !== null && f.top > f.floor && f.top < h ? f.top : h;
}

/** 既定の高さ: 床の最も高い階の高さ。階が無い・未着なら null(切らない)。 */
export function defaultCeiling(floors: readonly FloorView[] | null): number | null {
  if (floors === null || floors.length === 0) return null;
  let best = floors[0]!;
  for (const f of floors) if (f.floor > best.floor) best = f;
  return floorCeiling(best);
}

/** 今の高さに合う階(差が 1 cm 未満で最も近いもの)。無ければ null。 */
export function matchFloor(ceiling: number | null, floors: readonly FloorView[] | null): FloorView | null {
  if (ceiling === null || floors === null) return null;
  let best: FloorView | null = null;
  let bestDiff = FLOOR_MATCH_TOLERANCE_M;
  for (const f of floors) {
    const diff = Math.abs(floorCeiling(f) - ceiling);
    if (diff < bestDiff) {
      best = f;
      bestDiff = diff;
    }
  }
  return best;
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

/** スライダーの段の数: 0 段目が箱の下面、0.1 m 刻みで、最後の段が「切らない」(上面を含む)。 */
export function sliderSteps(siteBox: Box3): number {
  return Math.max(1, Math.ceil((siteBox.max[2] - siteBox.min[2]) / CEILING_SLIDER_STEP_M - 1e-9));
}

/** スライダーの段 → 高さ。右の端は null(切らない)。 */
export function sliderToCeiling(step: number, siteBox: Box3): number | null {
  const n = sliderSteps(siteBox);
  if (step >= n) return null;
  const i = Math.max(0, Math.round(step));
  return Math.round((siteBox.min[2] + i * CEILING_SLIDER_STEP_M) * 1e6) / 1e6;
}

/** 高さ → スライダーの段。null は右の端、範囲の外は端に置く。 */
export function ceilingToSlider(ceiling: number | null, siteBox: Box3): number {
  const n = sliderSteps(siteBox);
  if (ceiling === null) return n;
  return Math.max(0, Math.min(n, Math.round((ceiling - siteBox.min[2]) / CEILING_SLIDER_STEP_M)));
}

/**
 * 見せる範囲: サイトの箱の上面を高さまで下げ(下面より下には下げず、上面より上には上げない)、クロップの箱の 8 頂点を囲む軸に沿った箱との共通部分を取る。
 * 共通部分が無ければサイトの箱。
 */
export function showBox(siteBox: Box3, height: number | null, crop: CropBox | null): Box3 {
  const top = height === null ? siteBox.max[2] : Math.max(siteBox.min[2], Math.min(siteBox.max[2], height));
  const min: [number, number, number] = [siteBox.min[0], siteBox.min[1], siteBox.min[2]];
  const max: [number, number, number] = [siteBox.max[0], siteBox.max[1], top];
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

/**
 * ノードの天井の係数 P(詳細設計 §12.5): ノード基準の座標 l から dot(P.xyz, l) + P.w = サイト座標の高さ − 天井の高さ。
 * (a, b, c) は site_transform の 3 行目、d = 3 行目でノードの最小の角を移した高さ − 天井の高さ(サイト座標の大きさを含まない)。
 */
export function nodeCeilingPlane(m: AffineMatrix12, nodeMin: Vec3, height: number): [number, number, number, number] {
  return [m[8], m[9], m[10], m[8] * nodeMin[0] + m[9] * nodeMin[1] + m[10] * nodeMin[2] + m[11] - height];
}

/** ノードの最も低い点: データセット座標の箱の 8 頂点を 3 行目で移した高さの最小(アフィンなので頂点の最小で正しい)。 */
export function nodeLowestZ(box: Box3, m: AffineMatrix12): number {
  let z = m[11];
  for (let i = 0; i < 3; i++) {
    const r = m[8 + i]!;
    z += r * (r >= 0 ? box.min[i]! : box.max[i]!);
  }
  return z;
}
