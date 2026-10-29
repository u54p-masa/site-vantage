// 作り直したものと元の比較(詳細設計 §3.6 の location の形)。
import type { NvrFormat, NvrTileType } from '../nvr/layout.ts';

export type NvrMismatchLocation =
  | {
      readonly part: 'entry';
      readonly index: number;
      readonly type: NvrTileType;
      readonly level: number | null;
      readonly face: number | null;
      readonly row: number;
      readonly col: number;
    }
  | { readonly part: 'magic' | 'sizeTable' | 'footer' };

export type OctreeFileName = 'metadata.json' | 'hierarchy.bin' | 'octree.bin';

export type OctreeMismatchLocation =
  | { readonly node: string; readonly byteOffset: number }
  | { readonly file: OctreeFileName; readonly byteOffset: number };

export type PlyMismatchLocation =
  | { readonly part: 'header' | 'trailer'; readonly byteOffset: number }
  | { readonly part: 'vertex'; readonly vertex: number };

export interface CopiedMismatchLocation {
  /** 最初に食い違った解凍後のバイト位置。 */
  readonly byteOffset: number;
}

export type MismatchKind = 'nvr' | 'octree' | 'ply' | 'copied';

/** roundtrip の不一致 1 件(--json の mismatches[] の要素)。 */
export type Mismatch =
  | { readonly kind: 'nvr'; readonly entry: string; readonly location: NvrMismatchLocation }
  | { readonly kind: 'octree'; readonly entry: string; readonly location: OctreeMismatchLocation }
  | { readonly kind: 'ply'; readonly entry: string; readonly location: PlyMismatchLocation }
  | { readonly kind: 'copied'; readonly entry: string; readonly location: CopiedMismatchLocation };

/** 最初に食い違ったバイト位置。同一なら null。長さだけ違えば短い方の長さ。 */
export function firstDifference(a: Uint8Array, b: Uint8Array): number | null {
  throw new Error('未実装: firstDifference');
}

/** 2 つのファイルを前から読んで最初に食い違ったバイト位置を返す。同一なら null。 */
export async function firstDifferenceInFiles(pathA: string, pathB: string): Promise<number | null> {
  throw new Error('未実装: firstDifferenceInFiles');
}

/** nvr の比較。元は正しい nvr。食い違いをエントリの位置か印・サイズ表・フッタで示す。一致なら null。 */
export function compareNvr(original: Uint8Array, rebuilt: Uint8Array, format: NvrFormat): NvrMismatchLocation | null {
  throw new Error('未実装: compareNvr');
}

/** 八分木のノードの解凍後の中身の比較。一致なら null。 */
export function compareNode(node: string, original: Uint8Array, rebuilt: Uint8Array): OctreeMismatchLocation | null {
  throw new Error('未実装: compareNode');
}

/** 八分木のファイル(metadata.json・hierarchy.bin・octree.bin)の比較。一致なら null。 */
export function compareOctreeFile(
  file: OctreeFileName,
  original: Uint8Array,
  rebuilt: Uint8Array,
): OctreeMismatchLocation | null {
  throw new Error('未実装: compareOctreeFile');
}

/** PLY の比較(ヘッダ・頂点・後ろの要素)。元は正しい PLY。一致なら null。 */
export function comparePly(original: Uint8Array, rebuilt: Uint8Array): PlyMismatchLocation | null {
  throw new Error('未実装: comparePly');
}
