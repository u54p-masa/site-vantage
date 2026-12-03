// 点群のプレビューの判定(詳細設計 §4.50。使い手は SiteVantage 詳細設計 §73.16)。描いている点 1 つ(サイト座標)を、書き出しの点の判定(cloud-mask.ts。機能設計 §3.13)と
// 同じ規則で「落とす / 塗る色 / そのまま」に分ける。塗る色は書き出しと同じ塗り方(VolumePaint: べた塗りの 1 色・ボクセルの色の表)から引く。
// 幾何の入口(geometry.ts)から出す(レンダラが使う)ので、Node の API・zod を値で辿らない。塗り方の集計(全部の点が要るもの)はマスクのヘルパーが
// pipeline/cloud-preview-collect.ts で行い、ここは引くだけにする。
import type { Vec3 } from '../bundle/transform.ts';
import { pointInPrism } from './geometry.ts';
import { compareCloudProcess, fillColorRgb, overlapRanks } from './settings.ts';
import type { Box3, CloudProcessValues, PlannedVolume, VolumePaint } from './types.ts';
import { lookupVoxelColor, voxelKey } from './voxel.ts';

// ---- 点の判定と塗る色(書き出しの cloud-mask.ts と点群のプレビューが同じ関数を使う。詳細設計 §4.50) ----

/** 点 1 つの判定の結果。cut・paint は当たったボリュームの位置(無ければ −1)。 */
export interface PointVerdict {
  /** その点を含む最初の cut のボリューム。 */
  cut: number;
  /** その点を含む塗るボリューム(blur・mosaic・fill)のうち重なりの規則で選んだもの(cut が当たれば使わない)。 */
  paint: number;
}

/** 重なりの規則(機能設計 §3.13)の順位をボリュームの並びに振る(大きいほど優先)。 */
export function cloudRanks(volumes: readonly Pick<PlannedVolume, 'pointCloud'>[]): number[] {
  return overlapRanks(volumes, (a, b) => compareCloudProcess(a.pointCloud, b.pointCloud));
}

/**
 * サイト座標の点をボリュームの並びで判定する(書き出しとプレビューの判定の 1 か所)。内外は pointInPrism(垂直のボリュームは柱の写像で
 * 局所座標へ直して判定する。§4.55)。切り取りは並びの最初の cut、塗りは塗るボリューム(blur・mosaic・fill)のうち順位(cloudRanks)の最も大きいもの
 * (切り取りが勝つのは呼び手が決める)。counts を渡せば、中の点の数を優先によらずボリュームごとに足す(§4.17)。
 */
export function judgeCloudPoint(
  volumes: readonly PlannedVolume[],
  ranks: readonly number[],
  p: Vec3,
  out: PointVerdict,
  counts: readonly { inside: number }[] | null = null,
): void {
  out.cut = -1;
  out.paint = -1;
  let best = 0;
  for (let v = 0; v < volumes.length; v++) {
    const volume = volumes[v] as PlannedVolume;
    if (!pointInPrism(volume, p)) continue;
    if (counts !== null) (counts[v] as { inside: number }).inside++;
    if (volume.pointCloud.method === 'cut') {
      if (out.cut < 0) out.cut = v;
    } else if ((ranks[v] as number) > best) {
      best = ranks[v] as number;
      out.paint = v;
    }
  }
}

/** 塗り方 paint でサイト座標 p を塗る詰めた色 (r << 16) | (g << 8) | b。ボクセルの色の表に鍵が無ければ −1。 */
export function paintPacked(paint: VolumePaint & object, p: Vec3): number {
  if (paint.kind === 'color') return (paint.rgb[0] << 16) | (paint.rgb[1] << 8) | paint.rgb[2];
  return lookupVoxelColor(paint.table, voxelKey(paint.grid, p[0], p[1], p[2]));
}

/** 判定の結果: 元の色のまま。 */
export const CLOUD_PREVIEW_KEEP = -1;
/** 判定の結果: 落とす(切り取り)。塗るときは 0 以上の詰めた色 (r << 16) | (g << 8) | b。 */
export const CLOUD_PREVIEW_CUT = -2;

/** 塗り方を求めるのに全部の点が要るか(ぼかす・モザイクと、平均色のべた塗り。書き出しの色の集計の対象と同じ。機能設計 §3.13)。 */
export function needsCloudCollect(pointCloud: Pick<CloudProcessValues, 'method' | 'fillColor'>): boolean {
  return pointCloud.method === 'blur' || pointCloud.method === 'mosaic' || (pointCloud.method === 'fill' && fillColorRgb(pointCloud.fillColor) === null);
}

/** 点を見ずに決まる塗り方: 切り取りは null、色を決めたべた塗りはその 1 色。集計が要るものは undefined。 */
export function localCloudPaint(volume: Pick<PlannedVolume, 'pointCloud'>): VolumePaint | undefined {
  const pc = volume.pointCloud;
  if (pc.method === 'cut') return null;
  if (needsCloudCollect(pc)) return undefined;
  return { kind: 'color', rgb: fillColorRgb(pc.fillColor) as NonNullable<ReturnType<typeof fillColorRgb>> };
}

/** 2 つの箱が交わるか(境界で接するのも交わるとする)。 */
function boxesTouch(a: Box3, b: Box3): boolean {
  for (let i = 0; i < 3; i++) {
    if ((a.max[i] as number) < (b.min[i] as number) || (b.max[i] as number) < (a.min[i] as number)) return false;
  }
  return true;
}

/**
 * 点群のプレビューの判定(§4.50)。volumes は正規化したボリューム(プロジェクトの並び)、paints は同じ並びの塗り方。
 * 重なりの順位は書き出しと同じ overlapRanks(compareCloudProcess)で振る。塗るボリュームの塗り方が null・undefined のとき(求めていない)は、
 * そのボリュームが選ばれた点を元の色のままにする。
 */
export class CloudPreviewJudge {
  readonly #volumes: readonly PlannedVolume[];
  readonly #ranks: readonly number[];
  readonly #paints: readonly (VolumePaint | undefined)[];

  readonly #verdict: PointVerdict = { cut: -1, paint: -1 };

  constructor(volumes: readonly PlannedVolume[], paints: readonly (VolumePaint | undefined)[]) {
    this.#volumes = volumes;
    this.#ranks = cloudRanks(volumes);
    this.#paints = paints;
  }

  /** 判定するボリュームの数。 */
  get size(): number {
    return this.#volumes.length;
  }

  /** サイト座標の箱がどれかのボリュームの外接箱(サイト座標の box。垂直のボリュームも柱の頂点をサイト座標へ戻した箱。§4.55)と交わるか(ノードを丸ごと飛ばすための前の判定)。 */
  intersects(box: Box3): boolean {
    return this.#volumes.some((v) => boxesTouch(v.box, box));
  }

  /**
   * サイト座標の点 p の判定: どれかの切り取りのボリュームの中なら CLOUD_PREVIEW_CUT。そうでなければ中に含む塗るボリュームのうち順位の最も大きいものの
   * 色(べた塗りは 1 色、ぼかす・モザイクは p のボクセルの色)。中に含むものが無い・塗り方が無い・表に鍵が無い(描いている点の位置の丸めで点の無い
   * ボクセルに入った)ときは CLOUD_PREVIEW_KEEP。
   */
  judge(p: Vec3): number {
    const verdict = this.#verdict;
    judgeCloudPoint(this.#volumes, this.#ranks, p, verdict);
    if (verdict.cut >= 0) return CLOUD_PREVIEW_CUT;
    if (verdict.paint < 0) return CLOUD_PREVIEW_KEEP;
    const how = this.#paints[verdict.paint];
    if (how === null || how === undefined) return CLOUD_PREVIEW_KEEP;
    const packed = paintPacked(how, p);
    return packed < 0 ? CLOUD_PREVIEW_KEEP : packed;
  }
}
