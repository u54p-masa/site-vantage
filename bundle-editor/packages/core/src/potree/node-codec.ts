// ノードの解凍後の中身と点の相互変換(詳細設計 §2.4・§4.5)。中身は属性ごとの連続配置で、並びは attributes の順。
// 1 点の大きさは position 16・rgb 8・その他は size。整数のまま持ち、再符号化で丸めの誤差を生まない。

/** metadata.json の attributes の 1 つ(使うのは名前と size だけ)。 */
export interface PotreeAttribute {
  readonly name: string;
  readonly size: number;
}

/** 位置・色以外の属性(属性名と 点数 × size のバイト列)。 */
export interface OtherAttributeData {
  readonly name: string;
  readonly data: Buffer;
}

export interface DecodedNode {
  readonly pointCount: number;
  /** 整数座標(u32 の x, y, z の並び。長さ pointCount × 3)。 */
  readonly positions: Uint32Array;
  /** 色(u16 の r, g, b の並び。長さ pointCount × 3)。rgb の属性が無ければ null。 */
  readonly colors: Uint16Array | null;
  /** その他の属性(attributes の順)。 */
  readonly others: readonly OtherAttributeData[];
}

/** 属性 1 つの 1 点の大きさ(position 16・rgb 8・その他は size)。 */
export function attributeByteSize(attribute: PotreeAttribute): number {
  throw new Error('未実装: attributeByteSize');
}

/** 1 点の大きさの合計。 */
export function pointByteSize(attributes: readonly PotreeAttribute[]): number {
  throw new Error('未実装: pointByteSize');
}

/** 解凍後の中身を復号する。長さが pointCount × 1 点の大きさと違えば POTREE_NODE(params にノード名)。 */
export function decodeNode(
  raw: Uint8Array,
  attributes: readonly PotreeAttribute[],
  pointCount: number,
  nodeName: string,
): DecodedNode {
  throw new Error('未実装: decodeNode');
}

/** 点を解凍後の中身へ符号化する。 */
export function encodeNode(node: DecodedNode, attributes: readonly PotreeAttribute[]): Buffer {
  throw new Error('未実装: encodeNode');
}

/** Brotli で圧縮する(品質 11・入力の大きさの見込みを渡す)。 */
export function compressNode(raw: Uint8Array): Buffer {
  throw new Error('未実装: compressNode');
}

/** Brotli を解凍する。解凍できなければ POTREE_NODE(params にノード名)。 */
export function decompressNode(compressed: Uint8Array, nodeName: string): Buffer {
  throw new Error('未実装: decompressNode');
}
