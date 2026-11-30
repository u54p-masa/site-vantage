// 点群のプレビューのノードごとの印(詳細設計 §73.16.3。bundle-editor の cloud-preview-apply.ts の previewNodeColors を移したもの)。
// ノードの位置(箱の最小の角からの float32。データセットの座標)にノードの隅を足し、データセットの行列でサイト座標へ移して、core の CloudPreviewJudge で
// 点ごとに「描かない / 塗る / そのまま」を決める。結果は点の属性 svMask(rgba の 8 ビット × 点の数。cloud-material.ts の頂点のシェーダが読む)にする。
// bundle-editor は色の属性を差し替えるが、SiteVantage は色の属性(ラベルの色の受け手 CloudView.setPaint が持つ)に触らず、別の属性に置く。
// cloudMaskAttribute は純粋な関数。ノードへの付け外し(syncNodeMask ほか)と、描画ごとに判定する点の上限(syncMaskNodes)も CloudView のためにここに置く
// (cloud-view.ts を 1,000 行に収めるため。CloudView は口と呼び出しだけを持つ)。世代ごとに当てる印の付け外しと描画ごとの区切りは、属性の名前と userData の鍵を
// 引数にした形(syncMarkedNodes・setNodeMarks ほか)で書き、重なりの整理の点の印(cloud-overlap.ts の svOverlap。詳細設計 §74.4.2)も同じものを使う。
import { BufferAttribute, type Points } from 'three';
import { CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, toSite, type CloudPreviewJudge, type SiteTransformValues, type Vec3 } from '../../shared/be-core.ts';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { Box3 } from '../../shared/node-box.ts';

/** svMask の a: そのまま(属性の無いノードは WebGL の既定 (0, 0, 0, 1) で、これと同じに描く)。 */
export const CLOUD_MASK_KEEP = 255;
/** svMask の a: rgb の色で塗る。 */
export const CLOUD_MASK_PAINT = 128;
/** svMask の a: 描かない(切り取り)。 */
export const CLOUD_MASK_CUT = 0;

/** 行優先の 12 項目(データセット → サイト)を core の回転と平行移動の形にする(重なりの整理の点の印も使う。§74.4.1)。 */
export function siteTransform(m: AffineMatrix12): SiteTransformValues {
  return { rotation: [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]], translation: [m[3], m[7], m[11]] };
}

/**
 * ノードの点ごとの svMask(rgba × 点の数)。サイト座標 = matrix ×(positions[i] + nodeMin)を judge に渡し、切り取りは a = 0、塗りは a = 128 と
 * 塗る色、ほかは a = 255(rgb は 0)。どの点も「そのまま」なら null(属性を付けない)。
 */
export function cloudMaskAttribute(positions: ArrayLike<number>, nodeMin: Vec3, matrix: AffineMatrix12, judge: Pick<CloudPreviewJudge, 'judge'>): Uint8Array | null {
  const count = Math.floor(positions.length / 3);
  const transform = siteTransform(matrix);
  let out: Uint8Array | null = null;
  for (let i = 0; i < count; i++) {
    const p: Vec3 = [(positions[i * 3] as number) + nodeMin[0], (positions[i * 3 + 1] as number) + nodeMin[1], (positions[i * 3 + 2] as number) + nodeMin[2]];
    const verdict = judge.judge(toSite(transform, p));
    if (verdict === CLOUD_PREVIEW_KEEP) continue;
    if (out === null) {
      out = new Uint8Array(count * 4);
      for (let j = 3; j < out.length; j += 4) out[j] = CLOUD_MASK_KEEP;
    }
    if (verdict === CLOUD_PREVIEW_CUT) {
      out[i * 4 + 3] = CLOUD_MASK_CUT;
      continue;
    }
    out[i * 4] = (verdict >> 16) & 0xff;
    out[i * 4 + 1] = (verdict >> 8) & 0xff;
    out[i * 4 + 2] = verdict & 0xff;
    out[i * 4 + 3] = CLOUD_MASK_PAINT;
  }
  return out;
}

/** 1 回の描画の前に判定する点の数の上限(判定を替えたとき。見えているノードを何回かの描画に分けて当て、画面を止めない。§73.16.4)。 */
export const MASK_SYNC_POINTS_PER_FRAME = 1_000_000;

/** ノードに世代ごとに当てる点の印の属性の名前と、userData の鍵(当てた世代と、外した後も残して付け直すときに書き直す属性)。 */
export interface NodeMarkKeys {
  readonly attribute: string;
  readonly generation: string;
  readonly kept: string;
}

const MASK_KEYS: NodeMarkKeys = { attribute: 'svMask', generation: 'svMaskGeneration', kept: 'svMask' };

/**
 * 見えているノード(載っている順)のうち世代 generation の印が済んでいないものを、点の数の和が perFrame に届くまで sync で当てる。
 * 1 つ目のノードは上限を越えても当てる。まだ残っていれば真(次の描画で続ける)。
 */
export function syncMarkedNodes<N extends { readonly points: number; readonly value: Points }>(keys: NodeMarkKeys, nodes: Iterable<N>, generation: number, perFrame: number, sync: (node: N) => void): boolean {
  let budget = perFrame;
  for (const n of nodes) {
    if (!n.value.visible || n.value.userData[keys.generation] === generation) continue;
    if (budget <= 0) return true;
    sync(n);
    budget -= n.points;
  }
  return false;
}

/**
 * ノードに世代 generation の印 marks(null なら印を外す)を当てて世代を覚える。属性はノードごとに 1 つを使い直す
 * (deleteAttribute は GPU の写しを捨てないので、長さが同じなら新しい属性を作り足さない)。
 */
export function setNodeMarks(points: Points, keys: NodeMarkKeys, marks: Uint8Array | null, itemSize: number, normalized: boolean, generation: number): void {
  if (marks === null) {
    detachNodeMarks(points, keys);
  } else {
    const kept = points.userData[keys.kept] as BufferAttribute | undefined;
    if (kept !== undefined && kept.array.length === marks.length) {
      (kept.array as Uint8Array).set(marks);
      kept.needsUpdate = true;
    } else {
      points.userData[keys.kept] = new BufferAttribute(marks, itemSize, normalized);
    }
    points.geometry.setAttribute(keys.attribute, points.userData[keys.kept] as BufferAttribute);
  }
  points.userData[keys.generation] = generation;
}

/** ノードの印を外し、世代を忘れる(属性は userData に残す)。 */
export function detachNodeMarks(points: Points, keys: NodeMarkKeys): void {
  delete points.userData[keys.generation];
  if (points.geometry.getAttribute(keys.attribute) !== undefined) points.geometry.deleteAttribute(keys.attribute);
}

/** ノードを捨てる前に呼ぶ: 外してある印の属性を形に戻し、geometry.dispose() で GPU の写しも一緒に捨てさせる。 */
export function disposeNodeMarks(points: Points, keys: NodeMarkKeys): void {
  const kept = points.userData[keys.kept] as BufferAttribute | undefined;
  if (kept !== undefined) points.geometry.setAttribute(keys.attribute, kept);
}

/** マスクの判定の syncMarkedNodes。 */
export function syncMaskNodes<N extends { readonly points: number; readonly value: Points }>(nodes: Iterable<N>, generation: number, perFrame: number, sync: (node: N) => void): boolean {
  return syncMarkedNodes(MASK_KEYS, nodes, generation, perFrame, sync);
}

/**
 * ノードに世代 generation の判定を当てる(済んでいれば何もしない)。place はノードのサイト座標の箱・隅(データセットの座標)とデータセットの行列
 * (データセットが無ければ null)。箱がどの区画とも交わらない・どの点もそのままなら印を外す。
 */
export function syncNodeMask(points: Points, judge: CloudPreviewJudge, generation: number, place: { readonly box: Box3; readonly min: Vec3; readonly matrix: AffineMatrix12 } | null): void {
  if (points.userData[MASK_KEYS.generation] === generation) return;
  const position = points.geometry.getAttribute('position');
  const mask = place === null || position === undefined || !judge.intersects(place.box) ? null : cloudMaskAttribute(position.array, place.min, place.matrix, judge);
  setNodeMarks(points, MASK_KEYS, mask, 4, true, generation);
}

/** ノードのマスクの印を外し、世代を忘れる(属性は userData に残す)。 */
export const detachNodeMask = (points: Points): void => detachNodeMarks(points, MASK_KEYS);

/** ノードを捨てる前に呼ぶ: 外してあるマスクの印の属性を形に戻す。 */
export const disposeNodeMask = (points: Points): void => disposeNodeMarks(points, MASK_KEYS);
