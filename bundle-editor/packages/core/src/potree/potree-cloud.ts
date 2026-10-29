// Potree 2.0 の点群(詳細設計 §2.4・§4.5)。ノードの一覧、圧縮済み・解凍後の読み出し、詰め直し。
import type { HierarchyNode, ParsedHierarchy } from './hierarchy.ts';
import type { PotreeAttribute } from './node-codec.ts';

/** metadata.json の使う項目(詳細設計 §2.4)。 */
export interface PotreeMetadata {
  readonly encoding: string;
  readonly attributes: readonly PotreeAttribute[];
  readonly scale: readonly [number, number, number];
  readonly offset: readonly [number, number, number];
  readonly firstChunkSize: number;
  readonly points: number;
}

/** 詰め直しでノードごとに受け取るもの。 */
export type RepackSource =
  /** 元の圧縮済みのバイト列をそのまま(元の octree.bin から範囲を写す)。 */
  | { readonly kind: 'original' }
  /** 新しい圧縮済みのバイト列と点数。 */
  | { readonly kind: 'replaced'; readonly compressed: Uint8Array; readonly pointCount: number };

export interface RepackResult {
  /** 詰め直した octree.bin のパス(repack に渡した outPath)。 */
  readonly octreePath: string;
  readonly octreeSize: number;
  readonly octreeCrc32: number;
  readonly hierarchy: Buffer;
  /** 新しい metadata.json の文字列(点数の合計が変わらなければ元の文字列のまま)。 */
  readonly metadataText: string;
}

/**
 * metadata.json を読む。encoding が BROTLI でない、position の属性が無い、firstChunkSize が 22 の倍数でないときは POTREE_FORMAT。
 * hash は読まない。
 */
export function parsePotreeMetadata(text: string): PotreeMetadata {
  throw new Error('未実装: parsePotreeMetadata');
}

export class PotreeCloud {
  readonly metadataText: string;
  readonly metadata: PotreeMetadata;
  readonly hierarchyBytes: Buffer;
  readonly hierarchy: ParsedHierarchy;
  /** 作業領域の解凍済みの octree.bin のパス。 */
  readonly octreePath: string;

  protected constructor(
    metadataText: string,
    metadata: PotreeMetadata,
    hierarchyBytes: Buffer,
    hierarchy: ParsedHierarchy,
    octreePath: string,
  ) {
    this.metadataText = metadataText;
    this.metadata = metadata;
    this.hierarchyBytes = hierarchyBytes;
    this.hierarchy = hierarchy;
    this.octreePath = octreePath;
  }

  /** 開く(metadata と hierarchy の検査を含む)。 */
  static async open(metadataText: string, hierarchyBytes: Buffer, octreePath: string): Promise<PotreeCloud> {
    throw new Error('未実装: PotreeCloud.open');
  }

  /** 実ノードの一覧。 */
  get nodes(): readonly HierarchyNode[] {
    return this.hierarchy.nodes;
  }

  /** 名前で実ノードを引く。 */
  node(name: string): HierarchyNode {
    throw new Error('未実装: PotreeCloud.node');
  }

  /** ノードの圧縮済みのバイト列を読む。範囲が octree.bin を超えれば POTREE_NODE(params にノード名)。 */
  async readCompressed(node: HierarchyNode | string): Promise<Buffer> {
    throw new Error('未実装: PotreeCloud.readCompressed');
  }

  /** ノードの解凍後の中身を読む。解凍できない・長さが pointCount × 1 点の大きさと違えば POTREE_NODE。 */
  async readDecompressed(node: HierarchyNode | string): Promise<Buffer> {
    throw new Error('未実装: PotreeCloud.readDecompressed');
  }

  /**
   * 詰め直す。実ノードを元の offset の昇順(同じ offset は記録の位置の順)に並べ、outPath へ前から詰めて書く。
   * sourceOf はその順に 1 回ずつ呼ばれる(結果を元の順に待つため)。書きながら CRC-32 と大きさを数える。
   */
  async repack(
    outPath: string,
    sourceOf: (node: HierarchyNode) => RepackSource | Promise<RepackSource>,
  ): Promise<RepackResult> {
    throw new Error('未実装: PotreeCloud.repack');
  }

  /** 開いている記述子を閉じる。 */
  async close(): Promise<void> {
    throw new Error('未実装: PotreeCloud.close');
  }
}
