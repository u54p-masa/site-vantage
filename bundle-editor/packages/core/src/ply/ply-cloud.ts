// 間引き点群 pointcloud-pcs.ply(詳細設計 §2.5・§4.6)。binary_little_endian 1.0 だけを読む。
// 頂点の位置(float x・y・z)と色(uchar red・green・blue)は必須、それ以外の性質は記録のバイト列のまま動かす。

/** 性質の型(別名を含む)と大きさ。 */
export const PLY_TYPE_SIZE = {
  char: 1,
  uchar: 1,
  short: 2,
  ushort: 2,
  int: 4,
  uint: 4,
  float: 4,
  double: 8,
  int8: 1,
  uint8: 1,
  int16: 2,
  uint16: 2,
  int32: 4,
  uint32: 4,
  float32: 4,
  float64: 8,
} as const;

export type PlyType = keyof typeof PLY_TYPE_SIZE;

export interface PlyProperty {
  readonly name: string;
  readonly type: PlyType;
  /** 記録の中のバイト位置。 */
  readonly offset: number;
  readonly size: number;
}

export interface PlyElement {
  readonly name: string;
  readonly count: number;
  readonly properties: readonly PlyProperty[];
  readonly recordSize: number;
}

/** ヘッダ(ply から end_header の行末の \n まで)。 */
export interface PlyHeader {
  /** ヘッダの文字列(ASCII。end_header の \n を含む)。 */
  readonly text: string;
  /** ヘッダのバイト数。 */
  readonly byteLength: number;
  readonly elements: readonly PlyElement[];
  /** vertex の要素(無ければ PLY_FORMAT になるので常に在る)。 */
  readonly vertex: PlyElement;
}

export interface PlyContext {
  /** エラーの params に入れるエントリ名。 */
  readonly entry?: string;
}

/**
 * ヘッダだけを解析する(Bundle の頂点数を読む口と PlyCloud.parse が使う)。
 * end_header の行末が無い・形式が binary_little_endian 1.0 でない・リストの性質がある・必須の性質が無い・型が違うときは PLY_FORMAT。
 */
export function parsePlyHeader(bytes: Uint8Array, context?: PlyContext): PlyHeader {
  throw new Error('未実装: parsePlyHeader');
}

export class PlyCloud {
  readonly header: PlyHeader;

  protected constructor(header: PlyHeader) {
    this.header = header;
  }

  /** 解析する。ファイル長がヘッダ + Σ(要素の件数 × 記録の大きさ)と一致しなければ PLY_FORMAT。 */
  static parse(bytes: Buffer, context?: PlyContext): PlyCloud {
    throw new Error('未実装: PlyCloud.parse');
  }

  /** 頂点数。 */
  get vertexCount(): number {
    throw new Error('未実装: PlyCloud.vertexCount');
  }

  /** 頂点の 1 記録の大きさ。 */
  get vertexRecordSize(): number {
    throw new Error('未実装: PlyCloud.vertexRecordSize');
  }

  /** 頂点の記録の連続した Buffer(頂点数 × 記録の大きさ)。 */
  get vertexRecords(): Buffer {
    throw new Error('未実装: PlyCloud.vertexRecords');
  }

  /** 頂点 i の記録(vertexRecords の部分の view)。 */
  vertexRecord(i: number): Buffer {
    throw new Error('未実装: PlyCloud.vertexRecord');
  }

  getPosition(i: number): [number, number, number] {
    throw new Error('未実装: PlyCloud.getPosition');
  }

  setPosition(i: number, x: number, y: number, z: number): void {
    throw new Error('未実装: PlyCloud.setPosition');
  }

  getColor(i: number): [number, number, number] {
    throw new Error('未実装: PlyCloud.getColor');
  }

  setColor(i: number, r: number, g: number, b: number): void {
    throw new Error('未実装: PlyCloud.setColor');
  }

  /**
   * 頂点の記録を差し替える(02 のマスクの適用で使う。records の長さは count × 記録の大きさ)。
   * serialize はヘッダの element vertex の数字を、元の桁数に満たなければ左をゼロで詰めて書き直す。
   */
  replaceVertices(records: Buffer, count: number): void {
    throw new Error('未実装: PlyCloud.replaceVertices');
  }

  /** 書き戻す。頂点より前と後ろの要素のバイト列は元のまま写す。 */
  serialize(): Buffer {
    throw new Error('未実装: PlyCloud.serialize');
  }
}
