// エントリごとの扱いの仕分け(詳細設計 §4.8)。roundtrip は §2.2 の規則に当たる全部を変換に、
// export は計画(01 では空)に当たるものだけを変換にする。
import type { Bundle } from '../bundle/bundle.ts';
import type { ZipEntry } from '../zip/reader.ts';

export type CloudRole = 'metadata' | 'hierarchy' | 'octree';

export type EntryPlan =
  | { readonly kind: 'copy'; readonly entry: ZipEntry }
  /** dataset はデータセットの位置(DatasetInfo.position)、panorama はパノラマの番号(PanoramaInfo.index)。 */
  | { readonly kind: 'nvr'; readonly entry: ZipEntry; readonly dataset: number; readonly panorama: number }
  | { readonly kind: 'cloud'; readonly entry: ZipEntry; readonly dataset: number; readonly role: CloudRole }
  | { readonly kind: 'ply'; readonly entry: ZipEntry; readonly dataset: number };

export type PlanMode = 'roundtrip' | 'export';

/** 仕分ける。結果はエントリの番号の順(bundle.reader.entries と同じ長さ)。 */
export function planEntries(bundle: Bundle, mode: PlanMode): EntryPlan[] {
  throw new Error('未実装: planEntries');
}
