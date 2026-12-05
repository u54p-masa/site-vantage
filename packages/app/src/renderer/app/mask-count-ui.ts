// マスクの写るパノラマの数の表示(詳細設計 §73.13.3・§73.13.4)。行の数の文言と、属性編集のモードの当たるパノラマの一覧の行を作る。純粋。
import type { VolumePanoramaMethod } from '../../shared/be-core.ts';
import type { MaskCount, MaskPreviewBlock } from '../services/mask-preview.service.ts';

/** 文言の鍵と差し込む数(I18nService.t にそのまま渡す)。 */
export type MaskCountText = { readonly key: string; readonly params?: Readonly<Record<string, number>> };

/** imageId のデータセットの桁(imageId = データセットの番号 × 1,000,000 + info.list の番号。§73.12)。 */
const DATASET_STRIDE = 1_000_000;

/**
 * 行の数の文言(§73.13.3)。使えない → 「—」、失敗 → 「数えられません」、まだ数が無い → 数え上げが動いていれば(running)「数え中…」、
 * 動いていなければ(道具の確かめの前・数え上げを進めるものが無い間)「—」、数えている → 「数え中 k / M」、
 * 終わり → 写る地点が無ければ「写らない」、あれば「写る N 枚」(1 枚は mask.count.foundOne。英語の単数のため)。
 */
export function maskCountText(count: MaskCount | undefined, block: MaskPreviewBlock | null, failed: boolean, running = true): MaskCountText {
  if (block !== null) return { key: 'mask.count.blocked' };
  if (failed) return { key: 'mask.count.failed' };
  if (count === undefined) return { key: running ? 'mask.count.waiting' : 'mask.count.blocked' };
  if (count.kind === 'counting') return { key: 'mask.count.counting', params: { done: count.done, total: count.total } };
  if (count.found.length === 0) return { key: 'mask.count.none' };
  // 1 枚は別の鍵(英語の単数。辞書に複数形のしくみが無いため)。
  return { key: count.found.length === 1 ? 'mask.count.foundOne' : 'mask.count.found', params: { count: count.found.length } };
}

/**
 * 数の横に添える文言(§73.13.3)。読めなかった地点があれば「(読めないパノラマ N 枚)」(写らないと見分けるため。1 枚は mask.count.unreadableOne)、
 * パノラマの方式が「なし」なら「(パノラマ: なし)」。使えない・失敗のときは読めない地点の数を添えない。
 */
export function maskCountNotes(count: MaskCount | undefined, block: MaskPreviewBlock | null, failed: boolean, panorama: VolumePanoramaMethod): MaskCountText[] {
  const out: MaskCountText[] = [];
  if (block === null && !failed && count !== undefined && count.unreadable > 0) out.push({ key: count.unreadable === 1 ? 'mask.count.unreadableOne' : 'mask.count.unreadable', params: { count: count.unreadable } });
  if (panorama === 'none') out.push({ key: 'mask.count.panoramaNone' });
  return out;
}

/** 当たるパノラマの一覧の 1 行(§73.13.4)。navigable が偽なら移れない(表示していない地点)。 */
export interface MaskHitRow {
  readonly imageId: number;
  readonly label: string;
  readonly index: number;
  readonly navigable: boolean;
}

/**
 * 当たるパノラマの一覧の行(§73.13.4)。並びは found の順。ラベルは「データセット名 #番号」で、データセットの行が無ければ
 * unknownLabel(データセットの番号)を名前にする。移れるのは shown(表示しているパノラマの imageId)にある地点だけ
 * (隠したデータセット・非表示の地点・点群の無いデータセットの地点は移れない。データセットを表示に戻せば移れる)。
 */
export function maskHitRows(
  found: readonly number[],
  datasets: readonly { readonly id: number; readonly label: string }[],
  shown: ReadonlySet<number>,
  unknownLabel: (datasetId: number) => string = (id) => String(id),
): MaskHitRow[] {
  const names = new Map(datasets.map((d) => [d.id, d.label]));
  return found.map((imageId) => {
    const datasetId = Math.floor(imageId / DATASET_STRIDE);
    const index = imageId % DATASET_STRIDE;
    return { imageId, label: `${names.get(datasetId) ?? unknownLabel(datasetId)} #${index}`, index, navigable: shown.has(imageId) };
  });
}
